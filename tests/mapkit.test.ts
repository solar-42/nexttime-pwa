import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { load } from '@apple/mapkit-loader';

vi.mock('@apple/mapkit-loader', () => ({ load: vi.fn() }));
const sdkLoad = vi.mocked(load);
let network: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.stubEnv('VITE_MAPKIT_TOKEN', '  synthetic-map-token  ');
  vi.stubGlobal('navigator', { onLine: true });
  network = vi.fn(async () => Response.json({}, { headers: { 'X-NextTime-Upstream-Status': '200' } }));
  vi.stubGlobal('window', { setTimeout, clearTimeout, fetch: network, location: { origin: 'https://fddm.solar42.cc' } });
  vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
    open() {} send() {} setRequestHeader() {}
  });
  vi.stubGlobal('document', { querySelector: vi.fn(() => null) });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function api() {
  const kit = Object.assign(new EventTarget(), { init: vi.fn() });
  sdkLoad.mockResolvedValue(kit as never);
  Object.assign(window, { mapkit: kit });
  return kit;
}
function emit(kit: EventTarget, type: string, status: string) {
  kit.dispatchEvent(Object.assign(new Event(type), { status }));
}
async function flush() { await vi.advanceTimersByTimeAsync(0); }

test('product maps enable CF relay before SDK loading and reuse it across maps', async () => {
  const kit = api();
  sdkLoad.mockImplementationOnce(async () => {
    await window.fetch('https://cdn.apple-mapkit.com/ma/bootstrap?apiVersion=2&mkjsVersion=6.1.205&poi=1', { headers: { Authorization: 'Bearer synthetic-map-token' } });
    return kit as never;
  });
  const { loadAppleMaps } = await import('../src/memories/mapkit');
  const first = loadAppleMaps(); const installedFetch = window.fetch;
  const second = loadAppleMaps(); await flush();
  expect(network.mock.calls[0][0]).toBe('https://fddm.solar42.cc/api/mapkit/bootstrap?apiVersion=2&mkjsVersion=6.1.205&poi=1');
  expect(network.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store' });
  emit(kit, 'configuration-change', 'Initialized'); await first; await second;
  await loadAppleMaps(); expect(window.fetch).toBe(installedFetch);
  await window.fetch('https://cdn.apple-mapkit.com/md/v1/vtile?x=1&y=2&z=3&accessKey=PRIVATE-MAP-KEY');
  expect(network.mock.calls[1][0]).toBe('https://fddm.solar42.cc/api/mapkit/vtile');
  expect(network.mock.calls[1][1]).toMatchObject({ method: 'POST', body: 'x=1&y=2&z=3&accessKey=PRIVATE-MAP-KEY', credentials: 'omit' });
});

test('CF map relay preserves account and sync requests unchanged', async () => {
  const kit = api(); const { loadAppleMaps } = await import('../src/memories/mapkit');
  const ready = loadAppleMaps(); await flush(); emit(kit, 'configuration-change', 'Initialized'); await ready;
  const options = { method: 'PUT', body: 'private-sync-body', credentials: 'same-origin' as const, headers: { 'X-NextTime-Probe-User': 'synthetic-user' } };
  await window.fetch('/api/probe/text', options);
  expect(network.mock.calls[0]).toEqual(['/api/probe/text', options]);
  await window.fetch('/api/session'); expect(network.mock.calls[1]).toEqual(['/api/session']);
});

test('shares one initialization and passes the token unchanged, with explicit Chinese labels', async () => {
  const kit = api();
  const { loadAppleMaps } = await import('../src/memories/mapkit');
  const first = loadAppleMaps();
  const second = loadAppleMaps();
  await flush();
  const options = kit.init.mock.calls[0][0];
  const receive = vi.fn(); options.authorizationCallback(receive);
  expect(receive).toHaveBeenCalledWith('synthetic-map-token');
  expect(options.language).toBe('zh-CN');
  emit(kit, 'configuration-change', 'Initialized');
  await expect(first).resolves.toBe(kit);
  await expect(second).resolves.toBe(kit);
  await expect(loadAppleMaps()).resolves.toBe(kit);
  expect(kit.init).toHaveBeenCalledOnce();
  expect(sdkLoad).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test('handles Apple error events immediately and retries when a later map opens', async () => {
  const kit = api();
  const { loadAppleMaps } = await import('../src/memories/mapkit');
  let failure: Error | undefined;
  const first = loadAppleMaps().catch(error => { failure = error; });
  await flush();
  emit(kit, 'error', 'Unauthorized');
  await flush();
  expect(failure?.message).toContain('Unauthorized');
  await first;
  expect(vi.getTimerCount()).toBe(0);
  const retry = loadAppleMaps(); await flush();
  emit(kit, 'configuration-change', 'Initialized');
  await expect(retry).resolves.toBe(kit);
  expect(kit.init).toHaveBeenCalledTimes(2);
});

test('a later authentication failure invalidates the cached SDK result', async () => {
  const kit = api();
  const { loadAppleMaps } = await import('../src/memories/mapkit');
  const first = loadAppleMaps(); await flush();
  emit(kit, 'configuration-change', 'Initialized'); await first;
  emit(kit, 'error', 'Unauthorized');
  const retry = loadAppleMaps(); await flush();
  expect(kit.init).toHaveBeenCalledTimes(2);
  emit(kit, 'configuration-change', 'Initialized');
  await expect(retry).resolves.toBe(kit);
});

test('a timed-out SDK download cannot initialize late over a newer attempt', async () => {
  const kit = api();
  let finishDownload!: (value: never) => void;
  sdkLoad.mockImplementationOnce(() => new Promise(resolve => { finishDownload = resolve; }));
  const { loadAppleMaps } = await import('../src/memories/mapkit');
  const first = loadAppleMaps().catch(error => error);
  await vi.advanceTimersByTimeAsync(15000);
  expect((await first).message).toMatch(/timed out/);
  finishDownload(kit as never); await flush();
  expect(kit.init).not.toHaveBeenCalled();
  const retry = loadAppleMaps(); await flush();
  emit(kit, 'configuration-change', 'Initialized');
  await expect(retry).resolves.toBe(kit);
  expect(vi.getTimerCount()).toBe(0);
});

test('removes a failed SDK script so the official loader can download it again', async () => {
  const script = { remove: vi.fn() };
  vi.mocked(document.querySelector).mockReturnValue(script as never);
  sdkLoad.mockRejectedValueOnce(Error('script failed'));
  const { loadAppleMaps } = await import('../src/memories/mapkit');
  await expect(loadAppleMaps()).rejects.toThrow();
  expect(script.remove).toHaveBeenCalledOnce();
  const kit = api();
  const retry = loadAppleMaps(); await flush();
  emit(kit, 'configuration-change', 'Initialized');
  await expect(retry).resolves.toBe(kit);
});

test('an initialization timeout cleans up listeners before a fresh attempt', async () => {
  const kit = api();
  const remove = vi.spyOn(kit, 'removeEventListener');
  const { loadAppleMaps } = await import('../src/memories/mapkit');
  const first = loadAppleMaps().catch(error => error); await flush();
  await vi.advanceTimersByTimeAsync(15000);
  expect((await first).message).toMatch(/timed out/);
  expect(remove).toHaveBeenCalledWith('error', expect.any(Function));
  expect(remove).toHaveBeenCalledWith('configuration-change', expect.any(Function));
  const retry = loadAppleMaps(); await flush();
  emit(kit, 'configuration-change', 'Initialized');
  await expect(retry).resolves.toBe(kit);
  expect(vi.getTimerCount()).toBe(0);
});
