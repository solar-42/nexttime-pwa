import { LabStore } from '../storage/lab-store';

export interface ProbeResult { name: string; state: 'pass' | 'unavailable' | 'fail'; detail: string }

export async function runProbes(): Promise<ProbeResult[]> {
  const results: ProbeResult[] = [];
  const db = new LabStore('nexttime-probe-' + crypto.randomUUID());
  try {
    const draft = await db.edit('probe', 'draft', { title: 'NextTime 本地验证' });
    db.close(); await db.open();
    const restored = await db.read('probe', 'draft');
    if (restored?.revision !== draft.revision || (await db.pending('probe')).length !== 1) throw Error();
    results.push({ name: 'IndexedDB', state: 'pass', detail: '写入、关闭重开、待同步队列一致。' });
  } catch {
    results.push({ name: 'IndexedDB', state: 'fail', detail: '本地数据库读写未通过；请检查浏览模式与可用空间。' });
  } finally { try { await db.delete(); } catch { /* An unavailable database may not be deletable. */ } }
  if (typeof navigator.storage?.getDirectory !== 'function') {
    results.push({ name: 'OPFS 文件存储', state: 'unavailable', detail: '当前浏览器未提供此能力。' });
  } else {
    let root: FileSystemDirectoryHandle | undefined;
    const name = 'nexttime-probe-' + crypto.randomUUID();
    try {
      root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle(name, { create: true });
      const stream = await file.createWritable();
      await stream.write('NextTime 文件读写验证'); await stream.close();
      if (await (await file.getFile()).text() !== 'NextTime 文件读写验证') throw Error();
      results.push({ name: 'OPFS 文件存储', state: 'pass', detail: '独立测试文件写入、重新读取一致。' });
    } catch {
      results.push({ name: 'OPFS 文件存储', state: 'fail', detail: '测试文件读写失败；尚不能保证媒体落盘。' });
    } finally { try { await root?.removeEntry(name); } catch { /* Never touch user files. */ } }
  }
  return results;
}
