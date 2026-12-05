import { afterEach, expect, test, vi } from 'vitest';
import { CloudProbeClient } from '../src/cloud/client';

afterEach(() => vi.unstubAllGlobals());

const loginRequired = { serverErrorCode: 'AUTHENTICATION_REQUIRED', redirectURL: 'https://idmsa.apple.com/IDMSWebAuth/auth?synthetic=1' };
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function harness() {
  const identity = vi.fn(); const phase = vi.fn();
  const database = {
    fetchRecords: vi.fn(async () => ({ errors: [{ serverErrorCode: 'NOT_FOUND' }] })),
    saveRecordZones: vi.fn(async () => ({})),
    saveRecords: vi.fn(async () => ({})),
  };
  const container = {
    fetchCurrentUserIdentity: vi.fn(async () => ({ userRecordName: 'synthetic-user' })),
    signOut: vi.fn(), privateCloudDatabase: database,
  };
  const configure = vi.fn();
  vi.stubGlobal('window', { CloudKit: { configure, getDefaultContainer: () => container } });
  return { client: new CloudProbeClient(identity, phase), identity, phase, container, database, configure };
}

test('signing out while the SDK is loading prevents a connection from being started', async () => {
  const h = harness();
  const result = h.client.connect();
  h.client.signOut();
  const identityCount = h.identity.mock.calls.length;
  await expect(result).rejects.toThrow('ACCOUNT_CHANGED');
  expect(h.configure).not.toHaveBeenCalled();
  expect(h.identity).toHaveBeenCalledTimes(identityCount);
});

test.each(['identity', 'redirect', 'network'] as const)('a late %s response cannot revive a signed-out connection', async outcome => {
  const h = harness(); const pending = deferred<{ userRecordName: string }>();
  h.container.fetchCurrentUserIdentity.mockImplementationOnce(() => pending.promise);
  const result = h.client.connect(); await Promise.resolve();
  h.client.signOut();
  const identityCount = h.identity.mock.calls.length; const phaseCount = h.phase.mock.calls.length;
  if (outcome === 'identity') pending.resolve({ userRecordName: 'late-user' });
  else pending.reject(outcome === 'redirect' ? loginRequired : Error('NETWORK_ERROR'));
  await expect(result).rejects.toThrow('ACCOUNT_CHANGED');
  expect(h.identity).toHaveBeenCalledTimes(identityCount);
  expect(h.phase).toHaveBeenCalledTimes(phaseCount);
  await expect(h.client.signIn()).rejects.toThrow('AUTH_PREPARE_REQUIRED');
});

test('an older connection failure cannot disconnect a newer successful connection', async () => {
  const h = harness(); const older = deferred<{ userRecordName: string }>();
  h.container.fetchCurrentUserIdentity.mockImplementationOnce(() => older.promise);
  const result = h.client.connect(); await Promise.resolve();
  await h.client.connect();
  older.reject(loginRequired);
  await expect(result).rejects.toThrow('ACCOUNT_CHANGED');
  expect(h.identity).toHaveBeenLastCalledWith(true);
  expect(h.phase).toHaveBeenLastCalledWith('connected');
});

test.each(['AUTHENTICATION_REQUIRED', 'AUTHENTICATION_FAILED'])('an expired session (%s) disconnects and can prepare a fresh login', async serverErrorCode => {
  const h = harness(); await h.client.connect();
  h.container.fetchCurrentUserIdentity.mockRejectedValueOnce({ serverErrorCode });
  await expect(h.client.read()).rejects.toMatchObject({ serverErrorCode });
  expect(h.identity).toHaveBeenLastCalledWith(false);
  expect(h.phase).toHaveBeenLastCalledWith('idle');
  expect(h.database.fetchRecords).not.toHaveBeenCalled();
  await expect(h.client.read()).rejects.toThrow('AUTHENTICATION_REQUIRED');
  h.container.fetchCurrentUserIdentity.mockRejectedValueOnce(loginRequired);
  await expect(h.client.connect()).resolves.toBe(true);
  expect(h.phase).toHaveBeenLastCalledWith('ready');
});

test.each(['read', 'zone', 'save'] as const)('authentication expiry during %s also disconnects', async stage => {
  const h = harness(); await h.client.connect();
  const error = { serverErrorCode: 'AUTHENTICATION_REQUIRED' };
  if (stage === 'read') h.database.fetchRecords.mockRejectedValueOnce(error);
  if (stage === 'zone') h.database.saveRecordZones.mockResolvedValueOnce({ hasErrors: true, errors: [error] });
  if (stage === 'save') h.database.saveRecords.mockRejectedValueOnce(error);
  const result = stage === 'read' ? h.client.read() : h.client.save({ title: 'synthetic', body: '', isDeleted: false });
  await expect(result).rejects.toMatchObject(error);
  expect(h.identity).toHaveBeenLastCalledWith(false);
  await expect(h.client.read()).rejects.toThrow('AUTHENTICATION_REQUIRED');
});

test('a network error retains the confirmed session so reading can be retried', async () => {
  const h = harness(); await h.client.connect();
  h.container.fetchCurrentUserIdentity.mockRejectedValueOnce(Error('NETWORK_ERROR'));
  await expect(h.client.read()).rejects.toThrow('NETWORK_ERROR');
  expect(h.identity).toHaveBeenLastCalledWith(true);
  await expect(h.client.read()).resolves.toBeNull();
});

test('a late authentication failure from an old session cannot sign out the new session', async () => {
  const h = harness(); await h.client.connect();
  const pending = deferred<{ userRecordName: string }>();
  h.container.fetchCurrentUserIdentity.mockImplementationOnce(() => pending.promise);
  const result = h.client.read();
  h.client.signOut(); await h.client.connect();
  pending.reject(loginRequired);
  await expect(result).rejects.toThrow('ACCOUNT_CHANGED');
  expect(h.identity).toHaveBeenLastCalledWith(true);
  await expect(h.client.read()).resolves.toBeNull();
});

test('an account change requires reconnection before any existing draft can be saved', async () => {
  const h = harness(); await h.client.connect();
  h.container.fetchCurrentUserIdentity.mockResolvedValue({ userRecordName: 'another-user' });
  await expect(h.client.read()).rejects.toThrow('ACCOUNT_CHANGED');
  expect(h.identity).toHaveBeenLastCalledWith(false);
  await expect(h.client.save({ title: 'old account draft', body: '', isDeleted: false })).rejects.toThrow('AUTHENTICATION_REQUIRED');
  expect(h.database.saveRecords).not.toHaveBeenCalled();
});
