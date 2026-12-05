<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import type { Profile } from './preferences';
import ProfileAvatar from './ProfileAvatar.vue';
import Icon from './Icon.vue';

defineProps<{ profile: Profile; settingsHref: string; offline: boolean }>();
const header = ref<HTMLElement>();
let observer: ResizeObserver | undefined;
onMounted(() => {
  observer = new ResizeObserver(() => {
    if (header.value) document.documentElement.style.setProperty('--app-header-height', `${header.value.getBoundingClientRect().height}px`);
  });
  if (header.value) observer.observe(header.value);
});
onUnmounted(() => {
  observer?.disconnect();
  document.documentElement.style.removeProperty('--app-header-height');
});
</script>

<template>
  <header ref="header" class="app-header">
    <a class="wordmark" href="#memories" aria-label="NextTime 回忆"><span class="mark"><Icon name="cat" /></span>NextTime</a>
    <div class="header-actions">
      <span v-if="offline" class="offline-label" role="status">离线</span>
      <a class="profile-settings-link" :href="settingsHref" aria-label="个人资料" :title="`${profile.name} · 个人资料`"><ProfileAvatar :profile="profile" /></a>
      <a class="icon-button" :href="settingsHref" aria-label="设置" title="设置"><Icon name="settings-2" /></a>
    </div>
  </header>
</template>
