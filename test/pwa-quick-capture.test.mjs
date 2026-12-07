import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSecurityHeaders, CSP_HTML_POLICY, CSP_SW_POLICY } from '../lib/security.mjs';
import { createEmptySnapshot, validateSnapshot, checkTabooWords } from '../public/js/core/schema.js';
import {
  QUICK_CAPTURE_META,
  QUICK_CAPTURE_ORDER,
  buildQuickCaptureCard,
  resolveDefaultQuickType
} from '../public/js/core/quick-capture.js';
import {
  createPwaInstallController,
  detectInstallPlatform,
  isStandaloneDisplayMode,
  shouldCacheShellRequest
} from '../public/js/core/pwa.js';
import { createWorkshopServer } from '../server.mjs';
import worker from '../worker.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');

function readPngDimensions(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

const tempDirs = [];
afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('PWA manifest, PNG icons, Service Worker shell & quick-capture flow', () => {
  it('provides valid site.webmanifest with exact PNG icon dimensions and launch shortcuts', async () => {
    const manifest = JSON.parse(await fs.readFile(path.join(publicDir, 'site.webmanifest'), 'utf8'));
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.scope, './');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 4);

    const expectedPngs = [
      { file: 'icon-192.png', size: 192, purpose: 'any' },
      { file: 'icon-512.png', size: 512, purpose: 'any' },
      { file: 'icon-maskable-512.png', size: 512, purpose: 'maskable' }
    ];
    for (const spec of expectedPngs) {
      const buf = await fs.readFile(path.join(publicDir, spec.file));
      const dims = readPngDimensions(buf);
      assert.equal(dims.width, spec.size, `${spec.file} width`);
      assert.equal(dims.height, spec.size, `${spec.file} height`);
      const entry = manifest.icons.find((i) => i.src === `./${spec.file}`);
      assert.ok(entry, `manifest lists ./${spec.file}`);
      assert.ok(entry.purpose.includes(spec.purpose));
    }

    const shortcutUrls = new Set((manifest.shortcuts || []).map((s) => s.url));
    assert.ok(shortcutUrls.has('./?quick=1'));
    assert.ok(shortcutUrls.has('./?search=1'));
    assert.ok(shortcutUrls.has('./?view=projects'));
  });

  it('keeps public/sw.js cache version aligned, verifies every precached file exists, and blocks private API caching', async () => {
    const pkg = JSON.parse(await fs.readFile(path.join(rootDir, 'package.json'), 'utf8'));
    const swRaw = await fs.readFile(path.join(publicDir, 'sw.js'), 'utf8');

    const verMatch = /const CACHE_VERSION = ['"]([^'"]+)['"]/.exec(swRaw);
    assert.ok(verMatch);
    assert.equal(verMatch[1], pkg.version);

    const arrayMatch = /const PRECACHE_URLS = \[([\s\S]*?)\];/.exec(swRaw);
    assert.ok(arrayMatch);
    const urls = Array.from(arrayMatch[1].matchAll(/['"]([^'"]+)['"]/g), (m) => m[1]);
    assert.ok(urls.length >= 25);

    for (const rel of urls) {
      assert.equal(rel.includes('/api'), false);
      const diskPath = rel === './' ? path.join(publicDir, 'index.html') : path.join(publicDir, rel.replace(/^\.\//, ''));
      const st = await fs.stat(diskPath);
      assert.ok(st.isFile(), `precached asset exists: ${rel}`);
    }

    const origin = 'https://novel.example.com';
    assert.equal(shouldCacheShellRequest({ method: 'GET', url: 'https://novel.example.com/', origin }), true);
    assert.equal(shouldCacheShellRequest({ method: 'GET', url: 'https://novel.example.com/js/app.js', origin }), true);
    assert.equal(shouldCacheShellRequest({ method: 'GET', url: 'https://novel.example.com/api/workspace', origin }), false);
    assert.equal(shouldCacheShellRequest({ method: 'GET', url: 'https://novel.example.com/api/media/abc', origin }), false);
    assert.equal(shouldCacheShellRequest({ method: 'GET', url: 'https://novel.example.com/sw.js', origin }), false);
    assert.equal(shouldCacheShellRequest({ method: 'POST', url: 'https://novel.example.com/index.html', origin }), false);
    assert.equal(shouldCacheShellRequest({ method: 'GET', url: 'https://evil.example.com/index.html', origin }), false);
  });

  it('serves /sw.js with CSP_SW_POLICY and no-store cache headers across Node, Worker, _headers, and vercel.json', async () => {
    const swSecHeaders = buildSecurityHeaders({ isHttps: true, isServiceWorker: true });
    assert.equal(swSecHeaders['Content-Security-Policy'], CSP_SW_POLICY);
    assert.match(CSP_HTML_POLICY, /worker-src 'self'/);
    assert.match(CSP_HTML_POLICY, /manifest-src 'self'/);

    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-pwa-node-'));
    tempDirs.push(dataDir);
    const server = await createWorkshopServer({ DATA_DIR: dataDir });
    const baseUrl = await listenServer(server);
    try {
      const swRes = await fetch(`${baseUrl}/sw.js`);
      assert.equal(swRes.status, 200);
      assert.equal(swRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');
      assert.equal(swRes.headers.get('content-security-policy'), CSP_SW_POLICY);

      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      const htmlCsp = htmlRes.headers.get('content-security-policy') || '';
      assert.match(htmlCsp, /worker-src 'self'/);
      assert.match(htmlCsp, /manifest-src 'self'/);
    } finally {
      await closeServer(server);
    }

    const mockEnv = {
      ASSETS: {
        async fetch() {
          return new Response('/* sw */', {
            status: 200,
            headers: {
              'Content-Type': 'application/javascript; charset=utf-8',
              'Content-Security-Policy': CSP_HTML_POLICY
            }
          });
        }
      }
    };
    const workerSwRes = await worker.fetch(new Request('https://novel.example.com/sw.js'), mockEnv);
    assert.equal(workerSwRes.status, 200);
    assert.equal(workerSwRes.headers.get('content-security-policy'), CSP_SW_POLICY);
    assert.equal(workerSwRes.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');

    const headersFile = await fs.readFile(path.join(publicDir, '_headers'), 'utf8');
    assert.match(headersFile, /worker-src 'self'/);
    assert.match(headersFile, /\/sw\.js[\s\S]*Cache-Control:\s*no-cache,\s*no-store,\s*must-revalidate/);

    const vercelCfg = JSON.parse(await fs.readFile(path.join(rootDir, 'vercel.json'), 'utf8'));
    const swRule = vercelCfg.headers?.find((h) => h.source === '/sw.js');
    assert.ok(swRule);
    assert.equal(
      swRule.headers?.find((h) => h.key === 'Content-Security-Policy')?.value,
      CSP_SW_POLICY
    );
  });

  it('builds valid quick-capture cards across all 7 types with preview fields, beat ordering & taboo detection', () => {
    assert.throws(() => buildQuickCaptureCard({ typeKey: 'clue', title: '   ' }), /请输入卡片名称/);

    const existing = createEmptySnapshot().cards;
    existing.beat.push({ id: 'local_beat_1', order: 20, title: '既有节拍' });

    const snap = createEmptySnapshot();
    snap.cards.beat = [...existing.beat];
    for (const typeKey of QUICK_CAPTURE_ORDER) {
      const { card } = buildQuickCaptureCard({
        typeKey,
        title: `速记_${typeKey}`,
        note: '深夜雨巷的一句闪念笔记',
        existingCards: snap.cards
      });
      snap.cards[typeKey].push(card);
      assert.equal(card._bodyLoaded, true);
      assert.match(card.body, /深夜雨巷的一句闪念笔记/);
      const summaryField = QUICK_CAPTURE_META[typeKey].summaryField;
      assert.equal(card[summaryField], '深夜雨巷的一句闪念笔记');

      if (typeKey === 'clue') {
        assert.equal(card.clueType, '灵感待定');
        assert.equal(card.status, '待拍板');
      } else {
        assert.equal(card.maturity, '💡 灵感孵化');
      }
      if (typeKey === 'beat') {
        assert.equal(card.order, 30);
      }
    }

    const validation = validateSnapshot(snap);
    assert.equal(validation.valid, true, JSON.stringify(validation.errors));

    const tabooHits = checkTabooWords('主角突然突破到了第三境界', ['境界', '突破']);
    assert.equal(tabooHits.length, 2);

    assert.equal(resolveDefaultQuickType({ activeView: 'beats', activeDeck: 'char' }), 'beat');
    assert.equal(resolveDefaultQuickType({ activeView: 'radar', activeDeck: 'char' }), 'clue');
    assert.equal(resolveDefaultQuickType({ activeView: 'matrix', activeDeck: 'char' }), 'fac');
    assert.equal(resolveDefaultQuickType({ activeView: 'gallery', activeDeck: 'loc' }), 'loc');
    assert.equal(resolveDefaultQuickType({ activeView: 'overview', lastType: 'rule' }), 'rule');
  });

  it('tracks PWA platform, standalone detection, install prompt lifecycle & offline/online events', async () => {
    assert.equal(detectInstallPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'ios');
    assert.equal(detectInstallPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), 'android');
    assert.equal(detectInstallPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'desktop');

    assert.equal(isStandaloneDisplayMode({ navigator: { standalone: true } }), true);
    assert.equal(
      isStandaloneDisplayMode({
        matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' })
      }),
      true
    );

    const listeners = new Map();
    const deletedCaches = [];
    const mockWin = {
      navigator: { serviceWorker: {}, onLine: true, userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
      matchMedia: () => ({ matches: false }),
      caches: {
        async keys() {
          return ['card-workshop-shell-v2.3.0', 'unrelated-cache'];
        },
        async delete(key) {
          deletedCaches.push(key);
          return true;
        }
      },
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      removeEventListener(type) {
        listeners.delete(type);
      }
    };

    const ctrl = createPwaInstallController(mockWin);
    const states = [];
    const unsub = ctrl.subscribe((s) => states.push(s));

    assert.equal(ctrl.getState().canInstall, false);
    assert.equal(ctrl.getState().platform, 'android');

    listeners.get('beforeinstallprompt')({
      preventDefault() {},
      async prompt() {},
      userChoice: Promise.resolve({ outcome: 'accepted' })
    });
    assert.equal(ctrl.getState().canInstall, true);

    const installRes = await ctrl.promptInstall();
    assert.equal(installRes.ok, true);
    assert.equal(ctrl.getState().canInstall, false);

    listeners.get('appinstalled')();
    assert.equal(ctrl.getState().installed, true);

    listeners.get('offline')();
    assert.equal(ctrl.getState().online, false);
    listeners.get('online')();
    assert.equal(ctrl.getState().online, true);

    const cleared = await ctrl.clearShellCache();
    assert.equal(cleared, true);
    assert.deepEqual(deletedCaches, ['card-workshop-shell-v2.3.0']);

    unsub();
    ctrl.destroy();
    assert.ok(states.length >= 4);
  });

  it('provides offline startup fallback in app.js and index.html without unhandled fetch crashes', async () => {
    const appJs = await fs.readFile(path.join(rootDir, 'public/js/app.js'), 'utf8');
    const html = await fs.readFile(path.join(rootDir, 'public/index.html'), 'utf8');

    assert.match(html, /id="auth-offline-actions"/);
    assert.match(html, /id="auth-retry-btn"/);
    assert.match(appJs, /networkError:\s*true/);
    assert.match(appJs, /if\s*\(authCheck\.networkError\)/);
    assert.match(appJs, /appState\.offlineBoot\s*=\s*true/);
    assert.match(appJs, /await initWorkspace\(\{\s*offline:\s*true\s*\}\)/);
  });
});
