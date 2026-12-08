import crypto from 'crypto';
import { config as loadEnv } from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerMeasurementEmulator } from './emulator/receiver.mjs';
import { createServer as createViteServer } from 'vite';
import { createDatabase } from './server/db';
import type { DatabaseHandle } from './server/db';
import { TurtleWatchRepository } from './server/repository';
import type { UserRole } from './src/types';
import {
  createAuthMiddleware,
  hashPassword,
  LoginRateLimiter,
  provisionConfiguredUsers,
  verifyPassword,
} from './server/auth';
import type { AuthenticatedRequest } from './server/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface ServerOptions {
  nodeEnv?: string;
  databaseUrl?: string;
  localPgDataDir?: string;
  databaseSchema?: string;
  sessionSecret?: string;
  mlServiceUrl?: string;
  mlServiceApiKey?: string;
  mountFrontend?: boolean;
  researchApprovalRef?: string;
}

export interface ServerBundle {
  app: express.Express;
  db: DatabaseHandle;
  repo: TurtleWatchRepository;
  close: () => Promise<void>;
}

const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function participantIdForAccount(userId: string): string {
  return `TW-${crypto.createHash('sha256').update(userId).digest('hex').slice(0, 32).toUpperCase()}`;
}

function sanitizeCsvCell(val: unknown): string {
  const raw = val === undefined || val === null ? '' : String(val);
  // Prevent CSV spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function validateProductionConfig(config: {
  nodeEnv: string;
  databaseUrl: string;
  sessionSecret: string;
  mlServiceUrl: string;
  mlServiceApiKey: string;
}): void {
  if (config.nodeEnv !== 'production') return;

  const missing: string[] = [];
  if (!config.databaseUrl) missing.push('DATABASE_URL');
  if (!config.sessionSecret || config.sessionSecret.length < 32) {
    missing.push('SESSION_SECRET (>= 32 chars)');
  }
  if (!config.mlServiceUrl) missing.push('ML_SERVICE_URL');
  if (!config.mlServiceApiKey) missing.push('ML_SERVICE_API_KEY');

  if (missing.length > 0) {
    throw new Error(
      `FATAL: Missing required production configuration: ${missing.join(', ')}. ` +
        'Refusing to start in production mode without full security & database credentials.'
    );
  }
}

export async function createServerApp(options: ServerOptions = {}): Promise<ServerBundle> {
  const researchApprovalRef = (options.researchApprovalRef ?? process.env.RESEARCH_APPROVAL_REF ?? '').trim();
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const databaseUrl = (options.databaseUrl ?? process.env.DATABASE_URL ?? '').trim();
  const rawMlUrl = (
    options.mlServiceUrl ??
    process.env.ML_SERVICE_URL ??
    'http://127.0.0.1:8001'
  ).trim();
  const mlServiceUrl = (
    rawMlUrl && !/^https?:\/\//i.test(rawMlUrl) ? `http://${rawMlUrl}` : rawMlUrl
  ).replace(/\/+$/, '');
  const mlServiceApiKey = (options.mlServiceApiKey ?? process.env.ML_SERVICE_API_KEY ?? '').trim();
  const publicMlService = process.env.ML_PUBLIC_SERVICE?.trim().toLowerCase() === 'true';
  if (publicMlService && !mlServiceUrl.startsWith('https://')) {
    throw new Error('A public ML service requires an HTTPS ML_SERVICE_URL.');
  }

  let sessionSecret = (options.sessionSecret ?? process.env.SESSION_SECRET ?? '').trim();
  validateProductionConfig({
    nodeEnv,
    databaseUrl,
    sessionSecret,
    mlServiceUrl,
    mlServiceApiKey,
  });

  if (!sessionSecret) {
    // Non-production dev secret derived deterministically only for local dev convenience
    sessionSecret = crypto
      .createHash('sha256')
      .update(`turtle-watch-local-dev-${process.cwd()}`)
      .digest('hex');
  }

  const db = await createDatabase({
    nodeEnv,
    databaseUrl,
    localPgDataDir: options.localPgDataDir,
    schema: options.databaseSchema,
    migrationsDir: path.join(__dirname, 'migrations'),
  });
  const repo = new TurtleWatchRepository(db);
  await repo.purgeExpiredAuthSessions();
  if (db.driver === 'pglite') await provisionConfiguredUsers(repo);
  const allowsLocalBootstrap = (req: Request) =>
    db.driver === 'pglite' && nodeEnv !== 'production' &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
    ['localhost', '127.0.0.1', '[::1]'].includes(req.hostname) &&
    (!req.get('origin') || req.get('origin') === `${req.protocol}://${req.get('host')}`);

  const auth = createAuthMiddleware(repo, sessionSecret, nodeEnv);
  const loginLimiter = new LoginRateLimiter(
    Number(process.env.LOGIN_RATE_LIMIT_MAX || 8),
    Number(process.env.LOGIN_RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000)
  );

  const registrationLimiter = new LoginRateLimiter(8);

  // Dummy scrypt hash for constant-time user-not-found login resistance
  const dummyPasswordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));

  const app = express();
  app.set('trust proxy', nodeEnv === 'production' ? 1 : false);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

  // Baseline security headers & strict CORS (no wildcard on authenticated API)
  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }

    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token, X-Requested-With');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Hard privacy firewall: block any static or accidental access to private artifacts/datasets
  app.use((req: Request, res: Response, next: NextFunction) => {
    const p = req.path.toLowerCase();
    if (
      p.startsWith('/assets/aistudio') ||
      p.startsWith('/ml-service') ||
      p.startsWith('/migrations') ||
      p.startsWith('/data/') ||
      p.startsWith('/.stage4_snapshot') ||
      p.startsWith('/.local-pgdata') ||
      p.endsWith('.joblib') ||
      p.endsWith('.ipynb') ||
      p.endsWith('.b64') ||
      p.includes('.joblib.b64') ||
      p.includes('/.env')
    ) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    next();
  });

  // Attach authenticated user from HTTP-only session cookie on all API requests
  app.use('/api', auth.attachAuth);
  app.use('/hardware-emulator', auth.attachAuth, auth.requireRole(['admin', 'researcher']));
  app.use(
    '/api/measurement',
    auth.requireRole(['admin', 'researcher']),
    (req: Request, res: Response, next: NextFunction) => {
      if (req.method === 'POST') {
        auth.verifyCsrf(req, res, next);
        return;
      }
      next();
    }
  );
  const measurementAdapter = registerMeasurementEmulator(app, path.join(__dirname, 'public'), {
    dataDir: path.resolve(__dirname, 'data'),
    getSessions: () => repo.listAssessmentSessions(),
  });

  // ===========================================================================
  // PUBLIC HEALTH & AUTHENTICATION ENDPOINTS
  // ===========================================================================

  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      const dbHealth = await db.healthCheck();
      res.json({
        ok: dbHealth.ok,
        environment: nodeEnv,
        database: {
          driver: dbHealth.driver,
          migrationsApplied: dbHealth.appliedMigrations.length,
        },
        mlServiceConfigured: Boolean(mlServiceUrl),
      });
    } catch {
      res.status(503).json({ ok: false, error: 'Database health check failed' });
    }
  });

  app.get('/api/auth/status', async (req: AuthenticatedRequest, res: Response) => {
    try {
      const adminCount = await repo.countAdmins();
      const envAdminConfigured = Boolean(
        process.env.INITIAL_ADMIN_EMAIL && process.env.INITIAL_ADMIN_PASSWORD
      );
      const hideParticipantScores = true;

      if (req.authUser && req.authSession) {
        res.json({
          authenticated: true,
          user: {
            ...req.authUser,
            participantId: req.authUser.role === 'participant'
              ? participantIdForAccount(req.authUser.id)
              : undefined,
          },
          csrfToken: req.authSession.csrfToken,
          expiresAt: req.authSession.expiresAt,
          needsBootstrap: false,
          researchCollectionEnabled: Boolean(researchApprovalRef),
          policies: { hideParticipantScores },
        });
        return;
      }

      res.json({
        authenticated: false,
        user: null,
        csrfToken: null,
        expiresAt: null,
        needsBootstrap: allowsLocalBootstrap(req) && adminCount === 0 && !envAdminConfigured,
        researchCollectionEnabled: Boolean(researchApprovalRef),
        policies: { hideParticipantScores },
      });
    } catch {
      res.status(500).json({ error: 'Failed to inspect authentication status.' });
    }
  });

  /**
   * One-time atomic administrator bootstrap when the database has zero admins
   * and no INITIAL_ADMIN_PASSWORD environment variable is set.
   * Permanently locked as soon as an admin account exists.
   */
  app.post('/api/auth/bootstrap', async (req: Request, res: Response) => {
    if (!allowsLocalBootstrap(req)) {
      res.status(403).json({ error: 'Administrator initialization requires server-side configuration.' });
      return;
    }
    try {
      const envAdminConfigured = Boolean(
        process.env.INITIAL_ADMIN_EMAIL && process.env.INITIAL_ADMIN_PASSWORD
      );
      const existingAdmins = await repo.countAdmins();
      if (existingAdmins > 0 || envAdminConfigured) {
        res.status(403).json({
          error: 'Administrator bootstrap is locked because an administrator account is already configured.',
        });
        return;
      }

      const email = String(req.body?.email || '').trim().toLowerCase();
      const displayName = String(req.body?.displayName || '').trim();
      const password = String(req.body?.password || '');

      if (!VALID_EMAIL_RE.test(email)) {
        res.status(400).json({ error: 'Please provide a valid administrator email address.' });
        return;
      }
      if (displayName.length < 2 || displayName.length > 80) {
        res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
        return;
      }
      if (password.length < 10) {
        res.status(400).json({ error: 'Password must be at least 10 characters long.' });
        return;
      }

      const passwordHash = await hashPassword(password);
      const adminUser = await repo.createInitialAdmin({
        email,
        displayName,
        passwordHash,
      });
      if (!adminUser) {
        res.status(403).json({ error: 'Administrator bootstrap is locked.' });
        return;
      }

      const session = await auth.issueSession(req, res, adminUser);
      await repo.recordAuditEvent({
        actorUserId: adminUser.id,
        actorRole: 'admin',
        actorName: adminUser.displayName,
        action: 'ADMIN_BOOTSTRAP_COMPLETED',
        resourceType: 'user',
        resourceId: adminUser.id,
        detail: `Initial administrator account (${adminUser.email}) created via first-run setup.`,
      });

      res.status(201).json({
        authenticated: true,
        user: adminUser,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      });
    } catch (err: any) {
      if (String(err?.message || '').toLowerCase().includes('unique')) {
        res.status(409).json({ error: 'An account with that email already exists.' });
        return;
      }
      res.status(500).json({ error: 'Failed to complete initial administrator setup.' });
    }
  });

  app.post('/api/auth/register', async (req: AuthenticatedRequest, res: Response) => {
    const origin = req.get('origin');
    if (origin && origin !== `${req.protocol}://${req.get('host')}` && !allowedOrigins.includes(origin)) {
      res.status(403).json({ error: 'Registration requires an approved origin.' });
      return;
    }
    if (req.authUser) {
      res.status(409).json({ error: 'Sign out before creating a Participant account.' });
      return;
    }
    const key = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const limit = registrationLimiter.check(key);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSeconds));
      res.status(429).json({ error: 'Too many registration attempts. Please try again later.' });
      return;
    }
    registrationLimiter.recordFailure(key);

    const { email, password, passwordConfirmation, privacyNoticeAcknowledged, role } = req.body ?? {};
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!req.is('application/json') || (role !== undefined && role !== 'participant') ||
        normalizedEmail.length > 254 || !VALID_EMAIL_RE.test(normalizedEmail) ||
        typeof password !== 'string' || password.length < 10 || password.length > 128 ||
        password !== passwordConfirmation || privacyNoticeAcknowledged !== true) {
      res.status(400).json({ error: 'Enter a valid email, matching passwords of 10–128 characters, and acknowledge the privacy notice.' });
      return;
    }

    try {
      const account = await repo.createUser({
        email: normalizedEmail, displayName: 'Participant', role: 'participant',
        passwordHash: await hashPassword(password), privacyNoticeAcknowledged: true,
      });
      const user = { ...account, participantId: participantIdForAccount(account.id) };
      const session = await auth.issueSession(req, res, user);
      res.status(201).json({ authenticated: true, user, csrfToken: session.csrfToken, expiresAt: session.expiresAt });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        res.status(409).json({ error: 'An account already uses this email. Sign in to continue.' });
        return;
      }
      res.status(500).json({ error: 'Unable to create the account.' });
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const rateKey = `${ip}::${email || 'blank'}`;

      const rateCheck = loginLimiter.check(rateKey);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
        res.status(429).json({
          error: `Too many failed sign-in attempts. Please retry in ${rateCheck.retryAfterSeconds} seconds.`,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        });
        return;
      }

      if (!email || !password) {
        loginLimiter.recordFailure(rateKey);
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const user = await repo.findUserByEmail(email);
      const passwordValid = user
        ? await verifyPassword(password, user.passwordHash)
        : await verifyPassword(password, dummyPasswordHash);

      if (!user || !user.isActive || !passwordValid ||
          (req.body?.role !== undefined && req.body.role !== user.role)) {
        loginLimiter.recordFailure(rateKey);
        await repo.recordAuditEvent({
          actorUserId: user?.id ?? null,
          actorRole: user?.role ?? 'unknown',
          actorName: email,
          action: 'AUTH_LOGIN_FAILED',
          resourceType: 'auth',
          detail: `Failed sign-in attempt for ${email}.`,
        });
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      loginLimiter.reset(rateKey);
      const publicUser = {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        participantId: user.role === 'participant' ? participantIdForAccount(user.id) : undefined,
        isActive: user.isActive,
        createdAt: user.createdAt,
      };
      const session = await auth.issueSession(req, res, publicUser);

      await repo.recordAuditEvent({
        actorUserId: user.id,
        actorRole: user.role,
        actorName: user.displayName,
        action: 'AUTH_LOGIN_SUCCESS',
        resourceType: 'auth',
        resourceId: user.id,
        detail: `Authenticated ${user.role} session started for ${user.email}.`,
      });

      res.json({
        authenticated: true,
        user: publicUser,
        csrfToken: session.csrfToken,
        expiresAt: session.expiresAt,
      });
    } catch {
      res.status(500).json({ error: 'Authentication service encountered an error.' });
    }
  });

  app.post('/api/auth/logout', async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (req.authUser && req.authSession) {
        // Require valid CSRF token if an authenticated session is active
        const headerToken = String(req.headers['x-csrf-token'] || '');
        if (
          headerToken.length !== req.authSession.csrfToken.length ||
          !crypto.timingSafeEqual(Buffer.from(headerToken), Buffer.from(req.authSession.csrfToken))
        ) {
          res.status(403).json({ error: 'Invalid CSRF token for logout.' });
          return;
        }
        await repo.recordAuditEvent({
          actorUserId: req.authUser.id,
          actorRole: req.authUser.role,
          actorName: req.authUser.displayName,
          action: 'AUTH_LOGOUT',
          resourceType: 'auth',
          resourceId: req.authUser.id,
          detail: `Signed out ${req.authUser.email}.`,
        });
      }
      await auth.revokeCurrentSession(req, res);
      res.json({ ok: true, authenticated: false });
    } catch {
      res.status(500).json({ error: 'Failed to sign out.' });
    }
  });

  // ===========================================================================
  // ADMINISTRATOR USER & GOVERNANCE ENDPOINTS (Admin Only)
  // ===========================================================================

  app.get(
    '/api/admin/users',
    auth.requireRole(['admin']),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const users = await repo.listUsers();
        res.json({ users });
      } catch {
        res.status(500).json({ error: 'Failed to load user directory.' });
      }
    }
  );

  app.post(
    '/api/admin/users',
    auth.requireRole(['admin']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const email = String(req.body?.email || '').trim().toLowerCase();
        const displayName = String(req.body?.displayName || '').trim();
        const role = req.body?.role as UserRole;
        const password = String(req.body?.password || '');

        if (!VALID_EMAIL_RE.test(email)) {
          res.status(400).json({ error: 'Valid email address is required.' });
          return;
        }
        if (displayName.length < 2 || displayName.length > 80) {
          res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
          return;
        }
        if (role !== 'admin' && role !== 'researcher' && role !== 'participant') {
          res.status(400).json({ error: 'Choose Administrator, Clinician / Researcher, or Participant.' });
          return;
        }
        if (password.length < 10) {
          res.status(400).json({ error: 'Password must be at least 10 characters long.' });
          return;
        }

        const passwordHash = await hashPassword(password);
        const created = await repo.createUser({ email, displayName, role, passwordHash });
        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action: 'USER_ACCOUNT_CREATED',
          resourceType: 'user',
          resourceId: created.id,
          detail: `Created ${created.role} account for ${created.email}.`,
        });
        res.status(201).json({ user: created });
      } catch (err: any) {
        if (String(err?.message || '').toLowerCase().includes('unique')) {
          res.status(409).json({ error: 'A user with that email already exists.' });
          return;
        }
        res.status(500).json({ error: 'Failed to create user account.' });
      }
    }
  );

  app.patch(
    '/api/admin/users/:id',
    auth.requireRole(['admin']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const targetId = req.params.id;
        const isActive = Boolean(req.body?.isActive);
        if (targetId === req.authUser!.id && !isActive) {
          res.status(400).json({ error: 'Administrators cannot deactivate their own active account.' });
          return;
        }
        const ok = await repo.setUserActive(targetId, isActive);
        if (!ok) {
          res.status(404).json({ error: 'User not found.' });
          return;
        }
        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
          resourceType: 'user',
          resourceId: targetId,
          detail: `Set account ${targetId} active=${isActive}.`,
        });
        res.json({ ok: true });
      } catch {
        res.status(500).json({ error: 'Failed to update user account.' });
      }
    }
  );

  app.patch(
    '/api/admin/policies',
    auth.requireRole(['admin']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        if (req.body?.hideParticipantScores !== true) {
          res.status(400).json({ error: 'Clinical results are restricted to authorized staff.' });
          return;
        }
        const hideParticipantScores = true;
        await repo.setPolicy('hide_participant_scores', hideParticipantScores, req.authUser!.id);
        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action: 'POLICY_UPDATED',
          resourceType: 'policy',
          resourceId: 'hide_participant_scores',
          detail: `Participant clinical score privacy (NFR-04) set to ${hideParticipantScores ? 'PROTECTED' : 'VISIBLE'}.`,
        });
        res.json({ ok: true, policies: { hideParticipantScores } });
      } catch {
        res.status(500).json({ error: 'Failed to update governance policy.' });
      }
    }
  );

  app.get(
    '/api/audit',
    auth.requireRole(['admin']),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const limit = Number(req.query.limit || 100);
        const events = await repo.listAuditEvents(Number.isFinite(limit) ? limit : 100);
        res.json({ events });
      } catch {
        res.status(500).json({ error: 'Failed to retrieve audit events.' });
      }
    }
  );

  app.post(
    '/api/audit',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const action = String(req.body?.action || '').trim();
        const detail = String(req.body?.detail || '').trim();
        if (!action || !detail) {
          res.status(400).json({ error: 'Both action and detail are required.' });
          return;
        }
        const entry = await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action,
          resourceType: req.body?.resourceType ? String(req.body.resourceType) : 'client_action',
          resourceId: req.body?.resourceId ? String(req.body.resourceId) : null,
          detail,
        });
        res.status(201).json({ event: entry });
      } catch {
        res.status(500).json({ error: 'Failed to record audit event.' });
      }
    }
  );

  // ===========================================================================
  // CONSENTED ASSESSMENT SESSION ENDPOINTS (Researcher / Admin Protected)
  // ===========================================================================

  app.get(
    '/api/sessions',
    auth.requireRole(['admin', 'researcher']),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const sessions = await repo.listAssessmentSessions();
        res.json(sessions);
      } catch {
        res.status(500).json({ error: 'Failed to load sessions from PostgreSQL.' });
      }
    }
  );

  app.get(
    '/api/sessions/:id',
    auth.requireRole(['admin', 'researcher']),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const session = await repo.getAssessmentSessionById(req.params.id);
        if (!session) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        res.json(session);
      } catch {
        res.status(500).json({ error: 'Failed to load session.' });
      }
    }
  );

  app.post('/api/admin/research-consent', auth.requireRole(['admin']), auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      const { participantId, consentKind, receiptRef } = req.body ?? {};
      if (!researchApprovalRef) {
        res.status(403).json({ error: 'Research collection is disabled pending institutional approval.' });
        return;
      }
      if (typeof participantId !== 'string' || !/^TW-[A-Z0-9-]{1,61}$/i.test(participantId) ||
          (consentKind !== 'adult' && consentKind !== 'guardian') ||
          typeof receiptRef !== 'string' || !/^[A-Z0-9_-]{1,80}$/i.test(receiptRef)) {
        res.status(400).json({ error: 'Enter a valid Patient ID, consent type and opaque consent receipt reference.' });
        return;
      }
      try {
        await repo.verifyResearchConsent(participantId, researchApprovalRef, consentKind, receiptRef, req.authUser!.id);
        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: 'admin',
          actorName: req.authUser!.displayName,
          action: 'RESEARCH_CONSENT_VERIFIED',
          resourceType: 'participant',
          resourceId: participantId,
          detail: `Verified ${consentKind} consent for Patient ID ${participantId}.`,
        });
        res.status(204).end();
      } catch {
        res.status(500).json({ error: 'Unable to record consent verification.' });
      }
    });

  app.post('/api/research/consent/check', auth.requireRole(['admin', 'researcher', 'participant']), auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      const { participantId, participantAge } = req.body ?? {};
      const user = req.authUser!;
      if (!researchApprovalRef || typeof participantId !== 'string' ||
          !Number.isFinite(participantAge) || participantAge <= 0 || participantAge > 120 ||
          (user.role === 'participant' && participantId !== participantIdForAccount(user.id))) {
        res.status(403).json({ error: 'Research collection is unavailable for this assessment.' });
        return;
      }
      try {
        if (!await repo.getResearchConsent(participantId, researchApprovalRef, participantAge)) {
          res.status(403).json({ error: 'Ask the study team to verify the required consent before starting a tracked assessment.' });
          return;
        }
        res.status(204).end();
      } catch {
        res.status(500).json({ error: 'Unable to check the consent record.' });
      }
    });

  app.post(
    '/api/sessions',
    auth.requireRole(['admin', 'researcher', 'participant']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const body = req.body || {};

        // Strict non-persistence guard: guest sessions must NEVER enter PostgreSQL
        if (
          body.isGuest === true ||
          body.isGuestMode === true ||
          String(body.participantId || '').toUpperCase().startsWith('GUEST')
        ) {
          res.status(400).json({
            error: 'Guest assessments are strictly non-persistent and cannot be saved to research records.',
          });
          return;
        }

        // Strict raw-video exclusion guard
        if (body.rawVideo || body.videoBlob || body.webcamFrames) {
          res.status(400).json({
            error: 'Raw webcam video or frame payloads are prohibited and never stored.',
          });
          return;
        }

        const user = req.authUser!;
        const participant = user.role === 'participant';
        if (participant && body.participantId !== participantIdForAccount(user.id)) {
          res.status(403).json({ error: 'This Patient ID is not assigned to your account.' });
          return;
        }
        if (!researchApprovalRef || body.consentAcknowledged !== true ||
            !await repo.getResearchConsent(String(body.participantId ?? '').trim(), researchApprovalRef, Number(body.participantAge))) {
          res.status(403).json({ error: 'Research collection requires institutional approval and verified consent for this assessment.' });
          return;
        }
        const saved = await repo.saveAssessmentSession(participant ? {
          ...body,
          clinicalGroup: 'Unknown',
          modelInference: undefined,
        } : body, {
          userId: user.id,
          role: user.role,
          displayName: participant ? 'Participant' : user.displayName,
        }, researchApprovalRef);

        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action: 'SESSION_SAVED',
          resourceType: 'assessment_session',
          resourceId: saved.id,
          detail: `Saved consented session ${saved.id} for pseudonym ${saved.participantId} (SQI ${saved.sqi.score}, ${saved.sqi.rating}).`,
        });

        res.status(201).json(participant
          ? { ...saved, clinicalGroup: 'Unknown', modelInference: undefined }
          : saved);
      } catch (err: any) {
        res.status(400).json({ error: err?.message || 'Invalid session payload.' });
      }
    }
  );

  app.patch(
    '/api/sessions/:id',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const notes = String(req.body?.notes ?? '');
        const updated = await repo.updateSessionNotes(req.params.id, notes);
        if (!updated) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action: 'SESSION_UPDATED',
          resourceType: 'assessment_session',
          resourceId: updated.id,
          detail: `Updated clinician notes on session ${updated.id}.`,
        });
        res.json(updated);
      } catch {
        res.status(500).json({ error: 'Failed to update session.' });
      }
    }
  );

  app.delete(
    '/api/sessions/:id',
    auth.requireRole(['admin']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const deleted = await repo.deleteAssessmentSession(req.params.id);
        if (!deleted) {
          res.status(404).json({ error: 'Session not found.' });
          return;
        }
        measurementAdapter.deleteRecord(req.params.id);
        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action: 'SESSION_DELETED',
          resourceType: 'assessment_session',
          resourceId: req.params.id,
          detail: `Administrator permanently deleted session record ${req.params.id}.`,
        });
        res.json({ ok: true });
      } catch {
        res.status(500).json({ error: 'Failed to delete session.' });
      }
    }
  );

  // Research CSV Export (Researcher / Admin Protected)
  app.get(
    '/api/export/csv',
    auth.requireRole(['admin', 'researcher']),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const sessions = await repo.listAssessmentSessions();
        const headers = [
          'session_id',
          'participant_pseudonym',
          'age',
          'gender',
          'clinical_group',
          'status',
          'task_protocol',
          'evidence_category',
          'created_at',
          'duration_s',
          'valid_gaze_s',
          'sqi_score',
          'sqi_rating',
          'r_loss',
          'c_valid',
          's_stability',
          'et_dwell_mean_s',
          'et_dwell_sd_s',
          'et_dwell_cv',
          'short_dwell_ratio',
          'spatial_entropy',
          'et_trans_dist_mean',
          'interruption_freq_per_min',
          'longest_gap_s',
          'model_key',
          'predicted_class',
          'probability_adhd',
          'shap_output_scale',
          'shap_additivity_error',
        ];

        const rows = sessions.map((s) => [
          s.id,
          s.participantId,
          s.participantAge,
          s.participantGender,
          s.clinicalGroup || 'Unknown',
          s.status,
          s.taskProtocol || '',
          s.evidenceCategory || '',
          s.createdAt,
          s.durationSeconds,
          s.validGazeSeconds,
          s.sqi?.score ?? '',
          s.sqi?.rating ?? '',
          s.sqi?.rLoss ?? '',
          s.sqi?.cValid ?? '',
          s.sqi?.sStability ?? '',
          s.extractedFeatures?.et_dwell_mean_s ?? '',
          s.extractedFeatures?.et_dwell_sd_s ?? '',
          s.extractedFeatures?.et_dwell_cv ?? '',
          s.extractedFeatures?.short_dwell_ratio ?? '',
          s.extractedFeatures?.spatial_entropy ?? '',
          s.extractedFeatures?.et_trans_dist_mean ?? '',
          s.extractedFeatures?.interruption_frequency_per_min ?? '',
          s.extractedFeatures?.longest_gap_s ?? '',
          s.modelInference?.modelKey ?? '',
          s.modelInference?.predictedClass ?? '',
          s.modelInference?.probabilityADHD ?? '',
          s.modelInference?.shapOutputScale ?? '',
          s.modelInference?.shapAdditivityError ?? '',
        ]);

        const csvContent = [
          headers.join(','),
          ...rows.map((r) => r.map((cell) => sanitizeCsvCell(cell)).join(',')),
        ].join('\n');

        await repo.recordAuditEvent({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          actorName: req.authUser!.displayName,
          action: 'RESEARCH_CSV_EXPORTED',
          resourceType: 'export',
          detail: `Exported ${sessions.length} pseudonymized cohort session rows to CSV.`,
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="adhd_gaze_sessions_export.csv"');
        res.send(csvContent);
      } catch {
        res.status(500).json({ error: 'Failed to export CSV.' });
      }
    }
  );

  // ===========================================================================
  // REALEYE.IO CLOUD EYE-TRACKING API PROXY (Researcher / Admin Protected)
  // ===========================================================================

  app.get(
    '/api/realeye/status',
    auth.requireRole(['admin', 'researcher']),
    (_req: AuthenticatedRequest, res: Response) => {
      const hasEnvToken = Boolean(process.env.REALEYE_API_TOKEN);
      res.json({
        configured: hasEnvToken,
        defaultStudyId: process.env.REALEYE_STUDY_ID || '',
      });
    }
  );

  app.post(
    '/api/realeye/studies',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      const apiToken = req.body?.apiToken || process.env.REALEYE_API_TOKEN;
      if (!apiToken) {
        res.status(400).json({ error: 'Missing RealEye API token.' });
        return;
      }

      try {
        const response = await fetch('https://www.realeye.io/api/v1/studies', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            Accept: 'application/json',
          },
        });

        const text = await response.text();
        let data: any;
        try {
          data = JSON.parse(text);
        } catch {
          data = { raw: text };
        }

        if (!response.ok) {
          res.status(response.status).json({
            error: data?.message || data?.error || `RealEye API returned HTTP ${response.status}`,
            details: data,
          });
          return;
        }
        res.json({ studies: data });
      } catch (err: any) {
        res.status(502).json({ error: `Could not reach RealEye.io API: ${err.message}` });
      }
    }
  );

  app.post(
    '/api/realeye/study-data',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      if (!researchApprovalRef) {
        res.status(403).json({ error: 'Research collection is disabled pending institutional approval.' });
        return;
      }
      const apiToken = req.body?.apiToken || process.env.REALEYE_API_TOKEN;
      const studyId = req.body?.studyId || process.env.REALEYE_STUDY_ID;

      if (!apiToken || !studyId) {
        res.status(400).json({ error: 'Both RealEye API token and Study ID are required.' });
        return;
      }

      try {
        const safeStudyId = encodeURIComponent(String(studyId));
        const response = await fetch(`https://www.realeye.io/api/v1/studies/${safeStudyId}`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            Accept: 'application/json',
          },
        });

        const text = await response.text();
        let data: any;
        try {
          data = JSON.parse(text);
        } catch {
          data = { raw: text };
        }

        if (!response.ok) {
          res.status(response.status).json({
            error: data?.message || data?.error || `RealEye API returned HTTP ${response.status}`,
            details: data,
          });
          return;
        }
        res.json({ study: data });
      } catch (err: any) {
        res.status(502).json({ error: `Could not reach RealEye.io API: ${err.message}` });
      }
    }
  );

  // ===========================================================================
  // PRIVATE PYTHON FASTAPI ML SERVICE PROXY
  // ===========================================================================

  async function proxyToMlService(
    req: Request,
    res: Response,
    mlPath: string,
    method: 'GET' | 'POST' = 'GET',
    optionsProxy?: { sanitizeHealth?: boolean; participantAssessment?: boolean }
  ): Promise<void> {
    const controller = new AbortController();
    const timeoutMs = publicMlService ? 115_000 : mlPath.includes('degrade-and-evaluate') ? 60_000 : 30_000;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = {
        Accept: 'application/json',
      };
      if (method === 'POST') {
        headers['Content-Type'] = 'application/json';
      }
      if (mlServiceApiKey) {
        headers['X-API-Key'] = mlServiceApiKey;
      }

      let body = req.body ?? {};
      if (optionsProxy?.participantAssessment) {
        body = { ...body, run_inference: false };
      }
      const upstream = await fetch(`${mlServiceUrl}${mlPath}`, {
        method,
        redirect: 'error',
        headers,
        body: method === 'POST' ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (publicMlService && ([429, 502, 503, 504].includes(upstream.status) ||
          !upstream.headers.get('content-type')?.includes('application/json'))) {
        await upstream.body?.cancel();
        res.setHeader('Retry-After', upstream.status === 503 ? '10' : '30');
        res.status(503).json({ available: false, ready_for_inference: false, status: 'unavailable',
          error: 'The ML service is starting, busy, or temporarily unavailable. Try again shortly.' });
        return;
      }

      const text = await upstream.text();
      let payload: any;
      try {
        payload = text ? JSON.parse(text) : {};
      } catch {
        payload = { error: text || `ML service returned HTTP ${upstream.status}` };
      }

      if (optionsProxy?.sanitizeHealth && payload && typeof payload === 'object') {
        // Never expose server filesystem paths to browser clients
        const { artifacts_dir: _omit, ...safeHealth } = payload;
        payload = {
          available: upstream.ok,
          ...safeHealth,
        };
      }

      if (!upstream.ok) {
        res.status(upstream.status).json({
          available: false,
          error: payload?.detail || payload?.error || `ML service returned HTTP ${upstream.status}`,
          ...payload,
        });
        return;
      }

      res.status(upstream.status).json(payload);
    } catch (err: any) {
      const isTimeout = err?.name === 'AbortError';
      if (publicMlService) res.setHeader('Retry-After', '30');
      res.status(503).json({
        available: false,
        ready_for_inference: false,
        status: 'unavailable',
        error: isTimeout
          ? 'Python ML inference service timed out. No simulated prediction was substituted.'
          : 'Python ML inference service is unreachable. No simulated prediction was substituted.',
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  // Minimal health & public scientific protocol constants
  app.get('/api/ml/health', async (req: Request, res: Response) => {
    await proxyToMlService(req, res, '/health', 'GET', { sanitizeHealth: true });
  });

  app.get('/api/ml/protocol-spec', async (req: Request, res: Response) => {
    await proxyToMlService(req, res, '/protocol-spec', 'GET');
  });

  // Protected research ML endpoints
  app.get(
    '/api/ml/models',
    auth.requireRole(['admin', 'researcher']),
    async (req: AuthenticatedRequest, res: Response) => {
      await proxyToMlService(req, res, '/models', 'GET');
    }
  );

  app.get(
    '/api/ml/models/:modelName',
    auth.requireRole(['admin', 'researcher']),
    async (req: AuthenticatedRequest, res: Response) => {
      const safeName = encodeURIComponent(req.params.modelName);
      await proxyToMlService(req, res, `/models/${safeName}`, 'GET');
    }
  );

  app.get(
    '/api/ml/demo-recordings',
    auth.requireRole(['admin', 'researcher']),
    async (req: AuthenticatedRequest, res: Response) => {
      await proxyToMlService(req, res, '/demo-recordings', 'GET');
    }
  );

  app.post(
    '/api/ml/predict',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      await proxyToMlService(req, res, '/predict', 'POST');
    }
  );

  app.post(
    '/api/ml/explain',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      await proxyToMlService(req, res, '/explain', 'POST');
    }
  );

  app.post(
    '/api/ml/predict-and-explain',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      await proxyToMlService(req, res, '/predict-and-explain', 'POST');
    }
  );

  app.post(
    '/api/ml/degrade-and-evaluate',
    auth.requireRole(['admin', 'researcher']),
    auth.verifyCsrf,
    async (req: AuthenticatedRequest, res: Response) => {
      await proxyToMlService(req, res, '/degrade-and-evaluate', 'POST');
    }
  );

  /**
   * Feature extraction & compatibility evaluation:
   * - Authenticated researcher/admin: requires CSRF verification.
   * - Guest participant assessment: allowed ONLY when guest_mode === true, strictly
   *   non-persistent (zero DB rows, zero server log of guest recording), and still
   *   enforces full scientific webcam compatibility gating.
   */
  app.post('/api/ml/extract-features', async (req: AuthenticatedRequest, res: Response) => {
    if (req.authUser && req.authSession && req.body?.guest_mode !== true) {
      let csrfPassed = false;
      auth.verifyCsrf(req, res, () => {
        csrfPassed = true;
      });
      if (!csrfPassed) return;
      if (req.authUser.role === 'participant') {
        if (!['live_webcam', 'cursor_demo'].includes(req.body?.acquisition_source)) {
          res.status(400).json({ error: 'Use webcam or cursor input for a Participant assessment.' });
          return;
        }
      }
      await proxyToMlService(req, res, '/extract-features', 'POST', {
        participantAssessment: req.authUser.role === 'participant',
      });
      return;
    }

    if (req.body?.guest_mode === true) {
      // Guest ephemeral extraction: force same-origin check if Origin present
      const originHeader = req.headers.origin;
      if (originHeader) {
        const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
        try {
          const parsedOrigin = new URL(originHeader);
          if (host && parsedOrigin.host !== host) {
            res.status(403).json({ error: 'Cross-origin guest extraction rejected.' });
            return;
          }
        } catch {
          res.status(403).json({ error: 'Invalid Origin header.' });
          return;
        }
      }
      // Strip guest_mode flag before forwarding; never log or persist guest recordings
      const { guest_mode: _omit, ...forwardBody } = req.body || {};
      req.body = forwardBody;
      await proxyToMlService(req, res, '/extract-features', 'POST', { participantAssessment: true });
      return;
    }

    res.status(401).json({
      error: 'Authentication required for feature extraction unless explicitly running an ephemeral guest assessment.',
    });
  });

  // ===========================================================================
  // FRONTEND SERVING (Vite dev middleware in dev, dist/ static in production)
  // ===========================================================================
  let viteClose: (() => Promise<void>) | null = null;
  if (options.mountFrontend !== false) {
    if (nodeEnv !== 'production') {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      viteClose = () => vite.close();
    } else {
      const distPath = path.join(__dirname, 'dist');
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  return {
    app,
    db,
    repo,
    async close() {
      if (viteClose) await viteClose();
      await db.close();
    },
  };
}

// Start HTTP server only when executed directly as entrypoint
const isDirectEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntrypoint) {
  loadEnv({ path: path.join(__dirname, '.env'), quiet: true });
  const PORT = Number(process.env.PORT || 3000);
  const host = process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1';
  createServerApp()
    .then(({ app }) => {
      app.listen(PORT, host, () => {
        console.log(`Turtle-Watch Studio server listening on http://${host}:${PORT}`);
      });
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
