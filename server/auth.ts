/**
 * Server-Side Authentication, RBAC, Session Cookies, CSRF Protection & Rate Limiting
 *
 * Security properties:
 * - Password hashing via Node crypto.scrypt with per-user 16-byte random salt & timingSafeEqual
 * - Server-side sessions stored in PostgreSQL with SHA-256 hashed opaque session tokens
 * - HTTP-only session cookie with SameSite=None; Secure; Partitioned on HTTPS/production
 *   (and SameSite=Lax on plain local HTTP for local dev/testing)
 * - Sliding-window login rate limiting returning HTTP 429 + Retry-After
 * - CSRF verification via X-CSRF-Token matching the server-stored session token
 * - Zero hardcoded credentials; supports env-provisioned initial admin/researcher
 *   or one-time atomic first-run admin bootstrap when database has no users yet.
 */

import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DbAuthSession, PublicUser, TurtleWatchRepository } from './repository';
import type { UserRole } from '../src/types';

export const SESSION_COOKIE_NAME = 'tw_session';
const DEFAULT_SESSION_TTL_HOURS = 12;

export interface AuthenticatedRequest extends Request {
  authSession?: DbAuthSession;
  authUser?: PublicUser;
}

// -----------------------------------------------------------------------------
// Password Hashing (scrypt + random salt + timing-safe verification)
// -----------------------------------------------------------------------------

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== 'string' || password.length < 10) {
    throw new Error('Password must be at least 10 characters long.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex || !Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expectedBuf.length, { N, r, p }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

// -----------------------------------------------------------------------------
// Session Token & Cookie Utilities
// -----------------------------------------------------------------------------

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashSessionToken(rawToken: string, sessionSecret: string): string {
  return crypto.createHmac('sha256', sessionSecret).update(rawToken).digest('hex');
}

export function hashClientIp(ip: string, sessionSecret: string): string {
  return crypto.createHmac('sha256', sessionSecret).update(ip || 'unknown').digest('hex').slice(0, 32);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isRequestSecure(req: Request, nodeEnv: string): boolean {
  if (nodeEnv === 'production') return true;
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

export function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
  maxAgeSeconds: number,
  nodeEnv: string
): void {
  const secure = isRequestSecure(req, nodeEnv);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response, nodeEnv: string): void {
  const secure = isRequestSecure(req, nodeEnv);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

// -----------------------------------------------------------------------------
// Sliding-Window Login Rate Limiter
// -----------------------------------------------------------------------------

export class LoginRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly attempts = new Map<string, number[]>();

  constructor(maxAttempts = 8, windowMs = 15 * 60 * 1000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  private prune(key: string, now: number): number[] {
    const cutoff = now - this.windowMs;
    const recent = (this.attempts.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      this.attempts.delete(key);
    } else {
      this.attempts.set(key, recent);
    }
    return recent;
  }

  check(key: string): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
    const now = Date.now();
    const recent = this.prune(key, now);
    if (recent.length >= this.maxAttempts) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, retryAfterSeconds, remaining: 0 };
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, this.maxAttempts - recent.length),
    };
  }

  recordFailure(key: string): void {
    const now = Date.now();
    const recent = this.prune(key, now);
    recent.push(now);
    this.attempts.set(key, recent);
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}

// -----------------------------------------------------------------------------
// Environment-Driven Initial User Provisioning (Zero Hardcoded Credentials)
// -----------------------------------------------------------------------------

export async function provisionConfiguredUsers(repo: TurtleWatchRepository): Promise<void> {
  const adminEmail = (process.env.INITIAL_ADMIN_EMAIL || '').trim();
  const adminPassword = process.env.INITIAL_ADMIN_PASSWORD || '';
  if (adminEmail && adminPassword) {
    const user = await repo.createInitialAdmin({
      email: adminEmail,
      displayName: (process.env.INITIAL_ADMIN_NAME || 'System Administrator').trim(),
      passwordHash: await hashPassword(adminPassword),
    });
    if (user) {
      await repo.recordAuditEvent({
        actorUserId: user.id,
        actorRole: 'admin',
        actorName: user.displayName,
        action: 'ADMIN_PROVISIONED_FROM_ENV',
        resourceType: 'user',
        resourceId: user.id,
        detail: `Provisioned initial administrator account (${user.email}) from environment configuration.`,
      });
    }
  }
}

// -----------------------------------------------------------------------------
// Express Middleware Factories
// -----------------------------------------------------------------------------

export function createAuthMiddleware(
  repo: TurtleWatchRepository,
  sessionSecret: string,
  nodeEnv: string
) {
  const sessionTtlHours = Math.max(
    1,
    Math.min(168, Number(process.env.SESSION_TTL_HOURS || DEFAULT_SESSION_TTL_HOURS))
  );
  const sessionTtlSeconds = sessionTtlHours * 3600;

  async function attachAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const rawToken = cookies[SESSION_COOKIE_NAME];
      if (rawToken) {
        const tokenHash = hashSessionToken(rawToken, sessionSecret);
        const session = await repo.getAuthSessionByTokenHash(tokenHash);
        if (session) {
          req.authSession = session;
          req.authUser = session.user;
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    if (!req.authUser || !req.authSession) {
      res.status(401).json({
        error: 'Authentication required. Please sign in with an authorized researcher or administrator account.',
      });
      return;
    }
    next();
  }

  function requireRole(allowedRoles: UserRole[]) {
    return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      if (!req.authUser || !req.authSession) {
        res.status(401).json({
          error: 'Authentication required.',
        });
        return;
      }
      if (!allowedRoles.includes(req.authUser.role)) {
        res.status(403).json({
          error: `Insufficient permissions. Required role: ${allowedRoles.join(' or ')}.`,
        });
        return;
      }
      next();
    };
  }

  function verifyCsrf(req: AuthenticatedRequest, res: Response, next: NextFunction) {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }
    if (!req.authSession) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const headerToken = String(req.headers['x-csrf-token'] || '');
    const expectedToken = req.authSession.csrfToken;
    const tokenValid =
      headerToken.length > 0 &&
      headerToken.length === expectedToken.length &&
      crypto.timingSafeEqual(Buffer.from(headerToken), Buffer.from(expectedToken));

    if (!tokenValid) {
      res.status(403).json({
        error: 'CSRF verification failed. Missing or invalid X-CSRF-Token header.',
      });
      return;
    }

    // Additionally check Origin header when present on cross-site requests
    const originHeader = req.headers.origin;
    if (originHeader) {
      const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      try {
        const parsedOrigin = new URL(originHeader);
        if (host && parsedOrigin.host !== host) {
          res.status(403).json({
            error: 'CSRF origin check failed: cross-origin state-changing request rejected.',
          });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Invalid Origin header.' });
        return;
      }
    }

    next();
  }

  async function issueSession(
    req: Request,
    res: Response,
    user: PublicUser
  ): Promise<{ csrfToken: string; expiresAt: string }> {
    const rawToken = generateOpaqueToken(32);
    const tokenHash = hashSessionToken(rawToken, sessionSecret);
    const csrfToken = generateOpaqueToken(24);
    const expiresAt = new Date(Date.now() + sessionTtlSeconds * 1000);
    const ipHash = hashClientIp(req.ip || req.socket.remoteAddress || 'unknown', sessionSecret);
    const userAgent = String(req.headers['user-agent'] || '');

    await repo.createAuthSession({
      tokenHash,
      userId: user.id,
      csrfToken,
      expiresAt,
      ipHash,
      userAgent,
    });

    setSessionCookie(req, res, rawToken, sessionTtlSeconds, nodeEnv);
    return { csrfToken, expiresAt: expiresAt.toISOString() };
  }

  async function revokeCurrentSession(req: AuthenticatedRequest, res: Response): Promise<void> {
    const cookies = parseCookies(req.headers.cookie);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (rawToken) {
      const tokenHash = hashSessionToken(rawToken, sessionSecret);
      await repo.deleteAuthSession(tokenHash);
    }
    clearSessionCookie(req, res, nodeEnv);
  }

  return {
    attachAuth,
    requireAuth,
    requireRole,
    verifyCsrf,
    issueSession,
    revokeCurrentSession,
    sessionTtlSeconds,
  };
}
