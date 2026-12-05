<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';

const state = ref<'loading' | 'signed-out' | 'signed-in' | 'unavailable'>('loading');
const notice = ref('');
const working = ref(false);
let checkVersion = 0;

async function checkSession() {
  const check = ++checkVersion;
  try {
    const result = await fetch('/api/session', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!result.ok) throw new Error();
    const session = await result.json();
    if (check === checkVersion) state.value = session.user?.userId ? 'signed-in' : 'signed-out';
  } catch {
    if (check === checkVersion) state.value = 'unavailable';
  }
}

async function logout() {
  working.value = true;
  ++checkVersion;
  notice.value = '';
  try {
    const response = await fetch('/api/logout', { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error();
    state.value = 'signed-out';
    notice.value = '已退出 Apple 账号。';
  } catch {
    notice.value = '暂时无法退出，请联网后重试。';
  } finally { working.value = false; }
}

function onVisible() {
  if (!document.hidden && !working.value) void checkSession();
}

onMounted(() => {
  const url = new URL(location.href);
  const result = url.searchParams.get('auth');
  if (result) {
    url.searchParams.delete('auth');
    history.replaceState(null, '', url);
    if (result === 'cancelled') notice.value = '已取消 Apple 登录。';
    if (result === 'failed') notice.value = 'Apple 登录未完成，请重试。';
  }
  void checkSession();
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onVisible);
});
onUnmounted(() => {
  ++checkVersion;
  document.removeEventListener('visibilitychange', onVisible);
  window.removeEventListener('online', onVisible);
});
</script>

<template>
  <section class="panel" aria-label="账号">
    <h2>账号</h2>
    <p role="status">{{ { loading: '正在检查登录状态…', 'signed-out': '未登录', 'signed-in': '已通过 Apple 登录', unavailable: '暂时无法检查账号状态' }[state] }}</p>
    <p class="subtle">这版的个人回忆、素材和演出编辑保存在当前设备。</p>
    <form v-if="state === 'signed-out'" action="/api/auth/start?return=settings" method="post" class="actions" @submit="working = true">
      <button class="primary" type="submit" :disabled="working">使用 Apple 登录</button>
    </form>
    <button v-else-if="state === 'signed-in'" type="button" :disabled="working" @click="logout">退出登录</button>
    <button v-else-if="state === 'unavailable'" type="button" @click="state = 'loading'; checkSession()">重试</button>
    <p v-if="notice" role="status">{{ notice }}</p>
  </section>
</template>
