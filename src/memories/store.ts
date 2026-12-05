import type { CatalogSnapshot, ConcertType } from './catalog';
import { validPoint, type Point } from './places';
import Dexie, { type EntityTable } from 'dexie';
import type { ReadShareResult } from './transfer';
import type { PublicRelease } from '../public-catalog/types';

export interface LocalEvent {
  id: string;
  name: string;
  date: string | null;
  city: string | null;
  venue: string | null;
  concertId?: string;
  mapUrl?: string;
  address?: string;
  point?: Point | null;
  type?: ConcertType | null;
  region?: string | null;
}

export interface Fragment {
  id: string;
  title: string;
  text: string;
  time: string;
  place: string;
  link: string;
  sourceOccurrence?: {precision:string;value:string|null;timeZone:string|null};
  sourceLinks?: {title:string;url:string}[];
  attribution?: {authorId:null;objectId:string|null;revisionId:string|null;description:string;url:string|null}[];
  stage?: 'plan' | 'travel' | 'show' | 'after' | 'other';
}

export interface Attachment {
  id: string;
  owner: string;
  fragmentId: string;
  name: string;
  blob: Blob;
  attribution?: Fragment['attribution'];
}

export interface PersonalMemory {
  eventId: string;
  note: string;
  attendedInPerson: boolean;
  watchedOnline: boolean;
  wished: boolean;
  organized: boolean;
  createdAt: string;
  fragments?: Fragment[];
  deletedAt?: number;
}

export interface MemoryEntry { event: LocalEvent; memory: PersonalMemory }
export type MemoryCategory = 'all' | 'pending' | 'wish';
export type MemoryFlags = Pick<PersonalMemory, 'attendedInPerson' | 'watchedOnline' | 'wished' | 'organized'>;
export type EventDetails = Pick<LocalEvent, 'name' | 'date' | 'city' | 'venue' | 'mapUrl' | 'address' | 'point' | 'type' | 'region'>;
export type ConcertEdit = Partial<EventDetails> & { id: string };
type NewMemory = Pick<LocalEvent, 'name'> & Partial<EventDetails> &
  Partial<Pick<PersonalMemory, 'note' | 'attendedInPerson' | 'watchedOnline' | 'wished'>>;
type Details = Partial<EventDetails> & { note?: string };
export type ShareContent = {
  title: string;
  date: string | null;
  location: string;
  songs: string[];
  links: string[];
  note: string;
  fragments: Fragment[];
};
export interface ReceivedMemory extends ShareContent { id: string; receivedAt: string; signature: string; archiveId?: string }
export const trashLifetime = 30 * 24 * 60 * 60 * 1000;

export function hasAttendance(memory: PersonalMemory): boolean {
  return memory.attendedInPerson || memory.watchedOnline;
}

export function canOrganize(memory: PersonalMemory): boolean {
  return Boolean(memory.note || memory.fragments?.length) || hasAttendance(memory);
}

export function matchesMemoryCategory(memory: PersonalMemory, category: MemoryCategory): boolean {
  if (category === 'pending') return canOrganize(memory) && !memory.organized;
  if (category === 'wish') return memory.wished && !hasAttendance(memory);
  return true;
}

function normalize(memory: PersonalMemory): PersonalMemory {
  if (hasAttendance(memory)) memory.wished = false;
  if (!canOrganize(memory)) memory.organized = false;
  return memory;
}

export class MemoryStore extends Dexie {
  private archives!: EntityTable<{id:string;file:Blob;name:string}, 'id'>;
  private archiveIdentity!: EntityTable<{id:string;authorId:string}, 'id'>;
  private events!: EntityTable<LocalEvent, 'id'>;
  private memories!: EntityTable<PersonalMemory, 'eventId'>;
  private attachments!: EntityTable<Attachment, 'id'>;
  private received!: EntityTable<ReceivedMemory, 'id'>;
  private concertEdits!: EntityTable<ConcertEdit, 'id'>;
  private publicCatalog!: EntityTable<{ id: string; snapshot: CatalogSnapshot }, 'id'>;
  private publicReleases!: EntityTable<PublicRelease, 'id'>;

  constructor(name = 'nexttime-pwa-memories') {
    super(name);
    this.version(1).stores({ events: 'id', memories: 'eventId' });
    this.version(2).stores({ events: 'id', memories: 'eventId', attachments: 'id, owner', received: 'id, &signature' });
    this.version(3).stores({ publicCatalog: 'id' });
    this.version(4).stores({ concertEdits: 'id' });
    this.version(5).stores({ publicReleases: 'id' });
    this.version(6).stores({ archives:'id', archiveIdentity:'id' });
  }

  readPublicRelease() { return this.publicReleases.get('fddm'); }

  async installPublicRelease(candidate: PublicRelease, snapshot: CatalogSnapshot, expectedHash?: string, signal?: AbortSignal) {
    await this.transaction('rw', this.publicReleases, this.publicCatalog, this.events, this.concertEdits, async () => {
      signal?.throwIfAborted();
      const current = await this.readPublicRelease();
      if (current?.manifestSha256 !== expectedHash) throw Error('另一页面已更新公共资料，请重新检查。');
      if (current && candidate.releaseVersion <= current.releaseVersion) throw Error('不能回退公共资料版本。');
      const old = await this.readCatalog();
      if (old && !old.releaseVersion) await this.publicCatalog.put({id:'legacy-performances',snapshot:old});
      for (const event of await this.events.toArray()) {
        const target = event.concertId && candidate.aliases[event.concertId];
        if (target) await this.events.put({...event,concertId:target});
      }
      for (const edit of await this.concertEdits.toArray()) {
        const target = candidate.aliases[edit.id];
        if (target && !await this.concertEdits.get(target)) await this.concertEdits.put({...edit,id:target});
      }
      await this.publicCatalog.put({id:'performances',snapshot});
      await this.publicReleases.put(candidate);
      signal?.throwIfAborted();
    });
  }

  async readCatalog(): Promise<CatalogSnapshot | undefined> {
    return (await this.publicCatalog.get('performances'))?.snapshot;
  }

  async saveCatalog(candidate: CatalogSnapshot): Promise<CatalogSnapshot> {
    return this.transaction('rw', this.publicCatalog, async () => {
      const current = await this.readCatalog();
      if (current && candidate.version <= current.version) return current;
      await this.publicCatalog.put({ id: 'performances', snapshot: candidate });
      return candidate;
    });
  }

  listConcertEdits() { return this.concertEdits.toArray(); }

  async saveConcertEdit(edit: ConcertEdit, memory?: { id: string; note: string }) {
    if (edit.name !== undefined && !edit.name.trim()) throw new Error('请输入演出名称。');
    if (edit.point && !validPoint(edit.point)) throw new Error('坐标超出范围。');
    await this.transaction('rw', this.concertEdits, this.memories, async () => {
      if (Object.keys(edit).length > 1) await this.concertEdits.put(edit);
      else await this.concertEdits.delete(edit.id);
      if (memory) {
        const current = await this.requireActive(memory.id);
        await this.memories.put(normalize({ ...current, note: memory.note }));
      }
    });
  }

  clearConcertEdit(id: string) { return this.concertEdits.delete(id); }

  private newMemory(eventId: string, input: Partial<NewMemory> = {}): PersonalMemory {
    return normalize({
      eventId, note: input.note?.trim() ?? '',
      attendedInPerson: input.attendedInPerson ?? false,
      watchedOnline: input.watchedOnline ?? false,
      wished: input.wished ?? false,
      organized: false, createdAt: new Date().toISOString(),
    });
  }

  async create(input: NewMemory): Promise<MemoryEntry> {
    const name = input.name.trim();
    if (!name) throw new Error('演出名称不能为空');
    const event: LocalEvent = {
      id: crypto.randomUUID(), name, date: input.date || null,
      city: input.city?.trim() || null, venue: input.venue?.trim() || null,
      mapUrl: input.mapUrl?.trim(), address: input.address?.trim(), point: input.point,
      type: input.type, region: input.region,
    };
    const memory = this.newMemory(event.id, input);
    await this.transaction('rw', this.events, this.memories, async () => {
      await this.events.add(event);
      await this.memories.add(memory);
    });
    return { event, memory };
  }

  async openConcert(source: LocalEvent, flags: Partial<MemoryFlags> = {}): Promise<MemoryEntry> {
    return this.transaction('rw', this.events, this.memories, async () => {
      const linked = await this.events.filter(event => event.concertId === source.id).first();
      const event = linked ?? await this.events.get(source.id) ?? { ...source, concertId: source.id };
      const current = await this.memories.get(event.id) ?? this.newMemory(event.id);
      if (current.deletedAt !== undefined) throw new Error('这场回忆在最近删除中，请先恢复。');
      const memory = normalize({ ...current, ...flags });
      await this.events.put(event);
      await this.memories.put(memory);
      return { event, memory };
    });
  }

  async list(now = Date.now()): Promise<MemoryEntry[]> {
    await this.expireTrash(now);
    return this.readEntries(false);
  }

  async listTrash(now = Date.now()): Promise<MemoryEntry[]> {
    await this.expireTrash(now);
    return this.readEntries(true);
  }

  private async readEntries(deleted: boolean): Promise<MemoryEntry[]> {
    return this.transaction('r', this.events, this.memories, async () => {
      const memories = (await this.memories.toArray()).filter(memory => (memory.deletedAt !== undefined) === deleted);
      const events = await this.events.bulkGet(memories.map(memory => memory.eventId));
      return memories.flatMap((memory, index) => {
        const event = events[index];
        if (!event) throw new Error('找不到回忆对应的演出');
        return { event, memory };
      }).sort((a, b) => deleted ? (b.memory.deletedAt ?? 0) - (a.memory.deletedAt ?? 0)
        : b.memory.createdAt.localeCompare(a.memory.createdAt));
    });
  }

  private async requireActive(id: string): Promise<PersonalMemory> {
    const current = await this.memories.get(id);
    if (!current || current.deletedAt !== undefined) throw new Error('找不到可编辑的回忆');
    return current;
  }

  async update(eventId: string, flags: Partial<MemoryFlags>): Promise<PersonalMemory> {
    return this.transaction('rw', this.memories, async () => {
      const current = await this.requireActive(eventId);
      const updated = normalize({ ...current, ...flags });
      await this.memories.put(updated);
      return updated;
    });
  }

  async updateDetails(id: string, details: Details): Promise<void> {
    const { note, ...edits } = details;
    if (edits.name !== undefined && !edits.name.trim()) throw new Error('请输入演出名称。');
    if (edits.point && !validPoint(edits.point)) throw new Error('坐标超出范围。');
    await this.transaction('rw', this.events, this.memories, async () => {
      const current = await this.requireActive(id);
      const event = await this.events.get(id);
      if (!event) throw new Error('找不到演出');
      await this.events.put({ ...event, ...edits });
      if (note !== undefined) await this.memories.put(normalize({ ...current, note }));
    });
  }

  async saveFragment(owner: string, fragment: Fragment, files: { name: string; blob: Blob; attribution?:Fragment['attribution'] }[] = []) {
    await this.transaction('rw', this.memories, this.attachments, async () => {
      const memory = await this.requireActive(owner);
      const fragments = [...memory.fragments ?? []];
      const index = fragments.findIndex(item => item.id === fragment.id);
      if (index === -1) fragments.push(fragment);
      else fragments[index] = fragment;
      await this.memories.put({ ...memory, fragments, organized: index !== -1 && !files.length ? memory.organized : false });
      await this.attachments.bulkAdd(files.map(file => ({ ...file, id: crypto.randomUUID(), owner, fragmentId: fragment.id })));
    });
  }

  async removeFragment(owner: string, id: string) {
    await this.transaction('rw', this.memories, this.attachments, async () => {
      const memory = await this.requireActive(owner);
      await this.memories.put(normalize({ ...memory, fragments: memory.fragments?.filter(fragment => fragment.id !== id) }));
      await this.attachments.where('owner').equals(owner).and(file => file.fragmentId === id).delete();
    });
  }

  listAttachments(owner: string) { return this.attachments.where('owner').equals(owner).toArray(); }

  async removeAttachment(owner: string, id: string) {
    await this.transaction('rw', this.memories, this.attachments, async () => {
      await this.requireActive(owner);
      if ((await this.attachments.get(id))?.owner === owner) await this.attachments.delete(id);
    });
  }

  async trash(id: string, now = Date.now()) {
    return this.transaction('rw', this.memories, async () => {
      await this.requireActive(id);
      await this.memories.update(id, { deletedAt: now });
    });
  }

  async restore(id: string, now = Date.now()) {
    return this.transaction('rw', this.memories, async () => {
      const current = await this.memories.get(id);
      if (current?.deletedAt === undefined || now - current.deletedAt >= trashLifetime) throw new Error('此回忆已无法恢复。');
      const { deletedAt: _, ...restored } = current;
      await this.memories.put(restored);
    });
  }

  async permanentlyDelete(id: string) {
    await this.transaction('rw', this.events, this.memories, this.attachments, async () => {
      const current = await this.memories.get(id);
      if (current?.deletedAt === undefined) throw new Error('只能彻底删除最近删除中的回忆。');
      await this.attachments.where('owner').equals(id).delete();
      await this.memories.delete(id);
      await this.events.delete(id);
    });
  }

  private async expireTrash(now: number) {
    return this.transaction('rw', this.events, this.memories, this.attachments, async () => {
      const expired = await this.memories.filter(memory => memory.deletedAt !== undefined && now - memory.deletedAt >= trashLifetime).primaryKeys();
      if (!expired.length) return;
      await this.attachments.where('owner').anyOf(expired).delete();
      await this.memories.bulkDelete(expired);
      await this.events.bulkDelete(expired);
    });
  }

  async transferAuthor(displayName:string) {
    return this.transaction('rw',this.archiveIdentity,async () => {
      let identity=await this.archiveIdentity.get('local');
      if(!identity){identity={id:'local',authorId:crypto.randomUUID()};await this.archiveIdentity.add(identity);}
      return {id:identity.authorId,displayName:displayName.trim() || 'NextTime 用户'};
    });
  }

  async importArchive(input:ReadShareResult,signal?:AbortSignal):Promise<ReceivedMemory[]> {
    signal?.throwIfAborted();
    return this.transaction('rw',this.received,this.attachments,this.archives,async () => {
      signal?.throwIfAborted();
      const saved:ReceivedMemory[]=[];
      if(!await this.archives.get(input.signature))await this.archives.add({id:input.signature,file:input.original,name:input.original.name});
      for(const item of input.items) {
        signal?.throwIfAborted();
        const signature=input.legacy?input.signature:`${input.signature}/${item.key}`;
        const existing=await this.received.where('signature').equals(signature).first();
        if(existing){saved.push(existing);continue;}
        const record:ReceivedMemory={...item.content,id:crypto.randomUUID(),receivedAt:new Date().toISOString(),signature,archiveId:input.signature};
        await this.received.add(record);
        await this.attachments.bulkAdd(item.attachments.map(a=>({...a,id:crypto.randomUUID(),owner:record.id})));
        saved.push(record);
      }
      signal?.throwIfAborted();
      return saved;
    });
  }

  async readReceivedFile(id:string):Promise<File|undefined> {
    const record=await this.received.get(id);
    const archive=record?.archiveId && await this.archives.get(record.archiveId);
    if(archive)return new File([archive.file],archive.name,{type:archive.file.type});
  }

  async importReceived(content: ShareContent, signature: string) {
    return this.transaction('rw', this.received, async () => {
      const existing = await this.received.where('signature').equals(signature).first();
      if (existing) return existing;
      const record = { ...content, id: crypto.randomUUID(), receivedAt: new Date().toISOString(), signature };
      await this.received.add(record);
      return record;
    });
  }

  async listReceived() { return (await this.received.toArray()).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)); }
}
