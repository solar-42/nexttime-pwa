/** Clear only this origin's local storage. This never requests a cloud deletion. */
export async function resetLocalData(): Promise<void> {
  // Enumerate first so permission failures are reported rather than silently skipped.
  const databases = typeof indexedDB.databases === 'function'
    ? (await indexedDB.databases()).flatMap(db => db.name ? [db.name] : [])
    : ['nexttime-pwa-memories', 'nexttime-pwa-validation-v1', 'nexttime-pwa-sharing-drafts'];
  const root = typeof navigator.storage?.getDirectory === 'function' ? await navigator.storage.getDirectory() : undefined;
  const cacheNames = typeof caches !== 'undefined' ? await caches.keys() : [];
  const registrations = navigator.serviceWorker ? await navigator.serviceWorker.getRegistrations() : [];
  for (const name of databases) {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      const timeout = setTimeout(() => reject(Error('其他窗口仍在使用本机数据，请关闭它们后重试。')), 10000);
      request.onsuccess = () => { clearTimeout(timeout); resolve(); };
      request.onerror = () => { clearTimeout(timeout); reject(Error('本机数据库清理未完成，请关闭其他窗口后重试。')); };
      // A blocked request can proceed once the other window closes its connection.
    });
  }
  if (root) {
    const entries: string[] = [];
    for await (const name of (root as FileSystemDirectoryHandle & {keys(): AsyncIterable<string>}).keys()) entries.push(name);
    for (const name of entries) await root.removeEntry(name, { recursive: true });
  }
  // Unregister before removing caches so idle workers no longer receive update checks.
  for (const registration of registrations) await registration.unregister();
  for (const name of cacheNames) await caches.delete(name);
  localStorage.clear();
  sessionStorage.clear();
}
