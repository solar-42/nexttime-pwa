import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ serviceWorkers: 'block' });
const page = await context.newPage();
const origin = process.env.PWA_TEST_ORIGIN ?? 'http://127.0.0.1:4173';
let currentUser = 'synthetic-user-a';
await page.route('**/api/**', async route => {
  const path = new URL(route.request().url()).pathname;
  if(path==='/api/probe/text'&&route.request().headers()['x-nexttime-probe-user']!==currentUser){
    await route.fulfill({status:409,json:{error:'account_changed'}});return;
  }
  const value = path === '/api/status' ? { authConfigured: true, database: true, mediaStorage: false }
    : path === '/api/session' ? { user: currentUser ? { userId: currentUser } : null, configured: true, missing: [] }
    : path === '/api/logout' ? (currentUser = '', { ok: true })
    : { text: '合成测试 🎵', revision: 1 };
  await route.fulfill({ json: value });
});
try {
  await page.goto(new URL('/validation.html', origin).href);
  await page.getByRole('button', { name: '退出账号', exact: true }).waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: '读取云端测试记录' }).click();
  await page.waitForFunction(() => document.querySelector('#cloud-text')?.value === '合成测试 🎵');
  currentUser = 'synthetic-user-b';
  await page.getByRole('button', { name: '保存到云端' }).click();
  await page.getByText('登录账号已变化。请重新检查会话。').waitFor();
  await page.getByRole('button', { name: '重新检查配置' }).click();
  await page.waitForFunction(() => document.querySelector('#cloud-text')?.value === '');
  assert.equal(await page.getByRole('button', { name: '保存到云端' }).isDisabled(), true);
  await page.getByRole('button', { name: '退出账号', exact: true }).click();
  await page.getByRole('button', { name: '通过 Apple 登录' }).waitFor();
  assert.equal(await page.locator('#cloud-text').count(), 0);
  const report = { checkedAt: new Date().toISOString(), browser: browser.version(), sessionContract: 'pass', staleTabAccountMismatch: 'pass', accountSwitchClearsTextAndRevision: 'pass', logout: 'pass', limitation: 'Browser UI with synthetic API responses; no real Apple login or D1 network call.' };
  await mkdir('artifacts', { recursive: true });
  await writeFile('artifacts/cf-browser-ui.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await browser.close(); }
