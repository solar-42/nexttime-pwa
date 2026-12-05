import { expect, test, vi } from 'vitest';
import { RestIdentityControl } from '../src/cloud/rest-control';
const config = { container: 'iCloud.synthetic', environment: 'development', apiToken: 'synthetic-api', clientID: 'synthetic-client' };
test('uses the documented current endpoint once per step, with exact token encoding and no automatic retry', async () => {
  const native = vi.fn(async () => new Response(JSON.stringify({ serverErrorCode: 'AUTHENTICATION_REQUIRED', redirectURL: 'https://idmsa.apple.com/IDMSWebAuth/auth?synthetic=1' }), { status: 421, headers: { 'x-apple-cloudkit-web-auth-token': 'synthetic-replacement' } }));
  const c = new RestIdentityControl(config, () => {}, native);
  await expect(c.prepare()).resolves.toContain('https://idmsa.apple.com/IDMSWebAuth/auth?');
  await expect(c.verify('synthetic+/=_session')).rejects.toThrow('AUTHENTICATION_REQUIRED');
  expect(native).toHaveBeenCalledTimes(2);
  const first = new URL(native.mock.calls[0]![0] as unknown as string);
  const second = new URL(native.mock.calls[1]![0] as unknown as string);
  expect(first.pathname).toBe('/database/1/iCloud.synthetic/development/public/users/current');
  expect(first.searchParams.has('ckWebAuthToken')).toBe(false);
  expect(second.searchParams.get('ckWebAuthToken')).toBe('synthetic+/=_session');
  expect(second.searchParams.getAll('ckWebAuthToken')).toHaveLength(1);
  expect(second.searchParams.get('clientId')).toBe(first.searchParams.get('clientId'));
});
test('only accepts a server-confirmed nonempty identity, returning no account or session data', async () => {
  const native = vi.fn(async () => new Response(JSON.stringify({ userRecordName: 'private-user-name' }), { headers: { 'x-apple-cloudkit-web-auth-token': 'private-session' } }));
  const c = new RestIdentityControl(config, () => {}, native);
  await expect(c.verify('synthetic')).resolves.toBe(true);
  expect(native).toHaveBeenCalledOnce();
  const bad = new RestIdentityControl(config, () => {}, async () => new Response('{}'));
  await expect(bad.verify('synthetic')).rejects.toThrow('AUTH_INVALID_IDENTITY');
});
test('records the standard endpoint failure without exporting the token or server body', async () => {
  const report = vi.fn();
  const c = new RestIdentityControl(config, report, async () => new Response(JSON.stringify({ serverErrorCode: 'AUTHENTICATION_REQUIRED', reason: 'PRIVATE_REASON', uuid: 'faf67353-9484-4378-b510-5204b9626c21' }), { status: 421 }));
  await expect(c.verify('PRIVATE_SESSION')).rejects.toThrow('AUTHENTICATION_REQUIRED');
  await new Promise(resolve => setTimeout(resolve, 30));
  const rows = report.mock.lastCall![0];
  expect(rows[0]).toMatchObject({ endpoint: 'current', stage: 'verifying', status: 421, sessionSent: true, appleRequestID: 'faf67353-9484-4378-b510-5204b9626c21' });
  expect(JSON.stringify(rows)).not.toContain('PRIVATE');
});
test('rejects unsafe redirects, does not pass server reason text into UI errors, and supports cancellation', async () => {
  const c = new RestIdentityControl(config, () => {}, async () => new Response(JSON.stringify({ serverErrorCode: 'AUTHENTICATION_REQUIRED', redirectURL: 'https://other.invalid/' }), { status: 421 }));
  await expect(c.prepare()).rejects.toThrow('AUTH_REDIRECT_REJECTED');
  const bad = new RestIdentityControl(config, () => {}, async () => new Response(JSON.stringify({ reason: 'private text', serverErrorCode: 'private text' }), { status: 500 }));
  await expect(bad.verify('synthetic')).rejects.toThrow('CLOUD_RESPONSE_ERROR');
  const controller = new AbortController(); controller.abort();
  const aborted = new RestIdentityControl(config, () => {}, async (_input, options) => { options?.signal?.throwIfAborted(); return new Response('{}'); });
  await expect(aborted.verify('synthetic', controller.signal)).rejects.toThrow('AUTH_CANCELLED');
});
