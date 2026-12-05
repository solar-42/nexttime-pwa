import { catalog, type CatalogSnapshot } from './catalog';
import { projectRelease } from '../public-catalog/projection';
import type { MemoryStore } from './store';
export interface CatalogState { snapshot: CatalogSnapshot; status: 'empty'|'cached'|'updating'|'synced'|'error'; message?:string }
/** Local read only: installing/opening the PWA must not start a public download. */
export async function loadLocalCatalog(store:Pick<MemoryStore,'readCatalog'> & Partial<Pick<MemoryStore,'readPublicRelease'>>):Promise<CatalogState> {
 const release=await store.readPublicRelease?.();
 const snapshot=release ? projectRelease(release) : await store.readCatalog();
 return {snapshot:snapshot??catalog,status:snapshot?'cached':'empty'};
}
