// @vitest-environment happy-dom
import {createApp,nextTick} from 'vue';
import {afterEach,expect,test,vi} from 'vitest';
import PhotoViewer from '../src/memories/PhotoViewer.vue';
import {fitPhoto,constrainPhoto,zoomPhoto} from '../src/memories/photo-view';
let dispose:(()=>void)|undefined;
afterEach(()=>{dispose?.();dispose=undefined;vi.restoreAllMocks();vi.unstubAllGlobals();});
test('fits portrait and landscape images and bounds pan/zoom without losing the focal point',()=>{
 expect(fitPhoto(4000,2000,400,600)).toEqual({width:400,height:200});
 expect(fitPhoto(2000,4000,400,600)).toEqual({width:300,height:600});
 const bounds={width:400,height:300,imageWidth:400,imageHeight:300};
 const zoomed=zoomPhoto({scale:1,x:0,y:0},2,{x:50,y:20},bounds);
 expect(zoomed).toEqual({scale:2,x:-50,y:-20});
 expect(constrainPhoto({scale:2,x:900,y:-900},bounds)).toEqual({scale:2,x:200,y:-150});
 expect(zoomPhoto(zoomed,1,{x:0,y:0},bounds)).toEqual({scale:1,x:0,y:0});
 expect(zoomPhoto(zoomed,20,{x:0,y:0},bounds).scale).toBe(5);
});
async function mount(){
 vi.stubGlobal('ResizeObserver',class{observe(){} disconnect(){}});
 vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test-photo');
 const revoke=vi.spyOn(URL,'revokeObjectURL').mockImplementation(()=>{});
 const root=document.createElement('div');document.body.append(root);
 const app=createApp(PhotoViewer);const viewer=app.mount(root) as unknown as {open:(photo:{name:string;blob:Blob})=>void;close:()=>void};
 dispose=()=>{app.unmount();root.remove();};
 const blob=new Blob(['original photo bytes'],{type:'image/jpeg'});viewer.open({name:'现场.jpg',blob});await nextTick();
 return {root,viewer,blob,revoke};
}
function button(root:HTMLElement,text:string){return [...root.querySelectorAll('button')].find(b=>b.textContent?.trim()===text)!;}
test('opens a named modal, shares the actual image file and releases its owned URL on close',async()=>{
 const share=vi.fn(async()=>{});vi.stubGlobal('navigator',{canShare:()=>true,share});
 const {root,blob,viewer,revoke}=await mount();expect(root.querySelector('dialog[open]')?.getAttribute('aria-label')).toBe('全屏查看照片');
 button(root,'系统分享').click();await nextTick();await nextTick();
 const file=share.mock.calls[0][0].files[0];expect(file.name).toBe('现场.jpg');expect(file.type).toBe('image/jpeg');expect(file.size).toBe(blob.size);
 viewer.close();await nextTick();expect(root.querySelector('dialog[open]')).toBeNull();expect(revoke).toHaveBeenCalledWith('blob:test-photo');
});
test('handles cancelled and unsupported system sharing without losing the viewer or downloading implicitly',async()=>{
 const share=vi.fn(async()=>{throw new DOMException('cancel','AbortError');});vi.stubGlobal('navigator',{canShare:()=>true,share});
 const {root}=await mount();button(root,'系统分享').click();await nextTick();await nextTick();expect(root.textContent).not.toContain('无法');
 vi.stubGlobal('navigator',{canShare:()=>false,share});button(root,'系统分享').click();await nextTick();
 expect(root.textContent).toContain('下载图片');expect(root.querySelector('dialog[open]')).not.toBeNull();expect(share).toHaveBeenCalledTimes(1);
});
test('downloads the original image through a named download link',async()=>{
 vi.stubGlobal('navigator',{});const {root}=await mount();
 let name='';let href='';vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(){name=this.download;href=this.href;});
 button(root,'下载图片').click();await nextTick();expect(name).toBe('现场.jpg');expect(href).toBe('blob:test-photo');
});

test('pinches and pans the image, then resets with the fit control',async()=>{
 const {root}=await mount();const stage=root.querySelector<HTMLElement>('.photo-stage')!;
 vi.spyOn(stage,'getBoundingClientRect').mockReturnValue({left:0,top:0,width:400,height:300,right:400,bottom:300,x:0,y:0,toJSON(){}});
 stage.setPointerCapture=vi.fn();stage.hasPointerCapture=()=>false;
 const image=root.querySelector('img')!;Object.defineProperties(image,{naturalWidth:{value:800},naturalHeight:{value:600}});image.dispatchEvent(new Event('load'));await nextTick();
 const pointer=(type:string,id:number,x:number,y:number)=>stage.dispatchEvent(new PointerEvent(type,{pointerId:id,pointerType:'touch',clientX:x,clientY:y,bubbles:true}));
 pointer('pointerdown',1,150,150);pointer('pointerdown',2,250,150);pointer('pointermove',1,100,150);pointer('pointermove',2,300,150);await nextTick();
 expect(root.querySelector('output')?.textContent).toBe('200%');
 pointer('pointerup',2,300,150);pointer('pointermove',1,140,180);await nextTick();expect(image.style.transform).toContain('translate(40px, 30px)');
 pointer('pointerup',1,140,180);button(root,'适应屏幕').click();await nextTick();expect(root.querySelector('output')?.textContent).toBe('100%');
 image.dispatchEvent(new Event('error'));await nextTick();expect(root.textContent).toContain('仍可分享或下载原文件');
});
