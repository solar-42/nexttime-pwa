import { chromium, expect } from '@playwright/test';
import { writeFile, mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';

// No routing, HAR or request/header logging: preserve normal HTTP and SW caches.
const base = process.argv[2] ?? 'https://fddm.solar42.cc';
const origin = new URL(base).origin;
const output = process.argv[3] ?? 'artifacts/pwa-transfer.json';
const portServer = createServer();
await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
const debugPort = portServer.address().port;
await new Promise(resolve => portServer.close(resolve));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [`--remote-debugging-port=${debugPort}`, '--remote-debugging-address=127.0.0.1'] });
const rows = new Map();
let phase = 'cold';
let lastActivity = Date.now();
let workerTargets = 0;
let commandId = 0;
let socket;
let pageId = 0;
function receive(source, method, p) {
  if (!method.startsWith('Network.')) return;
  const key = `${source}:${p.requestId}`;
  if (method === 'Network.requestWillBeSent') {
    const url = new URL(p.request.url);
    if (!['http:', 'https:'].includes(url.protocol)) return;
    rows.set(key, { phase, source: source.startsWith('worker') ? 'service-worker' : 'page',
      path: url.origin === origin ? url.pathname : null,
      group: url.origin === origin ? url.pathname === '/catalog/performances.json' ? 'catalog' : url.pathname.startsWith('/api/') ? 'api' : 'app'
        : /(^|\.)apple-mapkit\.com$/.test(url.hostname) ? 'apple' : 'other',
      status: null, networkStatus: null, bytes: 0, cache: false, sw: false, finished: false });
  }
  const row = rows.get(key); if (!row) return;
  lastActivity = Date.now();
  if (method === 'Network.requestServedFromCache') row.cache = true;
  if (method === 'Network.responseReceived') {
    row.status = p.response.status; row.cache ||= !!p.response.fromDiskCache; row.sw = !!p.response.fromServiceWorker;
    row.encoding = p.response.headers['content-encoding'] ?? p.response.headers['Content-Encoding'] ?? null;
    row.protocol = p.response.protocol;
  }
  if (method === 'Network.responseReceivedExtraInfo') row.networkStatus = p.statusCode;
  if (method === 'Network.loadingFinished') {
    row.reportedBytes = p.encodedDataLength;
    // A 304 still has network headers even if the cached body is used.
    row.bytes = row.sw || (row.cache && row.networkStatus !== 304) ? 0 : p.encodedDataLength;
    row.finished = true;
  }
  if (method === 'Network.loadingFailed') { row.finished = true; row.failed = true; }
}
try {
  // Browser auto-attach requires flattened sessions. Use the documented CDP
  // WebSocket envelope so Network.enable reaches new workers before they run.
  const endpoint = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
  socket = new WebSocket(endpoint.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const commands = new Map();
  function command(method, params = {}, sessionId) {
    const id = ++commandId;
    return new Promise((resolve, reject) => {
      commands.set(id, result => result.error ? reject(Error(result.error.message)) : resolve(result.result));
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  const attachErrors = [];
  socket.addEventListener('message', event => {
    const payload = JSON.parse(event.data);
    if (payload.id) { commands.get(payload.id)?.(payload); commands.delete(payload.id); return; }
    if (payload.sessionId) receive(`worker:${payload.sessionId}`, payload.method, payload.params);
    if (payload.method === 'Target.attachedToTarget' && payload.params.targetInfo.type === 'service_worker') {
      const { sessionId } = payload.params; workerTargets++;
      void command('Network.enable', {}, sessionId).then(() => command('Runtime.runIfWaitingForDebugger', {}, sessionId))
        .catch(error => attachErrors.push(error.message));
    }
  });
  await command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
    filter: [{ type: 'service_worker', exclude: false }, { exclude: true }] });
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  async function openPage() {
    const page = await context.newPage(); const session = await context.newCDPSession(page);
    const source = `page:${++pageId}`;
    for (const name of ['requestWillBeSent', 'requestServedFromCache', 'responseReceived', 'responseReceivedExtraInfo', 'loadingFinished', 'loadingFailed']) {
      session.on(`Network.${name}`, p => receive(source, `Network.${name}`, p));
    }
    await session.send('Network.enable'); return page;
  }
  async function settle() {
    const start = Date.now();
    while (Date.now() - start < 25000) {
      if (Date.now() - lastActivity > 2000 && [...rows.values()].filter(r => r.phase === phase).every(r => r.finished)) return;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw Error(`Requests did not settle in phase ${phase}`);
  }
  let page = await openPage();
  await page.goto(base);
  await expect(page.getByRole('heading', { name: '回忆', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state).catch(() => 'navigating'), { timeout: 30000 }).toBe('activated');
  await settle();
  const cacheEntries = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async key =>
    (await (await caches.open(key)).keys()).map(request => new URL(request.url).pathname)))).flat());
  assert(workerTargets > 0, 'Missing Service Worker target; cold total would be incomplete');
  assert([...rows.values()].some(r => r.source === 'service-worker' && /convert\.worker/.test(r.path ?? '') && r.finished), 'Precache downloads not captured');
  assert.deepEqual(attachErrors, []);
  await page.close();
  phase = 'cached-reopen'; page = await openPage(); await page.goto(base);
  await expect(page.getByRole('heading', { name: '回忆', exact: true })).toBeVisible();
  await settle();
  phase = 'first-map';
  await page.getByRole('navigation').getByRole('link', { name: '演出', exact: true }).click();
  await page.getByRole('button', { name: '地图', exact: true }).click();
  await expect(page.locator('[data-map-provider="apple"], [data-map-provider="overview"]')).toBeVisible({ timeout: 35000 });
  await settle();
  const provider = await page.locator('[data-map-provider]').getAttribute('data-map-provider');
  // Metadata and SW script calibration happen outside the measured user flows.
  phase = 'metadata';
  await page.getByRole('link', { name: '设置', exact: true }).click();
  const version = await page.locator('.version').innerText(); await settle();
  phase = 'worker-script-calibration';
  await page.evaluate(async () => { await (await fetch('/sw.js', { cache: 'no-store' })).arrayBuffer(); }); await settle();
  const records = [...rows.values()];
  const totals = Object.fromEntries(['cold', 'cached-reopen', 'first-map'].map(name => {
    const subset = records.filter(r => r.phase === name);
    return [name, { bytes: subset.reduce((n, r) => n + r.bytes, 0), requests: subset.length,
      groups: Object.fromEntries(['app', 'catalog', 'api', 'apple', 'other'].map(group => [group, subset.filter(r => r.group === group).reduce((n, r) => n + r.bytes, 0)])) }];
  }));
  const result = { measuredAt: new Date().toISOString(), origin, version, browser: await browser.version(),
    method: 'CDP Network.loadingFinished.encodedDataLength on page and paused-before-start Service Worker targets; no cache-disabling interception. Excludes local/SW cached bodies; includes network 304 responses. HTTP bytes, not TLS/TCP overhead. Browser-internal SW registration/update script fetches are not exposed by these targets; their separate same-endpoint calibration is supplied below and is not included in totals.',
    workerScriptCalibrationBytes: records.filter(r => r.phase === 'worker-script-calibration' && r.path === '/sw.js').reduce((n, r) => n + r.bytes, 0),
    mapProvider: provider, workerTargets, cacheEntries, totals, records };
  await mkdir('artifacts', { recursive: true }); await writeFile(output, JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ version, mapProvider: provider, workerTargets, precacheEntries: cacheEntries.length, totals }, null, 2));
} finally { socket?.close(); await browser.close(); }
