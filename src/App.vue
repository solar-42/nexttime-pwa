<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useUpdates } from './updates';
import { LabStore } from './storage/lab-store';
import { runProbes, type ProbeResult } from './validation/probes';
import BackendPanel from './backend/BackendPanel.vue';
import MediaPanel from './media/MediaPanel.vue';

const db = new LabStore();
const draft = ref('');
const saved = ref('');
const storageReady = ref(false);
const saving = ref(false);
const message = ref('正在读取本地草稿…');
const probeBusy = ref(false);
const probes = ref<ProbeResult[]>([]);
const quota = ref('尚未检查');
const media = ref<InstanceType<typeof MediaPanel>>();
const backend = ref<InstanceType<typeof BackendPanel>>();
const dirty = computed(() => draft.value !== saved.value);
const version = __PWA_VERSION__;
const { online, cached, applying, updateStatus, canCheck, check } = useUpdates(() => {
  if (media.value?.busy) return '新版已就绪。将等视频压缩结束后再更新。';
  if (backend.value?.busy) return '新版已就绪。将等云端操作结束后再更新。';
  if (backend.value?.dirty) return '新版已就绪。将等云端测试文字保存后再更新。';
  if (saving.value) return '新版已就绪。正在等待草稿保存。';
  if (!storageReady.value) return '新版已就绪。正在等待本地草稿可用。';
  return '';
}, async () => !dirty.value || await save());
const standalone = matchMedia('(display-mode: standalone)').matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
const features = [
  { name: '安全连接', supported: window.isSecureContext },
  { name: 'Service Worker', supported: 'serviceWorker' in navigator },
  { name: 'WebCodecs 编码', supported: 'VideoEncoder' in window && 'AudioEncoder' in window },
  { name: '系统文件分享', supported: typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File(['probe'], 'nexttime.txt', { type: 'text/plain' })] }) },
];

async function save() {
  if (!storageReady.value || saving.value) return false;
  const value = draft.value;
  saving.value = true;
  try {
    await db.edit('local-lab', 'draft', { text: value });
    saved.value = value;
    message.value = '草稿已保存在此浏览器，尚未上传云端。';
    return true;
  } catch {
    message.value = '保存失败，请保留当前页面并复制草稿。';
    return false;
  } finally { saving.value = false; }
}
async function probe() {
  probeBusy.value = true;
  try {
    probes.value = await runProbes();
    const estimate = await navigator.storage?.estimate();
    quota.value = estimate?.quota ? `已用约 ${((estimate.usage ?? 0) / 1048576).toFixed(1)} MiB / 配额约 ${(estimate.quota / 1073741824).toFixed(1)} GiB` : '当前浏览器未提供配额估计';
  } catch { message.value = '检查未完成，请重试。'; }
  finally { probeBusy.value = false; }
}
async function persist() {
  try {
    const granted = await navigator.storage?.persist?.();
    message.value = granted ? '浏览器已授予持久存储；主动清理网站数据仍会删除本地内容。' : '浏览器未授予持久存储；请勿将此处作为唯一备份。';
  } catch { message.value = '持久存储申请未完成。'; }
}
function beforeUnload(event: BeforeUnloadEvent) { if (dirty.value) event.preventDefault(); }
onMounted(async () => {
  addEventListener('beforeunload', beforeUnload);
  try {
    const row = await db.read('local-lab', 'draft');
    draft.value = typeof row?.value.text === 'string' ? row.value.text : '';
    saved.value = draft.value;
    storageReady.value = true;
    message.value = row ? '已恢复此浏览器保存的草稿。' : '可以写下测试草稿，保存后刷新检查是否保留。';
  } catch { message.value = '本地存储不可用；请检查浏览器设置。'; }
});
onUnmounted(() => {
  removeEventListener('beforeunload', beforeUnload); db.close();
});
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <a class="brand" href="/" aria-label="NextTime 首页"><img src="/icon.svg" width="38" height="38" alt="" /><span>NextTime</span></a>
      <div class="release-label"><span class="edition">PWA 验证版</span><strong class="build-version">{{ version }}</strong></div>
    </header>
    <main>
      <aside class="update" aria-label="版本更新">
        <p role="status">{{ updateStatus }}</p>
        <button class="secondary" :disabled="!canCheck" @click="check(true)">立即检查更新</button>
      </aside>
      <section class="intro" aria-labelledby="title">
        <p class="eyebrow">留住现场，也期待下一次。</p>
        <h1 id="title">下一次见，<br /><span>回忆仍在这里。</span></h1>
        <p class="lede">先验证每一份记录能否被稳妥保存。这是 NextTime 的网页验证空间，可测试本地草稿、离线加载与设备能力。</p>
        <p><a class="secondary" href="/">打开 NextTime 产品测试版</a></p>
        <div class="badges"><span><i :class="{ off: !online }"></i>{{ online ? '设备报告在线' : '设备报告离线' }}</span><span>{{ standalone ? '独立窗口' : '浏览器窗口' }}</span><span>目标 iOS 26+</span></div>
      </section>
      <div class="columns">
        <section class="card draft" aria-labelledby="draft-title">
          <div class="section-heading"><div><p class="eyebrow">01 / 留下一段文字</p><h2 id="draft-title">本地草稿</h2></div><span class="pill">{{ dirty ? '有未保存内容' : '仅此设备' }}</span></div>
          <label for="draft">此刻想记住的事</label>
          <textarea id="draft" v-model="draft" :disabled="!storageReady || applying" maxlength="10000" placeholder="例如：今晚最喜欢的那首歌，想和谁再听一次……"></textarea>
          <div class="draft-actions"><button class="primary" :disabled="!storageReady || saving || applying" @click="save">{{ saving ? '正在保存…' : '保存草稿' }}</button><span>{{ draft.length }} / 10,000</span></div>
          <p class="status" role="status">{{ message }}</p>
          <p class="fine">保存后可刷新页面检查恢复。内容保存在当前浏览器；Cloudflare 同步尚未接通。</p>
        </section>
        <section class="card" aria-labelledby="offline-title">
          <p class="eyebrow">02 / 断网也能回来</p><h2 id="offline-title">离线与安装</h2>
          <div class="offline-state"><span class="orb" :class="{ ready: cached }">{{ cached ? '✓' : '…' }}</span><div><strong>{{ cached ? '页面资源已就绪' : '正在准备离线资源' }}</strong><p>状态仅表示页面缓存，不代表云端已同步。</p></div></div>
          <p>等页面资源就绪并保存草稿后，可断网重新打开，检查页面和已保存文字。</p>
          <p>安装请使用浏览器提供的“添加到主屏幕”或安装功能。主屏幕 PWA 的真实体验仍需在 iPhone 上验证。</p>
          <button class="secondary" @click="persist">申请保留本地数据</button>
        </section>
      </div>
      <section class="card capability" aria-labelledby="capability-title">
        <div class="section-heading"><div><p class="eyebrow">03 / 看见当前设备的能力</p><h2 id="capability-title">浏览器检查</h2></div><button class="secondary" :disabled="probeBusy" @click="probe">{{ probeBusy ? '检查中…' : '运行存储检查' }}</button></div>
        <div class="feature-grid"><div v-for="feature in features" :key="feature.name" class="feature"><span>{{ feature.name }}</span><strong :class="feature.supported ? 'positive' : 'muted'">{{ feature.supported ? 'API 可用' : '未提供' }}</strong></div></div>
        <p class="fine">API 存在不等于完整体验通过。视频压缩、分享目标、跨端同步需要单独实测。</p>
        <div v-if="probes.length" class="probe-results" role="status"><div v-for="result in probes" :key="result.name"><strong>{{ result.name }} · {{ result.state === 'pass' ? '通过' : result.state === 'fail' ? '失败' : '不可用' }}</strong><p>{{ result.detail }}</p></div><p class="fine">{{ quota }}</p></div>
      </section>
      <BackendPanel ref="backend" :updating="applying" />
      <MediaPanel ref="media" :updating="applying" />
      <section class="next" aria-labelledby="next-title"><p class="eyebrow">下一步验证</p><h2 id="next-title">从此设备，到每一次相见。</h2><p>三端同步、照片和视频处理、地图及导入分享仍在验证计划中。本地草稿不会自动上传；云端实验只发送你明确保存的测试记录。</p><div class="pending"><span>Apple / CF · 配置待完成</span><span>媒体处理 · 单文件实验</span><span>iPhone 实机 · 待验证</span></div></section>
    </main>
    <footer><span>NextTime</span><span>请保留原始资料</span></footer>
  </div>
</template>
