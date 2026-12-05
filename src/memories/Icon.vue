<script setup lang="ts">
const icons = import.meta.glob('./assets/*.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
defineProps<{ name: string }>();
</script>
<template><img class="icon" :src="icons[`./assets/${name}.svg`]" alt="" aria-hidden="true" /></template>
