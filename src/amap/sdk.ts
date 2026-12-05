export type LngLat = { getLng(): number; getLat(): number };
export type MapView = {
  on(name: string, callback: (event: { lnglat: LngLat }) => void): void;
  setZoomAndCenter(zoom: number, point: number[]): void;
  setFitView(markers: Marker[], immediately: boolean, padding: number[], maxZoom: number): void;
  setMapStyle(style: string): void;
  setLayers(layers: object[]): void;
  resize(): void;
  destroy(): void;
};
export type Marker = {
  setPosition(point: number[]): void;
  setMap(map: MapView | null): void;
  on(name: string, callback: (event: { lnglat: LngLat }) => void): void;
};
export type SearchResult = { info?: string; poiList?: { pois: { name: string; address?: string; cityname?: string; location?: LngLat }[] } };
export type SDK = {
  TileLayer: (new (options?: object) => object) & {
    Satellite: new (options?: object) => object;
    RoadNet: new (options?: object) => object;
  };
  Map: new (container: string | HTMLElement, options: object) => MapView;
  Marker: new (options: object) => Marker;
  PlaceSearch: new (options: object) => { search(query: string, callback: (status: string, result: SearchResult | string) => void): void };
  Geocoder: new (options: object) => { getAddress(point: number[], callback: (status: string, result: { regeocode?: { formattedAddress?: string } } | string) => void): void };
  convertFrom(points: number[][], type: 'gps', callback: (status: string, result: { locations?: LngLat[] }) => void): void;
};
declare global { interface Window { AMap?: SDK; _AMapSecurityConfig?: { serviceHost: string }; nextTimeAmapReady?: () => void } }
let pending: Promise<SDK> | undefined;
let sequence = 0;
export function loadAmap(): Promise<SDK> {
  if (pending) return pending;
  if (!navigator.onLine) return Promise.reject(Error('当前处于离线状态，请联网后重试。'));
  const attempt = (async () => {
    const response = await fetch('/api/amap/config', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error(`高德地图配置暂不可用（${response.status}），请稍后重试。`);
    const config = await response.json();
    if (typeof config.key !== 'string' || config.serviceHost !== location.origin + '/_AMapService') throw Error('地图配置与当前域名不匹配。');
    window._AMapSecurityConfig = { serviceHost: config.serviceHost };
    if (window.AMap?.PlaceSearch && window.AMap.Geocoder) return window.AMap;
    return new Promise<SDK>((resolve, reject) => {
      const script = document.createElement('script');
      const callback = `nextTimeAmapLoaded${++sequence}`;
      const callbacks = window as unknown as Record<string, unknown>;
      let settled = false;
      const timer = setTimeout(() => finish(Error('高德地图加载超时，请检查网络后重试。')), 20000);
      function finish(error?: Error) {
        if (settled) return;
        settled = true; clearTimeout(timer); script.onerror = null;
        // Keep late SDK callbacks harmless after a timed-out attempt.
        callbacks[callback] = () => {};
        if (error) { script.remove(); reject(error); } else resolve(window.AMap!);
      }
      callbacks[callback] = () => window.AMap?.PlaceSearch && window.AMap.Geocoder ? finish() : finish(Error('高德地图未能初始化，请重试。'));
      script.onerror = () => finish(Error('高德地图下载失败，请检查网络后重试。'));
      // Mutable vendor SDK: constrain by CSP rather than a changing SRI hash.
      // Origin referrer is required by the configured domain allowlist.
      script.referrerPolicy = 'strict-origin-when-cross-origin'; script.async = true;
      script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.key)}&plugin=AMap.PlaceSearch,AMap.Geocoder&callback=${callback}`;
      document.head.append(script);
    });
  })();
  pending = attempt;
  void attempt.catch(() => { if (pending === attempt) pending = undefined; });
  return attempt;
}
export async function searchPlaces(query: string): Promise<SearchResult> {
  const sdk = await loadAmap();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('地点搜索超时，请稍后重试。')), 20000);
    new sdk.PlaceSearch({ pageSize: 6, pageIndex: 1, extensions: 'base' }).search(query, (status, result) => {
      clearTimeout(timer);
      if (status === 'no_data') return resolve({ poiList: { pois: [] } });
      if (status !== 'complete' || typeof result === 'string') return reject(Error('地点搜索暂不可用，请稍后重试。'));
      resolve(result);
    });
  });
}
