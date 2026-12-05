<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { IdentityReceipt } from './diagnostics';
import { CloudProbeClient, type AuthPhase } from './client';
import { cloudErrorCode, PROBE_ID, type ProbeValue } from './protocol';
const connected = ref(false); const busy = ref(false); const loaded = ref(false);
const authReady = ref(false); const signingIn = ref(false);
const authPhase = ref<AuthPhase | 'idle'>('idle');
const phaseLabels = { idle: '尚未开始', preparing: '获取 Apple 登录地址', ready: '等待点击登录', waiting: '等待 Apple 弹窗回调', verifying: '收到回调，向 CloudKit 核验会话', connected: 'CloudKit 已确认账号' };
const title = ref('NextTime PWA 三端验证'); const body = ref('PWA 创建的合成文字 🎵');
const baseline = ref<{ value: ProbeValue; tag?: string } | null>(null);
const status = ref('尚未连接。这里只操作一条独立的合成测试记录。');
const lastCode = ref('');
const receipts = ref<IdentityReceipt[]>([]);
const copyStatus = ref('');
const diagnosticReport = computed(() => JSON.stringify({ version: 'diagnostic-v4', phase: authPhase.value, code: lastCode.value || null, requests: receipts.value }, null, 2));
async function copyDiagnostics() {
  try { await navigator.clipboard.writeText(diagnosticReport.value); copyStatus.value = '诊断已复制。'; }
  catch { copyStatus.value = '无法自动复制，请选中下方诊断文字手动复制。'; }
}
const container = import.meta.env.VITE_CLOUDKIT_CONTAINER;
const environment = import.meta.env.VITE_CLOUDKIT_ENVIRONMENT;
const client = new CloudProbeClient(value => {
  if (connected.value !== value) { loaded.value = false; baseline.value = null; }
  connected.value = value;
  status.value = value ? '已登录，请先读取测试记录。' : '未登录；请先连接 iCloud。';
}, phase => {
  authPhase.value = phase;
  if (phase === 'waiting') status.value = '等待你在 Apple 弹窗中完成登录…';
  if (phase === 'verifying') status.value = '已收到 Apple 回调，正在核验账号…';
}, rows => { receipts.value = rows; copyStatus.value = ''; });
onBeforeUnmount(() => client.signOut());
function reportError(error: unknown) {
  lastCode.value = cloudErrorCode(error);
  const messages: Record<string, string> = {
    AUTHENTICATION_REQUIRED: authPhase.value === 'verifying'
      ? '已收到 Apple 登录回调，但 CloudKit 尚未接受会话。请将连接诊断反馈给开发者。'
      : 'CloudKit 请求需要登录。请重新连接 iCloud。',
    AUTHENTICATION_FAILED: 'CloudKit 认证已失效，请重新连接 iCloud。',
    ACCOUNT_CHANGED: '本次连接已失效或账号已变化，请重新连接并读取测试记录。',
    AUTH_POPUP_BLOCKED: '浏览器拦截了 Apple 登录弹窗。请允许本站弹窗，然后重新连接 iCloud。',
    AUTH_POPUP_CLOSED: 'Apple 登录窗口已关闭，尚未完成登录。可重新连接 iCloud。',
    AUTH_CANCELLED: '已取消本次登录。可重新连接 iCloud。',
    AUTH_TIMEOUT: '等待 Apple 登录超过 5 分钟。请重新连接 iCloud 后再试。',
    AUTH_REQUEST_TIMEOUT: 'Apple 服务响应超时。请检查网络后重新连接 iCloud。',
    AUTH_PROVIDER_ERROR: 'Apple 登录窗口返回未完成状态。请重新连接 iCloud 后再试。',
    AUTH_INVALID_CALLBACK: 'Apple 登录回调格式异常，未接受此次登录。请重新连接 iCloud。',
    CONFLICT: '云端已被另一端修改。当前输入保留；请先复制输入，再读取云端比较。',
  };
  status.value = messages[lastCode.value] ?? `操作未完成：${lastCode.value}。未标记为同步成功。`;
}
async function run(action: () => Promise<void>) {
  busy.value = true; lastCode.value = '';
  try { await action(); } catch (error) { reportError(error); } finally { busy.value = false; }
}
function connect() { return run(async () => {
  authReady.value = false; status.value = '正在连接 Apple…';
  authReady.value = await client.connect();
  if (authReady.value) status.value = 'Apple 登录已就绪。请点击“使用 Apple 账号登录”。';
}); }
function signIn() { return run(async () => {
  signingIn.value = true; authReady.value = false;
  try { await client.signIn(); } finally { signingIn.value = false; }
}); }
function signOut() { client.signOut(); authReady.value = false; authPhase.value = 'idle'; lastCode.value = ''; }
function read() { return run(async () => {
  const record = await client.read(); baseline.value = record; loaded.value = true;
  if (record) { title.value = record.value.title; body.value = record.value.body; }
  status.value = record ? `已读取云端测试记录：${record.value.isDeleted ? '已软删除' : '正常'}。` : '云端尚无此测试记录，可以创建。';
}); }
function save(mode: 'edit' | 'delete' | 'restore') { return run(async () => {
  if (!loaded.value) throw Error('READ_REQUIRED');
  const prior = baseline.value?.value;
  const value: ProbeValue = { title: title.value, body: body.value, isDeleted: mode === 'delete',
    ...(mode === 'delete' ? { deletionID: crypto.randomUUID().toUpperCase() } : prior?.deletionID ? { deletionID: prior.deletionID } : {}) };
  const result = await client.save(value, baseline.value?.tag); baseline.value = result;
  status.value = `云端已确认${mode === 'delete' ? '软删除' : mode === 'restore' ? '恢复' : '保存'}；请在原生端同步后核对。`;
}); }
</script>
<template>
  <section class="card capability" aria-labelledby="cloud-title">
    <div class="section-heading"><div><p class="eyebrow">04 / 同一份 iCloud 测试数据</p><h2 id="cloud-title">三端文字往返</h2></div><button v-if="!connected" :disabled="busy" @click="connect">连接 iCloud</button></div>
    <p class="fine">点击连接后加载 Apple 服务。只上传下面明确填写的测试文字，原有本地草稿不会自动上传。登录会话仅保留在当前页面内存。</p>
    <div class="cloud-auth">
      <button v-if="authReady" class="primary" :disabled="busy" @click="signIn">使用 Apple 账号登录</button>
      <button v-if="signingIn" class="secondary" @click="client.cancelSignIn()">取消本次登录</button>
      <button v-if="connected" class="secondary" :disabled="busy" @click="signOut">退出当前页面登录</button>
    </div>
    <p class="status" role="status">{{ status }}</p>
    <div v-if="connected">
      <button class="secondary" :disabled="busy" @click="read">读取云端测试记录</button>
      <label for="cloud-record-title">测试标题</label><input id="cloud-record-title" v-model="title" maxlength="500" :disabled="busy" />
      <label for="cloud-record-body">测试文字</label><textarea id="cloud-record-body" v-model="body" maxlength="10000" :disabled="busy"></textarea>
      <div class="badges">
        <button class="primary" :disabled="busy || !loaded || baseline?.value.isDeleted" @click="save('edit')">保存到 iCloud</button>
        <button v-if="baseline && !baseline.value.isDeleted" class="secondary" :disabled="busy" @click="save('delete')">软删除测试记录</button>
        <button v-if="baseline?.value.isDeleted" class="secondary" :disabled="busy" @click="save('restore')">恢复测试记录</button>
      </div>
    </div>
    <details><summary>连接诊断</summary><p class="fine">登录流程：来源校验 v3 · 请求诊断 v4<br />认证阶段：{{ phaseLabels[authPhase] }}<br />容器：{{ container }}<br />环境：{{ environment }}<br />记录：{{ PROBE_ID }}<br />登录：{{ connected ? '已登录' : '未登录' }}<br />服务回执：{{ baseline?.tag ? '已取得版本标记' : '尚无' }}<br />错误码：{{ lastCode || '无' }}</p>
      <p class="fine">仅在本页内存保留本次连接的前 12 条身份请求摘要，重新连接或刷新后清空。不包含 Token、账号或完整网址。轮换头不可见不代表服务没有发送。</p>
      <button class="secondary" @click="copyDiagnostics">复制连接诊断</button><span role="status">{{ copyStatus }}</span>
      <p><a href="/cloudkit-control.html">打开独立的标准接口对照页</a></p>
      <label for="cloud-diagnostics">请求回执（可手动复制）</label><textarea id="cloud-diagnostics" readonly :value="diagnosticReport" rows="12" spellcheck="false"></textarea>
    </details>
  </section>
</template>
<style scoped>
.cloud-auth { margin: 18px 0; min-height: 20px; }
input { width: 100%; min-height: 46px; padding: 10px 14px; border: 1px solid #d5dccf; border-radius: 10px; background: #f8f8f1; font: inherit; color: inherit; }
details { margin-top: 20px; overflow-wrap: anywhere; }summary { cursor: pointer; font-size: 13px; color: #526658; }
</style>
