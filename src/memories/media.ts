import { isPhoto } from './photo-metadata';
const maxCopySize = 128 * 1024 * 1024;

export async function prepareAttachment(file: File, progress: (status: string) => void, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (isPhoto(file)) {
    if (file.size > 24 * 1024 * 1024) throw new Error('单张图片上限为 24 MB。');
    // Copy the bytes so local storage does not depend on the selected source file.
    const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
    const mime = file.type.startsWith('image/') ? file.type : `image/${({ jpg: 'jpeg', tif: 'tiff' } as Record<string,string>)[extension] ?? extension}`;
    return { name: file.name, blob: new Blob([await file.arrayBuffer()], { type: mime }) };
  }
  if (!file.type.startsWith('video/') && !/\.(mov|mp4|m4v|webm)$/i.test(file.name)) throw new Error('请选择照片或视频。');
  const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle('nexttime-memory-transcode', { create: true });
  const worker = new Worker(new URL('../media/convert.worker.ts', import.meta.url), { type: 'module' });
  let report: { id: string; filename: string } | undefined;
  let abort: (() => void) | undefined;
  try {
    report = await new Promise((resolve, reject) => {
      abort = () => { worker.terminate(); reject(new DOMException('Cancelled', 'AbortError')); };
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      worker.onerror = () => reject(new Error('浏览器未能启动视频压缩。'));
      worker.onmessageerror = () => reject(new Error('无法读取视频压缩结果。'));
      worker.onmessage = ({ data }) => {
        if (data.type === 'progress') progress(`正在压缩 ${file.name} · ${Math.round(data.progress * 100)}%`);
        if (data.type === 'done') resolve(data.report);
        if (data.type === 'error' || data.type === 'cancelled') reject(new Error(data.message || '视频压缩未完成。'));
      };
      worker.postMessage({ type: 'convert', file, resolution: 720, destination: 'memory' });
    });
    const copy = await (await directory.getFileHandle(report!.filename)).getFile();
    if (copy.size > maxCopySize) throw new Error('720p 副本超过 128 MB，请剪短视频后重试。');
    return { name: file.name.replace(/\.[^.]+$/, '') + '.mp4', blob: new Blob([await copy.arrayBuffer()], { type: 'video/mp4' }) };
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
    if (report) await Promise.allSettled([directory.removeEntry(report.filename), directory.removeEntry(`${report.id}.json`)]);
  }
}
