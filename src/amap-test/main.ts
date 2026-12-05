import './style.css';

import type { MapView, Marker, SearchResult } from '../amap/sdk';
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const set = (id: string, value: string) => { el(id).textContent = value; };
set('version', `测试版 ${__PWA_VERSION__}`);
const entries: string[] = [];
let publicKey = '';
function safe(value: string) { return value.replaceAll(publicKey || '\0', '[key]').replace(/\b[a-f0-9]{32,}\b/gi, '[redacted]').replace(/https?:\/\/[^\s)]+/g, value => { try { const u = new URL(value); return u.origin + u.pathname; } catch { return '[url]'; } }).slice(0, 500); }
function log(value: string) { entries.push(`${new Date().toLocaleTimeString()} ${safe(value)}`); set('log', entries.slice(-60).join('\n')); }
log(`NextTime ${__PWA_VERSION__} · ${location.hostname} · ${navigator.userAgent}`);
window.addEventListener('securitypolicyviolation', event => log(`资源被安全策略阻止：${event.violatedDirective} ${event.blockedURI}`));
window.addEventListener('error', event => { if (event.message) log(`脚本错误：${event.message}`); });
let map: MapView | undefined, marker: Marker | undefined;
let loading = false;
let mapTimer: ReturnType<typeof setTimeout> | undefined;
function point(lng: number, lat: number) {
  if (!map || !window.AMap || !Number.isFinite(lng) || !Number.isFinite(lat)) return;
  if (!marker) {
    marker = new window.AMap.Marker({ map, position: [lng, lat], draggable: true, title: '测试位置' });
    marker.on('dragend', event => point(event.lnglat.getLng(), event.lnglat.getLat()));
  } else marker.setPosition([lng, lat]);
  set('point', `测试位置（GCJ-02）：经度 ${lng.toFixed(6)}，纬度 ${lat.toFixed(6)}。仅本次查看，不保存。`);
}
function loadSDK(key: string) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => finish(Error('SDK 20 秒内未就绪，请刷新后重试，并检查域名限制和网络。')), 20000);
    function finish(error?: Error) { clearTimeout(timer); window.nextTimeAmapReady = undefined; script.onerror = null; error ? reject(error) : resolve(); }
    window.nextTimeAmapReady = () => window.AMap ? finish() : finish(Error('SDK 未提供地图对象。'));
    script.onerror = () => finish(Error('SDK 下载失败，请检查网络或查看下面的安全策略错误。'));
    // This vendor endpoint is mutable; a fixed SRI digest would reject legitimate SDK updates.
    // Keep the origin referrer because this key uses AMap's domain allowlist.
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}&plugin=AMap.PlaceSearch&callback=nextTimeAmapReady`;
    script.async = true;
    document.head.append(script);
  });
}
el('start').addEventListener('click', async () => {
  if (loading || map) return;
  loading = true; el<HTMLButtonElement>('start').disabled = true;
  const started = performance.now();
  try {
    set('sdk-status', '配置：正在检查…'); log('正在获取高德配置');
    const response = await fetch('/api/amap/config', { signal: AbortSignal.timeout(15000), cache: 'no-store' });
    if (!response.ok) throw Error(`配置读取失败（HTTP ${response.status}），请把诊断记录发给开发者。`);
    const config = await response.json();
    if (typeof config.key !== 'string' || config.serviceHost !== location.origin + '/_AMapService') throw Error('配置与当前域名不匹配，请从 fddm.solar42.cc 打开测试。');
    publicKey = config.key;
    window._AMapSecurityConfig = { serviceHost: config.serviceHost };
    set('sdk-status', 'SDK：正在加载…'); log('配置就绪，正在加载 SDK');
    await loadSDK(config.key);
    set('sdk-status', `SDK：已就绪 · ${((performance.now() - started) / 1000).toFixed(1)} 秒`); log('SDK 就绪');
    el('map').hidden = false;
    set('map-status', '底图：正在初始化…');
    map = new window.AMap!.Map('map', { zoom: 15, center: [116.316, 39.992], viewMode: '2D', resizeEnable: true });
    mapTimer = setTimeout(() => { set('map-status', '底图：25 秒内未收到完成事件，请检查画面并复制诊断记录。'); log('地图完成事件超时'); }, 25000);
    map.on('complete', () => { clearTimeout(mapTimer); set('map-status', `底图：收到加载完成事件 · ${((performance.now() - started) / 1000).toFixed(1)} 秒，请确认道路和地名可见。`); log('地图 complete 事件'); });
    map.on('click', event => point(event.lnglat.getLng(), event.lnglat.getLat()));
    point(116.316, 39.992);
    el<HTMLButtonElement>('search').disabled = false;
  } catch (error) {
    const message = error instanceof Error ? safe(error.message) : '未知错误';
    set('sdk-status', `加载失败：${message}`); log(message);
    set('map-status', '请点击「刷新重试」重新测试。');
  } finally { loading = false; }
});
el('reload').addEventListener('click', () => location.reload());
el('search-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!map || !window.AMap || el<HTMLButtonElement>('search').disabled) return;
  const query = el<HTMLInputElement>('query').value.trim(); if (query.length < 2) return;
  el<HTMLButtonElement>('search').disabled = true; el('results').replaceChildren();
  set('search-status', '正在搜索…'); log('用户发起地点搜索'); const started = performance.now();
  try {
    const result = await new Promise<SearchResult>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('搜索 20 秒超时，请稍后再次点击搜索。')), 20000);
      new window.AMap!.PlaceSearch({ pageSize: 6, pageIndex: 1, extensions: 'base' }).search(query, (status, result) => {
        clearTimeout(timer);
        if (status === 'no_data') return resolve({ poiList: { pois: [] } });
        if (status !== 'complete') return reject(Error(`搜索失败：${safe(typeof result === 'string' ? result : result.info || status)}`));
        resolve(typeof result === 'string' ? {} : result);
      });
    });
    const places = result.poiList?.pois.filter(place => place.location) || [];
    const message = places.length ? `找到 ${places.length} 个候选 · ${((performance.now() - started) / 1000).toFixed(1)} 秒，点击定位。` : '没有找到地点，请尝试城市＋场馆名。';
    set('search-status', message); log(message);
    for (const place of places) {
      const row = document.createElement('li'), button = document.createElement('button');
      button.type = 'button'; button.textContent = [place.name, place.cityname, place.address].filter(Boolean).join(' · ');
      button.addEventListener('click', () => {
        const lng = place.location!.getLng(), lat = place.location!.getLat();
        map!.setZoomAndCenter(17, [lng, lat]); point(lng, lat); set('search-status', `已定位：${place.name}`);
        el('map').scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      row.append(button); el('results').append(row);
    }
  } catch (error) { const message = error instanceof Error ? safe(error.message) : '搜索失败'; set('search-status', message); log(message); }
  finally { el<HTMLButtonElement>('search').disabled = false; }
});
el('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(entries.join('\n')); set('copy-status', '诊断记录已复制'); }
  catch { set('copy-status', '复制不可用，请长按下面的记录选择并复制。'); }
});
window.addEventListener('pagehide', () => { clearTimeout(mapTimer); map?.destroy(); });
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
