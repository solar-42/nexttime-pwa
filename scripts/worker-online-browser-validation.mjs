import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const config = JSON.parse(await readFile('.local/wrangler.online-probe.jsonc', 'utf8'));
const origin = config.vars.APP_ORIGIN;
assert.equal(config.name, 'nexttime-pwa-text-validation');
assert.equal(origin, 'https://fddm.solar42.cc');
const server = process.env.PWA_BROWSER_PROXY;
const browser = await chromium.launch({ channel: 'chrome', headless: true, ...(server && { proxy: { server } }) });

try {
  const context = await browser.newContext();
  const page = await context.newPage();
  assert.equal((await page.goto(new URL('/validation', origin).href, { waitUntil: 'domcontentloaded', timeout: 20000 })).status(), 200);
  const [status] = await Promise.all([
    page.waitForResponse(response => response.url() === `${origin}/api/status`, { timeout: 15000 }),
    page.getByRole('button', { name: '重新检查配置' }).click(),
  ]);
  assert.equal(status.status(), 200);
  assert.deepEqual(await status.json(), { authConfigured: false, database: true, mediaStorage: false });
  await page.getByText('Apple 登录或 D1 尚未配置，请按配置说明补齐后再验证。').waitFor();
  assert(await page.getByRole('button', { name: '通过 Apple 登录' }).isDisabled());

  const draft = page.locator('#draft');
  const text = 'Cloudflare online validation local draft';
  await draft.fill(text);
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await page.getByText('草稿已保存在此浏览器，尚未上传云端。').waitFor();
  await page.getByText('页面资源已就绪', { exact: true }).waitFor();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  assert((await page.reload({ waitUntil: 'domcontentloaded', timeout: 12000 })).fromServiceWorker());
  await page.getByText('已恢复此浏览器保存的草稿。').waitFor();
  assert.equal(await draft.inputValue(), text);
  await page.getByText('设备报告离线', { exact: true }).waitFor();

  const report = { checkedAt: new Date().toISOString(), origin, browser: browser.version(), realApiStatus: 200,
    appleLoginDisabled: true, serviceWorkerOfflineReload: true, localDraftRestored: true };
  const json = JSON.stringify(report, null, 2) + '\n';
  await writeFile('artifacts/cf-custom-domain-browser-2026-11-29.json', json);
  console.log(json);
} finally {
  await browser.close();
}
