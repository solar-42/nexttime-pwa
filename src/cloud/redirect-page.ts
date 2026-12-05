import type { IdentityReceipt } from './diagnostics';
import { rememberRedirect, takeRedirect } from './redirect-control';
import { RestIdentityControl } from './rest-control';
import './control-page.css';

// The deployed asset name changes when the compiled configuration changes.
const build = import.meta.url;
const config = {
  container: import.meta.env.VITE_CLOUDKIT_CONTAINER,
  environment: import.meta.env.VITE_CLOUDKIT_ENVIRONMENT,
  apiToken: import.meta.env.VITE_CLOUDKIT_API_TOKEN,
};
const login = document.querySelector<HTMLButtonElement>('#login')!;
const status = document.querySelector<HTMLParagraphElement>('#status')!;
const report = document.querySelector<HTMLTextAreaElement>('#report')!;
const copyStatus = document.querySelector<HTMLSpanElement>('#copy-status')!;
const safeCodes = new Set(['AUTH_REQUEST_TIMEOUT', 'AUTH_INVALID_CALLBACK', 'AUTH_REDIRECT_NOT_PREPARED', 'AUTH_REDIRECT_REJECTED', 'AUTH_PREPARE_FAILED', 'AUTHENTICATION_REQUIRED', 'AUTHENTICATION_FAILED', 'AUTH_INVALID_IDENTITY', 'ACCESS_DENIED', 'BAD_REQUEST', 'INTERNAL_ERROR', 'SERVICE_UNAVAILABLE', 'THROTTLED', 'CLOUD_RESPONSE_ERROR', 'NETWORK_OR_RESPONSE_ERROR']);
let phase = 'idle';
let code: string | null = null;
let rows: IdentityReceipt[] = [];

function render() {
  report.value = JSON.stringify({ version: 'rest-url-redirect-v1', transport: 'fetch', sdkLoaded: false, endpoint: 'public/users/current', phase, code, requests: rows }, null, 2);
}

function showError(error: unknown) {
  code = error instanceof Error && safeCodes.has(error.message) ? error.message : 'BROWSER_OR_STORAGE_ERROR';
  status.textContent = `检查未完成（${code}）。请复制对照报告。`;
}

login.addEventListener('click', async () => {
  login.disabled = true;
  phase = 'preparing';
  code = null;
  rows = [];
  copyStatus.textContent = '';
  status.textContent = '正在获取 Apple 登录地址…';
  render();
  try {
    const clientID = crypto.randomUUID();
    const client = new RestIdentityControl({ ...config, clientID }, values => { rows = values; render(); });
    const target = await client.prepare();
    rememberRedirect(window.sessionStorage, { build, clientID, startedAt: Date.now(), receipt: rows[0]! });
    phase = 'redirecting';
    status.textContent = '正在 Apple 页面继续，请在当前标签完成登录。';
    window.location.replace(target);
  } catch (error) {
    showError(error);
    login.disabled = false;
  } finally { render(); }
});

async function verifyCallback() {
  let returned: ReturnType<typeof takeRedirect>;
  try {
    returned = takeRedirect(location.href, () => window.sessionStorage, path => history.replaceState(null, '', path), build, Date.now());
  } catch (error) {
    phase = 'callback';
    showError(error);
    render();
    return;
  }
  if (!returned) return;
  const { clientID, receipt, token } = returned;
  login.disabled = true;
  phase = 'verifying';
  rows = [receipt];
  status.textContent = '已收到 Apple 回调，正在核验登录…';
  render();
  try {
    const client = new RestIdentityControl({ ...config, clientID }, values => {
      rows = [receipt, ...values.map(value => ({ ...value, attempt: receipt.attempt, request: value.request + receipt.request }))];
      render();
    });
    await client.verify(token);
    phase = 'confirmed';
    status.textContent = 'CloudKit 已确认登录。请复制报告。';
  } catch (error) { showError(error); }
  finally { login.disabled = false; render(); }
}

void verifyCallback();
render();
document.querySelector<HTMLButtonElement>('#copy')!.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(report.value); copyStatus.textContent = '报告已复制。'; }
  catch { copyStatus.textContent = '请选中下方报告手动复制。'; }
});
