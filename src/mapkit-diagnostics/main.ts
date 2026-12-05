import { load, type MapKit, type Map as AppleMap } from '@apple/mapkit-loader';
import { classify, inspectToken, networkRecord, safeStatus, type Evidence, type TokenSummary } from './model';
import './style.css';
import { installMapKitTransport } from '../maps/transport';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = (id: string, value: string) => { el(id).textContent = value; };
const evidence: Evidence = { sdk: false, initialized: false, mapCreated: false, visual: 'pending', requests: [], csp: false };
const events: Array<{ ms: number; kind: string; status: string }> = [];
let tokenSummary: TokenSummary | null = null;
let started = 0;
let running = false;
let sdkVersion: string | null = null;
let tokenSource = 'configured';
let transport: 'direct' | 'cf-relay' | 'cf-all' = 'cf-all';
let kit: MapKit | undefined;
let map: AppleMap | undefined;
let environment: Record<string, string | boolean> = {};
let stopObserving = () => {};
text('version', `产品测试版 ${__PWA_VERSION__}`);

const explanations = {
  'relay-error': ['CF 中转请求未完成', '查看请求记录里的中转错误代码。此时没有取得可用的 Apple 响应，不能将它当成 Apple 的 401；可刷新后切换直连模式作对照。'],
  unauthorized: ['Apple 拒绝鉴权（401 / Unauthorized）', '请求已到达 Apple。优先核对令牌的账号、密钥状态、Maps 服务配置与来源限制。单凭 401 不能确定哪一项错误，也不能据此认定 Cloudflare 有问题。可在同一域名用另一令牌、另一网络对照。'],
  'invalid-token': ['令牌缺失或格式无法解析', '请使用完整的 MapKit JS JWT；不要粘贴私钥。'],
  forbidden: ['Apple 返回 403，访问被拒绝', '核对来源限制、账号服务权限与当前网络。报告保留了请求类别，先区分 bootstrap 鉴权请求与地图数据请求。'],
  'rate-limited': ['Apple 返回请求频率 / 配额限制', '检查 Apple Maps 使用量与服务限制，稍后再试。'],
  csp: ['浏览器拦截了 Apple 资源（CSP）', '检查部署响应的 Content-Security-Policy 与 Apple 资源域名；这是页面安全策略与部署配置需要核对的线索。'],
  'sdk-unavailable': ['MapKit SDK 没有加载完成', '检查网络、内容拦截器和 Apple CDN 连通性。切换 Wi-Fi / 蜂窝网络后刷新重测。'],
  'sdk-error': ['MapKit 报告了错误', '查看下方已脱敏的错误状态与 HTTP 状态；未知错误没有保留原始消息，以免将凭据带入报告。'],
  timeout: ['初始化等待超时', 'SDK 已下载，但没有收到可确认的初始化结果。检查 Apple 请求是否失败，再切换网络重测。'],
  initialization: ['SDK 可用，但地图尚未创建', '检查初始化事件、令牌摘要和 Apple 请求。SDK 下载成功不代表鉴权成功。'],
  'visual-pending': ['地图对象已创建，等待确认真实底图', '请查看上方地图并确认是否出现道路或地名。定位点、画布或 Apple 标志不能证明底图成功。'],
  visible: ['已确认看到 Apple 底图', '这是当前设备、网络、域名和令牌下的一次成功。可保留报告，与 PWA 内地图的结果对照。'],
  blank: ['地图对象存在，但底图仍为空白', '继续检查地图数据请求、WebGL、内容拦截器及网络。初始化成功不能排除后续地图数据加载失败。'],
} as const;
const originLabels = { unrestricted: '未限制来源', exact: '完整 Origin 匹配', hostname: '主机名匹配（仍由 Apple 验证）', pattern: '使用通配规则（需 Apple 验证）', mismatch: '来源不匹配', unknown: '无法识别来源规则' };
const timeLabels = { expired: '已过期', future: '签发时间晚于设备时间', plausible: '时间字段未见异常', unknown: '时间字段无法判断' };
function report() {
  return { schema: 'nexttime-mapkit-diagnostics-v1', version: __PWA_VERSION__, checkedAt: new Date().toISOString(),
    environment, transport, tokenSource, token: tokenSummary, sdkVersion, running,
    evidence, events, conclusion: started ? classify(evidence) : 'not-started',
    privacy: 'No raw tokens, request headers, bodies, query strings or personal records. Signature not verified locally.' };
}
function render() {
  if (started && (!running || evidence.errorStatus || evidence.requests.some(r => r.status >= 400) || evidence.csp)) {
    const result = explanations[classify(evidence)]; text('conclusion', result[0]); text('next-step', result[1]);
  }
  text('report', JSON.stringify(report(), null, 2));
  const list = el('events'); list.replaceChildren();
  for (const event of [...events].reverse()) {
    const item = document.createElement('li'); item.textContent = `+${event.ms} ms · ${event.kind} · ${event.status}`; list.append(item);
  }
  if (!events.length) { const item = document.createElement('li'); item.textContent = '尚无记录'; list.append(item); }
}
function event(kind: string, status: string) {
  if (events.length < 100) events.push({ ms: Math.round(performance.now() - started), kind, status });
  render();
}
function metadata() {
  const fields = { ...environment, tokenSource, ...tokenSummary };
  const labels: Record<string, string> = { origin: '当前来源', secureContext: '安全上下文', online: '设备在线', serviceWorkerControlled: '由 Service Worker 控制', webgl: 'WebGL 可用', displayMode: '运行方式', browser: '浏览器', platform: '设备平台', tokenSource: '令牌来源', present: '已配置令牌', parseable: 'JWT 可解析', fingerprint: '令牌短指纹', signatureVerified: '本地已验证签名', algorithm: '签名算法', keyPresent: '含密钥标识', issuerPresent: '含签发者标识', scope: '用途', originMatch: '来源规则对照', time: '时间检查', issuedAt: '签发时间（UTC）', expiresAt: '过期时间（UTC）' };
  const list = el('metadata'); list.replaceChildren();
  for (const [key, value] of Object.entries(fields)) {
    const label = document.createElement('dt'); label.textContent = labels[key] ?? key;
    const detail = document.createElement('dd'); detail.textContent = value === null ? '未提供'
      : typeof value === 'boolean' ? value ? '是' : '否'
      : key === 'originMatch' && tokenSummary ? originLabels[tokenSummary.originMatch]
      : key === 'time' && tokenSummary ? timeLabels[tokenSummary.time]
      : key === 'tokenSource' ? tokenSource === 'temporary' ? '本次临时输入' : '当前部署配置' : String(value);
    list.append(label, detail);
  }
}

function observeNetwork() {
  const stopTransport = installMapKitTransport({ mode: transport, onRequest: ({ url, status, duration, relay, cancelled }) => {
    const entry = networkRecord(url, relay ? relay.status : status, duration);
    if (!entry) return;
    if (cancelled) { event('请求取消', 'SDK 已取消不再需要的请求'); return; }
    if (evidence.requests.length >= 300) return;
    if (relay) Object.assign(entry, { route: 'cf-relay', relayStatus: status, relayColo: relay.relayColo, relayError: relay.relayError });
    evidence.requests.push(entry);
    event(`HTTP ${entry.kind}`, `${relay ? `CF 中转 · HTTP ${status} · ${relay.relayColo ?? '机房未知'} · ` : ''}${entry.host} · Apple ${entry.status || '无响应'} · ${entry.ms} ms${relay?.relayError ? ` · ${relay.relayError}` : ''}`);
  } });
  const violation = (e: SecurityPolicyViolationEvent) => {
    const entry = networkRecord(e.blockedURI, 0, 0);
    if (!entry) return;
    evidence.csp = true; event('CSP', `${e.effectiveDirective.replace(/[^a-z-]/g, '')} · ${entry.host}`);
  };
  document.addEventListener('securitypolicyviolation', violation);
  const observer = typeof PerformanceObserver === 'undefined' ? null : new PerformanceObserver(list => {
    for (const item of list.getEntries()) {
      const entry = networkRecord(item.name, 0, item.duration);
      if (entry?.kind === 'sdk') event('SDK 资源完成', `${entry.host} · ${entry.ms} ms（HTTP 状态由浏览器限制，未在此推断）`);
    }
  });
  observer?.observe({ type: 'resource', buffered: false });
  return () => { stopTransport(); document.removeEventListener('securitypolicyviolation', violation); observer?.disconnect(); };
}
function deadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => { evidence.timedOut = true; reject(Error('timeout')); }, ms);
    promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}
async function initialize(api: MapKit, token: string) {
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { evidence.timedOut = true; finish(false); }, 20000);
    function finish(ok: boolean) {
      clearTimeout(timer); api.removeEventListener('configuration-change', change); api.removeEventListener('error', fail);
      if (ok) resolve(); else reject(Error('initialization'));
    }
    function change(e: Event) {
      const status = safeStatus((e as Event & { status: unknown }).status); event('configuration-change', status);
      if (status === 'Initialized') { evidence.initialized = true; finish(true); }
    }
    function fail() { finish(false); }
    api.addEventListener('configuration-change', change); api.addEventListener('error', fail);
    try { api.init({ authorizationCallback: done => done(token), language: 'zh-CN' }); } catch { finish(false); }
  });
}
function sdkError(e: Event) {
  evidence.errorStatus = safeStatus((e as Event & { status: unknown }).status);
  text('auth-step', `SDK 错误：${evidence.errorStatus}`); event('error', evidence.errorStatus);
}
async function start() {
  if (started) return;
  started = performance.now(); running = true;
  el<HTMLButtonElement>('start').disabled = true; el('restart').hidden = false;
  el<HTMLButtonElement>('copy').disabled = false; el<HTMLButtonElement>('download').disabled = false;
  const connection = el<HTMLSelectElement>('transport'); transport = connection.value === 'direct' ? 'direct' : connection.value === 'cf-relay' ? 'cf-relay' : 'cf-all'; connection.disabled = true;
  const input = el<HTMLInputElement>('token');
  let token = input.value.trim() || import.meta.env.VITE_MAPKIT_TOKEN?.trim() || '';
  tokenSource = input.value.trim() ? 'temporary' : 'configured'; input.value = ''; input.disabled = true;
  text('conclusion', '正在检查…'); text('next-step', '最多等待约 35 秒。结果会保留在页面上，不会闪过。');
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    environment = { origin: location.origin, secureContext: isSecureContext, online: navigator.onLine,
      serviceWorkerControlled: !!navigator.serviceWorker?.controller, webgl: !!gl,
      displayMode: matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser',
      browser: navigator.userAgent.match(/(?:Chrome|Version|Firefox|Edg)\/[\d.]+/g)?.join(' ') ?? 'other',
      platform: /iPhone|iPad|Macintosh|Android|Windows|Linux/.exec(navigator.userAgent)?.[0] ?? 'other' };
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    text('environment-step', `${isSecureContext ? '安全上下文' : '非安全上下文'} · ${navigator.onLine ? '在线' : '离线'} · WebGL ${gl ? '可用' : '不可用'}`);
    tokenSummary = await inspectToken(token, location.origin); metadata();
    text('token-step', tokenSummary.parseable
      ? `可解析 · ${originLabels[tokenSummary.originMatch]} · ${timeLabels[tokenSummary.time]} · 指纹 ${tokenSummary.fingerprint ?? '不可用'}（未校验签名）`
      : tokenSummary.present ? '不是可解析的 JWT' : '未配置令牌');
    if (!tokenSummary.parseable) {
      evidence.inputError = true; return;
    }
    stopObserving = observeNetwork();
    text('sdk-step', '下载中…');
    kit = await deadline(load({ version: '6', libraries: ['full-map'], language: 'zh-CN' }), 15000);
    evidence.sdk = true; sdkVersion = /^\d+(\.\d+){1,3}$/.test(String(kit.version)) ? String(kit.version) : 'unknown';
    text('sdk-step', `已加载 · ${sdkVersion}`); event('SDK', 'loaded');
    kit.addEventListener('error', sdkError);
    text('auth-step', '等待 Apple 初始化…');
    await initialize(kit, token);
    text('auth-step', '收到 Initialized；继续检查底图与后续请求');
    el('map-panel').hidden = false;
    map = new kit.Map(el('map'), { colorScheme: 'adaptive', showsUserLocationControl: false,
      region: new kit.CoordinateRegion(new kit.Coordinate(39.8298193, 116.61241656), new kit.CoordinateSpan(.025, .025)) });
    map.addAnnotation(new kit.MarkerAnnotation(new kit.Coordinate(39.8298193, 116.61241656), { title: 'LIVERSE 测试点' }));
    map.addEventListener('map-type-change', () => event('map', 'map-type-change'));
    evidence.mapCreated = true; text('map-step', '对象已创建；请确认道路 / 地名是否出现');
  } catch {
    if (!evidence.sdk) text('sdk-step', evidence.timedOut ? 'SDK 下载超时' : 'SDK 下载失败');
    else if (!evidence.initialized) text('auth-step', evidence.errorStatus ? `SDK 错误：${evidence.errorStatus}` : '初始化失败或超时');
    else text('map-step', '地图对象创建失败');
    if (!evidence.mapCreated) text('map-step', '未能进入底图检查');
  } finally { token = ''; running = false; render(); }
}
el('start').addEventListener('click', () => { void start(); });
el('restart').addEventListener('click', () => location.reload());
for (const state of ['visible', 'blank'] as const) {
  el(state).addEventListener('click', () => {
    evidence.visual = state; text('map-step', state === 'visible' ? '测试者确认看到了道路 / 地名' : '测试者确认底图仍为空白');
    el('visible').setAttribute('aria-pressed', String(state === 'visible')); el('blank').setAttribute('aria-pressed', String(state === 'blank'));
    event('visual', state);
  });
}
el('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(JSON.stringify(report(), null, 2)); text('report-status', '已复制脱敏报告。'); }
  catch { text('report-status', '浏览器不允许复制，请使用下载报告，或在下方展开后手动复制。'); }
});
el('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(report(), null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = `nexttime-mapkit-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  text('report-status', '已生成脱敏报告。');
});
window.addEventListener('pagehide', () => { stopObserving(); kit?.removeEventListener('error', sdkError); map?.destroy(); });
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
