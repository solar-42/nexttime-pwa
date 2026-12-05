import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const browser=await chromium.launch({channel:'chrome',headless:true});
const context=await browser.newContext({acceptDownloads:true});
const page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const origin=process.env.PWA_TEST_ORIGIN??'http://127.0.0.1:4173';
const fixture=process.env.PWA_MEDIA_FIXTURE??'.local/media-fixtures/synthetic-3s.mp4';
const lifecycleFixture=process.env.PWA_MEDIA_LIFECYCLE_FIXTURE;
const artifact=process.env.PWA_MEDIA_ARTIFACT??'artifacts/cf-media-browser.json';
const output=process.env.PWA_MEDIA_OUTPUT??'.local/media-output/browser-output.mp4';
const media=page.locator('section[aria-labelledby="media-title"]');
const entries=async()=>page.evaluate(async()=>{
 const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('nexttime-media-probe');
 const names=[];for await(const name of dir.keys())names.push(name);return names.sort();
});
async function startPending(){
 await page.locator('#media-file').setInputFiles(lifecycleFixture);
 await media.getByRole('button',{name:'开始本机压缩'}).click();
 await page.waitForFunction(async()=>{
  const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('nexttime-media-probe');
  const names=[];for await(const name of dir.keys())names.push(name);
  return names.filter(name=>name.endsWith('.mp4')).length===2&&names.filter(name=>name.endsWith('.json')).length===1;
 },null,{timeout:10000});
}
try{
 await page.goto(new URL('/validation.html', origin).href);
 await page.locator('#draft').fill('离线恢复合成测试 🎵');await page.getByRole('button',{name:'保存草稿',exact:true}).click();
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
 await page.locator('#media-file').setInputFiles(fixture);
 await page.getByRole('button',{name:'开始本机压缩'}).click();
 await page.waitForFunction(()=>!document.querySelector('#media-file').disabled,null,{timeout:300000});
 const status=await page.locator('section[aria-labelledby="media-title"] [role="status"]').textContent();
 assert.match(status,/副本已落盘/);
 const report=await page.evaluate(async()=>{
  const dir=await(await navigator.storage.getDirectory()).getDirectoryHandle('nexttime-media-probe');
  const files=[];for await(const[name,handle]of dir.entries())if(name.endsWith('.json'))files.push(JSON.parse(await(await handle.getFile()).text()));
  return files[0];
 });
 await page.getByRole('button',{name:'播放本机副本'}).first().click();
 await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
 await page.locator('video').evaluate(video=>video.play());
 await page.waitForFunction(()=>document.querySelector('video')?.currentTime>.15);
 const playback=await page.locator('video').evaluate(video=>{video.pause();return {duration:video.duration,width:video.videoWidth,height:video.videoHeight,currentTime:video.currentTime,error:video.error?.code??null};});
 assert.equal(playback.error,null);
 const downloadPromise=page.waitForEvent('download');await page.getByRole('link',{name:'下载当前副本'}).click();const download=await downloadPromise;
 await mkdir('.local/media-output',{recursive:true});await download.saveAs(output);
 await context.setOffline(true);await page.reload();
 await page.waitForFunction(()=>document.querySelector('#draft')?.value==='离线恢复合成测试 🎵');
 await page.getByRole('button',{name:'播放本机副本'}).first().waitFor();
 await page.getByRole('button',{name:'播放本机副本'}).first().click();await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
 const lifecycle={};
 if(lifecycleFixture){
  await context.setOffline(false);
  const completed=await entries();
  await startPending();await media.getByRole('button',{name:'取消',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('#media-file').disabled);
  assert.match(await media.getByRole('status').textContent(),/已取消/);
  assert.deepEqual(await entries(),completed);lifecycle.cancelAfterFileOpened='pass';
  await startPending();
  const other=await context.newPage();await other.goto(new URL('/validation.html', origin).href);
  await other.getByRole('button',{name:'播放本机副本'}).first().waitFor();
  assert.equal((await entries()).length,completed.length+1);lifecycle.activeOutputSurvivesOtherTab='pass';
  await other.close();
  await page.reload();await media.getByRole('button',{name:'播放本机副本'}).first().waitFor();
  assert.deepEqual(await entries(),completed);lifecycle.reloadRemovesInterruptedOutput='pass';
 }
 const evidence={checkedAt:new Date().toISOString(),browser:browser.version(),fixture,report,playback,offlineReloadDraft:'pass',offlineReloadMedia:'pass',lifecycle,errors,limitation:'Isolated desktop headless Chrome; no iPhone, Safari, subjective audio/colour assessment, or cloud upload.'};
 assert.deepEqual(errors,[]);
 await mkdir('artifacts',{recursive:true});await writeFile(artifact,JSON.stringify(evidence,null,2));console.log(JSON.stringify(evidence,null,2));
}finally{await browser.close();}
