import { expect, test } from 'vitest';
import { inspectToken, classify, networkRecord, safeStatus } from '../src/mapkit-diagnostics/model';
import { relayResponseInfo } from '../src/maps/relay';

const token = (payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'ES256', kid: 'PRIVATE-KEY-ID' }) =>
  [header, payload].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.') + '.PRIVATE-SIGNATURE';
const origin = 'https://fddm.solar42.cc';

test('token metadata distinguishes a hostname claim without pretending to verify the signature', async () => {
  const raw = token({ iss: 'PRIVATE-TEAM', scope: 'mapkit_js', origin: 'fddm.solar42.cc' });
  const result = await inspectToken(raw, origin);
  expect(result).toMatchObject({ parseable: true, algorithm: 'ES256', issuerPresent: true, keyPresent: true,
    scope: 'mapkit_js', originMatch: 'hostname', signatureVerified: false, expiresAt: null });
  expect(result.fingerprint).toMatch(/^[a-f0-9]{12}$/);
  for (const secret of [raw, 'PRIVATE-TEAM', 'PRIVATE-KEY-ID', 'PRIVATE-SIGNATURE']) expect(JSON.stringify(result)).not.toContain(secret);
});
test('invalid, expired, future and incompatible tokens are distinguished', async () => {
  expect(await inspectToken('not-a-jwt', origin)).toMatchObject({ parseable: false });
  expect(await inspectToken(token({ exp: 1 }), origin)).toMatchObject({ time: 'expired' });
  expect(await inspectToken(token({ iat: 9999999999 }), origin)).toMatchObject({ time: 'future' });
  expect(await inspectToken(token({ scope: 'other', origin: 'https://other.example' }), origin))
    .toMatchObject({ scope: 'other', originMatch: 'mismatch' });
  expect(await inspectToken(token({ origin }), origin)).toMatchObject({ originMatch: 'exact' });
  expect(await inspectToken(token({}), origin)).toMatchObject({ originMatch: 'unrestricted' });
});
test('network records remove URLs, query parameters and arbitrary error messages', () => {
  const record = networkRecord('https://cdn.apple-mapkit.com/ma/bootstrap?token=SECRET', 401, 150.4);
  expect(record).toEqual({ host: 'cdn.apple-mapkit.com', kind: 'bootstrap', status: 401, ms: 150 });
  expect(networkRecord('https://example.com/private', 200, 1)).toBeNull();
  expect(safeStatus('Unauthorized')).toBe('Unauthorized');
  expect(safeStatus('error token=SECRET')).toBe('Other');
});
test('map construction or initialization alone never claims that a real base map rendered', () => {
  expect(classify({ sdk: true, initialized: true, mapCreated: true, visual: 'pending', requests: [], csp: false })).toBe('visual-pending');
  expect(classify({ sdk: true, initialized: true, mapCreated: true, visual: 'visible', requests: [], csp: false })).toBe('visible');
  expect(classify({ sdk: true, initialized: true, mapCreated: true, visual: 'blank', requests: [], csp: false })).toBe('blank');
});
test('HTTP authentication failure wins over an initialized event or manual visual confirmation', () => {
  expect(classify({ sdk: true, initialized: true, mapCreated: true, visual: 'visible', requests: [networkRecord('https://cdn.apple-mapkit.com/ma/bootstrap', 401, 1)!], csp: false })).toBe('unauthorized');
  expect(classify({ sdk: false, initialized: false, mapCreated: false, visual: 'pending', requests: [], csp: true })).toBe('csp');
});

test('relay metadata is sanitized and local relay failure is not reported as Apple rejection', () => {
  const info = relayResponseInfo(name => ({ 'X-NextTime-Relay-Error': 'raw-secret', 'X-NextTime-Relay-Colo': 'SECRET', 'X-NextTime-Upstream-Status': 'bad' })[name] ?? null);
  expect(info).toEqual({ status: 0, relayError: 'unknown', relayColo: undefined });
  expect(classify({ sdk: true, initialized: false, mapCreated: false, visual: 'pending', csp: false,
    requests: [{ host: 'cdn.apple-mapkit.com', kind: 'bootstrap', ms: 10, status: 0, route: 'cf-relay', relayStatus: 403, relayError: 'origin_rejected' }] })).toBe('relay-error');
});
