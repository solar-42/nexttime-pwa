import { chromium, expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'artifacts/mapkit-diagnostics';
await mkdir(output, { recursive: true });
try {
  for (const transport of process.argv.includes('--all-only') ? ['cf-all'] : ['direct', 'cf-relay']) {
    if (process.argv.includes('--relay-only') && transport !== 'cf-relay') continue;
    const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    const responses = []; const blocked = []; const httpEvidence = []; const cdpRequests = new Map();
    const cdp = await context.newCDPSession(page); await cdp.send('Network.enable');
    cdp.on('Network.requestWillBeSent', event => {
      const url = new URL(event.request.url);
      if (!url.hostname.endsWith('.apple-mapkit.com')) return;
      const path = url.pathname.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[redacted]');
      cdpRequests.set(event.requestId, { host: url.hostname, path, parameterNames: [...url.searchParams.keys()] });
    });
    cdp.on('Network.responseReceivedExtraInfo', event => { const request = cdpRequests.get(event.requestId); if (request) httpEvidence.push({ ...request, status: event.statusCode }); });
    cdp.on('Network.loadingFailed', event => { const request = cdpRequests.get(event.requestId); if (request) httpEvidence.push({ ...request, failure: /^net::[A-Z_]+$/.test(event.errorText) ? event.errorText : 'network-failure', corsError: event.corsErrorStatus?.corsError }); });
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.hostname === 'fddm.solar42.cc' && !url.pathname.startsWith('/api/mapkit/')) return;
      if (url.protocol !== 'https:') return;
      responses.push({ host: url.hostname, path: url.pathname, category: url.pathname.includes('bootstrap') ? 'bootstrap' : url.pathname.startsWith('/mk/') ? 'sdk' : 'other-map-resource', status: response.status() });
    });
    page.on('requestfailed', request => {
      const url = new URL(request.url());
      if (url.hostname.endsWith('.apple-mapkit.com')) blocked.push({ host: url.hostname, failure: 'network-request-failed' });
    });
    await page.goto('https://fddm.solar42.cc/mapkit-diagnostics.html');
    await page.getByLabel('连接方式', { exact: true }).selectOption(transport);
    await page.getByRole('button', { name: '开始诊断', exact: true }).click();
    await expect.poll(async () => {
      const raw = await page.locator('#report').textContent();
      return raw.startsWith('{') ? JSON.parse(raw).running : true;
    }, { timeout: 45000 }).toBe(false);
    await page.waitForTimeout(6000);
    let report = JSON.parse(await page.locator('#report').textContent());
    const interactions = [];
    if (report.evidence.mapCreated && process.argv.includes('--interact')) {
      await page.locator('#map').scrollIntoViewIfNeeded();
      await page.locator('#map').screenshot({ path: `${output}/live-${transport}-before-pan.png` });
      const box = await page.locator('#map').boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      const requestCount = () => responses.filter(r => /^\/api\/mapkit\/(?:tile|vtile|ttile)$/.test(r.path)).length;
      const region = () => page.evaluate(() => {
        const r = window.mapkit?.maps?.[0]?.region;
        return r ? { latitude: r.center.latitude, longitude: r.center.longitude, latitudeDelta: r.span.latitudeDelta, longitudeDelta: r.span.longitudeDelta } : null;
      });
      let count = requestCount(), before = await region();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 50, y, id: 0 }] });
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 50 + i * 12, y: y + i * 4, id: 0 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(8000);
      interactions.push({ action: 'pan', before, after: await region(), additionalTiles: requestCount() - count });
      await page.locator('#map').screenshot({ path: `${output}/live-${transport}-after-pan.png` });
      count = requestCount(); before = await region();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 25, y, id: 0 }, { x: x + 25, y, id: 1 }] });
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 25 - i * 7, y, id: 0 }, { x: x + 25 + i * 7, y, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(8000);
      interactions.push({ action: 'pinch-zoom', before, after: await region(), additionalTiles: requestCount() - count });
      await page.locator('#map').screenshot({ path: `${output}/live-${transport}-after-zoom.png` });
      report = JSON.parse(await page.locator('#report').textContent());
    }
    await page.screenshot({ path: `${output}/live-${transport}-mobile.png`, fullPage: true });
    if (report.evidence.mapCreated) await page.locator('#map').screenshot({ path: `${output}/live-${transport}-map.png` });
    await writeFile(`${output}/live-${transport}.json`, JSON.stringify({ report, responses, blocked, httpEvidence, interactions }, null, 2));
    const unique = rows => [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
    console.log(JSON.stringify({ transport, version: report.version, result: report.conclusion, initialized: report.evidence.initialized,
      mapCreated: report.evidence.mapCreated, bootstrap: report.evidence.requests.filter(r => r.kind === 'bootstrap'),
      otherResources: unique(responses.filter(r => r.category === 'other-map-resource')), failedRequests: unique(httpEvidence.filter(r => r.failure || r.status >= 400)), interactions }, null, 2));
    await context.close();
  }
} finally { await browser.close(); }
