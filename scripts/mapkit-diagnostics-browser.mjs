import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';

const base = process.argv[2] ?? 'http://127.0.0.1:4174';
const real = process.argv.includes('--real');
const fromSettings = process.argv.includes('--from-settings');
const allRelay = process.argv.includes('--all');
const relay = allRelay || process.argv.includes('--relay');
const initialized = process.argv.includes('--expect-initialized');
const output = 'artifacts/mapkit-diagnostics';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const synthetic = [ { alg: 'ES256', kid: 'SENTINEL-KEY' }, { iss: 'SENTINEL-TEAM', scope: 'mapkit_js' } ]
  .map(v => Buffer.from(JSON.stringify(v)).toString('base64url')).join('.') + '.SENTINEL-SIGNATURE';
try {
  for (const scenario of real ? ['real'] : ['invalid', 'download-failure', 'unauthorized', 'success', ...(relay ? ['xhr-success'] : [])]) {
    const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    let appleRequests = 0; const errors = [];
    page.on('request', request => { if (new URL(request.url()).hostname.endsWith('.apple-mapkit.com')) appleRequests++; });
    page.on('pageerror', () => errors.push('pageerror'));
    if (!real) {
      await context.route('https://cdn.apple-mapkit.com/mk/**', route => {
        if (scenario === 'download-failure') return route.abort();
        return route.fulfill({ contentType: 'text/javascript', body: `
          window.mapkit = Object.assign(new EventTarget(), {
            version: '6.1.999', load() { return Promise.resolve(this); },
            init(options) { options.authorizationCallback(async token => {
              const url = 'https://cdn.apple-mapkit.com/ma/bootstrap?apiVersion=2&mkjsVersion=6.1.999&poi=1';
              let ok;
              if (${scenario === 'xhr-success'}) {
                ok = await new Promise(resolve => { const xhr = new XMLHttpRequest(); xhr.open('GET', url); xhr.setRequestHeader('Authorization', 'Bearer ' + token); xhr.onload = () => resolve(xhr.status === 200); xhr.send(); });
              } else { const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token } }); ok = response.ok; }
              this.dispatchEvent(Object.assign(new Event(ok ? 'configuration-change' : 'error'), { status: ok ? 'Initialized' : 'Unauthorized' }));
            }); },
            Coordinate: class {}, CoordinateSpan: class {}, CoordinateRegion: class {}, MarkerAnnotation: class {},
            Map: class extends EventTarget { constructor(el) { super(); el.textContent = '模拟底图（只测试流程）';
              if (${allRelay}) {
                fetch('https://cdn.apple-mapkit.com/md/v1/manifest?accessKey=SENTINEL-ACCESS').then(r => r.arrayBuffer()).then(data => { el.dataset.manifestBytes = data.byteLength; });
                const xhr = new XMLHttpRequest(); xhr.open('GET', 'https://cdn.apple-mapkit.com/ti/tile?style=7&x=1&y=1&z=3&accessKey=SENTINEL-ACCESS'); xhr.responseType='arraybuffer'; xhr.onload=()=>{ el.dataset.tileBytes=xhr.response.byteLength; }; xhr.send();
                for (const resource of ['vtile', 'ttile', 'icon', 'shield']) fetch('https://cdn.apple-mapkit.com/md/v1/' + resource + '?accessKey=SENTINEL-ACCESS').then(r => r.arrayBuffer()).then(data => { el.dataset[resource + 'Bytes'] = data.byteLength; });
                const controller = new AbortController();
                fetch('https://cdn.apple-mapkit.com/md/v1/manifest?accessKey=SENTINEL-CANCEL', { signal: controller.signal }).catch(() => { el.dataset.fetchCancelled = 'true'; }); controller.abort();
                const cancelledXHR = new XMLHttpRequest(); cancelledXHR.open('GET', 'https://cdn.apple-mapkit.com/md/v1/manifest?accessKey=SENTINEL-CANCEL'); cancelledXHR.send(); cancelledXHR.abort();
              }
            } addAnnotation() {} destroy() {} }
          });` });
      });
      await context.route('https://cdn.apple-mapkit.com/ma/bootstrap**', route => route.fulfill({ status: scenario === 'unauthorized' ? 401 : 200, json: {} }));
      if (relay) await context.route('**/api/mapkit/bootstrap?**', async route => {
        assert.equal(route.request().method(), 'POST');
        assert.equal((await route.request().allHeaders())['x-nexttime-mapkit-diagnostic'], 'bootstrap-v1');
        assert.equal((await route.request().allHeaders()).authorization, 'Bearer ' + synthetic);
        const status = scenario === 'unauthorized' ? 401 : 200;
        await route.fulfill({ status, json: {}, headers: { 'X-NextTime-Upstream-Status': String(status), 'X-NextTime-Relay-Colo': 'SJC' } });
      });
      if (allRelay) for (const resource of ['manifest', 'tile', 'vtile', 'ttile', 'icon', 'shield']) await context.route(`**/api/mapkit/${resource}`, async route => {
        assert.equal(route.request().method(), 'POST');
        if (route.request().postData().includes('SENTINEL-CANCEL')) return route.abort();
        assert(route.request().postData().includes('accessKey=SENTINEL-ACCESS'));
        assert(!route.request().url().includes('accessKey'));
        await route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from([1,2,3,4]), headers: { 'X-NextTime-Upstream-Status': '200' } });
      });
    }
    if (fromSettings) {
      await page.goto(`${base}/#settings`);
      await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state).catch(() => null), { timeout: 30000 }).toBe('activated');
      await page.getByRole('link', { name: 'Apple 地图诊断', exact: true }).click();
    } else await page.goto(`${base}/mapkit-diagnostics.html`);
    await expect(page.getByRole('heading', { name: 'Apple 地图诊断', exact: true })).toBeVisible();
    assert.equal(appleRequests, 0, 'SDK must not load before starting');
    await page.getByLabel('连接方式', { exact: true }).selectOption(allRelay ? 'cf-all' : relay ? 'cf-relay' : 'direct');
    if (!real) {
      await page.getByText('临时替换令牌作对照', { exact: true }).click();
      await page.getByLabel('测试令牌（选填）').fill(scenario === 'invalid' ? 'malformed' : synthetic);
    }
    await page.getByRole('button', { name: '开始诊断', exact: true }).click();
    if (scenario === 'invalid') await expect(page.locator('#conclusion')).toContainText('令牌缺失');
    if (scenario === 'download-failure') await expect(page.locator('#conclusion')).toContainText('SDK 没有加载');
    if (scenario === 'unauthorized' || (real && !initialized)) await expect(page.locator('#conclusion')).toContainText('Apple 拒绝鉴权', { timeout: 40000 });
    if (real && initialized) await expect(page.locator('#conclusion')).toContainText('等待确认真实底图', { timeout: 40000 });
    if (scenario === 'success' || scenario === 'xhr-success') {
      await expect(page.locator('#conclusion')).toContainText('等待确认真实底图');
      if (allRelay) {
        await expect(page.locator('#map')).toHaveAttribute('data-manifest-bytes', '4');
        await expect(page.locator('#map')).toHaveAttribute('data-tile-bytes', '4');
        await expect(page.locator('#map')).toHaveAttribute('data-vtile-bytes', '4');
        await expect(page.locator('#map')).toHaveAttribute('data-ttile-bytes', '4');
        await expect(page.locator('#map')).toHaveAttribute('data-icon-bytes', '4');
        await expect(page.locator('#map')).toHaveAttribute('data-shield-bytes', '4');
        await expect(page.locator('#map')).toHaveAttribute('data-fetch-cancelled', 'true');
      }
      await page.getByRole('button', { name: '仍是空白', exact: true }).click();
      await expect(page.locator('#conclusion')).toContainText('底图仍为空白');
      await page.getByRole('button', { name: '看到了道路 / 地名' }).click();
      await expect(page.locator('#conclusion')).toContainText('已确认看到 Apple 底图');
    }
    // A late error event must also be retained in the report.
    await expect.poll(async () => JSON.parse(await page.locator('#report').textContent()).running).toBe(false);
    if (real && !initialized) await expect.poll(async () => JSON.parse(await page.locator('#report').textContent()).evidence.errorStatus).toBe('Unauthorized');
    if (real && initialized) await page.waitForTimeout(4000);
    const raw = await page.locator('#report').textContent(); const report = JSON.parse(raw);
    assert(!/SENTINEL|Bearer |eyJ[A-Za-z0-9_-]+\./.test(raw));
    assert(!raw.includes('?private='));
    assert.equal(await page.locator('#token').inputValue(), '');
    assert.deepEqual(errors, []);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    if (!fromSettings) assert.deepEqual(await page.evaluate(() => indexedDB.databases().then(d => d.map(x => x.name))), []);
    if (scenario === 'unauthorized' || (real && !initialized)) assert(report.evidence.requests.some(r => r.kind === 'bootstrap' && r.status === 401));
    if (relay && !['invalid', 'download-failure'].includes(scenario)) assert(report.evidence.requests.some(r => r.kind === 'bootstrap' && r.route === 'cf-relay'));
    const resultName = `${scenario}${allRelay ? '-all-relay' : relay ? '-relay' : '-direct'}${fromSettings ? '-from-settings' : ''}`;
    await writeFile(`${output}/${resultName}.json`, raw);
    const downloaded = page.waitForEvent('download');
    await page.getByRole('button', { name: '下载报告', exact: true }).click();
    const exported = JSON.parse(await readFile(await (await downloaded).path(), 'utf8'));
    assert.equal(exported.conclusion, report.conclusion);
    assert(!/SENTINEL|Bearer |eyJ[A-Za-z0-9_-]+\./.test(JSON.stringify(exported)));
    if (real || scenario === 'success') {
      await page.screenshot({ path: `${output}/${resultName}-mobile.png`, fullPage: true });
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.screenshot({ path: `${output}/${resultName}-dark.png`, fullPage: true });
    }
    await page.getByRole('button', { name: '刷新并重新检测' }).click();
    await expect(page.getByRole('button', { name: '开始诊断', exact: true })).toBeEnabled();
    await expect(page.locator('#token')).toHaveValue('');
    console.log(JSON.stringify({ scenario, outcome: report.conclusion, sdk: report.sdkVersion, requests: report.evidence.requests.length, mobileLayout: 'pass', privacy: 'pass' }));
    await context.close();
  }
} finally { await browser.close(); }
