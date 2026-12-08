import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { config, parse } from 'dotenv';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { createServerApp } from '../server';
import { createDatabase, postgresPoolConfig } from '../server/db';
import { provisionConfiguredUsers } from '../server/auth';
import { TurtleWatchRepository } from '../server/repository';

async function verify() {
  config({ quiet: true });
  const databaseUrl = process.env.DATABASE_URL;
  assert.ok(databaseUrl, 'DATABASE_URL is required');
  const pooler = new URL(databaseUrl);
  assert.ok(pooler.hostname.endsWith('.pooler.supabase.com') && pooler.port === '5432',
    'Use the Supabase Session Pooler for this smoke test');

  const temporaryDatabase = `tw_smoke_${randomBytes(10).toString('hex')}`;
  const testUrl = new URL(pooler);
  testUrl.pathname = `/${temporaryDatabase}`;
  const migrationUrl = new URL(parse(readFileSync('.env.migrations')).DATABASE_URL);
  assert.equal(migrationUrl.hostname, pooler.hostname);
  assert.notEqual(migrationUrl.username, pooler.username);
  const testMigrationUrl = new URL(migrationUrl);
  testMigrationUrl.pathname = testUrl.pathname;
  const adminCredentials = {
    email: 'smoke-admin@example.test', password: randomBytes(24).toString('hex'),
  };
  delete process.env.INITIAL_ADMIN_EMAIL;
  delete process.env.INITIAL_ADMIN_PASSWORD;
  process.env.DATABASE_DRIVER = 'pg';
  const options = {
    databaseUrl: testUrl.href, databaseSchema: 'turtle_watch', nodeEnv: 'development',
    mountFrontend: false, researchApprovalRef: 'SYNTHETIC-SMOKE-ONLY',
    sessionSecret: randomBytes(32).toString('hex'),
  };
  const admin = { cookie: '', csrf: '' };
  const researcher = { cookie: '', csrf: '' };
  const participant = { cookie: '', csrf: '' };
  const control = new Pool({ ...postgresPoolConfig(migrationUrl.href, 'development'), max: 1 });
  let created = false;
  let bundle: Awaited<ReturnType<typeof createServerApp>> | undefined;
  let server: Server | undefined;
  let origin = '';

  async function start() {
    bundle = await createServerApp(options);
    const app = bundle.app;
    server = await new Promise<Server>((resolve, reject) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
      listener.once('error', reject);
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async function stop() {
    const listener = server;
    if (listener) await new Promise<void>((resolve) => listener.close(() => resolve()));
    server = undefined;
    await bundle?.close();
    bundle = undefined;
  }

  async function request(
    expected: number, route: string, method = 'GET', body?: object, account?: typeof admin,
  ) {
    const response = await fetch(origin + route, {
      method, headers: {
        'Content-Type': 'application/json',
        ...(account?.cookie ? { Cookie: account.cookie, 'X-CSRF-Token': account.csrf } : {}),
      },
      body: body && JSON.stringify(body),
    });
    assert.equal(response.status, expected, `${method} ${route}`);
    const cookie = response.headers.get('set-cookie');
    const payload = response.status === 204 ? null : await response.json();
    if (account && cookie) {
      account.cookie = cookie.split(';')[0];
      account.csrf = payload?.csrfToken ?? '';
    }
    return payload;
  }

  try {
    await control.query(`CREATE DATABASE "${temporaryDatabase}"`);
    created = true;
    const migration = await createDatabase({ databaseUrl: testMigrationUrl.href, driver: 'pg', schema: 'turtle_watch', migrate: true });
    await migration.close();
    await start();
    assert.equal((await bundle!.db.healthCheck()).appliedMigrations.length, 5);
    const access = await bundle!.db.query(`SELECT current_user AS role,
      has_schema_privilege(current_schema(), 'CREATE') AS can_create,
      has_table_privilege('schema_migrations', 'INSERT') AS can_migrate,
      has_table_privilege('audit_events', 'UPDATE,DELETE') AS can_rewrite_audit`);
    assert.deepEqual(access.rows[0], {
      role: 'turtle_watch_runtime', can_create: false, can_migrate: false, can_rewrite_audit: false,
    });
    assert.equal((await request(200, '/api/auth/status')).needsBootstrap, false);
    await request(403, '/api/auth/bootstrap', 'POST', { ...adminCredentials, displayName: 'Smoke Admin' });
    await stop();

    process.env.INITIAL_ADMIN_EMAIL = adminCredentials.email;
    process.env.INITIAL_ADMIN_PASSWORD = adminCredentials.password;
    const owner = await createDatabase({ databaseUrl: testMigrationUrl.href, driver: 'pg', schema: 'turtle_watch' });
    try {
      await provisionConfiguredUsers(new TurtleWatchRepository(owner));
    } finally {
      await owner.close();
    }
    await start();
    await request(200, '/api/auth/login', 'POST', { ...adminCredentials, role: 'admin' }, admin);
    const clinicianCredentials = { email: 'smoke-clinician@example.test', password: randomBytes(24).toString('hex') };
    await request(201, '/api/admin/users', 'POST', {
      ...clinicianCredentials, displayName: 'Smoke Clinician', role: 'researcher',
    }, admin);
    await request(200, '/api/auth/login', 'POST', { ...clinicianCredentials, role: 'researcher' }, researcher);
    await request(403, '/api/admin/users', 'GET', undefined, researcher);

    const participantCredentials = { email: 'smoke-participant@example.test', password: randomBytes(24).toString('hex') };
    const signup = await request(201, '/api/auth/register', 'POST', {
      ...participantCredentials, passwordConfirmation: participantCredentials.password,
      privacyNoticeAcknowledged: true,
    }, participant);
    const participantId = signup.user.participantId;
    assert.equal(signup.user.role, 'participant');
    const assessment = {
      id: 'SES-SYNTHETIC-SMOKE', participantId, participantAge: 12, participantGender: 'M',
      status: 'COMPLETED', taskProtocol: 'balladeer-battery', consentAcknowledged: true,
      sqi: { score: 0.9, rLoss: 0.1, cValid: 1, sStability: 1, rating: 'EXCELLENT' },
    };
    await request(403, '/api/sessions', 'POST', assessment, participant);
    await request(204, '/api/admin/research-consent', 'POST', {
      participantId, consentKind: 'guardian', receiptRef: 'SYNTHETIC-CONSENT',
    }, admin);
    await request(401, '/api/sessions', 'POST', { ...assessment, isGuestMode: true });
    await request(400, '/api/sessions', 'POST', { ...assessment, isGuestMode: true }, participant);
    await request(403, '/api/sessions', 'POST', { ...assessment, participantId: 'TW-OTHER' }, participant);
    await request(201, '/api/sessions', 'POST', assessment, participant);
    await request(403, `/api/sessions/${assessment.id}`, 'GET', undefined, participant);
    await request(403, '/api/export/csv', 'GET', undefined, participant);
    const sessions = await request(200, '/api/sessions', 'GET', undefined, researcher);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, assessment.id);
    const retiredAdminSession = { ...admin };
    await request(200, '/api/auth/logout', 'POST', undefined, admin);
    await request(401, '/api/admin/users', 'GET', undefined, retiredAdminSession);

    delete process.env.INITIAL_ADMIN_EMAIL;
    delete process.env.INITIAL_ADMIN_PASSWORD;
    await stop();
    await start();
    const login = await request(200, '/api/auth/login', 'POST', { ...participantCredentials, role: 'participant' }, participant);
    assert.equal(login.user.participantId, participantId);
    await request(200, '/api/auth/login', 'POST', { ...adminCredentials, role: 'admin' }, admin);
    const saved = await request(200, `/api/sessions/${assessment.id}`, 'GET', undefined, admin);
    assert.equal(saved.participantId, participantId);
    assert.equal(saved.sqi.score, 0.9);
    const audit = await request(200, '/api/audit', 'GET', undefined, admin);
    assert.ok(audit.events.some((event: { action: string }) => event.action === 'SESSION_SAVED'));
    console.log('PASS: Supabase synthetic bootstrap, authentication, consent, RBAC, guest non-persistence, audit and restart persistence');
  } finally {
    try {
      await stop();
      if (created) {
        // Drop only this test's randomly named database, after closing its pool.
        await control.query(`DROP DATABASE "${temporaryDatabase}" WITH (FORCE)`);
      }
    } finally {
      await control.end();
    }
  }
}

verify().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Supabase smoke test failed.');
  process.exitCode = 1;
});
