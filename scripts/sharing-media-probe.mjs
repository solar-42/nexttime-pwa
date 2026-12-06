// Synthetic media only. Requires local Vite, Chrome, ffmpeg/ffprobe; does not upload anything.
import {chromium} from 'playwright';
import sharp from 'sharp';
import {build} from 'esbuild';
import {mkdir,readFile,writeFile,mkdtemp} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
const root=resolve('artifacts/public-sharing/browser');await mkdir(root,{recursive:true});
const raw=Buffer.alloc(40*20*3);for(let y=0;y<20;y++)for(let x=0;x<40;x++){const p=(y*40+x)*3;raw[p]=x<20?255:0;raw[p+2]=x<20?0:255;}
const jpg=await sharp(raw,{raw:{width:40,height:20,channels:3}}).withMetadata({orientation:6}).withExif({IFD0:{Make:'SECRET_DEVICE'},IFD3:{GPSLatitudeRef:'N',GPSLatitude:'31/1 12/1 0/1'}}).jpeg().toBuffer();
await writeFile(join(root,'rotated.jpg'),jpg);
const png=await sharp(raw,{raw:{width:40,height:20,channels:3}}).withExif({IFD0:{Make:'SECRET_DEVICE'}}).png().toBuffer();
const webp=await sharp(raw,{raw:{width:40,height:20,channels:3}}).withExif({IFD0:{Make:'SECRET_DEVICE'}}).webp().toBuffer();
const temp=await mkdtemp(join(tmpdir(),'nexttime-publication-fixture-'));
await build({stdin:{resolveDir:process.cwd(),contents:`import {shareFile} from './src/memories/transfer.ts';import {readFileSync,writeFileSync} from 'node:fs';
 const f={id:crypto.randomUUID(),title:'',text:'浏览器公开流程测试',time:'2026-12-06T20:00',place:'SECRET_PLACE',link:''};
 const file=await shareFile({title:'合成现场回忆',date:'2026-12-06',location:'上海',songs:[],links:[],note:'SECRET_NOTE',fragments:[f]}, {attachments:[{id:crypto.randomUUID(),owner:'test',fragmentId:f.id,name:'PRIVATE_CAMERA.jpg',blob:new Blob([readFileSync(${JSON.stringify(join(root,'rotated.jpg'))})],{type:'image/jpeg'})}]});writeFileSync(${JSON.stringify(join(root,'input.nexttime'))},new Uint8Array(await file.arrayBuffer()));`},bundle:true,platform:'node',format:'esm',outfile:join(temp,'fixture.mjs')});
execFileSync(process.execPath,[join(temp,'fixture.mjs')]);
const browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});const page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));const network=[];page.on('request',r=>{if(['POST','PUT','PATCH'].includes(r.method()))network.push(r.url());});
try{
 await page.goto((process.env.PWA_TEST_ORIGIN??'http://127.0.0.1:4188')+'/#publish');await page.getByRole('heading',{name:'准备公开回忆',exact:true}).waitFor();
 const opfs=await page.evaluate(async()=>{const {storeSourceFile,readSourceFile,removeSourceFile}=await import('/src/sharing/source-storage.ts');const bytes=new Uint8Array(9*1024*1024);bytes[bytes.length-1]=42;const source=new File([bytes],'synthetic.nexttime');const row=await storeSourceFile('synthetic',source,new AbortController().signal);if(!row.opfsName)throw Error('OPFS was not used');const stored=new Uint8Array(await(await readSourceFile(row)).arrayBuffer());if(stored.length!==bytes.length||stored[stored.length-1]!==42)throw Error('OPFS bytes changed');await removeSourceFile(row);try{await readSourceFile(row);throw Error('deleted source still readable');}catch(error){if(!error.message.includes('缺失'))throw error;}return 'pass';});
 const results=[];
 for(const [name,mime,bytes]of [['jpeg','image/jpeg',jpg],['png','image/png',png],['webp','image/webp',webp]]){
  const result=await page.evaluate(async({mime,bytes})=>{
   const {prepareMedia}=await import('/src/sharing/media/client.ts');const {inspectImage}=await import('/src/sharing/media/inspect.ts');
   const blob=new Blob([new Uint8Array(bytes)],{type:mime});const result=await prepareMedia({assetId:'fixture',blob,kind:'photo'},{signal:new AbortController().signal});
   const check=await inspectImage(result.blob);const bitmap=await createImageBitmap(result.blob);const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);const top=[...ctx.getImageData(Math.floor(bitmap.width/2),2,1,1).data];const bottom=[...ctx.getImageData(Math.floor(bitmap.width/2),bitmap.height-3,1,1).data];bitmap.close();
   return {...check,top,bottom,bytes:[...new Uint8Array(await result.blob.arrayBuffer())]};
  },{mime,bytes:[...bytes]});assert.equal(result.hasUnexpectedMetadata,false);assert.equal(Buffer.from(result.bytes).includes('SECRET_DEVICE'),false);
  if(name==='jpeg'){assert.equal(result.width,20);assert.equal(result.height,40);assert.ok(result.top[0]>200&&result.bottom[2]>200);}
  await writeFile(join(root,'clean-'+name+(name==='jpeg'?'.jpg':'.png')),Buffer.from(result.bytes));results.push({name,width:result.width,height:result.height,metadata:false});
 }
 await page.locator('input[type=file]').setInputFiles(join(root,'input.nexttime'));await page.locator('[data-fragment]').check();
 await page.getByLabel(/照片 · PRIVATE_CAMERA/).check();await page.getByLabel('封面',{exact:true}).selectOption({label:'PRIVATE_CAMERA.jpg'});
 await page.getByRole('button',{name:'准备公开预览',exact:true}).click();await page.locator('.share-reader').waitFor();
 assert.equal(await page.locator('.share-reader').textContent().then(t=>t.includes('SECRET_')),false);
 assert.equal(await page.getByRole('button',{name:'下载公开副本',exact:true}).isDisabled(),true);
 await page.locator('[data-consent]').check();const wait=page.waitForEvent('download');await page.getByRole('button',{name:'下载公开副本',exact:true}).click();await(await wait).saveAs(join(root,'prepared.nexttime'));
 await page.getByRole('button',{name:'保存本机草稿',exact:true}).click();await page.getByText('草稿已保存到本机。未上传或公开。',{exact:true}).waitFor();
 await page.screenshot({path:join(root,'mobile-preview.png'),fullPage:true});await page.setViewportSize({width:1280,height:900});await page.screenshot({path:join(root,'desktop-preview.png'),fullPage:true});
 await page.reload();await page.getByRole('button',{name:'继续编辑',exact:true}).click();await page.locator('.share-reader').waitFor();assert.equal(await page.locator('[data-consent]').isChecked(),false);
 await page.locator('.share-card img.cover').waitFor();assert.equal(await page.locator('.share-card img.cover').evaluate(i=>i.complete&&i.naturalWidth===20),true);
 assert.equal(network.length,0);assert.deepEqual(errors,[]);
 const report={browser:browser.version(),images:results,rotatedPhoto:'pass',opfs,draftReopen:'pass',consentReset:'pass',networkUploads:network,errors};await writeFile(join(root,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}catch(error){await page.screenshot({path:join(root,'failure.png'),fullPage:true});await writeFile(join(root,'failure.txt'),await page.locator('body').innerText());throw error;}finally{await browser.close();}
