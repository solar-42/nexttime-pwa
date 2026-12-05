import { afterEach, expect, test, vi } from 'vitest';
import { authRequest, openAppleSignIn, validateAppleRedirect } from '../src/cloud/auth';

const redirect = 'https://idmsa.apple.com/IDMSWebAuth/auth?oauth_token=synthetic';
const callbackOrigin = 'https://cdn.apple-cloudkit.com';
function harness(blocked = false) {
  const host = new EventTarget();
  const popup = { closed: false, close: vi.fn() };
  const open = vi.fn(() => blocked ? null : popup);
  Object.assign(host, { open });
  const send = (data: unknown, origin = callbackOrigin, source: unknown = popup) => {
    const event = new Event('message');
    Object.assign(event, { data, origin, source }); host.dispatchEvent(event);
  };
  return { host: host as unknown as Window, popup, open, send };
}
afterEach(() => vi.useRealTimers());
test('unrelated extension messages cannot complete login; only the current Apple popup can', async () => {
  const h = harness(); const done = vi.fn();
  const pending = openAppleSignIn(redirect, undefined, h.host).then(done);
  h.send({ name: 'app-init-liveness' }, 'https://fddm.solar42.cc', h.host);
  h.send({ ckSession: 'wrong-source' }, callbackOrigin, {});
  for (const origin of ['null', 'http://cdn.apple-cloudkit.com', 'https://cdn.apple-cloudkit.com.evil.test', 'https://cdn.apple-cloudkit.com:444']) h.send({ ckSession: 'wrong-origin' }, origin);
  h.send({ ckSession: 'wrong-stage' }, 'https://idmsa.apple.com');
  h.send({ name: 'unrelated' });
  await Promise.resolve(); expect(done).not.toHaveBeenCalled();
  h.send({ ckSession: 'synthetic-session' }); await pending;
  expect(done).toHaveBeenCalledExactlyOnceWith('synthetic-session');
  expect(h.popup.close).toHaveBeenCalledOnce();
});
test('rejects unsafe redirects before opening any window', () => {
  for (const url of ['javascript:alert(1)', 'https://idmsa.apple.com.evil.test/auth', 'http://idmsa.apple.com/IDMSWebAuth/auth', 'https://user:pass@idmsa.apple.com/IDMSWebAuth/auth', 'https://idmsa.apple.com/other']) {
    expect(() => validateAppleRedirect(url)).toThrow('AUTH_REDIRECT_REJECTED');
  }
  expect(validateAppleRedirect(redirect)).toBe(redirect);
});
test('reports blocked popup without starting a wait', async () => {
  await expect(openAppleSignIn(redirect, undefined, harness(true).host)).rejects.toThrow('AUTH_POPUP_BLOCKED');
});
test('cancellation removes listener and ignores a late login result', async () => {
  const h = harness(); const c = new AbortController();
  const remove = vi.spyOn(h.host, 'removeEventListener');
  const result = expect(openAppleSignIn(redirect, c.signal, h.host)).rejects.toThrow('AUTH_CANCELLED');
  c.abort(); await result; h.send({ ckSession: 'late' });
  expect(remove).toHaveBeenCalledWith('message', expect.any(Function));
  expect(h.popup.close).toHaveBeenCalledOnce();
});
test('closed popup and timeout have actionable distinct errors', async () => {
  vi.useFakeTimers(); const h = harness();
  const closed = expect(openAppleSignIn(redirect, undefined, h.host)).rejects.toThrow('AUTH_POPUP_CLOSED');
  h.popup.closed = true; await vi.advanceTimersByTimeAsync(1500); await closed;
  const timeout = expect(openAppleSignIn(redirect, undefined, harness().host)).rejects.toThrow('AUTH_TIMEOUT');
  await vi.advanceTimersByTimeAsync(300000); await timeout;
  expect(vi.getTimerCount()).toBe(0);
});
test('Apple errors are reported without including provider text or credentials', async () => {
  const h = harness(); const failure = expect(openAppleSignIn(redirect, undefined, h.host)).rejects.toThrow(/^AUTH_PROVIDER_ERROR$/);
  h.send({ errorMessage: 'sensitive provider details' }, 'https://idmsa.apple.com'); await failure;
});
test('invalid credential payload is rejected even from the expected popup', async () => {
  const h = harness(); const failure = expect(openAppleSignIn(redirect, undefined, h.host)).rejects.toThrow('AUTH_INVALID_CALLBACK');
  h.send({ ckSession: { unexpected: true } }); await failure;
});
test('identity requests time out and always clean up timers', async () => {
  vi.useFakeTimers();
  const pending = expect(authRequest(new Promise(() => {}))).rejects.toThrow('AUTH_REQUEST_TIMEOUT');
  await vi.advanceTimersByTimeAsync(20000); await pending;
  await expect(authRequest(Promise.resolve('ok'))).resolves.toBe('ok');
  await expect(authRequest(Promise.reject(Error('SERVER_FAILED')))).rejects.toThrow('SERVER_FAILED');
  expect(vi.getTimerCount()).toBe(0);
});
