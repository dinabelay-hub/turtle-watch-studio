import type { AssessmentSession, AuditLogEntry, UserRole } from '../types';

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  participantId?: string;
  isActive: boolean;
  createdAt: string;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  user: AuthenticatedUser | null;
  csrfToken: string | null;
  expiresAt: string | null;
  needsBootstrap: boolean;
  researchCollectionEnabled: boolean;
  policies: {
    hideParticipantScores: boolean;
  };
}

export class ApiError extends Error {
  public readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

// Held strictly in JS memory (never persisted to localStorage)
let currentCsrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  currentCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return currentCsrfToken;
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers || {});

  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
    if (init.credentials !== 'omit' && currentCsrfToken && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', currentCsrfToken);
    }
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }

  return fetch(input, {
    ...init,
    headers,
    credentials: init.credentials ?? 'include',
  });
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      (data as any)?.error || (data as any)?.detail || `Request failed (HTTP ${res.status})`,
      res.status
    );
  }
  return data as T;
}

export const api = {
  // ---------------------------------------------------------------------------
  // Server-Side Authentication & Bootstrap
  // ---------------------------------------------------------------------------

  async getAuthStatus(): Promise<AuthStatusResponse> {
    const res = await apiFetch('/api/auth/status');
    const data = await parseJsonOrThrow<AuthStatusResponse>(res);
    setCsrfToken(data.csrfToken ?? null);
    return data;
  },

  async bootstrapAdmin(payload: {
    email: string;
    displayName: string;
    password: string;
  }): Promise<{ authenticated: true; user: AuthenticatedUser; csrfToken: string; expiresAt: string }> {
    const res = await apiFetch('/api/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow<{
      authenticated: true;
      user: AuthenticatedUser;
      csrfToken: string;
      expiresAt: string;
    }>(res);
    setCsrfToken(data.csrfToken);
    return data;
  },

  async login(
    email: string,
    password: string,
    role?: UserRole
  ): Promise<{ authenticated: true; user: AuthenticatedUser; csrfToken: string; expiresAt: string }> {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, role }),
    });
    const data = await parseJsonOrThrow<{
      authenticated: true;
      user: AuthenticatedUser;
      csrfToken: string;
      expiresAt: string;
    }>(res);
    setCsrfToken(data.csrfToken);
    return data;
  },

  async registerParticipant(payload: {
    email: string;
    password: string;
    passwordConfirmation: string;
    privacyNoticeAcknowledged: boolean;
  }): Promise<{ user: AuthenticatedUser; csrfToken: string }> {
    const response = await apiFetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const result = await parseJsonOrThrow<{ user: AuthenticatedUser; csrfToken: string }>(response);
    setCsrfToken(result.csrfToken);
    return result;
  },

  async logout(): Promise<void> {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } finally {
      setCsrfToken(null);
    }
  },

  // ---------------------------------------------------------------------------
  // Admin User Management & Governance Policies
  // ---------------------------------------------------------------------------

  async listUsers(): Promise<AuthenticatedUser[]> {
    const res = await apiFetch('/api/admin/users');
    const data = await parseJsonOrThrow<{ users: AuthenticatedUser[] }>(res);
    return data.users;
  },

  async createUser(payload: {
    email: string;
    displayName: string;
    role: UserRole;
    password: string;
  }): Promise<AuthenticatedUser> {
    const res = await apiFetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await parseJsonOrThrow<{ user: AuthenticatedUser }>(res);
    return data.user;
  },

  async setUserActive(userId: string, isActive: boolean): Promise<void> {
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive }),
    });
    await parseJsonOrThrow(res);
  },

  async updatePolicies(policies: { hideParticipantScores: boolean }): Promise<{
    hideParticipantScores: boolean;
  }> {
    const res = await apiFetch('/api/admin/policies', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(policies),
    });
    const data = await parseJsonOrThrow<{ policies: { hideParticipantScores: boolean } }>(res);
    return data.policies;
  },

  // ---------------------------------------------------------------------------
  // PostgreSQL Audit Events
  // ---------------------------------------------------------------------------

  async getAuditEvents(limit = 100): Promise<AuditLogEntry[]> {
    const res = await apiFetch(`/api/audit?limit=${encodeURIComponent(String(limit))}`);
    const data = await parseJsonOrThrow<{ events: AuditLogEntry[] }>(res);
    return data.events;
  },

  async recordAuditEvent(action: string, detail: string): Promise<void> {
    if (!currentCsrfToken) return;
    try {
      await apiFetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, detail }),
      });
    } catch {
      // Non-fatal for UI audit notifications
    }
  },

  // ---------------------------------------------------------------------------
  // Consented Assessment Sessions (PostgreSQL Only — Zero localStorage Fallback)
  // ---------------------------------------------------------------------------

  async getSessions(): Promise<AssessmentSession[]> {
    const res = await apiFetch('/api/sessions');
    return parseJsonOrThrow<AssessmentSession[]>(res);
  },

  async getSession(id: string): Promise<AssessmentSession | null> {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(id)}`);
    if (res.status === 404) return null;
    return parseJsonOrThrow<AssessmentSession>(res);
  },

  async checkResearchConsent(participantId: string, participantAge: number): Promise<void> {
    const response = await apiFetch('/api/research/consent/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId, participantAge }),
    });
    if (!response.ok) await parseJsonOrThrow(response);
  },

  async verifyResearchConsent(participantId: string, consentKind: 'adult' | 'guardian', receiptRef: string): Promise<void> {
    const response = await apiFetch('/api/admin/research-consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ participantId, consentKind, receiptRef }),
    });
    if (!response.ok) await parseJsonOrThrow(response);
  },

  async saveSession(session: AssessmentSession, consentAcknowledged = false): Promise<AssessmentSession> {
    const res = await apiFetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...session, consentAcknowledged }),
    });
    return parseJsonOrThrow<AssessmentSession>(res);
  },

  async updateSessionNotes(id: string, notes: string): Promise<AssessmentSession> {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ notes }),
    });
    return parseJsonOrThrow<AssessmentSession>(res);
  },

  async deleteSession(id: string): Promise<boolean> {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await parseJsonOrThrow(res);
    return true;
  },

  getExportCsvUrl(): string {
    return '/api/export/csv';
  },
};
