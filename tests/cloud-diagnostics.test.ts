import { expect, test, vi } from 'vitest';
import { IdentityDiagnostics } from '../src/cloud/diagnostics';

const config = { container: 'iCloud.example', environment: 'development', apiToken: 'PRIVATE_API', clientID: 'PRIVATE_CLIENT' };
const url = 'https://api.apple-cloudkit.com/database/1/iCloud.example/development/public/users/caller?ckAPIToken=PRIVATE_API&clientId=PRIVATE_CLIENT&ckWebAuthToken=PRIVATE_SESSION';
const uuid = 'ebd27755-aebe-4bbb-a338-e547a631e344';
const flush = () => new Promise(resolve => setTimeout(resolve, 30));
test('captures one failed verification without changing or consuming the original response or leaking secrets', async () => {
  const response = new Response(JSON.stringify({ serverErrorCode: 'AUTHENTICATION_REQUIRED', uuid, reason: 'PRIVATE_REASON', redirectURL: 'PRIVATE_URL' }), { status: 421, headers: { 'x-apple-cloudkit-web-auth-token': 'ROTATED_SECRET' } });
  const native = vi.fn(async () => response); const report = vi.fn();
  const d = new IdentityDiagnostics(config, report, native); d.begin(); d.stage = 'verifying';
  const options = { method: 'GET', credentials: 'same-origin' as const };
  expect(await d.fetch(url, options)).toBe(response);
  expect(native).toHaveBeenCalledExactlyOnceWith(url, options);
  expect((await response.json()).reason).toBe('PRIVATE_REASON'); await flush();
  const rows = report.mock.lastCall![0];
  expect(rows[0]).toMatchObject({ stage: 'verifying', status: 421, sessionSent: true, sessionParameterCount: 1, clientMatches: true, apiTokenMatches: true, replacementSessionVisible: true, replacementDiffers: true, appleRequestID: uuid, errorCode: 'AUTHENTICATION_REQUIRED' });
  expect(JSON.stringify(rows)).not.toMatch(/PRIVATE_|ROTATED_SECRET|https:/);
});
test('ignores unrelated requests and suppresses late results from a previous attempt', async () => {
  let resolve!: (value: Response) => void;
  const report = vi.fn(); const native = vi.fn(() => new Promise<Response>(r => resolve = r));
  const d = new IdentityDiagnostics(config, report, native); d.begin();
  const pending = d.fetch(url); d.begin(); resolve(new Response('{}')); await pending; await flush();
  expect(report.mock.lastCall![0]).toEqual([]);
  const other = d.fetch('https://example.com/users/caller'); resolve(new Response('{}')); await other;
  expect(report.mock.lastCall![0]).toEqual([]);
});
test('keeps the first verification when later requests exceed the report limit', async () => {
  const report = vi.fn(); const native = vi.fn(async () => new Response('{}', { status: 421 }));
  const d = new IdentityDiagnostics(config, report, native); d.begin(); d.stage = 'verifying';
  for (let i = 0; i < 20; i++) await d.fetch(url);
  await flush(); const rows = report.mock.lastCall![0];
  expect(rows).toHaveLength(12); expect(rows[0].request).toBe(1); expect(native).toHaveBeenCalledTimes(20);
});
test('does not export arbitrary error strings or malformed request IDs', async () => {
  const report = vi.fn(); const d = new IdentityDiagnostics(config, report, async () => new Response(JSON.stringify({ uuid: 'PRIVATE_ID', serverErrorCode: 'PRIVATE_CODE' }), { status: 421 }));
  d.begin(); await d.fetch(url); await flush();
  expect(JSON.stringify(report.mock.lastCall![0])).not.toContain('PRIVATE');
});
test('reports network failure without changing the thrown error', async () => {
  const error = Error('PRIVATE_URL'); const report = vi.fn();
  const d = new IdentityDiagnostics(config, report, async () => { throw error; }); d.begin();
  await expect(d.fetch(url)).rejects.toBe(error);
  expect(report.mock.lastCall![0][0]).toMatchObject({ errorCode: 'NETWORK_ERROR', status: null });
  expect(JSON.stringify(report.mock.lastCall![0])).not.toContain('PRIVATE');
});
test('a broken diagnostic subscriber cannot break authentication transport', async () => {
  const response = new Response('{}');
  const d = new IdentityDiagnostics(config, () => { throw Error('UI failed'); }, async () => response);
  d.begin(); expect(await d.fetch(url)).toBe(response); await flush();
});
