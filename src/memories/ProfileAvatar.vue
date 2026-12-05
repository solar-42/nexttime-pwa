<script setup lang="ts">
import type { Profile } from './preferences';
defineProps<{ profile: Profile }>();
</script>

<template>
  <span class="profile-avatar" aria-hidden="true">
    <img v-if="profile.image" :src="profile.image" alt="" />
    <span v-else>{{ profile.avatar }}</span>
  </span>
</template>
