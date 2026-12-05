import { expect, test } from 'vitest';
import { rememberRedirect, takeRedirect } from '../src/cloud/redirect-control';
import { RestIdentityControl } from '../src/cloud/rest-control';
import type { IdentityReceipt } from '../src/cloud/diagnostics';

const config = { container: 'iCloud.synthetic', environment: 'development', apiToken: 'synthetic-api', clientID: '87654321-4321-4321-8321-123456789abc' };
const build = 'synthetic-build';
const path = '/cloudkit-redirect-callback';
const origin = 'https://example.test';
const callback = `${origin}${path}?ckWebAuthToken=synthetic%2B%2F%3D&ckSession=synthetic%2B%2F%3D`;

function tab() {
  let entry: string | null = null;
  return {
    storage: { getItem: () => entry, setItem: (_key: string, value: string) => { entry = value; }, removeItem: () => { entry = null; } },
    cleaned: [] as string[],
    take(url = callback, buildId = build, now = 2000) {
      return takeRedirect(url, () => this.storage, clean => this.cleaned.push(clean), buildId, now);
    },
  };
}

test('verifies the redirect with the original client and a single session after cleaning and consuming the callback', async () => {
  const browser = tab();
  const requests: URL[] = [];
  let rows: IdentityReceipt[] = [];
  const prepareClient = new RestIdentityControl(config, values => { rows = values; }, async input => {
    requests.push(new URL(String(input)));
    return Response.json({ serverErrorCode: 'AUTHENTICATION_REQUIRED', redirectURL: 'https://idmsa.apple.com/IDMSWebAuth/auth?synthetic=1' }, { status: 421 });
  });
  await prepareClient.prepare();
  rememberRedirect(browser.storage, { build, startedAt: 1000, clientID: config.clientID, receipt: rows[0]! });
  const result = browser.take();
  expect(browser.cleaned).toEqual([path]);
  expect(browser.storage.getItem()).toBeNull();
  expect(result?.receipt).toMatchObject({ stage: 'preparing', status: 421 });
  const verifyClient = new RestIdentityControl({ ...config, clientID: result!.clientID }, () => {}, async input => {
    requests.push(new URL(String(input)));
    return Response.json({ userRecordName: 'synthetic-user' });
  });
  await expect(verifyClient.verify(result!.token)).resolves.toBe(true);
  expect(requests[1]?.searchParams.getAll('ckWebAuthToken')).toEqual(['synthetic+/=']);
  expect(requests[1]?.searchParams.get('clientId')).toBe(requests[0]?.searchParams.get('clientId'));
  expect(() => browser.take()).toThrow('AUTH_REDIRECT_NOT_PREPARED');
});

test.each([
  ['ckWebAuthToken=a&ckSession=b', 'AUTH_INVALID_CALLBACK', build, 2000],
  ['ckWebAuthToken=a&ckWebAuthToken=a', 'AUTH_INVALID_CALLBACK', build, 2000],
  ['ckWebAuthToken=&ckSession=a', 'AUTH_INVALID_CALLBACK', build, 2000],
  ['ckWebAuthToken=a', 'AUTH_REDIRECT_NOT_PREPARED', build, 901002],
  ['ckWebAuthToken=a', 'AUTH_REDIRECT_NOT_PREPARED', 'another-build', 2000],
])('cleans the URL and consumes the attempt when rejecting callback %s', (query, error, buildId, now) => {
  const browser = tab();
  rememberRedirect(browser.storage, { build, startedAt: 1000, clientID: config.clientID, receipt: {} as IdentityReceipt });
  expect(() => browser.take(`${origin}${path}?${query}#fragment`, buildId, now)).toThrow(error);
  expect(browser.cleaned).toEqual([path]);
  expect(browser.storage.getItem()).toBeNull();
});
