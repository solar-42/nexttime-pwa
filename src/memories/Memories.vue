<script setup lang="ts">
import { defineAsyncComponent, computed, inject, nextTick, onMounted, onUnmounted, provide, reactive, ref, shallowRef, watch } from 'vue';
import { useUpdates } from '../updates';
import { catalog as emptyCatalog, concertCity, concertName, concertRegion, concertRegions, concertType, concertTypes, filterConcerts, regionFor, sortConcerts, type Concert, type ConcertType } from './catalog';
import { loadLocalCatalog, type CatalogState } from './catalog-sync';
import { canOrganize, hasAttendance, matchesMemoryCategory, MemoryStore, trashLifetime, type Attachment, type Fragment,
  type ConcertEdit, type EventDetails, type LocalEvent, type MemoryCategory, type MemoryEntry, type MemoryFlags, type ReceivedMemory, type ShareContent } from './store';
import { download, fragmentImage, readShareFile, safeLink, shareFile, type ExportOptions, type ReadShareResult } from './transfer';
import { prepareAttachment } from './media';
import { fillPhotoFields, isPhoto } from './photo-metadata';
import ConcertRows from './ConcertRows.vue';
import ArchivePreview from './ArchivePreview.vue';
const PublicationComposer=defineAsyncComponent(()=>import('../sharing/PublicationComposer.vue'));
const publicationFile=shallowRef<File>();
const publicationBusy=ref(false);
import SmallDialog from './SmallDialog.vue';
import PhotoViewer from './PhotoViewer.vue';
const photoViewer = ref<InstanceType<typeof PhotoViewer>>();
const viewingPhoto = ref(false);
const aboutDialog = ref<InstanceType<typeof SmallDialog>>();
const resetDialog = ref<InstanceType<typeof SmallDialog>>();
const deleteDialog = ref<InstanceType<typeof SmallDialog>>();
const deleting = ref<MemoryEntry | null>(null);
const resetApplication = inject<() => Promise<void>>('reset-application');
const lifecycle = new AbortController();
import { sourceLinkLabel } from './link-label';
import ProfileAvatar from './ProfileAvatar.vue';
import AppHeader from './AppHeader.vue';
import ProfileSettings from './ProfileSettings.vue';
import { palettes, readPreferences, settingsKey, type Profile, type ProfileRole } from './preferences';
import EventMap, { type MapEntry } from './EventMap.vue';
import EventFields, { type DetailsDraft } from './EventFields.vue';
import { cityPoint, validPoint } from './places';
import { amapLink } from '../amap/coordinates';
import MemoryRows from './MemoryRows.vue';
import FootprintList from './FootprintList.vue';
import Icon from './Icon.vue';
import { samplePhoto, developerAvatar } from './assets/images';

const developerSpace = 'https://space.bilibili.com/3493139880872318';

const store = new MemoryStore();
const publicCatalog = shallowRef<CatalogState>({ snapshot: emptyCatalog, status: 'empty' });
const catalog = computed(() => publicCatalog.value.snapshot);
const edits = shallowRef(new Map<string, ConcertEdit>());
const concerts = computed(() => sortConcerts(catalog.value.concerts.map(item => {
  const edit = edits.value.get(item.id);
  if (!edit) return item;
  return { ...item, localName: edit.name, date: edit.date ?? item.date, location: edit.city ?? item.location,
    region: edit.region ?? concertRegion(item), type: edit.type ?? concertType(item), edited: true };
})));
const concertById = computed(() => new Map(concerts.value.map(concert => [concert.id, concert])));
const catalogUpdating = ref(false);
const catalogDownloadFraction = ref<number>();
const catalogStatus = computed(() => publicCatalog.value.message || (catalog.value.releaseVersion
  ? `本机资料 · r${catalog.value.releaseVersion}` : catalog.value.count ? '本机旧版目录 · 可更新到公共发行版' : '尚未下载公共演出资料'));
let catalogRequest: AbortController | undefined;
async function refreshCatalog() {
  if (catalogUpdating.value) return;
  const controller = new AbortController(); catalogRequest = controller; catalogUpdating.value = true;
  catalogDownloadFraction.value = undefined;
  try {
    const { updatePublicCatalog } = await import('../public-catalog/sync');
    const result = await updatePublicCatalog(store, (text, fraction) => {
      catalogDownloadFraction.value = fraction;
      publicCatalog.value = {...publicCatalog.value,status:'updating',message:text};
    }, fetch, controller.signal);
    publicCatalog.value = {snapshot:(await loadLocalCatalog(store)).snapshot,status:'synced',message:result.changed
      ? `更新完成 · r${result.release.releaseVersion} · ${result.snapshot?.count ?? 0} 场演出`
      : `已是最新资料 · r${result.release.releaseVersion}`};
    await refresh();
  } catch (reason) {
    if (!controller.signal.aborted) publicCatalog.value = {...publicCatalog.value,status:'error',message:reason instanceof Error && /[\u3400-\u9fff]/u.test(reason.message)
      ? reason.message : '更新未完成，本机资料已保留。请检查网络后重试。'};
  } finally { catalogRequest = undefined; catalogUpdating.value = false; }
}
const entries = ref<MemoryEntry[]>([]);
const trash = ref<MemoryEntry[]>([]);
const received = ref<ReceivedMemory[]>([]);
const loading = ref(true);
const saving = ref(false);
const status = ref('');
const error = ref('');
const message = ref('');
const route = ref(location.hash.slice(1));
const page = computed(() => route.value.split('/')[0] || 'memories');
const routeId = computed(() => route.value.split('/')[1] || '');
const active = computed(() => entries.value.find(entry => entry.event.id === routeId.value));
const concert = computed(() => page.value === 'concert' ? concertById.value.get(catalog.value.aliases?.[routeId.value] ?? routeId.value)
  : active.value?.event.concertId ? concertById.value.get(catalog.value.aliases?.[active.value.event.concertId] ?? active.value.event.concertId) : undefined);
const concertMemory = computed(() => concert.value && entries.value.find(entry => entry.event.concertId === concert.value?.id));
const activeReceived = computed(() => received.value.find(entry => entry.id === routeId.value));
const heading = ref<HTMLElement | null>(null);
const tabHeading = ref<HTMLElement | null>(null);
const importPicker = ref<HTMLInputElement | null>(null);
const draft = ref<DetailsDraft>({ name: '', date: '', city: '', venue: '', note: '', mapUrl: '', address: '', type: '', region: '', lat: '', lng: '', coordinateSystem: 'WGS84' });
const detailsOpen = ref(false);
const fragmentDraft = ref<Fragment | null>(null);
const readingPhoto = ref(false);
const photoStatus = ref('');
let photoRequest: AbortController | undefined;
function stopPhotoReading() {
  photoRequest?.abort(); photoRequest = undefined; readingPhoto.value = false;
}
watch(fragmentDraft, () => { stopPhotoReading(); photoStatus.value = ''; }, { flush: 'sync' });
async function selectFragmentFiles(event: Event) {
  stopPhotoReading(); photoStatus.value = '';
  files.value = Array.from((event.target as HTMLInputElement).files ?? []);
  const fragment = fragmentDraft.value;
  if (!fragment || !files.value.some(isPhoto) || (fragment.time.trim() && fragment.place.trim())) return;
  const controller = new AbortController(); photoRequest = controller;
  readingPhoto.value = true; photoStatus.value = '正在读取照片拍摄信息并查询地址…';
  try {
    const result = await fillPhotoFields([...files.value], fragment, controller.signal);
    if (controller.signal.aborted) return;
    const filled = [result.timeFilled && '拍摄时间', result.placeFilled && '拍摄地点'].filter(Boolean);
    photoStatus.value = [filled.length ? `已自动填写${filled.join('、')}，可继续修改。` : '没有可自动填写的信息，可手动填写。',
      result.locationFailed && '地址查询未完成，地点可手动填写。'].filter(Boolean).join(' ');
  } finally { if (photoRequest === controller) { photoRequest = undefined; readingPhoto.value = false; } }
}
function fragmentHeading(title: string) { return title.trim() === '未命名片段' ? '' : title.trim(); }
const files = ref<File[]>([]);
const media = ref<(Attachment & { url: string })[]>([]);
const share = ref<{ content: ShareContent; file: File; description: string } | null>(null);
const importPreview = shallowRef<ReadShareResult | null>(null);
const transferProgress = ref({phase:'',completed:0,total:1});
const transferring = ref(false);
let transferRequest:AbortController | undefined;
function cancelTransfer() { transferRequest?.abort(); }
const selectedShare = ref<string[] | null>(null);
const fragmentList = computed(() => [...active.value?.memory.fragments ?? []]
  .sort((a, b) => (a.time || '9999').localeCompare(b.time || '9999')));
const stages = { plan: '计划', travel: '途中', show: '现场', after: '回望', other: '其他' } as const;
const category = ref<MemoryCategory>('all');
const memoryFilter = reactive({ query: '', year: '', city: '' });
const concertFilter = reactive({ query: '', year: '', location: '', kind: '' });
const visibleCount = ref(30);
const unique = (list: string[]) => [...new Set(list)].sort((a, b) => a.localeCompare(b, 'zh-CN'));
const catalogYears = computed(() => unique(concerts.value.flatMap(event => event.date ? [event.date.slice(0, 4)] : [])).reverse());
const catalogLocations = computed(() => concertRegions(concerts.value, concertFilter.year));
const allRegions = computed(() => concertRegions(concerts.value, ''));
const concertView = ref<'list' | 'map'>('list');
const memoryYears = computed(() => unique(entries.value.flatMap(({ event }) => event.date ? [event.date.slice(0, 4)] : [])).reverse());
const memoryCities = computed(() => unique(entries.value.flatMap(({ event }) => event.city ? [event.city] : [])));
const filteredConcerts = computed(() => filterConcerts(concerts.value, concertFilter.query, concertFilter.year, concertFilter.location, concertFilter.kind));
const filteredMemories = computed(() => entries.value.filter(({ event, memory }) => matchesMemoryCategory(memory, category.value) &&
  event.name.toLocaleLowerCase().includes(memoryFilter.query.trim().toLocaleLowerCase()) &&
  (!memoryFilter.year || event.date?.startsWith(memoryFilter.year)) && (!memoryFilter.city || event.city === memoryFilter.city)));
const footprint = computed(() => entries.value.filter(({ memory }) => memory.attendedInPerson));
const catalogPins = computed(() => filteredConcerts.value.flatMap(item => {
  const pin = mapEntry(concertDetails(item), `#concert/${item.id}`);
  return pin ? [pin] : [];
}));
const footprintPins = computed(() => footprint.value.flatMap(({ event }) => {
  const pin = mapEntry(event, `#memory/${event.id}`);
  return pin ? [pin] : [];
}));
const footprintGroups = computed(() => {
  const result = new Map<string, MemoryEntry[]>();
  for (const entry of footprint.value) {
    const place = entry.event.city || '地点待补充';
    result.set(place, [...(result.get(place) ?? []), entry]);
  }
  return [...result].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'));
});
const pending = computed(() => entries.value.filter(({ memory }) => matchesMemoryCategory(memory, 'pending')));
const config = reactive(readPreferences());
provide('map-appearance', computed(() => config.appearance));
function persistPreferences(value = config) {
  try {
    const { appearance, ...settings } = value;
    localStorage.setItem(settingsKey, JSON.stringify({ ...settings, theme: appearance }));
    return true;
  } catch { return false; }
}
function saveProfile(role: ProfileRole, profile: Profile) {
  if (!persistPreferences({ ...config, [role]: profile })) return false;
  config[role] = profile;
  return true;
}
watch(() => [config.appearance, config.palette, config.resolution], () => {
  if (!persistPreferences()) error.value = '无法保存外观或回看设置，请重试。';
});
const version = __PWA_VERSION__;
const updates = useUpdates(() => (publicationBusy.value || page.value === 'publish' || transferring.value || importPreview.value || share.value || viewingPhoto.value || saving.value || catalogUpdating.value || detailsOpen.value || page.value === 'new' || fragmentDraft.value)
  ? (viewingPhoto.value ? '关闭照片后会更新应用。' : catalogUpdating.value ? '公共资料更新完成后会更新应用。' : '保存或退出编辑后会更新。') : '', async () => true);
const nav = [
  { id: 'memories', label: '回忆', icon: 'book-open' }, { id: 'footprints', label: '足迹', icon: 'map-pin' },
  { id: 'concerts', label: '演出', icon: 'calendar-days' }, { id: 'assistant', label: '助手', icon: 'sparkles' },
];
const wideQuery = matchMedia('(min-width: 1024px)');
const wide = ref(wideQuery.matches);
const resizeLayout = () => { wide.value = wideQuery.matches; };
const catalogFamily = computed(() => ['concerts', 'concert'].includes(page.value));
const memoryFamily = computed(() => ['memories', 'memory', 'new', 'received'].includes(page.value));
const mainTab = computed(() => nav.find(item => item.id === (wide.value ? tab.value : page.value)));
const selectedMapId = ref('');
const selectedFootprints = ref<string[]>([]);
const footprintRegion = ref<HTMLElement>();
const mapFocusRequest = ref(0);
function locateOnMap(id: string) {
  selectedMapId.value = id;
  selectedFootprints.value = [id];
  ++mapFocusRequest.value;
  if (!wide.value) nextTick(() => footprintRegion.value?.querySelector('.map-pane')?.scrollIntoView({ block: 'start', behavior: 'instant' }));
}
function selectFootprints(ids: string[]) {
  selectedFootprints.value = ids;
  if (wide.value) nextTick(() => footprintRegion.value?.querySelector('[aria-current="location"]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
}
function catalogMode(mode: 'list' | 'map') {
  concertView.value = mode;
  if (page.value === 'concert') go('concerts');
}

const subtitles: Record<string, string> = {
  memories: '由于时间与地域的关系，我们再见不会超过三十次',
  footprints: '倒数 计时，怎样相见才能更有意思',
  concerts: '祝大家都能见到想见的人',
  assistant: '当一切都终将被这个世界遗忘，请对我讲',
};
const scrollPositions = new Map<string, number>();
const tab = computed(() => ({ new: 'memories', memory: 'memories', concert: 'concerts', received: 'memories', publish: 'memories' }[page.value] ?? page.value));
const settingsOrigin = computed(() => nav.find(item => item.id === routeId.value) ?? nav[0]!);
const settingsHref = computed(() => {
  const origin = page.value === 'settings' ? settingsOrigin.value.id : tab.value;
  return nav.some(item => item.id === origin && item.id !== 'memories') ? `#settings/${origin}` : '#settings';
});
const hasMemoryFilters = computed(() => Boolean(memoryFilter.query || memoryFilter.year || memoryFilter.city));
function clearMemoryFilters() { Object.assign(memoryFilter, { query: '', year: '', city: '' }); }

function readRoute() { route.value = location.hash.slice(1); }
function go(value: string) { location.hash = value; }
function concertDetails(item: Concert): LocalEvent {
  return { id: item.id, name: concertName(item), date: item.date || null, city: concertCity(item), venue: item.venue ?? null, address:item.address ?? undefined, mapUrl:item.mapUrl ?? undefined, point:item.point,
    type: concertType(item), region: concertRegion(item), ...edits.value.get(item.id) };
}
function mapEntry(event: LocalEvent, href: string): MapEntry | undefined {
  if (event.city === '线上' || event.region === '线上') return;
  const exact = validPoint(event.point);
  const point = exact ? event.point! : cityPoint(event.city);
  if (!point) return;
  return { id: event.id, label: `${event.name} · ${event.date ?? '日期待补充'}`, href, point, approximate: !exact };
}
function setDraft(entry?: MemoryEntry, item?: Concert) {
  const event = item ? concertDetails(item) : entry?.event;
  draft.value = { name: event?.name ?? '', date: event?.date ?? '', city: (item?.location === '线上' ? '线上' : event?.city) ?? '',
    venue: event?.venue ?? '', address: event?.address ?? '', mapUrl: event?.mapUrl ?? '', note: entry?.memory.note ?? '',
    type: event?.type ?? (concert.value ? concertType(concert.value) : ''),
    region: event?.region ?? (event?.city ? regionFor(event.city) ?? '' : ''), lat: String(event?.point?.lat ?? ''), lng: String(event?.point?.lng ?? ''), coordinateSystem: event?.point?.system ?? 'WGS84' };
}
function clearMedia() {
  for (const file of media.value) URL.revokeObjectURL(file.url);
  media.value = [];
}
async function refreshMedia() {
  const id = ['memory','received'].includes(page.value) ? routeId.value : '';
  if (!id) { clearMedia(); return; }
  const stored = await store.listAttachments(id);
  if (!['memory','received'].includes(page.value) || routeId.value !== id) return;
  clearMedia();
  media.value = stored.map(file => ({ ...file, url: URL.createObjectURL(file.blob) }));
}
async function refresh() {
  edits.value = new Map((await store.listConcertEdits()).map(edit => [edit.id, edit]));
  entries.value = (await store.list()).map(entry => {
    const source = entry.event.concertId ? concertById.value.get(catalog.value.aliases?.[entry.event.concertId] ?? entry.event.concertId) : undefined;
    const current = source ? concertDetails(source) : undefined;
    const edit = edits.value.get(source?.id ?? entry.event.concertId ?? '');
    return { ...entry, event: { ...entry.event,
      venue: entry.event.venue || current?.venue || null,
      address: entry.event.address || current?.address,
      mapUrl: entry.event.mapUrl || current?.mapUrl,
      point: entry.event.point || current?.point,
      ...edit, id: entry.event.id } };

  });
  trash.value = await store.listTrash();
  received.value = await store.listReceived();
  await refreshMedia();
}
watch(route, async (current, previous, onCleanup) => {
  cancelTransfer();
  importPreview.value = null;
  photoViewer.value?.close();
  scrollPositions.set(previous || 'memories', window.scrollY);
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  error.value = '';
  detailsOpen.value = false;
  fragmentDraft.value = null;
  files.value = [];
  share.value = null;
  selectedShare.value = null;
  if (page.value === 'new') setDraft();
  clearMedia();
  try { await refreshMedia(); } catch { error.value = '暂时无法读取本机素材。'; }
  await nextTick();
  if (cancelled) return;
  window.scrollTo({ top: scrollPositions.get(current || 'memories') ?? 0, behavior: 'instant' });
  (heading.value ?? tabHeading.value)?.focus({ preventScroll: true });
});
watch(concertFilter, () => { visibleCount.value = 30; });
watch(catalogLocations, locations => {
  if (concertFilter.location && !locations.includes(concertFilter.location)) concertFilter.location = '';
});

async function perform(task: () => Promise<unknown>, success?: string) {
  if (saving.value) return;
  saving.value = true;
  error.value = '';
  message.value = '';
  try {
    await task();
    await refresh();
    if (success) message.value = success;
  } catch (reason) {
    error.value = (reason as Error)?.name === 'QuotaExceededError' ? '本机存储空间不足，未保存这次导入。请腾出空间后重试。' : reason instanceof Error && reason.name === 'Error' && /[\u3400-\u9fff]/u.test(reason.message)
      ? reason.message : '暂时无法完成操作，请重试。';
  } finally { saving.value = false; status.value = ''; }
}
async function saveDetails() {
  const fields = draft.value;
  if (!fields.name.trim()) { error.value = '请输入演出名称。'; return; }
  if (fields.mapUrl.trim() && !safeLink(fields.mapUrl.trim())) { error.value = '请输入有效的地图网址。'; return; }
  const lat = String(fields.lat).trim();
  const lng = String(fields.lng).trim();
  const point = lat && lng ? { lat: Number(lat), lng: Number(lng), system: fields.coordinateSystem ?? 'WGS84' } : null;
  if ((lat || lng) && !validPoint(point)) { error.value = '请填写完整且有效的经纬度。'; return; }
  const city = fields.city.trim() || null;
  const details: EventDetails = { name: fields.name.trim(), date: fields.date || null, city,
    venue: fields.venue.trim() || null, address: fields.address.trim(), mapUrl: fields.mapUrl.trim(), point,
    type: concertTypes.includes(fields.type as ConcertType) ? fields.type as ConcertType : null,
    region: fields.region.trim() || (city ? regionFor(city) : undefined) || null };
  const current = page.value === 'memory' ? active.value : null;
  const publicItem = page.value === 'concert' ? concert.value : undefined;
  if (publicItem && (!details.date || !details.city || !details.type)) { error.value = '请填写日期、城市和演出类型。'; return; }
  if (publicItem && !details.region) details.region = '地区待补充';
  await perform(async () => {
    if (publicItem || (current?.event.concertId && concert.value && details.city && details.date && details.type)) {
      const id = (publicItem ?? concert.value)!.id;
      const source = catalog.value.concerts.find(item => item.id === id)!;
      const baseline: EventDetails = { name: concertName(source), date: source.date, city: source.location === '线上' ? '线上' : concertCity(source),
        venue: source.venue ?? null, address: source.address ?? '', mapUrl: source.mapUrl ?? '', point: source.point ?? null, type: concertType(source), region: concertRegion(source) };
      const change = Object.fromEntries(Object.entries(details).filter(([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(baseline[key as keyof EventDetails])));
      await store.saveConcertEdit({ id, ...change }, current ? { id: current.event.id, note: fields.note.trim() } : undefined);
    } else if (current) {
      await store.updateDetails(current.event.id, { ...details, note: fields.note.trim() });
    } else {
      const entry = await store.create({ ...details, note: fields.note.trim() });
      history.replaceState(null, '', `#memory/${entry.event.id}`);
      readRoute();
    }
    detailsOpen.value = false;
  }, '已保存到本机');
}
function recordConcert(item: Concert, flags: Partial<MemoryFlags> = {}, edit = false) {
  void perform(async () => {
    const source = catalog.value.concerts.find(concert => concert.id === item.id) ?? item;
    const entry = await store.openConcert({ id: source.id, name: concertName(source), date: source.date, city: concertCity(source),
      venue: source.venue ?? null, address: source.address ?? undefined, mapUrl: source.mapUrl ?? undefined, point: source.point, type: concertType(source), region: concertRegion(source) }, flags);
    go(`memory/${entry.event.id}`);
    if (edit) {
      readRoute();
      await nextTick();
      setDraft(entries.value.find(current => current.event.id === entry.event.id) ?? entry);
      detailsOpen.value = true;
    }
  }, '已保存到本机');
}
function setFlag(entry: MemoryEntry, flags: Partial<MemoryFlags>) {
  void perform(() => store.update(entry.event.id, flags), '已保存到本机');
}
function newFragment(item?: Fragment) {
  fragmentDraft.value = item ? { ...item, title: fragmentHeading(item.title) } : { id: crypto.randomUUID(), title: '', text: '', time: '', place: '', link: '', stage: 'other' };
  files.value = [];
}
async function saveFragment() {
  if (readingPhoto.value) return;
  const entry = active.value;
  const fragment = fragmentDraft.value;
  if (!entry || !fragment) return;
  if (!fragment.title.trim() && !fragment.text.trim() && !fragment.link.trim() && !files.value.length && !media.value.some(file => file.fragmentId === fragment.id)) {
    error.value = '为片段写点内容，或添加照片、视频、链接。'; return;
  }
  if (fragment.link.trim() && !safeLink(fragment.link.trim())) { error.value = '请输入有效的媒体网址。'; return; }
  const selected = [...files.value];
  await perform(async () => {
    const copies = [];
    for (const file of selected) {
      status.value = `正在准备 ${file.name}`;
      copies.push(await prepareAttachment(file, progress => { status.value = progress; }, lifecycle.signal));
    }
    const prior=entry.memory.fragments?.find(f=>f.id===fragment.id);
    if(prior?.time!==fragment.time)delete fragment.sourceOccurrence;
    if(prior?.link!==fragment.link)delete fragment.sourceLinks;
    await store.saveFragment(entry.event.id, { ...fragment, title: fragment.title.trim(),
      link: fragment.link.trim() }, copies);
    fragmentDraft.value = null;
    files.value = [];
  }, '片段已保存到本机');
}
const askToRemove = (question: string) => window.confirm(question);
function deleteMemory(entry: MemoryEntry) {
  if (!confirm(`删除《${entry.event.name}》这场回忆？\n删除后保留 30 天，可到「设置 → 最近删除」恢复，超过 30 天将无法恢复。`)) return;
  void perform(async () => { await store.trash(entry.event.id); go('memories'); }, '已移到最近删除');
}
function eventMapHref(event: LocalEvent) {
  if (event.mapUrl && safeLink(event.mapUrl)) return safeLink(event.mapUrl);
  if (event.city === '线上' || event.region === '线上') return null;
  const query = [...new Set([event.city, event.venue, event.address].filter(Boolean))].join(' ') || event.name;
  return amapLink(query, event.point);
}
function confirmPermanentDelete(entry: MemoryEntry) { deleting.value = entry; deleteDialog.value?.show(); }
async function permanentlyDelete() {
  const entry = deleting.value;
  if (!entry) return;
  deleteDialog.value?.close();
  await perform(() => store.permanentlyDelete(entry.event.id), '已彻底删除回忆及其本机素材');
  deleting.value = null;
}


function baseContent(item?: Concert, entry?: MemoryEntry): ShareContent {
  return {
    title: entry?.event.name ?? (item ? concertName(item) : ''), date: entry?.event.date ?? item?.date ?? null,
    location: [entry?.event.city ?? item?.location, entry?.event.venue].filter(Boolean).join(' · '),
    songs: item?.songs ?? [], links: item?.links.flatMap(link => link.url ? [link.url] : []) ?? [], note: '', fragments: [],
  };
}
async function transferTask(task:(options:ExportOptions)=>Promise<void>) {
  if(transferring.value || saving.value)return;
  const controller=new AbortController();transferRequest=controller;
  transferring.value=true;share.value=null;error.value='';transferProgress.value={phase:'正在准备文件',completed:0,total:1};
  try { await task({signal:controller.signal,progress:p=>{transferProgress.value=p;}}); }
  catch(reason) { if((reason as Error).name!=='AbortError')error.value=(reason as Error).message?.match(/[\u3400-\u9fff]/u)?(reason as Error).message:'文件格式或内容校验失败，请检查文件是否完整、版本是否受支持。'; }
  finally { transferring.value=false;transferRequest=undefined; }
}
async function previewShare(content: ShareContent, description: string, prepare:()=>Promise<ExportOptions>) {
  await transferTask(async progress => {
    const options=await prepare();
    progress.signal?.throwIfAborted();
    const file=await shareFile(content,{...options,...progress,author:await store.transferAuthor(config.user.name)});
    progress.signal?.throwIfAborted();share.value={content,file,description};
  });
}
async function systemShare() {
  const item=share.value;if(!item)return;
  try {
    if(navigator.canShare?.({files:[item.file]}))await navigator.share({title:item.content.title,files:[item.file]});
    else download(item.file);
  }catch(reason){if((reason as Error).name!=='AbortError')error.value='无法打开系统分享，可下载文件后分享。';}
}
async function publicSourceFor(id?:string) {
  const release=await store.readPublicRelease();const record=release?.records.find(r=>r.kind==='event' && r.id===id);
  return release && record ? {record,records:release.records,releaseVersion:release.releaseVersion} : undefined;
}
async function sharePublic() {
  const item=catalog.value.concerts.find(item=>item.id===concert.value?.id);if(!item)return;
  await previewShare(baseContent(item),'仅包含演出资料、歌单和现场链接',async()=>({scope:'public_event',publicSource:await publicSourceFor(item.id),event:{id:item.id,name:concertName(item),date:item.date,city:concertCity(item),venue:item.venue ?? null,address:item.address ?? undefined,mapUrl:item.mapUrl ?? undefined,point:item.point,type:concertType(item),region:concertRegion(item)}}));
}
async function preparePublicMemory(entry:MemoryEntry){
 await transferTask(async options=>{
  const item=catalog.value.concerts.find(item=>item.id===entry.event.concertId);
  const file=await shareFile({...baseContent(item,entry),note:entry.memory.note,fragments:fragmentList.value},{...options,event:entry.event,memory:entry.memory,attachments:await store.listAttachments(entry.event.id),author:await store.transferAuthor(config.user.name)});
  options.signal?.throwIfAborted();publicationFile.value=file;go('publish');
 });
}
async function shareFull(entry: MemoryEntry) {
  const item=catalog.value.concerts.find(item=>item.id===entry.event.concertId);
  await previewShare({...baseContent(item,entry),note:entry.memory.note,fragments:fragmentList.value},'整场回忆：观演标记、备忘、片段及其照片和视频副本',
    async()=>({event:entry.event,memory:entry.memory,publicSource:await publicSourceFor(item?.id),attachments:await store.listAttachments(entry.event.id)}));
}
async function shareSelection(entry: MemoryEntry) {
  const selection=selectedShare.value ?? [];
  await previewShare({...baseContent(undefined,entry),fragments:fragmentList.value.filter(f=>selection.includes(f.id))},`仅选中的 ${selection.length} 个片段及其照片、视频和链接`,
    async()=>({scope:'fragments',event:entry.event,memory:entry.memory,attachments:await store.listAttachments(entry.event.id)}));
  selectedShare.value=null;
}
async function saveReceivedFile() {
  const item=activeReceived.value;if(!item)return;
  await transferTask(async options=>{
    const original=await store.readReceivedFile(item.id);
    const file=original && await original.slice(0,8).text()==='NTIME002' ? new File([original],original.name.replace(/\.[^.]+$/,'')+'.nexttime',{type:'application/octet-stream'}) : await shareFile(item,{...options,attachments:await store.listAttachments(item.id)});
    options.signal?.throwIfAborted();share.value={content:item,file,description:'完整保留收到文件中的所有内容；多场资料仍保存在同一文件中'};
  });
}
function exportImage(entry: MemoryEntry, fragment: Fragment) {
  const photo = media.value.find(file => file.fragmentId === fragment.id && file.blob.type.startsWith('image/'));
  void perform(async () => download(await fragmentImage(entry.event.name, fragment, photo?.blob)));
}
function importFile(event: Event) {
  const field=event.target as HTMLInputElement;const file=field.files?.[0];field.value='';
  if(!file)return;
  void transferTask(async options=>{importPreview.value=await readShareFile(file,options);});
}
async function confirmImport() {
  const input=importPreview.value;if(!input)return;
  await perform(async()=>{
    const imported=await store.importArchive(input);
    received.value=await store.listReceived();
    importPreview.value=null;go(`received/${imported[0].id}`);
  },'已保存到收到的回忆');
}
function copyFragment(fragment: Fragment, event: Event, authorTitle: string) {
  const field=event.target as HTMLSelectElement;const id=field.value;field.value='';if(!id)return;
  const copies=media.value.filter(file=>file.fragmentId===fragment.id).map(({name,blob,attribution})=>({name,blob,attribution}));
  void perform(()=>store.saveFragment(id,{...fragment,id:crypto.randomUUID(),text:`${fragment.text}${fragment.text?'\n\n':''}来源：收到的分享《${authorTitle}》`},copies),'片段及媒体已收入你的回忆');
}

onMounted(async () => {
  wideQuery.addEventListener('change', resizeLayout);
  window.addEventListener('hashchange', readRoute);
  try {
    publicCatalog.value = await loadLocalCatalog(store);
    await refresh();
  } catch { error.value = '无法读取本机回忆，请重新打开应用。'; }
  finally { loading.value = false; }
});
onUnmounted(() => {
  wideQuery.removeEventListener('change', resizeLayout);
  window.removeEventListener('hashchange', readRoute);
  cancelTransfer();
  lifecycle.abort();
  stopPhotoReading();
  catalogRequest?.abort();
  clearMedia();
  store.close();
});
</script>

<template>
  <div class="product" :data-theme="config.appearance" :data-palette="config.palette">
    <div class="shell" :class="{ 'has-navigation': page !== 'example' }">
      <AppHeader :profile="config.user" :settings-href="settingsHref" :offline="!updates.online.value" />
      <nav v-if="page !== 'example'" class="bottom-nav" aria-label="主导航"><a v-for="item in nav" :key="item.id" :href="`#${item.id}`" :aria-current="tab === item.id ? 'page' : undefined"><Icon :name="item.icon" /><span>{{ item.label }}</span></a></nav>
      <main class="page" :class="{ 'tab-page': mainTab }" :aria-busy="loading || saving">
        <div v-if="mainTab" class="tab-intro">
          <h1 ref="tabHeading" tabindex="-1" class="journal-title">{{ mainTab.label }}</h1>
          <p class="page-subtitle">{{ subtitles[mainTab.id] }}</p>
          <p v-if="tab === 'memories'" class="page-summary">{{ config.user.name }} · {{ entries.length }} 场回忆</p>
          <p v-else-if="page === 'footprints'" class="page-summary">{{ footprint.length }} 场现场 · {{ footprintGroups.filter(([place]) => place !== '地点待补充').length }} 个城市</p>
          <p v-else-if="tab === 'concerts'" class="page-summary catalog-meta">房东的猫 · <strong>{{ concerts.length }}</strong> 场演出<template v-if="catalogYears.length"> · {{ catalogYears.at(-1) }} — {{ catalogYears[0] }}</template></p>
        </div>
        <div v-if="status || message" class="toast" role="status">{{ status || message }} <button v-if="!status" type="button" class="text-button" aria-label="关闭通知" @click="message = ''">×</button></div>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <p v-if="loading" class="subtle" role="status">正在打开回忆…</p>

        <section v-if="!loading && catalogFamily" v-show="wide || page === 'concerts'" class="catalog-tools">
          <div class="catalog-update" :class="{ 'catalog-first-download': !concerts.length }" :aria-busy="catalogUpdating">
            <template v-if="!concerts.length"><h2>把想见的现场，收进本机</h2><p class="source-note">尚未下载公共演出资料</p><p class="source-note">点击下载房东的猫现场演出档案，之后可离线浏览。只有你点击时才会检查更新。</p></template>
            <div class="catalog-update-row">
              <details class="catalog-source">
                <summary>现场演出档案 <span>{{ catalog.releaseVersion ? `r${catalog.releaseVersion}` : concerts.length ? '本机旧版' : '尚未下载' }}</span></summary>
                <div class="catalog-source-copy"><p>资料来源：{{ catalog.source || 'GitHub · solar-42/fddm' }}</p><p v-if="catalog.through">资料截至 {{ catalog.through }}</p></div>
              </details>
              <button :class="{ primary: !concerts.length }" aria-label="房东的猫现场演出档案更新" :disabled="catalogUpdating" @click="refreshCatalog">{{ catalogUpdating ? '更新中…' : concerts.length ? '更新资料' : '下载演出档案' }}</button>
            </div>
            <div v-if="catalogUpdating" class="catalog-progress">
              <progress :value="catalogDownloadFraction" :max="1" aria-label="现场演出档案更新进度" />
              <span v-if="catalogDownloadFraction !== undefined">下载 {{ Math.floor(catalogDownloadFraction * 100) }}%</span>
            </div>
            <p v-if="publicCatalog.message" :role="publicCatalog.status === 'error' ? 'alert' : 'status'" :class="publicCatalog.status === 'error' ? 'error' : 'catalog-feedback'">{{ catalogStatus }}</p>
          </div>
          <form v-if="concerts.length" class="filters catalog-filters" aria-label="筛选演出" @submit.prevent>
            <label class="search-label">查找演出<input v-model="concertFilter.query" type="search" placeholder="搜索演出、地点或歌曲" /></label>
            <div class="selects">
              <label>年份<select v-model="concertFilter.year" aria-label="年份"><option value="">全部年份</option><option v-for="year in catalogYears" :key="year">{{ year }}</option></select></label>
              <label>地点<select v-model="concertFilter.location" aria-label="地点"><option value="">全部地点</option><option v-for="location in catalogLocations" :key="location">{{ location }}</option></select></label>
              <label>类型<select v-model="concertFilter.kind" aria-label="类型"><option value="">全部类型</option><option v-for="kind in concertTypes" :key="kind">{{ kind }}</option></select></label>
            </div>
          </form>
          <div v-if="concerts.length" class="section-head"><h2>演出记录 <small>{{ filteredConcerts.length }} 场</small></h2><div class="tabs" aria-label="演出视图"><button :aria-pressed="page === 'concert' || concertView === 'list'" @click="catalogMode('list')">{{ wide ? '详情' : '列表' }}</button><button :aria-pressed="page === 'concerts' && concertView === 'map'" @click="catalogMode('map')">地图</button></div></div>
        </section>
        <div class="workspace" :class="{ 'split-workspace': (catalogFamily && concerts.length) || (memoryFamily && (entries.length || page !== 'memories')) }">
        <section v-if="!loading && page === 'example'" class="example">
          <div class="example-photo"><img :src="samplePhoto" alt="北航问天音乐节现场视频画面"><span>体验示例</span></div>
          <div class="example-copy">
            <p class="eyebrow">2026.09.23 · 北京</p><h1 ref="heading" tabindex="-1">北航问天音乐节</h1>
            <p class="lede">把去现场的路、当时听到的歌，和散场后想留住的话，放回同一场演出里。</p>
            <div class="timeline"><article><span>开场前</span><h3>走进校园</h3><p>穿过人群，远远看见草坪上的舞台亮了起来。</p></article><article><span>现场</span><h3>《河与流》</h3><p>记下最想再听一遍的歌，也可以给这个片段加上照片或回看视频。</p></article></div>
            <div class="actions"><button class="primary" @click="go('concerts')">浏览历史演出 <Icon name="chevron-right" /></button><button @click="go('new')">记录我的第一场</button><button class="text-button" @click="go('memories')">跳过</button></div>
          </div>
        </section>

        <section v-if="!loading && catalogFamily" v-show="wide || (page === 'concerts' && (concertView === 'list' || !filteredConcerts.length))" class="master-pane catalog-master" aria-label="演出列表">
          <ConcertRows v-if="concerts.length" :concerts="filteredConcerts.slice(0, visibleCount)" :selected-id="page === 'concert' ? routeId : selectedMapId" :locatable-ids="wide && concertView === 'map' && page === 'concerts' ? catalogPins.map(pin => pin.id) : []" @locate="locateOnMap" />
          <div v-if="concerts.length && !filteredConcerts.length" class="empty"><p>没有找到符合条件的演出。</p><button @click="Object.assign(concertFilter, { query: '', year: '', location: '', kind: '' })">清除筛选</button></div>
          <button v-if="filteredConcerts.length > visibleCount" class="load-more" @click="visibleCount += 30">加载更多 · 已显示 {{ visibleCount }} 场</button>
        </section>
        <section v-if="!loading && page === 'concerts' && concertView === 'map' && filteredConcerts.length" class="map-pane">
          <EventMap title="演出地图" :entries="catalogPins" :selected-id="selectedMapId" :focus-request="mapFocusRequest" @select="selectedMapId = $event[0] || ''" />
          <p v-if="catalogPins.length < filteredConcerts.length" class="subtle">{{ filteredConcerts.length - catalogPins.length }} 场线上或暂无坐标，可在列表查看。</p>
        </section>
        <section v-if="!loading && wide && page === 'concerts' && concerts.length && concertView === 'list'" class="detail-placeholder empty"><Icon name="calendar-days" /><h2>打开一场想见的演出</h2><p>从左侧选择，查看歌单、现场资料，也可以写下你的回忆。</p></section>

        <section v-if="!loading && memoryFamily" v-show="wide || page === 'memories'" class="master-pane memory-master" aria-label="回忆列表">
          <div class="memory-tools">
            <div class="tabs" aria-label="回忆分类"><button v-for="item in [{ key: 'all', label: '全部' }, { key: 'pending', label: '待整理' }, { key: 'wish', label: '想去' }] as const" :key="item.key" :aria-pressed="category === item.key" @click="category = item.key">{{ item.label }}</button></div>
            <a class="button" href="#publish" @click="publicationFile=undefined">准备公开回忆</a><a class="button primary" href="#new"><Icon name="plus" /> 记录一场</a>
          </div>
          <form v-if="entries.length" class="filters" aria-label="筛选回忆" @submit.prevent>
            <label class="search-label">搜索回忆<input v-model="memoryFilter.query" type="search" placeholder="按演出名称搜索" /></label><div class="selects">
              <label>年份<select v-model="memoryFilter.year" aria-label="年份"><option value="">全部年份</option><option v-for="year in memoryYears" :key="year">{{ year }}</option></select></label>
              <label>城市<select v-model="memoryFilter.city" aria-label="城市"><option value="">全部城市</option><option v-for="city in memoryCities" :key="city">{{ city }}</option></select></label>
            </div>
          </form>
          <MemoryRows v-if="filteredMemories.length" :entries="filteredMemories" :selected-ids="page === 'memory' ? [routeId] : []" />
          <div v-else class="empty"><span class="ledger-icon"><Icon name="book-open" /></span><h2>{{ entries.length ? '这里还没有符合条件的回忆' : '第一场，等你写下来' }}</h2><p>{{ entries.length ? '试试其他分类或筛选条件。' : '从演出库选一场，也可以记录自己的演出。' }}</p><button v-if="entries.length && hasMemoryFilters" type="button" @click="clearMemoryFilters">清除筛选</button><a v-else-if="!entries.length" class="button" href="#concerts">浏览演出</a></div>
          <div class="section-head lower"><h2>收到的回忆</h2></div>
          <ul v-if="received.length" class="list"><li v-for="item in received" :key="item.id"><a :href="`#received/${item.id}`" class="list-row"><div class="grow"><strong>{{ item.title }}</strong><p>{{ [item.date, item.location].filter(Boolean).join(' · ') }}</p></div><Icon name="chevron-right" /></a></li></ul>
          <p v-else class="source-note">收到的 NextTime 分享文件会出现在这里。</p>
        </section>

        <section v-if="!loading && page === 'concert' && concert" class="detail-pane">
          <a class="back" href="#concerts"><Icon name="chevron-left" /> 演出</a>
          <div class="detail-hero">
            <span class="eyebrow">房东的猫 · {{ concert.edited ? '本机已编辑' : '公共演出' }}</span>
            <h1 ref="heading" tabindex="-1">{{ concertName(concert) }}</h1>
            <p class="meta-line"><Icon name="calendar-days" /> {{ concert.date }} <Icon name="map-pin" /> {{ concert.location }} · {{ concertType(concert) }}<template v-if="concertDetails(concert).venue"> · {{ concertDetails(concert).venue }}</template></p>
            <p v-if="concertDetails(concert).address" class="subtle">{{ concertDetails(concert).address }}</p>
            <div class="actions">
              <a v-if="eventMapHref(concertDetails(concert))" class="button" :href="eventMapHref(concertDetails(concert)) ?? undefined" target="_blank" rel="noopener noreferrer">在高德地图查看 <Icon name="arrow-up-right" /></a>
              <button :disabled="saving" @click="setDraft(undefined, concert); detailsOpen = !detailsOpen">{{ detailsOpen ? '关闭编辑' : '编辑演出资料' }}</button>
              <a v-if="concertMemory" class="button primary" :href="`#memory/${concertMemory.event.id}`">打开我的回忆</a>
              <button v-else class="primary" :disabled="saving" @click="recordConcert(concert, {}, true)"><Icon name="plus" /> 写回忆</button>
              <button v-if="!concertMemory?.memory.attendedInPerson && concert.location !== '线上'" :disabled="saving" @click="recordConcert(concert, { attendedInPerson: true })">去过现场</button>
              <button v-if="!concertMemory?.memory.watchedOnline" :disabled="saving" @click="recordConcert(concert, { watchedOnline: true })">看过线上</button>
              <button v-if="!concertMemory?.memory.wished && !(concertMemory && hasAttendance(concertMemory.memory))" :disabled="saving" @click="recordConcert(concert, { wished: true })">想去</button>
            </div>
          </div>
          <form v-if="detailsOpen" class="panel editor" @submit.prevent="saveDetails">
            <fieldset :disabled="saving"><legend>编辑本机资料</legend><EventFields v-model="draft" public-edit :regions="allRegions" /></fieldset>
            <div class="actions"><button type="submit" class="primary" :disabled="saving">保存资料</button><button type="button" :disabled="saving" @click="detailsOpen = false">取消</button><button v-if="concert.edited" type="button" :disabled="saving" @click="askToRemove('恢复公共资料并清除对此场的本机编辑？') && perform(async () => { await store.clearConcertEdit(concert!.id); detailsOpen = false; }, '已恢复公共资料')">恢复公共资料</button></div>
          </form>
          <div class="panel"><h2>现场歌单</h2><ol v-if="concert.songs.length" class="songs"><li v-for="(song, index) in concert.songs" :key="index"><span>{{ String(index + 1).padStart(2, '0') }}</span>{{ song }}</li></ol><p v-else class="subtle">原表未收录歌单。</p></div>
          <div class="panel"><h2>现场资料</h2><ul v-if="concert.links.length" class="list sources"><li v-for="link in concert.links" :key="link.cell">
            <a v-if="link.url && safeLink(link.url)" :href="safeLink(link.url!) ?? undefined" target="_blank" rel="noopener noreferrer" class="list-row"><span class="grow">{{ sourceLinkLabel(link) }}</span><Icon name="arrow-up-right" /></a>
            <span v-else class="list-row">原始链接无法打开 · {{ link.cell }}</span>
          </li></ul><p v-else class="subtle">原表未提供现场链接。</p></div>
          <div class="panel"><h2>资料来源</h2><p>{{ catalog.source }}<template v-if="concert.row"> · {{ catalog.sheet }}第 {{ concert.row }} 行</template></p><p class="subtle">资料版本 {{ catalog.releaseVersion ? `r${catalog.releaseVersion}` : catalog.version }}<template v-if="concert.publicRevision"> · 记录修订 {{ concert.publicRevision }}</template></p><button :disabled="saving || transferring" @click="sharePublic()"><Icon name="share-2" /> 分享公共资料</button></div>
        </section>


        <section v-if="!loading && wide && page === 'memories' && entries.length" class="detail-placeholder empty"><Icon name="book-open" /><h2>翻开一场回忆</h2><p>从左侧选择一场，继续整理或重温当时的现场。</p></section>

        <section v-if="!loading && (page === 'new' || (page === 'memory' && active))" class="detail-pane">
          <a class="back" href="#memories"><Icon name="chevron-left" /> 回忆</a>
          <div v-if="page === 'new'" class="page-heading"><h1 ref="heading" tabindex="-1">新建演出</h1><a class="button" href="#concerts">从演出库选</a></div>
          <template v-else-if="active">
            <div class="detail-hero memory-hero">
              <p class="eyebrow">我的演出回忆</p><h1 ref="heading" tabindex="-1">{{ active.event.name }}</h1>
              <p class="meta-line">{{ [active.event.date, active.event.city, active.event.type, active.event.venue].filter(Boolean).join(' · ') || '日期与地点未填写' }}</p>
              <div class="actions"><button :disabled="saving" @click="setDraft(active); detailsOpen = !detailsOpen">{{ detailsOpen ? '关闭编辑' : '编辑资料与备忘' }}</button><a v-if="concert" class="button" :href="`#concert/${concert.id}`">查看关联演出详情</a><a v-if="eventMapHref(active.event)" class="button" :href="eventMapHref(active.event) ?? undefined" target="_blank" rel="noopener noreferrer">在高德查看 <Icon name="arrow-up-right" /></a></div>
            </div>
          </template>
          <form v-if="page === 'new' || detailsOpen" class="panel editor" @submit.prevent="saveDetails">
            <fieldset :disabled="saving"><legend>演出资料</legend><EventFields v-model="draft" :regions="allRegions" /></fieldset><button type="submit" class="primary" :disabled="saving">保存回忆</button>
          </form>
          <template v-if="active">
            <div class="panel"><h2>观演标记</h2><div class="actions flags">
              <button :aria-pressed="active.memory.attendedInPerson" :disabled="saving || concert?.location === '线上'" @click="setFlag(active, { attendedInPerson: !active.memory.attendedInPerson })">去过现场</button>
              <button :aria-pressed="active.memory.watchedOnline" :disabled="saving" @click="setFlag(active, { watchedOnline: !active.memory.watchedOnline })">看过线上</button>
              <button :aria-pressed="active.memory.wished" :disabled="saving || hasAttendance(active.memory)" @click="setFlag(active, { wished: !active.memory.wished })">想去</button>
              <button :aria-pressed="active.memory.organized" :disabled="saving || !canOrganize(active.memory)" @click="setFlag(active, { organized: !active.memory.organized })">{{ active.memory.organized ? '已整理' : '标记已整理' }}</button>
            </div></div>
            <div v-if="active.memory.note && !detailsOpen" class="panel"><h2>个人备忘</h2><p class="prose">{{ active.memory.note }}</p></div>
            <div class="section-head lower"><h2>过程片段</h2><button :disabled="saving" @click="newFragment()"><Icon name="plus" /> 加片段</button></div>
            <form v-if="fragmentDraft" class="panel editor" aria-label="编辑片段" @submit.prevent="saveFragment">
              <fieldset :disabled="saving"><legend>编辑片段</legend><label>标题（选填）<input v-model="fragmentDraft.title" maxlength="160" placeholder="留空则不显示标题" /></label>
                <div class="selects"><label>阶段<select v-model="fragmentDraft.stage"><option v-for="(label, key) in stages" :key="key" :value="key">{{ label }}</option></select></label><label>发生时间<input v-model="fragmentDraft.time" type="datetime-local" /></label><label>地点<input v-model="fragmentDraft.place" maxlength="160" /></label></div>
                <label>文字<textarea v-model="fragmentDraft.text" rows="4" maxlength="10000"></textarea></label><label>媒体链接<input v-model="fragmentDraft.link" type="url" maxlength="3000" /></label>
                <label>添加照片或视频<input type="file" accept="image/*,video/*,.heic,.heif,.mov,.m4v" multiple aria-describedby="photo-metadata-help" @change="selectFragmentFiles" /></label>
                <small id="photo-metadata-help">时间和地点留空时，从照片自动填写。查询地址时仅将坐标交给高德，照片留在本机。视频会生成 720p 本机回看副本。</small>
                <p v-if="photoStatus" class="source-note" role="status">{{ photoStatus }}</p>
                <button v-if="readingPhoto" type="button" @click="stopPhotoReading(); photoStatus = '已停止自动填写，可手动填写并保存。'">停止自动填写</button>
              </fieldset><div class="actions"><button type="submit" class="primary" :disabled="saving || readingPhoto">保存片段</button><button type="button" :disabled="saving" @click="fragmentDraft = null; files = []">取消</button></div>
            </form>
            <div v-if="fragmentList.length" class="timeline panel">
              <article v-for="fragment in fragmentList" :key="fragment.id">
                <label v-if="selectedShare" class="check"><input v-model="selectedShare" type="checkbox" :value="fragment.id" />选中分享</label>
                <span v-if="fragment.stage || fragment.time || fragment.place">{{ [fragment.stage && stages[fragment.stage], fragment.time.replace('T', ' '), fragment.place].filter(Boolean).join(' · ') }}</span><h3 v-if="fragmentHeading(fragment.title)">{{ fragmentHeading(fragment.title) }}</h3><p v-if="fragment.text" class="prose">{{ fragment.text }}</p>
                <a v-if="safeLink(fragment.link)" :href="safeLink(fragment.link) ?? undefined" target="_blank" rel="noopener noreferrer">打开媒体链接 <Icon name="arrow-up-right" /></a>
                <div v-if="media.some(file => file.fragmentId === fragment.id)" class="attachment-grid"><figure v-for="file in media.filter(file => file.fragmentId === fragment.id)" :key="file.id"><video v-if="file.blob.type.startsWith('video/')" :src="file.url" controls playsinline preload="metadata"></video><button v-else type="button" class="photo-thumbnail" :aria-label="`全屏查看 ${file.name}`" @click="photoViewer?.open(file)"><img :src="file.url" :alt="file.name" loading="lazy" /></button><figcaption>{{ file.name }} <button type="button" class="text-button" :disabled="saving" @click="askToRemove('移除这份本机副本？') && perform(() => store.removeAttachment(active!.event.id, file.id))">移除</button></figcaption></figure></div>
                <div class="actions"><button class="text-button" :disabled="saving" @click="newFragment(fragment)">编辑</button><button class="text-button" :disabled="saving" @click="exportImage(active, fragment)">保存长图</button><button class="text-button" :disabled="saving" @click="askToRemove('删除这个片段和其中的素材副本？') && perform(() => store.removeFragment(active!.event.id, fragment.id))">删除片段</button></div>
              </article>
            </div>
            <p v-else-if="!fragmentDraft" class="source-note">可以记录路上、现场和散场后的片段。</p>
            <div class="panel"><h2>分享与管理</h2><div class="actions"><button :disabled="saving || transferring" @click="preparePublicMemory(active)">准备公开分享</button><button :disabled="saving || transferring" @click="shareFull(active)"><Icon name="share-2" /> 分享整场回忆</button><button v-if="concert" :disabled="saving || transferring" @click="sharePublic()">只分享公共资料</button><button v-if="fragmentList.length && !selectedShare" @click="selectedShare = []">选择片段分享</button><button v-if="selectedShare" :disabled="!selectedShare.length" @click="shareSelection(active)">分享选中的 {{ selectedShare.length }} 个</button><button v-if="selectedShare" @click="selectedShare = null">取消选择</button></div><button type="button" class="delete-memory" :disabled="saving" @click="deleteMemory(active)">删除这场回忆</button></div>
          </template>
        </section>

        <section v-if="!loading && page === 'footprints'" ref="footprintRegion" class="footprint-layout">
          <div v-if="!footprint.length" class="empty"><h2>现场足迹会出现在这里</h2><p>在演出详情标记「去过现场」即可加入足迹。</p><a class="button" href="#concerts">浏览演出</a></div>
          <FootprintList v-if="footprint.length && wide" :groups="footprintGroups" :selected-ids="selectedFootprints" :locatable-ids="footprintPins.map(pin => pin.id)" :missing-count="footprint.length - footprintPins.length" @locate="locateOnMap" />
          <div v-if="footprintPins.length" class="map-pane"><EventMap title="个人足迹地图" :entries="footprintPins" :selected-id="selectedMapId" :focus-request="mapFocusRequest" @select="selectFootprints" /></div>
          <FootprintList v-if="footprint.length && !wide" :groups="footprintGroups" :selected-ids="selectedFootprints" :locatable-ids="footprintPins.map(pin => pin.id)" :missing-count="footprint.length - footprintPins.length" @locate="locateOnMap" />
        </section>

        <section v-if="!loading && page === 'assistant'" class="assistant-layout">
          <div class="assistant-hero panel"><ProfileAvatar :profile="config.assistant" /><div><h2>{{ config.assistant.name }}</h2><p>我在，慢慢说。我们可以从一场还没整理好的回忆开始。</p></div></div>
          <div class="panel"><h2>还有 {{ pending.length }} 场待整理</h2><p>打开回忆，把备忘和素材放进过程片段，整理好后标记「已整理」。</p><MemoryRows v-if="pending.length" :entries="pending" /><a v-else class="button" href="#memories">查看回忆</a></div>
        </section>

        <PublicationComposer v-if="!loading && page === 'publish'" :initial-file="publicationFile" @busy="publicationBusy=$event" />
        <section v-if="!loading && page === 'settings'" class="settings-page" aria-labelledby="settings-title">
          <a class="back" :href="`#${settingsOrigin.id}`"><Icon name="chevron-left" /> 回到{{ settingsOrigin.label }}</a><h1 id="settings-title" ref="heading" tabindex="-1">设置</h1>
          <div class="settings-grid">
          <ProfileSettings role="user" :profile="config.user" :save="profile => saveProfile('user', profile)" />
          <ProfileSettings role="assistant" :profile="config.assistant" :save="profile => saveProfile('assistant', profile)" />
          <div class="panel editor">
            <h2>主题与外观</h2>
            <div class="theme-options" role="group" aria-label="主题">
              <button v-for="palette in palettes" :key="palette.id" type="button" :aria-pressed="config.palette === palette.id" @click="config.palette = palette.id">
                <span class="theme-swatches" aria-hidden="true"><i v-for="color in palette.colors" :key="color" :style="{ backgroundColor: color }" /></span>{{ palette.label }}
              </button>
            </div>
            <label>外观<select v-model="config.appearance" aria-label="外观"><option value="auto">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option></select></label>
          </div>
          <div class="panel" aria-label="导入演出"><h2>导入演出</h2><p>支持新版 .nexttime 文件（含照片和视频），兼容旧 PWA JSON。先预览，再保存到「收到的回忆」。</p><button type="button" :disabled="saving || transferring" @click="importPicker?.click()">导入 NextTime 文件</button>
            <input ref="importPicker" type="file" accept=".nexttime,.json" hidden @change="importFile" />
          </div>
          <div class="panel"><h2>应用版本</h2><p class="version">产品测试版 {{ version }}</p><p class="subtle">{{ updates.updateStatus.value }} · {{ updates.cached.value ? '离线页面已就绪' : '正在准备离线页面' }}</p><div class="actions"><button :disabled="!updates.canCheck.value" @click="updates.check(true)">检查更新</button><button type="button" class="danger" :disabled="saving || transferring || catalogUpdating || updates.applying.value" @click="resetDialog?.show()">重置应用</button><button type="button" @click="aboutDialog?.show()">关于NextTime</button></div></div>
          <div class="panel"><h2>公开分享草稿</h2><p class="subtle">选择公开内容、预览并保存本机草稿。</p><a class="button" href="#publish" @click="publicationFile=undefined">管理发布草稿</a></div>
          <div class="panel"><h2>最近删除</h2><p>删除的回忆保留 30 天，可恢复或彻底删除。</p><a class="button" href="#trash">查看最近删除<span v-if="trash.length"> · {{ trash.length }} 场</span></a></div>
          <SmallDialog ref="aboutDialog" title="关于 NextTime"><div class="about-copy"><p>NextTime 是一本属于你的现场回忆册。</p><p>把想见的演出、走过的城市、听到的歌，以及照片、视频和当时的心情，留在同一段回忆里。下一次见面之前，也能随时回来看看。</p><p>演出资料由你主动下载，个人记录先保存在这台设备。愿每一次相见，都有迹可循。</p></div></SmallDialog>
          <section class="panel developer-card" aria-labelledby="developer-title">
            <h2 id="developer-title">开发者</h2>
            <a class="developer-link" :href="developerSpace" target="_blank" rel="noopener noreferrer">
              <img :src="developerAvatar" alt="" width="48" height="48" />
              <span><strong>来自 B 站的 Solar42</strong><span>访问哔哩哔哩个人空间</span></span>
              <Icon name="arrow-up-right" />
            </a>
          </section>
          </div>
        </section>

        <section v-if="!loading && page === 'trash'">
          <a class="back" href="#settings"><Icon name="chevron-left" /> 设置</a><h1 ref="heading" tabindex="-1">最近删除</h1><p class="lede">移出的回忆会保留 30 天。</p>
          <ul v-if="trash.length" class="list trash-list"><li v-for="item in trash" :key="item.event.id" class="list-row"><div class="grow"><strong>{{ item.event.name }}</strong><p>剩余 {{ Math.max(0, Math.ceil(((item.memory.deletedAt ?? 0) + trashLifetime - Date.now()) / 86400000)) }} 天</p></div><button :disabled="saving" @click="perform(() => store.restore(item.event.id), '已恢复回忆')">恢复</button><button class="danger" :disabled="saving" @click="confirmPermanentDelete(item)">彻底删除</button></li></ul><p v-else class="source-note">目前没有删除的回忆。</p>
        </section>

        <section v-if="!loading && page === 'received' && activeReceived" class="detail-pane">
          <a class="back" href="#memories"><Icon name="chevron-left" /> 回忆</a><div class="detail-hero"><p class="eyebrow">收到的回忆</p><h1 ref="heading" tabindex="-1">{{ activeReceived.title }}</h1><p class="meta-line">{{ [activeReceived.date, activeReceived.location].filter(Boolean).join(' · ') }}</p></div>
          <div class="actions"><button :disabled="saving || transferring" @click="saveReceivedFile">导出 NextTime 文件</button></div>
          <div v-if="received.filter(item => item.archiveId && item.archiveId === activeReceived!.archiveId).length > 1" class="panel"><h2>同一文件中的其他内容</h2><ul><li v-for="item in received.filter(item => item.archiveId === activeReceived!.archiveId)" :key="item.id"><a :href="`#received/${item.id}`">{{ item.title }}</a></li></ul></div>
          <div v-if="activeReceived.note" class="panel"><h2>备忘</h2><p class="prose">{{ activeReceived.note }}</p></div>
          <div v-if="activeReceived.songs.length" class="panel"><h2>歌单</h2><ol class="songs"><li v-for="(song, index) in activeReceived.songs" :key="index"><span>{{ index + 1 }}</span>{{ song }}</li></ol></div>
          <div v-if="activeReceived.links.length" class="panel"><h2>现场资料</h2><ul class="list sources"><li v-for="(link, index) in activeReceived.links" :key="index"><a :href="safeLink(link) ?? undefined" target="_blank" rel="noopener noreferrer" class="list-row">{{ sourceLinkLabel({url:link}) }} <Icon name="arrow-up-right" /></a></li></ul></div>
          <div v-if="activeReceived.fragments.length" class="timeline panel"><article v-for="(fragment, index) in activeReceived.fragments" :key="index"><span>{{ [fragment.stage && stages[fragment.stage], fragment.time.replace('T', ' '), fragment.place].filter(Boolean).join(' · ') }}</span><h3 v-if="fragmentHeading(fragment.title)">{{ fragmentHeading(fragment.title) }}</h3><p class="prose">{{ fragment.text }}</p><a v-if="safeLink(fragment.link)" :href="safeLink(fragment.link) ?? undefined" target="_blank" rel="noopener noreferrer">打开媒体链接</a><div v-if="media.some(file => file.fragmentId === fragment.id)" class="attachment-grid"><figure v-for="file in media.filter(file => file.fragmentId === fragment.id)" :key="file.id"><video v-if="file.blob.type.startsWith('video/')" :src="file.url" controls playsinline preload="metadata"></video><button v-else type="button" class="photo-thumbnail" :aria-label="`全屏查看 ${file.name}`" @click="photoViewer?.open(file)"><img :src="file.url" :alt="file.name" loading="lazy" /></button><figcaption>{{ file.name }}</figcaption></figure></div><a v-for="link in fragment.sourceLinks?.slice(1) ?? []" :key="link.url" :href="safeLink(link.url) ?? undefined" target="_blank" rel="noopener noreferrer">{{ link.title }}</a><label v-if="entries.length" class="copy-picker">收入我的回忆<select aria-label="收入我的回忆" :disabled="saving" @change="copyFragment(fragment, $event, activeReceived.title)"><option value="">选择一场回忆</option><option v-for="item in entries" :key="item.event.id" :value="item.event.id">{{ item.event.name }}</option></select></label></article></div>
        </section>
        <section v-if="!loading && !['example', 'concerts', 'memories', 'new', 'footprints', 'assistant', 'settings', 'trash', 'publish'].includes(page) && !(page === 'concert' && concert) && !(page === 'memory' && active) && !(page === 'received' && activeReceived)" class="empty"><h1 ref="heading" tabindex="-1">找不到这条记录</h1><a class="button" href="#memories">返回回忆</a></section>
        </div>
        <ArchivePreview v-if="importPreview" :input="importPreview" :saving="saving" :error="error" @confirm="confirmImport" @cancel="importPreview = null" />
        <div v-if="transferring" class="share-sheet panel" role="region" aria-label="文件处理进度"><p>{{ transferProgress.phase }} · {{ Math.round(transferProgress.completed / transferProgress.total * 100) }}%</p><progress :value="transferProgress.completed" :max="transferProgress.total" aria-label="文件处理进度"></progress><button type="button" @click="cancelTransfer">取消</button></div>
        <PhotoViewer ref="photoViewer" @change="viewingPhoto = $event" />
        <SmallDialog ref="deleteDialog" title="彻底删除回忆？"><p>《{{ deleting?.event.name }}》及其文字、照片和视频副本将从本机永久删除，无法恢复。</p><div class="actions"><button type="button" @click="deleteDialog?.close()">取消</button><button type="button" class="danger" :disabled="saving" @click="permanentlyDelete">确认彻底删除</button></div></SmallDialog>
        <SmallDialog ref="resetDialog" title="重置应用？"><p>将永久清除这台设备上的全部 NextTime 数据：公共演出资料、私人回忆、照片与视频、收到的回忆、最近删除、个人资料与设置，以及离线缓存。</p><p><strong>此操作无法撤销，30 天恢复区也会一并清空。</strong>如有需要，请先导出或备份；云端数据不受影响。重置后需联网重新准备应用和下载公共资料。</p><div class="actions"><button type="button" @click="resetDialog?.close()">取消</button><button type="button" class="danger" @click="resetDialog?.close(); resetApplication?.()">清除全部本地数据</button></div></SmallDialog>
        <div v-if="share" class="share-sheet panel" role="region" aria-label="分享预览"><h2>分享预览</h2><p><strong>{{ share.content.title }}</strong></p><p>{{ share.description }}</p><p class="subtle">标准 .nexttime 文件 · {{ (share.file.size / 1024 / 1024).toFixed(2) }} MB。文件在本机生成；只有点击系统分享或下载后才交给你选择的目标。</p><div class="actions"><button class="primary" @click="systemShare">系统分享</button><button @click="download(share.file)">下载文件</button><button @click="share = null">关闭</button></div></div>
      </main>

    </div>
  </div>
</template>
