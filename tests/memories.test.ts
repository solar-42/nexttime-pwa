import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryStore, matchesMemoryCategory } from '../src/memories/store';

let store: MemoryStore;
beforeEach(() => { store = new MemoryStore(`memories-test-${crypto.randomUUID()}`); });
afterEach(async () => { await store.delete(); });

test('reopens a name-only memory without borrowing event details or attendance', async () => {
  await store.create({ name: '第一场', date: '2026-09-03', city: '上海', venue: '音乐厅', attendedInPerson: true });
  const created = await store.create({ name: '  第二场  ' });
  store.close();
  await store.open();

  expect(await store.list()).toContainEqual(created);
  expect(created.event).toMatchObject({ name: '第二场', date: null, city: null, venue: null });
  expect(created.memory).toMatchObject({ eventId: created.event.id, note: '', attendedInPerson: false, watchedOnline: false });
  expect(matchesMemoryCategory(created.memory, 'all')).toBe(true);
  expect(matchesMemoryCategory(created.memory, 'pending')).toBe(false);
});

test('blank names do not create records and writing alone does not mark attendance', async () => {
  await expect(store.create({ name: '  ', note: '文字' })).rejects.toThrow();
  expect(await store.list()).toEqual([]);

  const { event, memory } = await store.create({ name: '演出', note: '第一行\n\n第二行', wished: true });
  expect(memory).toMatchObject({ note: '第一行\n\n第二行', attendedInPerson: false, watchedOnline: false });
  expect(matchesMemoryCategory(memory, 'pending')).toBe(true);
  expect(matchesMemoryCategory(memory, 'wish')).toBe(true);

  const attended = await store.update(event.id, { attendedInPerson: true, watchedOnline: true });
  expect(matchesMemoryCategory(attended, 'wish')).toBe(false);
  const organized = await store.update(event.id, { organized: true });
  expect(matchesMemoryCategory(organized, 'pending')).toBe(false);
  const updated = await store.update(event.id, { attendedInPerson: false });
  expect(updated).toMatchObject({ watchedOnline: true, organized: true, note: memory.note });
  expect(await store.list()).toEqual([{ event, memory: updated }]);
});

test('public concerts stay out of personal history until recorded and preserve local changes after a second visit', async () => {
  const source = { id: 'fddm-live-0001', name: '公共演出', date: '2026-09-03', city: '上海', venue: null };
  expect(await store.list()).toEqual([]);
  const entry = await store.openConcert(source, { wished: true });
  await store.updateDetails(entry.event.id, { name: '我的名称', note: '我的回忆' });
  await store.openConcert(source, { attendedInPerson: true, watchedOnline: true });
  expect(await store.list()).toMatchObject([{ event: { name: '我的名称' }, memory: {
    note: '我的回忆', attendedInPerson: true, watchedOnline: true, wished: false,
  } }]);
});

test('recently deleted records retain their content and cannot be restored after 30 days', async () => {
  const { event } = await store.create({ name: '我的演出', note: '笔记' });
  const now = Date.now();
  await store.trash(event.id, now);
  expect(await store.list(now)).toEqual([]);
  expect(await store.listTrash(now)).toHaveLength(1);
  await store.restore(event.id, now);
  expect((await store.list(now))[0].memory.note).toBe('笔记');
  await store.trash(event.id, now);
  const expired = now + 30 * 86400000;
  await expect(store.restore(event.id, expired)).rejects.toThrow();
  expect(await store.listTrash(expired)).toEqual([]);
});


test('opens a real version-one database without losing the original record', async () => {
  const legacy = new Dexie(store.name);
  legacy.version(1).stores({ events: 'id', memories: 'eventId' });
  const event = { id: crypto.randomUUID(), name: '旧版本的一场', date: null, city: null, venue: null };
  const memory = { eventId: event.id, note: '旧备忘', watchedOnline: true, attendedInPerson: false,
    wished: false, organized: true, createdAt: '2026-11-28T08:00:00.000Z' };
  try {
    await legacy.table('events').add(event);
    await legacy.table('memories').add(memory);
  } finally { legacy.close(); }
  expect(await store.list()).toEqual([{ event, memory }]);
  expect(await store.listAttachments(event.id)).toEqual([]);
  const fragment = { id: crypto.randomUUID(), title: '补写的片段', text: '', time: '', place: '', link: '' };
  await store.saveFragment(event.id, fragment);
  expect((await store.list())[0].memory).toMatchObject({ note: memory.note, organized: false, fragments: [fragment] });
});

test('permanent deletion requires trash and removes its media without touching other memories', async () => {
  const a = await store.create({ name: '删除的回忆' });
  const b = await store.create({ name: '保留的回忆' });
  await store.saveFragment(a.event.id, { id: 'fragment', title: '现场', text: '文字', time: '', place: '', link: '' }, [{ name: 'photo.jpg', blob: new Blob(['photo']) }]);
  await expect(store.permanentlyDelete(a.event.id)).rejects.toThrow();
  await store.trash(a.event.id);
  await store.permanentlyDelete(a.event.id);
  expect(await store.listTrash()).toEqual([]);
  expect(await store.listAttachments(a.event.id)).toEqual([]);
  expect((await store.list()).map(item => item.event.id)).toEqual([b.event.id]);
  await expect(store.restore(a.event.id)).rejects.toThrow();
});
