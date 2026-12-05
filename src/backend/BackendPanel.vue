<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref} from 'vue';
const props = defineProps<{ updating: boolean }>();
const cloudText = ref('');
const status=ref('正在检查新后端…');const configured=ref(false);const user=ref('');const text=ref('');const revision=ref<number|null>(null);const busy=ref(false);let generation=0;
const dirty = computed(() => text.value !== cloudText.value);
defineExpose({ busy, dirty });
async function request(path:string,options:RequestInit={}){const response=await fetch(path,{...options,credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(20000)});if(!response.headers.get('content-type')?.includes('application/json'))throw Error('后端尚未接入或当前为纯静态预览');const value=await response.json();if(!response.ok)throw Error(value.error==='account_changed'?'登录账号已变化。请重新检查会话。':response.status===409?'云端已有新修订。请先保留本机文字，再重新读取比较。':response.status===401?'登录已失效，请重新登录。':value.error??'服务请求失败');return value;}
async function check(){
 if (props.updating) return;
 const epoch=++generation;
 busy.value=true;
 try{
  const value=await request('/api/status');if(epoch!==generation)return;
  configured.value=!!value.authConfigured;
  status.value=configured.value?'登录配置齐备；仍需完成真实登录验证。':'Apple 登录或 D1 尚未配置，请按配置说明补齐后再验证。';
  const session=configured.value?await request('/api/session'):{user:null};if(epoch!==generation)return;
  const nextUser=typeof session.user?.userId==='string'?session.user.userId:'';
  if(nextUser!==user.value){text.value='';cloudText.value='';revision.value=null;}
  user.value=nextUser;
 }catch(error){if(epoch===generation){configured.value=false;user.value='';text.value='';cloudText.value='';revision.value=null;status.value=error instanceof Error?error.message:'检查失败';}}
 finally{if(epoch===generation)busy.value=false;}
}
const probeHeaders=()=>({'X-NextTime-Probe-User':user.value});
async function load(){if(props.updating||busy.value||!user.value)return;busy.value=true;const epoch=generation;try{const value=await request('/api/probe/text',{headers:probeHeaders()});if(epoch!==generation)return;text.value=value.text;cloudText.value=value.text;revision.value=value.revision;status.value='已读取当前账号的测试记录。';}catch(error){if(epoch===generation)status.value=(error as Error).message;}finally{if(epoch===generation)busy.value=false;}}
async function save(){if(props.updating||busy.value||!user.value||revision.value===null)return;busy.value=true;const epoch=generation;const sent=text.value;try{const value=await request('/api/probe/text',{method:'PUT',headers:{...probeHeaders(),'Content-Type':'application/json'},body:JSON.stringify({text:sent,baseRevision:revision.value})});if(epoch!==generation)return;revision.value=value.revision;cloudText.value=sent;status.value='该修订已保存到 D1；请在另一设备登录后读取。';}catch(error){if(epoch===generation)status.value=(error as Error).message;}finally{if(epoch===generation)busy.value=false;}}
async function logout(){
 if (props.updating || busy.value) return;
 ++generation;
 user.value=''; text.value=''; cloudText.value=''; revision.value=null; busy.value=true; configured.value=false;
 try { await request('/api/logout',{method:'POST'}); status.value='已退出应用账号。'; await check(); }
 catch { status.value='服务器退出未确认，请重新检查会话后重试。'; }
 finally { busy.value=false; }
}
onMounted(check);onUnmounted(()=>{++generation;});
</script>
<template><section class="card" aria-labelledby="backend-title"><p class="eyebrow">04 / 新后端验证</p><h2 id="backend-title">Apple 登录与 Cloudflare</h2><p>登录后手动保存一段测试文字，在另一设备读取。这里使用独立测试记录，不自动上传本地草稿或媒体。</p><p role="status">{{status}}</p><button class="secondary" :disabled="busy || updating" @click="check">重新检查配置</button><form v-if="!user" action="/api/auth/start" method="post"><button class="primary" :disabled="!configured || updating">通过 Apple 登录</button></form><template v-else><p>已登录应用账号</p><button :disabled="busy || updating" @click="logout">退出账号</button><label for="cloud-text">跨设备测试文字</label><textarea id="cloud-text" v-model="text" maxlength="10000" :disabled="busy || updating"/><div class="draft-actions"><button :disabled="busy || updating" @click="load">读取云端测试记录</button><button :disabled="busy || updating || revision===null" @click="save">保存到云端</button></div><p class="fine">先读取取得修订，再保存。当前修订：{{revision??'尚未读取'}}。页面退出不会自动保存此测试框。</p></template></section></template>
