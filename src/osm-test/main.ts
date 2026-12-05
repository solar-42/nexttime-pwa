import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './style.css';
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const set = (id: string, value: string) => { el(id).textContent = value; };
set('version', `测试版 ${__PWA_VERSION__}`);
let map: L.Map | undefined;
let marker: L.Marker | undefined;
let loaded = 0, failed = 0, requested = 0, started = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
function tileStatus() {
  set('tile-status', `底图直连：已加载 ${loaded} 块，失败 ${failed} 块，等待 ${Math.max(0, requested - loaded - failed)} 块${loaded ? ` · 首次成功 ${((firstTile - started) / 1000).toFixed(1)} 秒` : ''}。`);
}
let firstTile = 0;
function point(lat: number, lon: number) {
  if (!map) return;
  if (!marker) {
    marker = L.marker([lat, lon], { draggable: true, title: '测试位置，可拖动', icon: L.divIcon({ className: 'test-pin', html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(map);
    marker.on('dragend', () => { const p = marker!.getLatLng(); point(p.lat, p.lng); });
  } else marker.setLatLng([lat, lon]);
  set('point', `测试位置（WGS84）：纬度 ${lat.toFixed(6)}，经度 ${lon.toFixed(6)}。仅本次查看，不保存。`);
}
function start() {
  if (map) return;
  el('map').hidden = false;
  el<HTMLButtonElement>('start').disabled = true;
  started = performance.now();
  map = L.map('map', { zoomControl: true }).setView([39.988817, 116.309575], 15);
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>', updateWhenIdle: true, detectRetina: false });
  tiles.on('tileloadstart', () => { requested++; tileStatus(); });
  tiles.on('tileload', () => { if (!firstTile) firstTile = performance.now(); loaded++; tileStatus(); });
  tiles.on('tileerror', () => { failed++; tileStatus(); });
  tiles.addTo(map);
  point(39.988817, 116.309575);
  map.on('click', event => point(event.latlng.lat, event.latlng.lng));
  timer = setTimeout(() => { if (!loaded) set('tile-status', '20 秒内没有成功加载底图。请检查网络，切换 Wi-Fi / 蜂窝网络后刷新重试。'); }, 20_000);
}
el('start').addEventListener('click', start);
let searching = false;
const controller = new AbortController();
el('search-form').addEventListener('submit', async event => {
  event.preventDefault(); if (searching) return;
  const query = el<HTMLInputElement>('query').value.trim(); if (query.length < 2) return;
  searching = true; el<HTMLButtonElement>('search').disabled = true;
  el('results').replaceChildren(); set('search-status', '正在查询地点…'); const at = performance.now();
  try {
    const response = await fetch('/api/osm/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) });
    if (response.status === 429) throw Error('搜索服务正在忙，请稍等几秒后再次点击搜索。');
    if (!response.ok) throw Error('地点搜索暂时不可用，请稍后重试。底图可单独测试。');
    const data = await response.json();
    if (!Array.isArray(data.results)) throw Error('搜索结果无法读取，请稍后重试。');
    set('search-status', data.results.length ? `找到 ${data.results.length} 个候选 · ${((performance.now() - at) / 1000).toFixed(1)} 秒${data.cached ? ' · 缓存结果' : ''}，请选择地点。` : '没有找到地点。试试“城市＋场馆名”或较短的地址。');
    for (const item of data.results) {
      const row = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.textContent = item.name;
      button.addEventListener('click', () => { start(); map!.setView([item.lat, item.lon], 17); point(item.lat, item.lon); set('search-status', `已定位：${item.name}`); el('map').scrollIntoView({ block: 'center', behavior: 'smooth' }); });
      row.append(button); el('results').append(row);
    }
  } catch (error) { if (!controller.signal.aborted) set('search-status', error instanceof Error && error.name !== 'TimeoutError' ? error.message : '搜索超时，请检查网络后重试。'); }
  finally { searching = false; el<HTMLButtonElement>('search').disabled = false; }
});
window.addEventListener('pagehide', () => { clearTimeout(timer); controller.abort(); map?.remove(); map = undefined; });
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
