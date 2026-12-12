/**
 * 本地预览与静态托管 Node.js 24 服务器（零外部依赖，默认监听 127.0.0.1:4173）
 */

import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLoopbackIp } from './lib/auth.mjs';
import { createLocalUpdater, isManagedRuntime } from './lib/local-updater.mjs';
import { detectImageMime } from './lib/media-store.mjs';
import { handleApiRequest } from './lib/router.mjs';
import { createEmptyRuntimeConfig } from './lib/runtime-config.mjs';
import { createEmptySnapshot } from './lib/schema.mjs';
import { buildSecurityHeaders } from './lib/security.mjs';
import { APP_VERSION, checkLatestRelease, normalizeUpdatePrefs } from './lib/updater.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_DIR = path.join(__dirname, 'data');

const MAX_AUTH_BODY_BYTES = 64 * 1024;
const MAX_MEDIA_BODY_BYTES = 6 * 1024 * 1024;
const MAX_AGENT_BODY_BYTES = 1 * 1024 * 1024;
const MAX_API_BODY_BYTES = 20 * 1024 * 1024;

export function resolveServerPaths(env = {}) {
  const rawDir = typeof env?.DATA_DIR === 'string' ? env.DATA_DIR.trim() : '';
  const dataDir = rawDir ? path.resolve(rawDir) : DEFAULT_DATA_DIR;
  return {
    dataDir,
    snapshotPath: path.join(dataDir, 'notion-snapshot.json'),
    fallbackSnapshotPath: path.join(DEFAULT_DATA_DIR, 'notion-snapshot.json'),
    patchesDir: path.join(dataDir, 'sync-patches'),
    localConfigPath: path.join(dataDir, '.workshop-config.local.json'),
    localWorkspacePath: path.join(dataDir, '.workshop-workspace.local.json'),
    localMediaDir: path.join(dataDir, 'media')
  };
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

async function loadDotEnvLocal() {
  const envPath = path.join(__dirname, '.env.local');
  const loaded = {};
  try {
    const raw = await fs.readFile(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      loaded[key] = val;
    }
  } catch {
    // .env.local 可选，不存在时忽略
  }
  return { ...loaded, ...process.env };
}

async function readLocalSnapshot(paths) {
  try {
    const raw = await fs.readFile(paths.snapshotPath, 'utf8');
    return JSON.parse(raw);
  } catch {
    if (paths.snapshotPath !== paths.fallbackSnapshotPath) {
      try {
        const rawFallback = await fs.readFile(paths.fallbackSnapshotPath, 'utf8');
        return JSON.parse(rawFallback);
      } catch {
        // ignore missing fallback
      }
    }
    return createEmptySnapshot();
  }
}

async function saveLocalPatch(patch, paths) {
  await fs.mkdir(paths.patchesDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `patch-${stamp}.json`;
  const target = path.join(paths.patchesDir, filename);
  await fs.writeFile(target, JSON.stringify(patch, null, 2), 'utf8');
  return `data/sync-patches/${filename}`;
}

function createLocalJsonStore(
  filePath,
  { kind, fileMode, strictRead = false, backupOnWrite = false } = {}
) {
  let queue = Promise.resolve();

  return {
    ...(kind ? { kind } : {}),
    runExclusive(fn) {
      const next = queue.then(() => fn(), () => fn());
      queue = next.catch(() => {});
      return next;
    },
    async get() {
      let raw;
      try {
        raw = await fs.readFile(filePath, 'utf8');
      } catch (err) {
        if (err?.code === 'ENOENT') return null;
        if (!strictRead) return null;
        const readErr = new Error(`读取本地存储失败：${err?.message || 'I/O 错误'}`);
        readErr.status = 503;
        readErr.code = 'WORKSPACE_STORAGE_ERROR';
        throw readErr;
      }

      try {
        return JSON.parse(raw);
      } catch {
        if (!strictRead) return null;
        const parseErr = new Error(
          `本地工作区文件（${path.basename(filePath)}）已损坏（JSON 解析失败），已暂停自动覆盖；如存在 .bak 备份可手动恢复`
        );
        parseErr.status = 500;
        parseErr.code = 'WORKSPACE_CORRUPTED';
        throw parseErr;
      }
    },
    async put(doc) {
      const dir = path.dirname(filePath);
      await fs.mkdir(dir, { recursive: true });
      const payload = JSON.stringify(doc, null, 2);
      const rand = Math.random().toString(36).slice(2, 8);
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${rand}.tmp`;

      try {
        await fs.writeFile(tmpPath, payload, {
          encoding: 'utf8',
          ...(fileMode ? { mode: fileMode } : {})
        });
        if (fileMode) {
          await fs.chmod(tmpPath, fileMode).catch(() => {});
        }
        if (backupOnWrite) {
          try {
            const existingRaw = await fs.readFile(filePath, 'utf8');
            JSON.parse(existingRaw);
            const bakPath = `${filePath}.bak`;
            await fs.copyFile(filePath, bakPath);
            if (fileMode) await fs.chmod(bakPath, fileMode).catch(() => {});
          } catch {
            // 无旧文件或旧文件尚未存在/已损坏时不覆盖 .bak
          }
        }
        await fs.rename(tmpPath, filePath);
        if (fileMode) {
          await fs.chmod(filePath, fileMode).catch(() => {});
        }
      } catch (err) {
        await fs.rm(tmpPath, { force: true }).catch(() => {});
        throw err;
      }
    }
  };
}

function resolveMaxBodyBytes(pathname, method = 'GET') {
  if (pathname.startsWith('/api/auth/')) return MAX_AUTH_BODY_BYTES;
  if (pathname === '/api/media' && String(method).toUpperCase() === 'POST') return MAX_MEDIA_BODY_BYTES;
  if (pathname === '/api/mcp' || pathname.startsWith('/api/agent/')) return MAX_AGENT_BODY_BYTES;
  return MAX_API_BODY_BYTES;
}

function createPayloadTooLargeError() {
  const err = new Error('请求体超出大小限制，已拒绝处理');
  err.status = 413;
  return err;
}

async function toWebRequest(req, origin, maxBytes = MAX_API_BODY_BYTES) {
  const url = new URL(req.url || '/', origin);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      v.forEach((item) => headers.append(k, item));
    } else if (v !== undefined) {
      headers.set(k, v);
    }
  }

  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      req.pause();
      throw createPayloadTooLargeError();
    }

    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        req.pause();
        throw createPayloadTooLargeError();
      }
      chunks.push(buf);
    }
    body = Buffer.concat(chunks, totalBytes);
  }

  return new Request(url.toString(), {
    method: req.method,
    headers,
    body
  });
}

async function sendWebResponse(res, webRes) {
  res.statusCode = webRes.status;
  for (const [k, v] of webRes.headers.entries()) {
    if (k.toLowerCase() === 'set-cookie') continue;
    res.setHeader(k, v);
  }
  if (typeof webRes.headers.getSetCookie === 'function') {
    const cookies = webRes.headers.getSetCookie();
    if (cookies.length > 0) res.setHeader('Set-Cookie', cookies);
  } else if (webRes.headers.has('set-cookie')) {
    res.setHeader('Set-Cookie', webRes.headers.get('set-cookie'));
  }

  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

async function serveStatic(reqUrl, res, { isHttps = false } = {}) {
  let pathname = '/';
  try {
    pathname = decodeURIComponent(new URL(reqUrl, 'http://127.0.0.1').pathname);
  } catch {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  const rel = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^[/\\]+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, rel);

  if (fullPath !== PUBLIC_DIR && !fullPath.startsWith(PUBLIC_DIR + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(fullPath);
    if (stat.isDirectory()) {
      const indexFile = path.join(fullPath, 'index.html');
      const content = await fs.readFile(indexFile);
      res.setHeader('Content-Type', MIME_TYPES['.html']);
      for (const [k, v] of Object.entries(buildSecurityHeaders({ isHttps, isHtml: true }))) {
        res.setHeader(k, v);
      }
      res.end(content);
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    const isServiceWorker = pathname === '/sw.js';
    const content = await fs.readFile(fullPath);
    res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', isServiceWorker ? 'no-cache, no-store, must-revalidate' : 'no-cache');
    for (const [k, v] of Object.entries(
      buildSecurityHeaders({
        isHttps,
        isHtml: ext === '.html' || pathname === '/',
        isServiceWorker
      })
    )) {
      res.setHeader(k, v);
    }
    res.end(content);
  } catch {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Not Found');
  }
}

function createLocalMediaStore(dirPath) {
  return {
    kind: 'local-disk',
    async put(meta, bytes) {
      await fs.mkdir(dirPath, { recursive: true });
      await fs.writeFile(path.join(dirPath, `${meta.id}.bin`), bytes);
      await fs.writeFile(path.join(dirPath, `${meta.id}.meta.json`), JSON.stringify(meta, null, 2), 'utf8');
    },
    async get(mediaId) {
      try {
        const binPath = path.join(dirPath, `${mediaId}.bin`);
        const metaPath = path.join(dirPath, `${mediaId}.meta.json`);
        const [buf, metaRaw] = await Promise.all([
          fs.readFile(binPath),
          fs.readFile(metaPath, 'utf8').catch(() => '{}')
        ]);
        const meta = JSON.parse(metaRaw);
        const bytes = new Uint8Array(buf);
        return {
          id: mediaId,
          bytes,
          mimeType: meta.mimeType || detectImageMime(bytes) || 'application/octet-stream',
          size: bytes.byteLength,
          etag: `"${mediaId}"`
        };
      } catch {
        return null;
      }
    },
    async delete(mediaId) {
      await fs.rm(path.join(dirPath, `${mediaId}.bin`), { force: true });
      await fs.rm(path.join(dirPath, `${mediaId}.meta.json`), { force: true });
    },
    async cleanupProject(projectId, { keepIds = null, reassignMap = null } = {}) {
      if (!projectId) return 0;
      let removed = 0;
      try {
        const entries = await fs.readdir(dirPath);
        for (const name of entries) {
          if (!name.endsWith('.meta.json')) continue;
          const metaPath = path.join(dirPath, name);
          try {
            const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
            if (meta.projectId === projectId) {
              const id = meta.id || name.replace(/\.meta\.json$/, '');
              if (keepIds && typeof keepIds.has === 'function' && keepIds.has(id)) {
                const nextProj =
                  reassignMap && typeof reassignMap.get === 'function' ? reassignMap.get(id) : '';
                if (nextProj) {
                  meta.projectId = nextProj;
                  await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
                }
                continue;
              }
              await fs.rm(path.join(dirPath, `${id}.bin`), { force: true });
              await fs.rm(metaPath, { force: true });
              removed += 1;
            }
          } catch {
            // ignore corrupt meta file
          }
        }
      } catch {
        // media dir may not exist yet
      }
      return removed;
    },
    async reassignProject(mediaIds = [], newProjectId) {
      if (!newProjectId || !Array.isArray(mediaIds)) return 0;
      let updated = 0;
      for (const rawId of mediaIds) {
        const id = String(rawId || '').trim();
        if (!id) continue;
        const metaPath = path.join(dirPath, `${id}.meta.json`);
        try {
          const meta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
          if (meta.projectId !== newProjectId) {
            meta.projectId = newProjectId;
            await fs.writeFile(metaPath, JSON.stringify(meta, null, 2), 'utf8');
            updated += 1;
          }
        } catch {
          // ignore missing/corrupt meta
        }
      }
      return updated;
    },
    async getStats() {
      let count = 0;
      let totalBytes = 0;
      try {
        const entries = await fs.readdir(dirPath);
        for (const name of entries) {
          if (!name.endsWith('.bin')) continue;
          try {
            const st = await fs.stat(path.join(dirPath, name));
            if (st.isFile()) {
              count += 1;
              totalBytes += st.size;
            }
          } catch {
            // ignore vanished file
          }
        }
      } catch {
        // media dir may not exist yet
      }
      return { count, totalBytes };
    }
  };
}

export async function createWorkshopServer(customEnv = null, serverOptions = {}) {
  const env = customEnv || (await loadDotEnvLocal());
  const paths = resolveServerPaths(env);
  const runtimeConfigStore = createLocalJsonStore(paths.localConfigPath, { fileMode: 0o600 });
  const workspaceStore = createLocalJsonStore(paths.localWorkspacePath, {
    kind: 'local-file',
    fileMode: 0o600,
    strictRead: true,
    backupOnWrite: true
  });
  const mediaStore = createLocalMediaStore(paths.localMediaDir);
  const localUpdater =
    serverOptions.localUpdater ||
    createLocalUpdater({
      repoDir: __dirname,
      dataDir: paths.dataDir,
      env,
      onRequestRestart: serverOptions.onRequestRestart || null
    });

  return http.createServer(async (req, res) => {
    const trustProxy = env?.TRUST_PROXY === '1';
    const remoteIp = String(req.socket?.remoteAddress || '').trim();
    const hasProxyFwd = Boolean(
      req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'] || req.headers['forwarded']
    );
    const isLoopbackClient = isLoopbackIp(remoteIp) && !(trustProxy && hasProxyFwd);
    const isForwardedHttps =
      trustProxy &&
      String(req.headers['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase() === 'https';

    let urlObj;
    let origin;
    try {
      const host = String(req.headers.host || '127.0.0.1').trim() || '127.0.0.1';
      origin = `http://${host}`;
      urlObj = new URL(req.url || '/', origin);
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      for (const [k, v] of Object.entries(buildSecurityHeaders({ isHttps: isForwardedHttps, isHtml: false }))) {
        res.setHeader(k, v);
      }
      res.end(JSON.stringify({ error: '无效的请求地址或 Host 请求头' }));
      return;
    }

    if (urlObj.pathname.startsWith('/api/') || urlObj.pathname === '/api') {
      try {
        const maxBytes = resolveMaxBodyBytes(urlObj.pathname, req.method);
        const webReq = await toWebRequest(req, origin, maxBytes);
        const webRes = await handleApiRequest(webReq, env, {
          readLocalSnapshot: () => readLocalSnapshot(paths),
          saveLocalPatch: (patch) => saveLocalPatch(patch, paths),
          runtimeConfigStore,
          workspaceStore,
          mediaStore,
          localUpdater,
          isLoopbackClient,
          clientIp: remoteIp || 'local',
          trustProxy
        });
        await sendWebResponse(res, webRes);
      } catch (err) {
        const status = err?.status === 413 ? 413 : 500;
        if (status === 413) {
          res.setHeader('Connection', 'close');
        } else {
          console.error('[card-workshop] unhandled server error:', err);
        }
        res.statusCode = status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        for (const [k, v] of Object.entries(buildSecurityHeaders({ isHttps: isForwardedHttps, isHtml: false }))) {
          res.setHeader(k, v);
        }
        res.end(
          JSON.stringify({
            error: status === 413 ? err.message : '服务器内部错误'
          })
        );
      }
      return;
    }

    await serveStatic(req.url || '/', res, { isHttps: isForwardedHttps });
  });
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  const cliEnv = await loadDotEnvLocal();
  const port = Number(cliEnv.PORT) || 4173;
  const host = cliEnv.HOST || '127.0.0.1';
  const entryPaths = resolveServerPaths(cliEnv);
  const entryConfigStore = createLocalJsonStore(entryPaths.localConfigPath, { fileMode: 0o600 });

  const relaunchDelay = Number(cliEnv.WORKSHOP_RELAUNCH_DELAY_MS) || 0;
  if (relaunchDelay > 0) {
    await new Promise((r) => setTimeout(r, relaunchDelay));
  }

  let serverRef = null;
  let restartScheduled = false;
  const scheduleGracefulRestart = () => {
    if (restartScheduled) return;
    restartScheduled = true;
    const timer = setTimeout(() => {
      const finish = () => {
        if (isManagedRuntime(cliEnv)) {
          process.exit(0);
          return;
        }
        try {
          const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], {
            cwd: __dirname,
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
            env: {
              ...process.env,
              WORKSHOP_RELAUNCH_DELAY_MS: '600'
            }
          });
          child.unref();
        } catch {
          // ignore spawn failures cleanly
        }
        process.exit(0);
      };

      if (serverRef && typeof serverRef.close === 'function') {
        serverRef.close(() => finish());
        setTimeout(finish, 2000).unref();
      } else {
        finish();
      }
    }, 800);
    if (typeof timer.unref === 'function') timer.unref();
  };

  const backgroundUpdater = createLocalUpdater({
    repoDir: __dirname,
    dataDir: entryPaths.dataDir,
    env: cliEnv,
    onRequestRestart: scheduleGracefulRestart
  });

  const runScheduledAutoUpdateCheck = async () => {
    try {
      const cfg = (await entryConfigStore.get()) || createEmptyRuntimeConfig();
      const upd = cfg.update && typeof cfg.update === 'object' ? cfg.update : {};
      const prefs = normalizeUpdatePrefs(upd);
      if (!prefs.autoApplyLocal) return;

      const lastCheckMs = upd.lastAutoUpdateCheckAt ? Date.parse(upd.lastAutoUpdateCheckAt) : 0;
      const intervalMs = Math.max(1, prefs.autoApplyIntervalHours) * 3600 * 1000;
      if (lastCheckMs && Date.now() - lastCheckMs < intervalMs) return;

      const checkedAt = new Date().toISOString();
      const repo = String(cliEnv.WORKSHOP_UPDATE_REPO || '').trim() || undefined;
      const release = await checkLatestRelease({
        ...(repo ? { repo } : {}),
        currentVersion: APP_VERSION,
        force: true
      });
      if (!release.ok || !release.hasUpdate) {
        await entryConfigStore.put({
          ...cfg,
          version: 1,
          update: { ...upd, ...prefs, lastAutoUpdateCheckAt: checkedAt }
        });
        return;
      }

      const result = await backgroundUpdater.applyUpdate({ runTests: true, restart: true });
      await entryConfigStore.put({
        ...cfg,
        version: 1,
        update: {
          ...upd,
          ...prefs,
          lastAutoUpdateCheckAt: checkedAt,
          lastLocalUpdateAt: new Date().toISOString(),
          lastLocalUpdateResult: {
            ok: Boolean(result.ok),
            updated: Boolean(result.updated),
            rolledBack: Boolean(result.rolledBack),
            prevShort: result.prevShort || '',
            nextShort: result.nextShort || '',
            newVersion: result.newVersion || null,
            message: result.message || '',
            error: result.error || ''
          }
        }
      });
    } catch {
      // 静默忽略后台定时检查异常，避免影响主写作服务
    }
  };

  const server = await createWorkshopServer(cliEnv, {
    localUpdater: backgroundUpdater,
    onRequestRestart: scheduleGracefulRestart
  });
  serverRef = server;

  const autoTimer = setInterval(runScheduledAutoUpdateCheck, 15 * 60 * 1000);
  if (typeof autoTimer.unref === 'function') autoTimer.unref();

  server.listen(port, host, () => {
    console.log(`\n🎴 卡片工坊已就绪（v${APP_VERSION}）：`);
    console.log(`   - 纯净空库：http://${host}:${port}/`);
    console.log(`   - 演示沙盒：http://${host}:${port}/?demo=1\n`);
  });
}
