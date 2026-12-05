import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const config = JSON.parse(await readFile('.local/wrangler.online-probe.jsonc', 'utf8'));
const origin = config.vars.APP_ORIGIN;
assert.equal(config.name, 'nexttime-pwa-text-validation');
assert.equal(origin, 'https://fddm.solar42.cc');

const checks = {};
const request = (path, init) => fetch(origin + path, {
  redirect: 'manual', signal: AbortSignal.timeout(15000), ...init,
});
const manifest = JSON.parse(await readFile('dist/manifest.webmanifest', 'utf8'));
const assets = [['root', '/', 'index.html'], ['manifest', '/manifest.webmanifest', 'manifest.webmanifest'],
  ['serviceWorker', '/sw.js', 'sw.js'], ...manifest.icons.map(({ src }) => [src, src, src.slice(1)])];
for (const [name, path, file] of assets) {
  const response = await request(path);
  assert.equal(response.status, 200, name);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), await readFile('dist/' + file), name);
  checks[name] = { http: response.status, matchesLocalBytes: true };
}

const oldOrigin = 'https://nexttime-pwa-text-validation.chbpku.workers.dev';
const foreignOrigin = 'https://example.invalid';
const appleKeys = ['APPLE_CLIENT_ID', 'APPLE_TEAM_ID', 'APPLE_KEY_ID', 'APPLE_PRIVATE_KEY'];
const authMissing = { error: 'auth_not_configured', configured: false };
const textUnavailable = { error: 'configuration_required' };
const rejected = { error: 'origin_rejected' };
for (const [name, path, method, requestOrigin, http, expected] of [
  ['status', '/api/status', 'GET', null, 200, { authConfigured: false, database: true, mediaStorage: false }],
  ['session', '/api/session', 'GET', null, 503, authMissing],
  ['start', '/api/auth/start', 'POST', origin, 503, authMissing],
  ['callback', '/api/auth/callback', 'POST', null, 503, authMissing],
  ['logout', '/api/logout', 'POST', origin, 503, authMissing],
  ['oldOriginStart', '/api/auth/start', 'POST', oldOrigin, 403, rejected],
  ['foreignOriginStart', '/api/auth/start', 'POST', foreignOrigin, 403, rejected],
  ['textRead', '/api/probe/text', 'GET', null, 503, textUnavailable],
  ['textWrite', '/api/probe/text', 'PUT', origin, 503, textUnavailable],
  ['oldOriginText', '/api/probe/text', 'PUT', oldOrigin, 403, rejected],
  ['foreignOriginText', '/api/probe/text', 'PUT', foreignOrigin, 403, rejected],
  ['unknownApi', '/api/nexttime-validation-unknown', 'GET', null, 404, { error: 'not_found' }],
  ['wrongMethod', '/api/status', 'POST', origin, 405, { error: 'method_not_allowed' }],
]) {
  const headers = requestOrigin ? { Origin: requestOrigin } : {};
  const response = await request(path, { method, headers });
  assert.equal(response.status, http, name);
  const body = await response.json();
  if (expected === authMissing) {
    const { missing, ...state } = body;
    assert.deepEqual(state, expected, name);
    assert(Array.isArray(missing) && missing.length > 0 &&
      missing.every(key => appleKeys.includes(key)), name);
  } else {
    assert.deepEqual(body, expected, name);
  }
  assert.equal(response.headers.get('cache-control'), 'no-store', name);
  assert(!response.headers.has('location') && !response.headers.has('set-cookie'), name);
  checks[name] = { http, response: body, noStore: true, noCookiesOrRedirect: true };
}

const report = { checkedAt: new Date().toISOString(), origin, checks };
await writeFile('artifacts/cf-custom-domain-http-2026-11-29.json', JSON.stringify(report, null, 2) + '\n');
console.log(`${Object.keys(checks).length}/${Object.keys(checks).length} checks passed`);
