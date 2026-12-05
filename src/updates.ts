import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';

export function useUpdates(blocker: () => string, saveDraft: () => Promise<boolean>) {
  const supported = import.meta.env.PROD && 'serviceWorker' in navigator;
  const online = ref(navigator.onLine);
  const visible = ref(!document.hidden);
  const cached = ref(false);
  const checking = ref(false);
  const checked = ref(false);
  const installing = ref(false);
  const waiting = shallowRef<ServiceWorker | null>(null);
  const controllerChanged = ref(false);
  const applying = ref(false);
  const checkError = ref('');
  const applyError = ref('');
  const pending = computed(() => Boolean(waiting.value) || controllerChanged.value);
  const canApply = computed(() => pending.value && visible.value && !blocker() && !applying.value && !applyError.value);
  let registration: ServiceWorkerRegistration | undefined;
  let controller: ServiceWorker | null = null;
  let observed: ServiceWorker | null = null;
  let activationTimer: ReturnType<typeof setTimeout> | undefined;
  let interval: ReturnType<typeof setInterval> | undefined;
  let disposed = false;

  function discoverUpdate() {
    waiting.value = registration?.waiting ?? null;
    installing.value = Boolean(registration?.installing && registration?.active);
    const candidate = registration?.installing ?? null;
    if (candidate === observed) return;
    observed?.removeEventListener('statechange', onInstallState);
    observed = candidate;
    observed?.addEventListener('statechange', onInstallState);
  }

  function onInstallState() {
    if (observed?.state === 'redundant' && registration?.active && !registration.waiting) {
      checkError.value = '新版下载未完成，请重试。';
    }
    discoverUpdate();
  }

  async function check(retry = false) {
    if (!supported || !online.value || checking.value || applying.value) return;
    if (retry) applyError.value = '';
    if (pending.value) return;
    checking.value = true;
    checkError.value = '';
    try {
      if (registration) {
        await registration.update();
      } else {
        const existing = await navigator.serviceWorker.getRegistration();
        // Register with an explicit cache policy, including when upgrading a legacy registration.
        const registered = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
        if (disposed) { await registered.unregister(); return; }
        registration = registered;
        registration.addEventListener('updatefound', discoverUpdate);
        discoverUpdate();
        if (existing && registration.active && !pending.value && !installing.value) await registration.update();
      }
      discoverUpdate();
      checked.value = true;
    } catch {
      checkError.value = '暂时无法检查更新，请重试。';
    } finally {
      checking.value = false;
    }
  }

  function onControllerChange() {
    const next = navigator.serviceWorker.controller;
    if (next && next !== controller) {
      // The first install only prepares offline use. A replacement also switches other open tabs.
      if (controller || applying.value) controllerChanged.value = true;
      cached.value = true;
    }
    controller = next;
    if (controllerChanged.value && activationTimer !== undefined) {
      clearTimeout(activationTimer);
      activationTimer = undefined;
      location.reload(); // This tab already saved and locked its editable fields.
    }
  }

  async function apply() {
    applying.value = true;
    if (!await saveDraft()) {
      applyError.value = '草稿保存失败，已暂停更新。请保留草稿后重试。';
      applying.value = false;
      return;
    }
    if (disposed) return;
    if (controllerChanged.value) {
      location.reload();
      return;
    }
    const candidate = registration?.waiting;
    if (!candidate) {
      // Another tab may be activating the same worker. Let controllerchange finish the switch.
      discoverUpdate();
      applying.value = false;
      return;
    }
    const activationFailed = () => {
      activationTimer = undefined;
      discoverUpdate();
      applyError.value = '暂时无法切换版本，请重试。';
      applying.value = false;
    };
    try {
      activationTimer = setTimeout(activationFailed, 15000);
      candidate.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      clearTimeout(activationTimer);
      activationFailed();
    }
  }

  function onNetwork() {
    online.value = navigator.onLine;
    if (online.value && visible.value) void check();
  }
  function onForeground() {
    visible.value = !document.hidden;
    if (visible.value) void check();
  }

  watch(canApply, ready => { if (ready) void apply(); });
  onMounted(() => {
    addEventListener('online', onNetwork);
    addEventListener('offline', onNetwork);
    if (!supported) return;
    controller = navigator.serviceWorker.controller;
    cached.value = Boolean(controller);
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    void navigator.serviceWorker.ready.then(() => { if (!disposed) cached.value = true; });
    document.addEventListener('visibilitychange', onForeground);
    addEventListener('pageshow', onForeground);
    interval = setInterval(() => { if (visible.value) void check(); }, 60_000);
    void check();
  });
  onUnmounted(() => {
    disposed = true;
    clearTimeout(activationTimer);
    clearInterval(interval);
    removeEventListener('online', onNetwork);
    removeEventListener('offline', onNetwork);
    if (!supported) return;
    navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
    registration?.removeEventListener('updatefound', discoverUpdate);
    observed?.removeEventListener('statechange', onInstallState);
    document.removeEventListener('visibilitychange', onForeground);
    removeEventListener('pageshow', onForeground);
  });

  const updateStatus = computed(() => {
    if (!supported) return '当前环境不支持 PWA 更新。';
    if (applyError.value) return applyError.value;
    if (applying.value) return '正在保存并切换版本…';
    if (pending.value) return blocker() || '新版已就绪，即将自动更新。';
    if (!online.value) return '离线中，联网后会自动检查。';
    if (installing.value) return '正在下载新版…';
    if (checking.value) return '正在检查更新…';
    if (checkError.value) return checkError.value;
    return checked.value ? '当前已是最新版本' : '准备检查更新…';
  });
  return { online, cached, applying, updateStatus, check, canCheck: computed(() => supported && online.value && !checking.value && !installing.value && !applying.value) };
}
