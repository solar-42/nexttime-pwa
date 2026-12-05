import { afterEach, expect, test, vi } from 'vitest';
import { CloudProbeClient } from '../src/cloud/client';

afterEach(() => vi.unstubAllGlobals());
test('prepares the Apple redirect without starting the SDK object-message listener', async () => {
  const container = {
    fetchCurrentUserIdentity: async () => { throw { serverErrorCode: 'AUTHENTICATION_REQUIRED', redirectURL: 'https://idmsa.apple.com/IDMSWebAuth/auth?oauth_token=test' }; },
    setUpAuth: async () => { throw Error('UNKNOWN_ERROR'); },
    whenUserSignsIn: () => new Promise(() => {}),
    whenUserSignsOut: () => new Promise(() => {}),
  };
  vi.stubGlobal('window', { CloudKit: { configure() {}, getDefaultContainer: () => container } });
  const client = new CloudProbeClient(() => {}, () => {});
  await expect(client.connect()).resolves.toBe(true);
});

function authHarness(verify: () => Promise<{ userRecordName: string }>) {
  const identity = vi.fn(); const phase = vi.fn(); const signOut = vi.fn();
  const candidate = { fetchCurrentUserIdentity: verify, signOut };
  const anonymous = { fetchCurrentUserIdentity: async () => { throw { serverErrorCode: 'AUTHENTICATION_REQUIRED', redirectURL: 'https://idmsa.apple.com/IDMSWebAuth/auth?oauth_token=test' }; }, signOut() {} };
  let current = anonymous;
  const configure = vi.fn((config) => { current = config.containers[0].apiTokenAuth.ckWebAuthToken ? candidate : anonymous; });
  const popup = { closed: false, close() {} };
  const host = Object.assign(new EventTarget(), {
    CloudKit: { configure, getDefaultContainer: () => current }, open: () => popup,
  });
  vi.stubGlobal('window', host);
  const send = () => {
    const event = new Event('message');
    Object.assign(event, { source: popup, origin: 'https://cdn.apple-cloudkit.com', data: { ckSession: 'synthetic-only' } });
    host.dispatchEvent(event);
  };
  return { client: new CloudProbeClient(identity, phase), identity, phase, configure, signOut, send };
}
test('a popup result is not treated as signed in until Apple verifies the identity', async () => {
  let resolve!: (value: { userRecordName: string }) => void;
  const h = authHarness(() => new Promise(r => resolve = r));
  await h.client.connect(); const pending = h.client.signIn(); h.send(); await Promise.resolve();
  expect(h.identity).not.toHaveBeenCalledWith(true);
  resolve({ userRecordName: 'synthetic-user' }); await pending;
  expect(h.identity).toHaveBeenLastCalledWith(true);
  expect(h.configure.mock.calls.at(-1)![0].containers[0].apiTokenAuth).toMatchObject({ persist: false, ckWebAuthToken: 'synthetic-only' });
  h.client.signOut(); expect(h.signOut).toHaveBeenCalledOnce();
  await expect(h.client.read()).rejects.toThrow('AUTHENTICATION_REQUIRED');
});
test('keeps one explicit client ID from login preparation through callback verification', async () => {
  const h = authHarness(async () => ({ userRecordName: 'synthetic-user' }));
  await h.client.connect(); const pending = h.client.signIn(); h.send(); await pending;
  const configs = h.configure.mock.calls.map(call => call[0].containers[0]);
  expect(configs[0].clientID).toEqual(expect.any(String));
  expect(configs[0].clientID.length).toBeGreaterThan(0);
  expect(configs[1].clientID).toBe(configs[0].clientID);
});
test('cancel during server verification cannot publish a late signed-in identity', async () => {
  let resolve!: (value: { userRecordName: string }) => void;
  const h = authHarness(() => new Promise(r => resolve = r));
  await h.client.connect();
  const pending = expect(h.client.signIn()).rejects.toThrow('AUTH_CANCELLED');
  h.send(); await Promise.resolve(); h.client.cancelSignIn(); await pending;
  resolve({ userRecordName: 'late-user' }); await Promise.resolve();
  expect(h.identity).not.toHaveBeenCalledWith(true);
  expect(h.signOut).toHaveBeenCalledOnce();
});
