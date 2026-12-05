import { chromium, expect } from '@playwright/test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// CDP omits the browser's SW script update loader. This isolated, signed-out,
// homepage-only run reads its public /sw.js byte counters from a transient
// default-redacted Chrome NetLog. No maps/login/personal content; raw log is deleted.
const base = process.argv[2] ?? 'https://fddm.solar42.cc';
const folder = await mkdtemp(join(tmpdir(), 'nexttime-public-transfer-'));
const path = join(folder, 'netlog.json');
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true,
    args: [`--log-net-log=${path}`, '--net-log-capture-mode=Default'] });
  const context = await browser.newContext();
  let page = await context.newPage();
  await page.goto(base);
  await expect(page.getByRole('heading', { name: '回忆', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state).catch(() => null), { timeout: 30000 }).toBe('activated');
  await page.waitForLoadState('networkidle');
  await new Promise(resolve => setTimeout(resolve, 3000));
  await page.evaluate(async () => { await fetch('/icon.svg?nexttime-measure=cold-end', { cache: 'no-store' }); });
  await page.close();
  page = await context.newPage(); await page.goto(base);
  await expect(page.getByRole('heading', { name: '回忆', exact: true })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await new Promise(resolve => setTimeout(resolve, 3000));
  await page.evaluate(async () => { await fetch('/icon.svg?nexttime-measure=warm-end', { cache: 'no-store' }); });
  await browser.close(); browser = undefined;
  const raw = JSON.parse(await readFile(path, 'utf8'));
  const names = Object.fromEntries(Object.entries(raw.constants.logEventTypes).map(([name, id]) => [id, name]));
  const starts = raw.events.filter(e => e.params?.url && names[e.type] === 'URL_REQUEST_START_JOB');
  const coldEnd = Number(starts.find(e => e.params.url.includes('nexttime-measure=cold-end'))?.time);
  const warmEnd = Number(starts.find(e => e.params.url.includes('nexttime-measure=warm-end'))?.time);
  if (!coldEnd || !warmEnd) throw Error('Missing measurement boundaries');
  const scripts = starts.filter(e => e.params.url === `${base}/sw.js`).map(start => {
    const events = raw.events.filter(e => e.source.id === start.source.id);
    const byteEvents = events.filter(e => typeof e.params?.byte_count === 'number');
    return { phase: Number(start.time) < coldEnd ? 'cold' : Number(start.time) < warmEnd ? 'cached-reopen' : 'after',
      byteCounters: Object.fromEntries([...new Set(byteEvents.map(e => names[e.type]))].map(name => [name,
        byteEvents.filter(e => names[e.type] === name).reduce((sum, e) => sum + e.params.byte_count, 0)])),
      events: [...new Set(events.map(e => names[e.type]))],
      statuses: events.flatMap(e => Array.isArray(e.params?.headers) ? e.params.headers.filter(h => /^HTTP\//.test(h)) : []),
    };
  });
  const result = { measuredAt: new Date().toISOString(), origin: base, scope: 'Fresh isolated Chrome; homepage only; public SW registration/update script response-body byte counters. Raw log deleted.', scripts };
  await writeFile('artifacts/pwa-worker-update-transfer.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally { await browser?.close(); await rm(folder, { recursive: true, force: true }); }
