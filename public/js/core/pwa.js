/**
 * PWA 安装状态管理、请求缓存策略判断与 Service Worker 生命周期注册（零外部依赖）
 */

const SW_UPDATE_COOLDOWN_MS = 30 * 60 * 1000;
const SHELL_CACHE_PREFIX = 'card-workshop-shell-';

export function isStandaloneDisplayMode(win = globalThis) {
  try {
    if (win?.matchMedia?.('(display-mode: standalone)')?.matches) return true;
    if (win?.matchMedia?.('(display-mode: window-controls-overlay)')?.matches) return true;
    if (win?.navigator?.standalone === true) return true;
  } catch {
    // ignore media query failures
  }
  return false;
}

export function detectInstallPlatform(ua = globalThis?.navigator?.userAgent || '') {
  const s = String(ua || '').toLowerCase();
  if (/iphone|ipad|ipod/.test(s)) return 'ios';
  if (/android/.test(s)) return 'android';
  return 'desktop';
}

export function shouldCacheShellRequest({ method = 'GET', url = '', origin = '' } = {}) {
  if (String(method).toUpperCase() !== 'GET') return false;
  let parsed;
  try {
    parsed = new URL(url, origin || undefined);
  } catch {
    return false;
  }
  if (origin && parsed.origin !== origin) return false;
  if (parsed.pathname === '/api' || parsed.pathname.startsWith('/api/')) return false;
  if (parsed.pathname.endsWith('/sw.js')) return false;
  return true;
}

export function createPwaInstallController(win = globalThis) {
  let deferredPrompt = null;
  let lastSwUpdateCheckAt = 0;
  let swRegistration = null;

  const nav = win?.navigator || {};
  const state = {
    supported: Boolean(nav.serviceWorker),
    installed: isStandaloneDisplayMode(win),
    canInstall: false,
    installing: false,
    online: nav.onLine !== false,
    platform: detectInstallPlatform(nav.userAgent || ''),
    swReady: false,
    swUpdateWaiting: false,
    swError: ''
  };

  const listeners = new Set();
  const emit = () => {
    const snap = { ...state };
    for (const fn of listeners) {
      try {
        fn(snap);
      } catch {
        // ignore listener failures
      }
    }
  };

  const onBeforeInstallPrompt = (e) => {
    if (typeof e?.preventDefault === 'function') e.preventDefault();
    deferredPrompt = e;
    state.canInstall = Boolean(e && typeof e.prompt === 'function');
    emit();
  };

  const onAppInstalled = () => {
    deferredPrompt = null;
    state.canInstall = false;
    state.installing = false;
    state.installed = true;
    emit();
  };

  const onOnline = () => {
    state.online = true;
    emit();
  };

  const onOffline = () => {
    state.online = false;
    emit();
  };

  if (typeof win?.addEventListener === 'function') {
    win.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    win.addEventListener('appinstalled', onAppInstalled);
    win.addEventListener('online', onOnline);
    win.addEventListener('offline', onOffline);
  }

  return {
    getState() {
      return { ...state };
    },
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async promptInstall() {
      if (!deferredPrompt || typeof deferredPrompt.prompt !== 'function') {
        return { ok: false, outcome: 'unavailable' };
      }
      state.installing = true;
      emit();
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        const outcome = choice?.outcome || 'dismissed';
        if (outcome === 'accepted') {
          deferredPrompt = null;
          state.canInstall = false;
        }
        return { ok: outcome === 'accepted', outcome };
      } catch (err) {
        return { ok: false, outcome: 'error', error: err?.message || '安装弹窗调用失败' };
      } finally {
        state.installing = false;
        emit();
      }
    },
    setRegistration(reg) {
      swRegistration = reg || null;
      state.swReady = Boolean(reg);
      state.swError = '';
      emit();
    },
    markSwError(errMsg) {
      state.swError = String(errMsg || '');
      emit();
    },
    markSwUpdateWaiting(waiting = true) {
      state.swUpdateWaiting = Boolean(waiting);
      emit();
    },
    canCheckSwUpdateNow(nowMs = Date.now()) {
      return !lastSwUpdateCheckAt || nowMs - lastSwUpdateCheckAt >= SW_UPDATE_COOLDOWN_MS;
    },
    recordSwUpdateCheck(nowMs = Date.now()) {
      lastSwUpdateCheckAt = nowMs;
    },
    async clearShellCache() {
      if (swRegistration?.active && typeof win?.MessageChannel === 'function') {
        try {
          await new Promise((resolve) => {
            const channel = new win.MessageChannel();
            const timer = setTimeout(resolve, 1200);
            channel.port1.onmessage = () => {
              clearTimeout(timer);
              resolve();
            };
            swRegistration.active.postMessage({ type: 'CLEAR_SHELL_CACHE' }, [channel.port2]);
          });
          return true;
        } catch {
          // fallback to CacheStorage API below
        }
      }
      if (win?.caches && typeof win.caches.keys === 'function') {
        const keys = await win.caches.keys();
        await Promise.all(
          keys.filter((k) => k.startsWith(SHELL_CACHE_PREFIX)).map((k) => win.caches.delete(k))
        );
        return true;
      }
      return false;
    },
    destroy() {
      if (typeof win?.removeEventListener === 'function') {
        win.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
        win.removeEventListener('appinstalled', onAppInstalled);
        win.removeEventListener('online', onOnline);
        win.removeEventListener('offline', onOffline);
      }
      listeners.clear();
    }
  };
}

export async function registerWorkshopServiceWorker({
  swUrl = './sw.js',
  win = globalThis,
  doc = typeof document !== 'undefined' ? document : null,
  controller = null,
  onUpdateReady = null
} = {}) {
  const sw = win?.navigator?.serviceWorker;
  if (!sw || typeof sw.register !== 'function') {
    return { ok: false, skipped: true, reason: 'unsupported' };
  }
  if (win.isSecureContext === false) {
    return { ok: false, skipped: true, reason: 'insecure-context' };
  }

  try {
    const reg = await sw.register(swUrl);
    controller?.setRegistration?.(reg);

    if (reg.waiting && sw.controller) {
      controller?.markSwUpdateWaiting?.(true);
      onUpdateReady?.(reg);
    }

    reg.addEventListener?.('updatefound', () => {
      const nextWorker = reg.installing;
      if (!nextWorker) return;
      nextWorker.addEventListener('statechange', () => {
        if (nextWorker.state === 'installed' && sw.controller) {
          controller?.markSwUpdateWaiting?.(true);
          onUpdateReady?.(reg);
        }
      });
    });

    if (doc?.addEventListener && typeof reg.update === 'function') {
      doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState !== 'visible') return;
        const canCheck = controller?.canCheckSwUpdateNow ? controller.canCheckSwUpdateNow() : true;
        if (!canCheck) return;
        controller?.recordSwUpdateCheck?.();
        reg.update().catch(() => {});
      });
    }

    return {
      ok: true,
      registration: reg,
      applyUpdate() {
        reg.waiting?.postMessage?.({ type: 'SKIP_WAITING' });
      }
    };
  } catch (err) {
    const msg = err?.message || 'Service Worker 注册失败';
    controller?.markSwError?.(msg);
    return { ok: false, error: msg };
  }
}
