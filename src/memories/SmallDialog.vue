<script setup lang="ts">
import { ref, useId } from 'vue';
defineProps<{ title: string }>();
const dialog = ref<HTMLDialogElement>();
const titleId = useId();
let pressedOutside = false;
function outside(event: PointerEvent) {
  const box = dialog.value!.getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
}
function release(event: PointerEvent) {
  if (!('closedBy' in HTMLDialogElement.prototype) && pressedOutside && outside(event)) dialog.value?.close();
  pressedOutside = false;
}
defineExpose({ show: () => dialog.value?.showModal(), close: () => dialog.value?.close() });
</script>
<template>
  <dialog ref="dialog" class="small-dialog" closedby="any" :aria-labelledby="titleId" @pointerdown="pressedOutside = outside($event)" @pointerup="release">
    <div class="dialog-heading"><h1 :id="titleId">{{ title }}</h1><button type="button" autofocus aria-label="关闭" @click="dialog?.close()">关闭</button></div>
    <slot />
  </dialog>
</template>
