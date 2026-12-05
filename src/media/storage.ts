export const mediaDirectory = 'nexttime-media-probe';
export const outputIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const outputLock = (id:string) => `${mediaDirectory}:${id}`;

export async function removeInterruptedOutputs(dir:FileSystemDirectoryHandle, names:string[]) {
 if (!navigator.locks) return;
 for (const name of names) {
  if (!name.endsWith('.mp4') && !name.endsWith('.json')) continue;
  const id = name.slice(0,name.lastIndexOf('.'));
  if (!outputIdPattern.test(id)) continue;
  await navigator.locks.request(outputLock(id), {ifAvailable:true}, async lock => {
   if (!lock) return;
   const file = await dir.getFileHandle(`${id}.mp4`).catch(error => {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null;
    throw error;
   });
   const metadata = await dir.getFileHandle(`${id}.json`).catch(error => {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null;
    throw error;
   });
   if (file && metadata && (await (await metadata.getFile()).text()).trim()) return;
   if (file) await dir.removeEntry(`${id}.mp4`);
   if (metadata) await dir.removeEntry(`${id}.json`);
  });
 }
}
