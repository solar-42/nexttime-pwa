import type { Fragment, ShareContent } from './store';
import type { ExportOptions, ImportedItem } from './archive/model';
import type { TransferOptions } from './archive/container';
export type { ExportOptions, ImportedItem };
export interface ReadShareResult { content:ShareContent; signature:string; attachments:ImportedItem['attachments']; items:ImportedItem[]; original:File; manifest:any; legacy:boolean }

export function safeLink(value: string): string | null {
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export async function shareFile(content: ShareContent, options: ExportOptions = {}):Promise<File> {
  const [{buildContent},{encodeArchive}] = await Promise.all([import('./archive/model'),import('./archive/container')]);
  const archive = await buildContent(content,options);
  const body = await encodeArchive(archive.content,archive.blobs,options);
  return new File([body], `${content.title.replace(/[\\/:*?"<>|]/g, '_').slice(0,60) || 'NextTime'}.nexttime`, {type:'application/octet-stream'});
}
export async function readShareFile(file: File, options:TransferOptions = {}):Promise<ReadShareResult> {
  options.signal?.throwIfAborted();
  if (await file.slice(0,8).text() === 'NTIME002') {
    const [{decodeArchive},{projectArchive}] = await Promise.all([import('./archive/container'),import('./archive/model')]);
    const archive=await decodeArchive(file,options);
    const items=projectArchive(archive);
    return {...items[0],items,signature:archive.manifest.contentSha256,manifest:archive.manifest,original:file,legacy:false};
  }
  const legacy=await readLegacyFile(file);
  options.signal?.throwIfAborted();
  const item={key:legacy.signature,content:legacy.content,attachments:[]};
  return {...legacy,attachments:[],items:[item],original:file,manifest:null,legacy:true};
}

async function readLegacyFile(file: File): Promise<{ content: ShareContent; signature: string }> {
  if (file.size > 4 * 1024 * 1024) throw new Error('无法识别为新版 NextTime 文件；旧 PWA JSON 文件上限为 4 MiB。');
  const raw = await file.text();
  const {parseJson}=await import('./archive/vendor/validator.js');
  const data = parseJson(raw);
  const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
  const strings = (value: unknown, count: number, max: number) => Array.isArray(value) && value.length <= count && value.every(item => text(item, max));
  const validFragment = (item: unknown): item is Fragment => {
    if (!item || typeof item !== 'object') return false;
    const entry = item as Record<string, unknown>;
    return text(entry.id, 100) && text(entry.title, 160) && text(entry.text, 10000) &&
      text(entry.place, 160) && text(entry.time, 32) &&
      (entry.stage === undefined || ['plan', 'travel', 'show', 'after', 'other'].includes(String(entry.stage))) && text(entry.link, 3000) && (!entry.link || Boolean(safeLink(entry.link)));
  };
  if (!data || data.format !== 'nexttime-pwa' || data.version !== 1 ||
      !text(data.title, 160) || !data.title.trim() || !text(data.location, 400) ||
      (data.date !== null && (!text(data.date, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(data.date))) ||
      !strings(data.songs, 100, 400) || !strings(data.links, 100, 3000) || !data.links.every(safeLink) ||
      !text(data.note, 10000) || !Array.isArray(data.fragments) || data.fragments.length > 250 || !data.fragments.every(validFragment)) {
    throw new Error('无法识别这份 NextTime PWA 分享文件。');
  }
  const content = { title: data.title, date: data.date, location: data.location, songs: data.songs,
    links: data.links, note: data.note, fragments: data.fragments.map(({ id, title, text, time, place, link, stage }: Fragment) => ({ id, title, text, time, place, link, stage })) };
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(content)));
  const signature = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  return { content, signature };
}

export function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function fragmentImage(title: string, fragment: Fragment, photo?: Blob) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器无法生成图片。');
  const font = '28px system-ui';
  const wrap = (text: string) => {
    context.font = font;
    return text.split('\n').flatMap(paragraph => {
      const lines = [''];
      for (const char of paragraph) {
        const last = lines.length - 1;
        if (context.measureText(lines[last] + char).width > 776) lines.push(char);
        else lines[last] += char;
      }
      return lines;
    });
  };
  const lines = [title, fragment.title, [fragment.time.replace('T', ' '), fragment.place].filter(Boolean).join(' · '), '', fragment.text]
    .flatMap(wrap);
  if (lines.length > 200) throw new Error('片段太长，请使用分享文件。');
  const bitmap = photo ? await createImageBitmap(photo).catch(() => null) : null;
  const width = 900;
  const imageWidth = bitmap ? Math.min(776, bitmap.width, 760 * bitmap.width / bitmap.height) : 0;
  const imageHeight = bitmap ? imageWidth * bitmap.height / bitmap.width : 0;
  canvas.width = width;
  canvas.height = 150 + lines.length * 42 + (bitmap ? imageHeight + 38 : 0);
  context.fillStyle = '#f5f1e9';
  context.fillRect(0, 0, width, canvas.height);
  context.fillStyle = '#253c35';
  context.font = 'bold 27px system-ui';
  context.fillText('NextTime · 现场回忆', 62, 65);
  context.font = font;
  lines.forEach((line, index) => context.fillText(line, 62, 136 + index * 42));
  if (bitmap) {
    context.drawImage(bitmap, 62, 130 + lines.length * 42, imageWidth, imageHeight);
    bitmap.close();
  }
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('无法生成长图。');
  return new File([blob], 'NextTime-片段.png', { type: 'image/png' });
}
