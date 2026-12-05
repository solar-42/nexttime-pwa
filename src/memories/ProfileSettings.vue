<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { avatars, defaultProfile, normalizeProfile, prepareAvatar, type Profile, type ProfileRole } from './preferences';
import ProfileAvatar from './ProfileAvatar.vue';
import SmallDialog from './SmallDialog.vue';
const emojiDialog = ref<InstanceType<typeof SmallDialog>>();

const props = defineProps<{ role: ProfileRole; profile: Profile; save: (profile: Profile) => boolean }>();
const draft = reactive({ ...props.profile });
const picker = ref<HTMLInputElement>();
const loading = ref(false);
const error = ref('');
const message = ref('');
const title = computed(() => props.role === 'user' ? '个人资料' : '小猫助手');
const nickname = computed(() => props.role === 'user' ? '我的昵称' : '助手昵称');

function save() {
  error.value = '';
  message.value = '';
  const profile = normalizeProfile(props.role, draft);
  if (props.save(profile)) {
    Object.assign(draft, profile);
    message.value = '已保存到本机';
  } else error.value = '无法保存资料，请重试。';
}

async function choosePhoto(event: Event) {
  const field = event.target as HTMLInputElement;
  const file = field.files?.[0];
  field.value = '';
  if (!file) return;
  loading.value = true;
  error.value = message.value = '';
  try { draft.image = await prepareAvatar(file); }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '无法读取这张图片。'; }
  finally { loading.value = false; }
}
</script>

<template>
  <form class="panel profile-settings" :aria-label="title" @submit.prevent="save">
    <h2>{{ title }}</h2>
    <div class="profile-settings-row">
      <ProfileAvatar :profile="draft" />
      <label>{{ nickname }}<input v-model="draft.name" type="text" maxlength="40" :placeholder="defaultProfile(role).name" @input="message = ''" /></label>
    </div>
    <div class="actions profile-controls">
      <button type="button" :disabled="loading" @click="emojiDialog?.show()">选取 emoji</button>
      <button type="button" :disabled="loading" @click="picker?.click()">{{ loading ? '读取中…' : '选取照片' }}</button>
      <input ref="picker" type="file" accept="image/*" hidden @change="choosePhoto" />
      <button class="profile-save" type="submit" :disabled="loading" :aria-label="role === 'user' ? '保存个人资料' : '保存助手资料'">保存资料</button>
    </div>
    <small v-if="message" class="profile-feedback" role="status">{{ message }}</small>
    <SmallDialog ref="emojiDialog" :title="`${title} · 选择 emoji`">
      <div class="emoji-grid" role="group" :aria-label="`${title}预设头像`">
        <button v-for="[avatar, name] in avatars[role]" :key="avatar" type="button" class="avatar-option" :aria-label="name"
          :aria-pressed="!draft.image && draft.avatar === avatar"
          @click="draft.avatar = avatar; draft.image = ''; message = ''; error = ''; emojiDialog?.close()">{{ avatar }}</button>
      </div>
    </SmallDialog>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </form>
</template>
