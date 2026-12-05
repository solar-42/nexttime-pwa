import { openAppleSignIn } from './auth';
import { RestIdentityControl } from './rest-control';
import type { IdentityReceipt } from './diagnostics';
import './control-page.css';

const prepare = document.querySelector<HTMLButtonElement>('#prepare')!;
const login = document.querySelector<HTMLButtonElement>('#login')!;
const cancel = document.querySelector<HTMLButtonElement>('#cancel')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const report = document.querySelector<HTMLTextAreaElement>('#report')!;
const copyStatus = document.querySelector<HTMLSpanElement>('#copy-status')!;
let phase = 'idle'; let code: string | null = null; let rows: IdentityReceipt[] = [];
let redirect: string | undefined; let active: AbortController | undefined;
function render() { report.value = JSON.stringify({ version: 'rest-control-v1', transport: 'fetch', sdkLoaded: false, endpoint: 'public/users/current', phase, code, requests: rows }, null, 2); }
const client = new RestIdentityControl({ container: import.meta.env.VITE_CLOUDKIT_CONTAINER, environment: import.meta.env.VITE_CLOUDKIT_ENVIRONMENT,
  apiToken: import.meta.env.VITE_CLOUDKIT_API_TOKEN, clientID: crypto.randomUUID() }, values => { rows = values; render(); });
const safeCodes = new Set(['AUTH_CANCELLED', 'AUTH_TIMEOUT', 'AUTH_REQUEST_TIMEOUT', 'AUTH_POPUP_CLOSED', 'AUTH_POPUP_BLOCKED', 'AUTH_PROVIDER_ERROR', 'AUTH_INVALID_CALLBACK', 'AUTH_REDIRECT_REJECTED', 'AUTH_PREPARE_FAILED', 'AUTHENTICATION_REQUIRED', 'AUTHENTICATION_FAILED', 'AUTH_INVALID_IDENTITY', 'ACCESS_DENIED', 'BAD_REQUEST', 'INTERNAL_ERROR', 'SERVICE_UNAVAILABLE', 'THROTTLED', 'CLOUD_RESPONSE_ERROR', 'NETWORK_OR_RESPONSE_ERROR']);
async function run(operation: (signal: AbortSignal) => Promise<void>) {
  if (active) return;
  active = new AbortController(); prepare.disabled = true; login.hidden = true; cancel.hidden = false; code = null; copyStatus.textContent = ''; render();
  try { await operation(active.signal); }
  catch (error) {
    code = error instanceof Error && safeCodes.has(error.message) ? error.message : 'UNKNOWN_ERROR';
    status.textContent = `检查未完成：${code}。请复制对照报告。`;
  } finally { active = undefined; prepare.disabled = false; cancel.hidden = true; render(); }
}
prepare.addEventListener('click', () => { void run(async signal => {
  redirect = undefined; phase = 'preparing'; status.textContent = '正在获取 Apple 登录地址…'; render();
  redirect = await client.prepare(signal); phase = 'ready'; login.hidden = false;
  status.textContent = '已就绪，请点击“使用 Apple 账号进行对照”。';
}); });
login.addEventListener('click', () => { if (!redirect) return; const target = redirect; redirect = undefined; void run(async signal => {
  phase = 'waiting'; status.textContent = '等待 Apple 弹窗回调…'; render();
  const token = await openAppleSignIn(target, signal);
  phase = 'verifying'; status.textContent = '已收到回调，正在进行一次标准接口核验…'; render();
  await client.verify(token, signal);
  phase = 'confirmed'; status.textContent = '标准接口已确认登录。请复制报告；本页未读取或保存任何记录。';
}); });
cancel.addEventListener('click', () => active?.abort());
window.addEventListener('pagehide', () => active?.abort());
document.querySelector<HTMLButtonElement>('#copy')!.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(report.value); copyStatus.textContent = '报告已复制。'; }
  catch { copyStatus.textContent = '请选中下方报告手动复制。'; }
});
render();
