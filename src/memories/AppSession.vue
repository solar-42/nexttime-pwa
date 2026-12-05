<script setup lang="ts">
import { nextTick, onUnmounted, provide, ref } from 'vue';
import Memories from './Memories.vue';
import { resetLocalData } from '../storage/reset';
const resetKey = 'nexttime-reset-in-progress';
function interruptedReset() { try { return Boolean(localStorage.getItem(resetKey)); } catch { return false; } }
const phase = ref<'active' | 'resetting' | 'paused' | 'done' | 'failed'>(interruptedReset() ? 'paused' : 'active');
const failure = ref('');
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('nexttime-local-reset') : undefined;
function pause() { if (phase.value === 'active') { phase.value = 'paused'; sessionStorage.clear(); } }
function storageChanged(event: StorageEvent) { if (event.key === resetKey && event.newValue) pause(); }
channel?.addEventListener('message', event => { if (event.data === 'start') pause(); if (event.data === 'done' && phase.value === 'paused') phase.value = 'done'; });
window.addEventListener('storage', storageChanged);
async function reset() {
  if (phase.value === 'resetting') return;
  phase.value = 'resetting'; failure.value = '';
  channel?.postMessage('start');
  await nextTick(); // Unmount forms, cancel downloads/conversion and close the app database first.
  try {
    localStorage.setItem(resetKey, String(Date.now()));
    await resetLocalData();
    phase.value = 'done'; channel?.postMessage('done');
  } catch (error) {
    phase.value = 'failed';
    failure.value = error instanceof Error && /[\u3400-\u9fff]/u.test(error.message) ? error.message : '部分本机数据可能已清除，重置尚未全部完成。请关闭其他 NextTime 窗口后重试。';
  }
}
provide('reset-application', reset);
function resumeReset() { if (confirm('继续清除本设备的所有 NextTime 本地数据？私人回忆和照片视频将无法恢复。')) void reset(); }
function reopen() { location.replace('/'); }
onUnmounted(() => { channel?.close(); window.removeEventListener('storage', storageChanged); });
</script>
<template>
  <Memories v-if="phase === 'active'" />
  <main v-else class="reset-screen" aria-live="polite" :aria-busy="phase === 'resetting'">
    <h1>{{ phase === 'done' ? '应用已重置' : phase === 'failed' ? '重置未完成' : phase === 'paused' ? '本机数据正在其他窗口重置' : '正在清除本机数据…' }}</h1>
    <p v-if="phase === 'done'">公共资料、私人回忆、照片视频、最近删除、个人设置及离线缓存已清除。重新打开后可再次下载公共资料。</p>
    <p v-else-if="phase === 'failed'">{{ failure }}</p>
    <p v-else>请勿在其他 NextTime 窗口继续编辑。重置不会删除云端数据。</p>
    <button v-if="phase === 'done'" type="button" @click="reopen">重新打开 NextTime</button>
    <button v-if="phase === 'failed' || phase === 'paused'" type="button" @click="resumeReset">继续重置</button>
  </main>
</template>
