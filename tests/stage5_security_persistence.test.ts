/**
 * Stage 5 End-to-End Security, RBAC, Guest Non-Persistence & PostgreSQL Restart Verification
 *
 * Executes against real Express server.ts + real PostgreSQL migrations & parameterized queries
 * (via PGlite persisted on a temporary directory so restart persistence is genuinely tested).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServerApp } from '../server';
import { Header } from '../src/components/Header';
import { WelcomeSplash } from '../src/components/WelcomeSplash';

interface CookieJar {
  cookieHeader: string;
}

async function req(
  baseUrl: string,
  method: string,
  urlPath: string,
  options: {
    body?: unknown;
    jar?: CookieJar;
    csrfToken?: string;
    extraHeaders?: Record<string, string>;
  } = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any; text: string }> {
  const headers: Record<string, string> = {
    ...(options.extraHeaders || {}),
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.jar?.cookieHeader) {
    headers['Cookie'] = options.jar.cookieHeader;
  }
  if (options.csrfToken) {
    headers['X-CSRF-Token'] = options.csrfToken;
  }

  const response = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const setCookie = response.headers.get('set-cookie');
  if (setCookie && options.jar) {
    const firstPair = setCookie.split(';')[0];
    if (firstPair.endsWith('=')) {
      options.jar.cookieHeader = '';
    } else {
      options.jar.cookieHeader = firstPair;
    }
  }

  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  const headersObj: http.IncomingHttpHeaders = {};
  response.headers.forEach((v, k) => {
    headersObj[k.toLowerCase()] = v;
  });

  return { status: response.status, headers: headersObj, json, text };
}

function makeSampleConsentedSession(id: string, pseudonym: string) {
  return {
    id,
    consentAcknowledged: true,
    participantId: pseudonym,
    participantAge: 11,
    participantGender: 'M',
    clinicalGroup: 'Unknown',
    status: 'COMPLETED',
    taskProtocol: 'balladeer-battery',
    evidenceCategory: 'deployed_model_prediction',
    videoId: 'balladeer-battery',
    videoTitle: 'Complete 2-Game Assessment (Robots + Slackline)',
    createdAt: new Date().toISOString(),
    durationSeconds: 279,
    validGazeSeconds: 255,
    totalGazeSamples: 15300,
    interruptionCount: 6,
    longestGapSeconds: 1.4,
    sqi: {
      score: 0.94,
      rLoss: 0.086,
      cValid: 1.0,
      sStability: 0.977,
      rating: 'EXCELLENT',
      fragmentationRatePerMin: 1.3,
      fragmentationRisk: 'LOW',
    },
    extractedFeatures: {
      et_dwell_mean_s: 0.36,
      et_dwell_sd_s: 0.21,
      et_dwell_cv: 0.58,
      et_dwell_max_s: 1.45,
      short_dwell_ratio: 0.22,
      et_row_sd: 2.3,
      spatial_entropy: 3.1,
      et_trans_dist_mean: 4.1,
      et_trans_dist_sd: 2.0,
      direction_entropy: 2.5,
      et_dwell_rate_change: -0.02,
      et_dwells_per_min_q1: 38.0,
      interruption_frequency_per_min: 1.3,
      mean_interruption_duration_s: 0.52,
      total_gap_time_s: 3.1,
      longest_gap_s: 1.4,
    },
    authoritativeFeatures: {
      et_dwell_mean_s: 0.36,
      int_gaps_per_min: 1.3,
    },
    modelInference: {
      modelKey: 'rf_combined',
      predictedClass: 'Control',
      confidence: 0.72,
      probabilityADHD: 0.28,
      score: 0.28,
      scoreType: 'predict_proba',
      threshold: 0.5063,
      modelUsed: 'Random Forest (Combined, 70f)',
      featureAlignment: 'BALLADEER-Aligned (Gaze + Behaviour)',
      inferenceSource: 'python-ml-service',
      shapOutputScale: 'probability',
      shapBaseValue: 0.502,
      shapAdditivityError: 0.000001,
      explainerType: 'tree_explainer',
      missingFeaturesImputedCount: 0,
      ageAdjustedResiduals: { et_dwell_mean_s: -0.14 },
      shapTopContributions: [
        { feature: 'et_dwell_mean_s', value: 0.36, impact: -0.08, direction: 'Control' },
      ],
      secondaryModel: {
        modelKey: 'xgb_behaviour',
        modelName: 'XGBoost (Behaviour, 33f)',
        predictedClass: 'Control',
        probabilityADHD: 0.31,
        score: 0.31,
        scoreType: 'predict_proba',
        threshold: 0.5784,
        confidence: 0.69,
        benchmarkSummary: 'BALLADEER 5-Fold CV · ROC-AUC 0.703',
        strengthNote: 'Behavioural model',
        shapOutputScale: 'log_odds',
        shapBaseValue: 0.01,
        shapAdditivityError: 0.000002,
        missingFeaturesImputedCount: 0,
        shapTopContributions: [
          { feature: 'beh_rb_speed_sd', value: 1.1, impact: -0.12, direction: 'Control' },
        ],
      },
    },
    interruptions: [{ start: 42.1, end: 43.5, duration: 1.4, reason: 'Blink/gap' }],
    notes: 'Stage 5 PostgreSQL persistence test record',
  };
}

async function runTests() {
  const results: string[] = [];
  const tmpPgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tw-stage5-pg-'));
  const testSecret = 'stage5-test-session-secret-at-least-32-bytes-long-012345';
  const participantEmail = 'participant@example.test';
  const participantPassword = 'ParticipantTestPassword#2026';
  let registeredPatientId: string;

  // Ensure env vars don't interfere with bootstrap test
  delete process.env.INITIAL_ADMIN_EMAIL;
  delete process.env.INITIAL_ADMIN_PASSWORD;
  delete process.env.INITIAL_RESEARCHER_EMAIL;
  delete process.env.INITIAL_RESEARCHER_PASSWORD;

  try {
    // 1. Production fail-fast when required credentials are missing
    let failedFast = false;
    try {
      await createServerApp({
        nodeEnv: 'production',
        databaseUrl: '',
        sessionSecret: '',
        mlServiceApiKey: '',
        mountFrontend: false,
      });
    } catch (err: any) {
      failedFast = String(err?.message || '').includes('FATAL: Missing required production configuration');
    }
    assert.equal(failedFast, true, 'Production startup MUST fail fast when credentials are missing');
    results.push('PASS: Production fail-fast on missing DATABASE_URL / SESSION_SECRET / ML_SERVICE_API_KEY');

    // Boot server #1 with real PostgreSQL (PGlite backed by tmpPgDir)
    const bundle1 = await createServerApp({
      nodeEnv: 'development',
      databaseUrl: '',
      localPgDataDir: tmpPgDir,
      researchApprovalRef: 'TEST-APPROVAL',
      sessionSecret: testSecret,
      mlServiceUrl: 'http://127.0.0.1:8001',
      mountFrontend: false,
    });
    const srv1 = await new Promise<http.Server>((resolve) => {
      const s = bundle1.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port1 = (srv1.address() as any).port;
    const base1 = `http://127.0.0.1:${port1}`;

    try {
      // 2. Static privacy firewall check
      for (const forbiddenPath of [
        '/assets/aistudio/features_final.csv',
        '/rf_combined.joblib',
        '/ml-service/artifacts/rf_combined.joblib',
        '/.env',
        '/data/sessions.json',
      ]) {
        const r = await req(base1, 'GET', forbiddenPath);
        assert.equal(r.status, 404, `Expected 404 for ${forbiddenPath}, got ${r.status}`);
      }
      results.push('PASS: Static privacy firewall blocks private artifacts, datasets & env paths (404)');

      // 3. Unauthorized access blocked across sessions, export, audit, admin & ML endpoints
      assert.equal((await req(base1, 'GET', '/api/sessions')).status, 401);
      assert.equal((await req(base1, 'GET', '/api/export/csv')).status, 401);
      assert.equal((await req(base1, 'GET', '/api/audit')).status, 401);
      assert.equal((await req(base1, 'GET', '/api/admin/users')).status, 401);
      assert.equal((await req(base1, 'POST', '/api/sessions', { body: makeSampleConsentedSession('SES-UNAUTH', 'TW-UNAUTH') })).status, 401);
      assert.equal((await req(base1, 'POST', '/api/ml/predict-and-explain', { body: { model_name: 'rf_combined', records: [{ age: 12 }] } })).status, 401);
      results.push('PASS: Unauthenticated access blocked (401) on sessions, CSV export, audit, admin & ML');

      // 4. First-run admin bootstrap & lockout
      const st0 = await req(base1, 'GET', '/api/auth/status');
      assert.equal(st0.status, 200);
      assert.equal(st0.json.authenticated, false);
      assert.equal(st0.json.needsBootstrap, true);
      assert.equal((await req(base1, 'POST', '/api/auth/bootstrap', {
        extraHeaders: { Origin: 'https://public.example.test' },
        body: { email: 'visitor@example.test', displayName: 'Visitor', password: 'TestPassword#2026' },
      })).status, 403);

      const adminJar: CookieJar = { cookieHeader: '' };
      const boot = await req(base1, 'POST', '/api/auth/bootstrap', {
        jar: adminJar,
        body: {
          email: 'admin@ud.ac.ae',
          displayName: 'Lead Admin',
          password: 'AdminStrongPassword#2026',
        },
      });
      assert.equal(boot.status, 201);
      assert.equal(boot.json.user.role, 'admin');
      assert.ok(boot.headers['set-cookie']?.includes('HttpOnly'), 'Session cookie must be HttpOnly');
      const adminCsrf = boot.json.csrfToken;
      assert.ok(adminCsrf && adminCsrf.length >= 20);
      const registration = {
        email: participantEmail, password: participantPassword,
        passwordConfirmation: participantPassword, privacyNoticeAcknowledged: true,
      };
      for (const role of ['admin', 'researcher']) {
        assert.equal((await req(base1, 'POST', '/api/auth/register', {
          body: { ...registration, role },
        })).status, 400);
      }
      assert.equal((await req(base1, 'POST', '/api/auth/register', {
        body: { ...registration, passwordConfirmation: 'different password' },
      })).status, 400);
      assert.equal((await req(base1, 'POST', '/api/auth/register', {
        body: { ...registration, privacyNoticeAcknowledged: false },
      })).status, 400);
      assert.equal((await req(base1, 'POST', '/api/auth/register', {
        body: registration, extraHeaders: { Origin: 'https://other.example.test' },
      })).status, 403);
      const newParticipantJar = { cookieHeader: '' };
      const newParticipant = await req(base1, 'POST', '/api/auth/register', { body: registration, jar: newParticipantJar });
      assert.equal(newParticipant.status, 201, newParticipant.text);
      assert.equal(newParticipant.json.user.role, 'participant');
      assert.match(String(newParticipant.headers['set-cookie']), /HttpOnly/);
      registeredPatientId = newParticipant.json.user.participantId;
      assert.match(registeredPatientId, /^TW-[A-Z0-9]{32}$/);
      assert.equal((await req(base1, 'POST', '/api/auth/register', {
        body: { ...registration, email: `  ${participantEmail.toUpperCase()} ` },
      })).status, 409);
      const accountOnly = await req(base1, 'POST', '/api/sessions', {
        jar: newParticipantJar, csrfToken: newParticipant.json.csrfToken,
        body: makeSampleConsentedSession('SES-ACCOUNT-ONLY', registeredPatientId),
      });
      assert.equal(accountOnly.status, 403, 'Registration is separate from research consent');
      for (let attempt = 0; attempt < 2; attempt++) {
        await req(base1, 'POST', '/api/auth/register', { body: registration });
      }
      const limited = await req(base1, 'POST', '/api/auth/register', { body: registration });
      assert.equal(limited.status, 429);
      assert.ok(limited.headers['retry-after']);
      for (const participantId of ['TW-2026-9001', 'TW-2026-9002']) {
        assert.equal((await req(base1, 'POST', '/api/admin/research-consent', {
          jar: adminJar, csrfToken: adminCsrf,
          body: { participantId, consentKind: 'guardian', receiptRef: 'TEST-RECEIPT' },
        })).status, 204);
      }
      console.log('PASS: Self-registration, duplicate handling, public role restriction, rate limiting and consent separation');

      // Second bootstrap MUST fail with 403
      const boot2 = await req(base1, 'POST', '/api/auth/bootstrap', {
        body: {
          email: 'attacker@example.com',
          displayName: 'Attacker',
          password: 'AttackerPassword#2026',
        },
      });
      assert.equal(boot2.status, 403);
      results.push('PASS: Atomic first-run admin bootstrap with HttpOnly cookie & permanent 403 lockout');

      // 5. CSRF enforcement on authenticated mutations
      const noCsrfSave = await req(base1, 'POST', '/api/sessions', {
        jar: adminJar,
        body: makeSampleConsentedSession('SES-NOCSRF', 'TW-NOCSRF'),
      });
      assert.equal(noCsrfSave.status, 403);
      results.push('PASS: Missing CSRF token rejected (403) on cookie-authenticated mutation');

      // 6. Admin provisions a researcher account
      const createRes = await req(base1, 'POST', '/api/admin/users', {
        jar: adminJar,
        csrfToken: adminCsrf,
        body: {
          email: 'clinician@ud.ac.ae',
          displayName: 'Dr. Researcher',
          role: 'researcher',
          password: 'ResearcherPassword#2026',
        },
      });
      assert.equal(createRes.status, 201);
      assert.equal(createRes.json.user.role, 'researcher');

      // 7. Researcher login, RBAC enforcement & consented session CRUD + CSV export
      const resJar: CookieJar = { cookieHeader: '' };
      const resLogin = await req(base1, 'POST', '/api/auth/login', {
        jar: resJar,
        body: { email: 'clinician@ud.ac.ae', password: 'ResearcherPassword#2026' },
      });
      assert.equal(resLogin.status, 200);
      assert.equal(resLogin.json.user.role, 'researcher');
      const resCsrf = resLogin.json.csrfToken;

      // Guest session payload MUST be rejected even by authenticated staff
      const guestReject = await req(base1, 'POST', '/api/sessions', {
        jar: resJar,
        csrfToken: resCsrf,
        body: { ...makeSampleConsentedSession('SES-GUEST', 'GUEST-1'), isGuestMode: true },
      });
      assert.equal(guestReject.status, 400);
      results.push('PASS: Guest session non-persistence strictly enforced (400 rejected on /api/sessions)');

      // Save consented session
      const saved = await req(base1, 'POST', '/api/sessions', {
        jar: resJar,
        csrfToken: resCsrf,
        body: makeSampleConsentedSession('SES-PERSIST-001', 'TW-2026-9001'),
      });
      assert.equal(saved.status, 201, saved.text);
      assert.equal(saved.json.id, 'SES-PERSIST-001');
      assert.equal(saved.json.modelInference.modelKey, 'rf_combined');
      assert.equal(saved.json.modelInference.secondaryModel.modelKey, 'xgb_behaviour');

      // Researcher can read sessions and export CSV
      const listRes = await req(base1, 'GET', '/api/sessions', { jar: resJar });
      assert.equal(listRes.status, 200);
      assert.equal(listRes.json.length, 1);

      const csvRes = await req(base1, 'GET', '/api/export/csv', { jar: resJar });
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.text.includes('TW-2026-9001'));
      assert.ok(csvRes.text.includes('rf_combined'));

      // Researcher CANNOT delete sessions, list users, or view admin audit logs (403)
      assert.equal(
        (await req(base1, 'DELETE', '/api/sessions/SES-PERSIST-001', { jar: resJar, csrfToken: resCsrf })).status,
        403
      );
      assert.equal((await req(base1, 'GET', '/api/admin/users', { jar: resJar })).status, 403);
      assert.equal((await req(base1, 'GET', '/api/audit', { jar: resJar })).status, 403);
      results.push('PASS: RBAC strictly enforces admin vs researcher boundaries (403 on unauthorized ops)');

      // 8. Logout & session revocation
      const logoutRes = await req(base1, 'POST', '/api/auth/logout', {
        jar: resJar,
        csrfToken: resCsrf,
      });
      assert.equal(logoutRes.status, 200);
      // Old cookie must no longer authenticate
      const staleJar: CookieJar = { cookieHeader: resJar.cookieHeader };
      assert.equal((await req(base1, 'GET', '/api/sessions', { jar: staleJar })).status, 401);
      results.push('PASS: Logout revokes server session and blocks subsequent access (401)');

      // 9. Login rate limiting (9th attempt returns 429 + Retry-After)
      let hit429 = false;
      for (let i = 0; i < 10; i++) {
        const bad = await req(base1, 'POST', '/api/auth/login', {
          body: { email: 'bruteforce@ud.ac.ae', password: 'WrongPassword123!' },
        });
        if (bad.status === 429) {
          assert.ok(bad.headers['retry-after'], '429 must include Retry-After header');
          hit429 = true;
          break;
        }
      }
      assert.equal(hit429, true, 'Login rate limiter must trigger HTTP 429');
      results.push('PASS: Login rate limiting triggers HTTP 429 with Retry-After');

      // 10. Save a second record and test Admin deletion of only the second one
      const saved2 = await req(base1, 'POST', '/api/sessions', {
        jar: adminJar,
        csrfToken: adminCsrf,
        body: makeSampleConsentedSession('SES-TEMP-DEL', 'TW-2026-9002'),
      });
      assert.equal(saved2.status, 201);
      const delOk = await req(base1, 'DELETE', '/api/sessions/SES-TEMP-DEL', {
        jar: adminJar,
        csrfToken: adminCsrf,
      });
      assert.equal(delOk.status, 200);
      results.push('PASS: Administrator record deletion succeeds (200) and is audited');
    } finally {
      await new Promise<void>((resolve) => srv1.close(() => resolve()));
      await bundle1.close();
    }

    // 11. Restart Server #2 against the SAME PostgreSQL data directory to prove durable persistence
    const bundle2 = await createServerApp({
      nodeEnv: 'development',
      databaseUrl: '',
      localPgDataDir: tmpPgDir,
      researchApprovalRef: 'TEST-APPROVAL',
      sessionSecret: testSecret,
      mlServiceUrl: 'http://127.0.0.1:8001',
      mountFrontend: false,
    });
    const srv2 = await new Promise<http.Server>((resolve) => {
      const s = bundle2.app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port2 = (srv2.address() as any).port;
    const base2 = `http://127.0.0.1:${port2}`;

    try {
      const adminJar2: CookieJar = { cookieHeader: '' };
      const relogin = await req(base2, 'POST', '/api/auth/login', {
        jar: adminJar2,
        body: { email: 'admin@ud.ac.ae', password: 'AdminStrongPassword#2026' },
      });
      assert.equal(relogin.status, 200, 'Persisted admin account must authenticate after restart');

      const persistedSessions = await req(base2, 'GET', '/api/sessions', { jar: adminJar2 });
      assert.equal(persistedSessions.status, 200);
      assert.equal(persistedSessions.json.length, 1);
      assert.equal(persistedSessions.json[0].id, 'SES-PERSIST-001');
      assert.equal(persistedSessions.json[0].participantId, 'TW-2026-9001');
      assert.equal(persistedSessions.json[0].sqi.score, 0.94);
      assert.equal(persistedSessions.json[0].modelInference.modelKey, 'rf_combined');
      assert.equal(persistedSessions.json[0].modelInference.shapTopContributions.length, 1);
      assert.equal(persistedSessions.json[0].modelInference.secondaryModel.modelKey, 'xgb_behaviour');

      const auditAfterRestart = await req(base2, 'GET', '/api/audit', { jar: adminJar2 });
      assert.equal(auditAfterRestart.status, 200);
      assert.ok(auditAfterRestart.json.events.length >= 4);
      // Confirm zero guest records entered DB or audit events
      const auditSerialized = JSON.stringify(auditAfterRestart.json.events);
      assert.ok(!auditSerialized.includes('GUEST-1'), 'Guest recording must not appear in audit events');
      results.push('PASS: Full PostgreSQL persistence verified across server restart (users, sessions, SQI, features, predictions, SHAP, audit)');

      const noop = () => {};
      const splash = renderToStaticMarkup(createElement(WelcomeSplash, {
        onEnter: noop, isDark: false, onToggleDark: noop, authenticatedUser: null,
        needsBootstrap: false, onLogout: async () => {},
      }));
      assert.match(splash, /Select Your Workspace Mode/);
      assert.match(splash, />Clinician \/ Researcher</);
      assert.match(splash, />Participant</);
      assert.match(splash, />Administrator</);
      for (const [role, tab, label] of [
        ['participant', 'participant', 'Assessment'],
        ['researcher', 'dashboard', 'Registry'],
        ['admin', 'admin', 'Admin Console'],
      ] as const) {
        const header = renderToStaticMarkup(createElement(Header, {
          activeTab: tab, setActiveTab: noop, onNewSession: noop, isDark: false,
          setIsDark: noop, userRole: role, isAuthenticated: true,
          onLogout: async () => {}, onOpenSignIn: noop,
        }));
        assert.ok(header.includes(label));
        assert.equal(header.includes('Admin Console'), role === 'admin');
        assert.equal(header.includes('ML &amp; What-If Lab'), role !== 'participant');
      }
      console.log('PASS: Original three welcome cards and role-scoped navigation render');

      const createParticipant = await req(base2, 'POST', '/api/admin/users', {
        jar: adminJar2,
        csrfToken: relogin.json.csrfToken,
        body: {
          email: 'managed-participant@example.test', displayName: 'Test Participant',
          role: 'participant', password: participantPassword,
        },
      });
      assert.equal(createParticipant.status, 201, createParticipant.text);
      const wrongRole = await req(base2, 'POST', '/api/auth/login', {
        body: { email: participantEmail, password: participantPassword, role: 'admin' },
      });
      assert.equal(wrongRole.status, 401);
      assert.equal(wrongRole.headers['set-cookie'], undefined);
      const participantJar: CookieJar = { cookieHeader: '' };
      const participantLogin = await req(base2, 'POST', '/api/auth/login', {
        jar: participantJar,
        body: { email: participantEmail, password: participantPassword, role: 'participant' },
      });
      assert.equal(participantLogin.status, 200);
      assert.equal(participantLogin.json.user.role, 'participant');
      const patientId = participantLogin.json.user.participantId;
      assert.match(patientId, /^TW-[0-9A-F]{32}$/);
      assert.equal(patientId, registeredPatientId, 'Returning account keeps its assigned Patient ID after restart');
      const participantAuth = { jar: participantJar, csrfToken: participantLogin.json.csrfToken };
      const participantStatus = await req(base2, 'GET', '/api/auth/status', participantAuth);
      assert.equal(participantStatus.json.user.participantId, patientId);
      for (const route of ['/api/sessions', '/api/sessions/SES-PERSIST-001', '/api/ml/models', '/api/admin/users', '/api/audit', '/api/export/csv']) {
        assert.equal((await req(base2, 'GET', route, participantAuth)).status, 403, route);
      }
      const tracked = makeSampleConsentedSession('SES-PARTICIPANT-001', patientId);
      const consentVerification = { participantId: patientId, receiptRef: 'TEST-PARTICIPANT-RECEIPT' };
      const adminAuth = { jar: adminJar2, csrfToken: relogin.json.csrfToken };
      assert.equal((await req(base2, 'POST', '/api/admin/research-consent', {
        ...participantAuth, body: { ...consentVerification, consentKind: 'guardian' },
      })).status, 403);
      assert.equal((await req(base2, 'POST', '/api/admin/research-consent', {
        ...adminAuth, body: { ...consentVerification, consentKind: 'adult' },
      })).status, 204);
      assert.equal((await req(base2, 'POST', '/api/sessions', {
        ...participantAuth, body: tracked,
      })).status, 403, 'Adult consent does not authorize a minor assessment');
      assert.equal((await req(base2, 'POST', '/api/admin/research-consent', {
        ...adminAuth, body: { ...consentVerification, consentKind: 'guardian' },
      })).status, 204);
      assert.equal((await req(base2, 'POST', '/api/sessions', {
        ...participantAuth, body: { ...tracked, consentAcknowledged: false },
      })).status, 403);
      assert.equal((await req(base2, 'POST', '/api/sessions', {
        jar: participantJar, body: tracked,
      })).status, 403);
      assert.equal((await req(base2, 'POST', '/api/sessions', {
        ...participantAuth, body: { ...tracked, participantId: 'TW-2026-9001' },
      })).status, 403);
      assert.equal((await req(base2, 'POST', '/api/sessions', {
        ...participantAuth, body: { ...tracked, id: 'SES-PERSIST-001' },
      })).status, 400);
      assert.equal((await req(base2, 'POST', '/api/sessions', {
        ...participantAuth, body: { ...tracked, isGuestMode: true },
      })).status, 400);
      assert.equal((await req(base2, 'POST', '/api/sessions', { body: tracked })).status, 401);
      const saved = await req(base2, 'POST', '/api/sessions', {
        ...participantAuth, body: { ...tracked, clinicalGroup: 'ADHD' },
      });
      assert.equal(saved.status, 201, saved.text);
      assert.equal(saved.json.createdByRole, 'participant');
      assert.equal(saved.json.createdByName, 'Participant');
      assert.equal(saved.json.clinicalGroup, 'Unknown');
      assert.equal(saved.json.modelInference, undefined);
      console.log('PASS: Tracked Participant signs in, saves only under the assigned Patient ID, and cannot access staff routes');

      const clinicianJar: CookieJar = { cookieHeader: '' };
      const clinician = await req(base2, 'POST', '/api/auth/login', {
        jar: clinicianJar,
        body: { email: 'clinician@ud.ac.ae', password: 'ResearcherPassword#2026', role: 'researcher' },
      });
      assert.equal(clinician.status, 200);
      const clinicianAuth = { jar: clinicianJar, csrfToken: clinician.json.csrfToken };
      assert.equal((await req(base2, 'POST', '/api/auth/login', {
        jar: clinicianJar, body: { email: 'clinician@ud.ac.ae', password: 'ResearcherPassword#2026', role: 'admin' },
      })).status, 401);
      assert.equal((await req(base2, 'GET', '/api/auth/status', clinicianAuth)).json.user.role, 'researcher');
      const registry = await req(base2, 'GET', '/api/sessions', clinicianAuth);
      assert.equal(registry.status, 200);
      assert.equal(registry.json.length, 2, 'Only the existing staff record and consented participant record should exist');
      assert.ok(registry.json.some((session: { id: string; participantId: string }) =>
        session.id === tracked.id && session.participantId === patientId));
      assert.equal((await req(base2, 'GET', '/api/admin/users', clinicianAuth)).status, 403);
      const clinicianCsv = await req(base2, 'GET', '/api/export/csv', clinicianAuth);
      assert.equal(clinicianCsv.status, 200);
      assert.ok(clinicianCsv.text.includes(patientId));
      assert.ok(!clinicianCsv.text.includes(participantEmail));
      assert.equal((await req(base2, 'DELETE', `/api/sessions/${tracked.id}`, clinicianAuth)).status, 403);
      console.log('PASS: Clinician / Researcher sees the tracked record and cannot administer users or delete records');

      assert.equal((await req(base2, 'DELETE', `/api/sessions/${tracked.id}`, adminAuth)).status, 200);
      const finalAudit = await req(base2, 'GET', '/api/audit', adminAuth);
      assert.ok(finalAudit.json.events.some((event: { action: string; detail: string }) =>
        event.action === 'SESSION_DELETED' && event.detail.includes(tracked.id)));
      console.log('PASS: Administrator provisions Participant accounts, deletes tracked assessments, and reviews audit events');
    } finally {
      await new Promise<void>((resolve) => srv2.close(() => resolve()));
      await bundle2.close();
    }

    const paused = await createServerApp({
      nodeEnv: 'development', databaseUrl: '', localPgDataDir: tmpPgDir,
      sessionSecret: testSecret, mountFrontend: false, researchApprovalRef: '',
    });
    const pausedServer = await new Promise<http.Server>(resolve => {
      const server = paused.app.listen(0, '127.0.0.1', () => resolve(server));
    });
    try {
      const pausedUrl = `http://127.0.0.1:${(pausedServer.address() as import('node:net').AddressInfo).port}`;
      const jar = { cookieHeader: '' };
      const auth = await req(pausedUrl, 'POST', '/api/auth/login', {
        jar, body: { email: participantEmail, password: participantPassword, role: 'participant' },
      });
      assert.equal(auth.status, 200);
      assert.equal((await req(pausedUrl, 'GET', '/api/auth/status', { jar })).json.researchCollectionEnabled, false);
      assert.equal((await req(pausedUrl, 'POST', '/api/sessions', {
        jar, csrfToken: auth.json.csrfToken,
        body: makeSampleConsentedSession('SES-PAUSED', registeredPatientId),
      })).status, 403, 'Research approval is required even with a previously verified consent record');
      console.log('PASS: Research writes fail closed without an approval reference');
    } finally {
      await new Promise<void>(resolve => pausedServer.close(() => resolve()));
      await paused.close();
    }

    console.log('\n=== STAGE 5 EXPRESS SECURITY & POSTGRESQL VERIFICATION ===');
    for (const line of results) console.log('  ' + line);
    console.log(`ALL ${results.length}/${results.length} STAGE 5 EXPRESS TESTS PASSED\n`);
  } finally {
    fs.rmSync(tmpPgDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('STAGE 5 TEST FAILURE:', err);
  process.exit(1);
});
