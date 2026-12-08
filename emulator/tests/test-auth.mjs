import assert from 'node:assert/strict';

export async function createTestAuth(base) {
  const email = process.env.TURTLE_TEST_ADMIN_EMAIL || 'hardware-tests@localhost.invalid';
  const password = process.env.TURTLE_TEST_ADMIN_PASSWORD || 'TurtleWatchLocalTestOnly123!';
  const statusResponse = await fetch(`${base}/api/auth/status`);
  assert.equal(statusResponse.status, 200, 'Could not inspect local test server authentication status');
  const status = await statusResponse.json();
  const bootstrap = status.needsBootstrap === true;
  const response = await fetch(`${base}/api/auth/${bootstrap ? 'bootstrap' : 'login'}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bootstrap
      ? { email, displayName: 'Hardware Test Administrator', password }
      : { email, password }),
  });
  const payload = await response.json();
  assert.equal(response.status, bootstrap ? 201 : 200, payload.error || 'Could not authenticate test administrator');
  const cookieHeader = response.headers.getSetCookie?.()[0] || response.headers.get('set-cookie') || '';
  const cookie = cookieHeader.split(';', 1)[0];
  assert(cookie, 'Authentication response did not set a session cookie');
  assert(payload.csrfToken, 'Authentication response did not return a CSRF token');

  return {
    fetch(route, init = {}) {
      const method = (init.method || 'GET').toUpperCase();
      const headers = new Headers(init.headers || {});
      headers.set('Cookie', cookie);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        headers.set('X-CSRF-Token', payload.csrfToken);
        headers.set('X-Requested-With', 'XMLHttpRequest');
      }
      return fetch(`${base}${route}`, { ...init, headers });
    },
  };
}
