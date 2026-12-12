/**
 * 卡片工坊离线外壳 Service Worker（v2.3.0）
 *
 * 隐私与安全铁律：
 * - 绝不拦截、读取或缓存任何 /api/*、私有媒体或跨源响应；
 * - 仅对同源静态应用外壳采用 Network-First（联网优先拉新并回写缓存，离线回退）；
 * - 确保私人小说创作数据始终由主页面按会话周期受控托管。
 */

const CACHE_VERSION = '2.8.0';
const SHELL_CACHE_PREFIX = 'card-workshop-shell-';
const SHELL_CACHE = `${SHELL_CACHE_PREFIX}v${CACHE_VERSION}`;

const PRECACHE_URLS = [
  './',
  './index.html',
  './styles/workshop.css',
  './site.webmanifest',
  './favicon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './js/app.js',
  './js/demo-data.js',
  './js/components/account-modal.js',
  './js/components/agent-panel.js',
  './js/components/appearance-modal.js',
  './js/components/quick-capture-modal.js',
  './js/components/search-modal.js',
  './js/components/settings-modal.js',
  './js/components/sync-modal.js',
  './js/components/update-modal.js',
  './js/core/appearance.js',
  './js/core/graph-model.js',
  './js/core/outline.js',
  './js/core/outline-persist.js',
  './js/core/projects.js',
  './js/core/pwa.js',
  './js/core/quick-capture.js',
  './js/core/schema.js',
  './js/core/store.js',
  './js/core/sync-prefs.js',
  './js/utils/dom.js',
  './js/utils/media.js',
  './js/views/beat-board.js',
  './js/views/card-detail.js',
  './js/views/faction-matrix.js',
  './js/views/gallery.js',
  './js/views/overview.js',
  './js/views/plot-studio.js',
  './js/views/projects-hub.js',
  './js/views/radar.js',
  './js/views/relation-graph.js'
];

function isCacheableStaticRequest(request) {
  if (!request || request.method !== 'GET') return false;
  let parsed;
  try {
    parsed = new URL(request.url);
  } catch {
    return false;
  }
  if (parsed.origin !== self.location.origin) return false;
  if (parsed.pathname === '/api' || parsed.pathname.startsWith('/api/')) return false;
  if (parsed.pathname.endsWith('/sw.js')) return false;
  return true;
}

function isCacheableResponse(res) {
  if (!res || !res.ok || res.type !== 'basic') return false;
  if (res.headers && res.headers.has('Set-Cookie')) return false;
  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.allSettled(
        PRECACHE_URLS.map(async (relUrl) => {
          try {
            const req = new Request(relUrl, { cache: 'reload' });
            const res = await fetch(req);
            if (isCacheableResponse(res)) {
              await cache.put(relUrl, res);
            }
          } catch {
            // 单个资源暂时拉取失败不阻塞整体安装
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!isCacheableStaticRequest(request)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkRes = await fetch(request);
          if (isCacheableResponse(networkRes)) {
            const cache = await caches.open(SHELL_CACHE);
            await cache.put('./index.html', networkRes.clone());
          }
          return networkRes;
        } catch {
          const cache = await caches.open(SHELL_CACHE);
          return (
            (await cache.match(request, { ignoreSearch: true })) ||
            (await cache.match('./index.html')) ||
            (await cache.match('./')) ||
            new Response('当前处于离线状态且尚未缓存应用外壳', {
              status: 503,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            })
          );
        }
      })()
    );
    return;
  }

  event.respondWith(
    (async () => {
      try {
        const networkRes = await fetch(request);
        if (isCacheableResponse(networkRes)) {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put(request, networkRes.clone());
        }
        return networkRes;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        const cached = (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
        if (cached) return cached;
        return new Response('', { status: 503, statusText: 'Offline' });
      }
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event?.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (data.type === 'CLEAR_SHELL_CACHE') {
    event.waitUntil(
      (async () => {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k.startsWith(SHELL_CACHE_PREFIX)).map((k) => caches.delete(k))
        );
        if (event.ports?.[0]) {
          event.ports[0].postMessage({ ok: true });
        }
      })()
    );
  }
});
