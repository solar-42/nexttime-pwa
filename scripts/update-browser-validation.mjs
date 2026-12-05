import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright';

const [first, second] = process.argv.slice(2);
assert.ok(first && second, 'Provide two built dist directories');
let root = first;
let workerRequests = 0;
let serverText = '云端原文';
let putCount = 0;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  if (pathname.startsWith('/api/')) {
    if (request.method === 'PUT') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      serverText = JSON.parse(Buffer.concat(chunks)).text;
      putCount++;
    }
    const result = pathname === '/api/status' ? { authConfigured: true }
      : pathname === '/api/session' ? { user: { userId: 'test-user' } }
      : { text: serverText, revision: putCount + 1 };
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result));
    return;
  }
  if (pathname === '/sw.js') workerRequests++;
  const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  try {
    const data = await readFile(file);
    response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  let page = await context.newPage();
  await page.goto(new URL('/validation.html', origin).href);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  if (process.env.PWA_TEST_LEGACY) {
    // Reopen an installed legacy PWA, as on the iPhone home screen.
    await page.close();
    page = await context.newPage();
    await page.goto(new URL('/validation.html', origin).href);
    await page.waitForFunction(() => navigator.serviceWorker.controller);
  }
  await page.locator('#draft').fill('更新前尚未保存的草稿');
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
  root = second;
  if (process.env.PWA_TEST_LEGACY) {
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await page.getByText('新版本已就绪。更新前会先保存当前草稿。').waitFor({ timeout: 5000 });
    await page.getByRole('button', { name: '保存并更新' }).click();
    await page.locator('.build-version').waitFor();
    await page.waitForFunction(() => document.querySelector('#draft').value === '更新前尚未保存的草稿');
    console.log('PASS: migration via the legacy prompt preserves the draft');
  } else {
    const version = await page.locator('.build-version').innerText();
    await page.getByRole('button', { name: '读取云端测试记录' }).click();
    await page.locator('#cloud-text').fill('手动保存的云端文字');
    await page.getByRole('button', { name: '立即检查更新' }).click();
    await page.getByText('将等云端测试文字保存后再更新', { exact: false }).waitFor({ timeout: 10000 });
    assert.equal(navigations, 0);
    assert.equal(putCount, 0);
    await page.getByRole('button', { name: '保存到云端' }).click();
    await page.waitForFunction(value => document.querySelector('.build-version')?.textContent.trim() && document.querySelector('.build-version').textContent.trim() !== value, version);
    await page.waitForFunction(() => document.querySelector('#draft').value === '更新前尚未保存的草稿');
    assert.equal(navigations, 1);
    assert.equal(putCount, 1);
    await context.setOffline(true);
    await page.reload();
    await page.getByText('离线中，联网后会自动检查', { exact: false }).waitFor();
    await page.waitForFunction(() => document.querySelector('#draft').value === '更新前尚未保存的草稿');
    const beforeReconnect = workerRequests;
    await context.setOffline(false);
    await page.getByText('当前已是最新版本').waitFor();
    assert.ok(workerRequests > beforeReconnect);
    console.log('PASS: automatic update after cloud save, local draft recovery, offline reopening and reconnect check');
    if (process.env.PWA_TEST_MEDIA_FIXTURE) {
      root = first;
      const mediaContext = await browser.newContext();
      const mediaPage = await mediaContext.newPage();
      await mediaPage.goto(new URL('/validation.html', origin).href);
      await mediaPage.waitForFunction(() => navigator.serviceWorker.controller);
      await mediaPage.getByText('当前已是最新版本').waitFor();
      await mediaPage.locator('#media-file').setInputFiles(process.env.PWA_TEST_MEDIA_FIXTURE);
      await mediaPage.getByRole('button', { name: '开始本机压缩' }).click();
      await mediaPage.locator('progress[aria-label="转码进度"]').waitFor();
      root = second;
      // Exercise the foreground event without relying on headless window focus.
      await mediaPage.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await mediaPage.getByText('将等视频压缩结束后再更新', { exact: false }).waitFor({ timeout: 10000 });
      assert.equal(await mediaPage.locator('.build-version').innerText(), version);
      await mediaPage.waitForFunction(value => document.querySelector('.build-version')?.textContent.trim() && document.querySelector('.build-version').textContent.trim() !== value, version, { timeout: 120000 });
      await mediaPage.getByRole('button', { name: '播放本机副本' }).first().click();
      await mediaPage.waitForFunction(() => document.querySelector('video')?.readyState >= 2);
      console.log('PASS: foreground check defers for real compression; the completed copy plays after updating');
      await mediaContext.close();
    }
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
