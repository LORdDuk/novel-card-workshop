/**
 * 统一 Web Standard API 路由（Node / Vercel / Cloudflare Pages / Netlify 通用）
 */

import {
  buildClearCookie,
  buildSessionCookie,
  constantTimeEqual,
  getAuthPolicy,
  isRequestAuthenticated,
  resolveSessionSecret,
  signSessionToken
} from './auth.mjs';
import {
  applyPatchToNotion,
  fetchCardBody,
  fetchLiveSnapshot,
  getConfiguredDatabases,
  hasLiveNotionConfig,
  createNotionCard,
  updateNotionCard
} from './notion-api.mjs';
import { createEmptySnapshot } from './schema.mjs';

const SNAPSHOT_CACHE_TTL_MS = 30_000;
const snapshotCache = new Map();

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    }
  });
}

/**
 * 规范化子路径与各平台函数路径（如 /workshop/api/health 或 /.netlify/functions/api/health -> /api/health）
 */
export function normalizeApiPath(rawPathname) {
  const p = String(rawPathname || '/');
  const netlifyPrefix = '/.netlify/functions/api';
  if (p.startsWith(netlifyPrefix)) {
    const rest = p.slice(netlifyPrefix.length) || '/';
    return rest.startsWith('/api') ? rest : `/api${rest.startsWith('/') ? '' : '/'}${rest}`;
  }
  const apiIdx = p.indexOf('/api/');
  if (apiIdx !== -1) {
    return p.slice(apiIdx);
  }
  if (p.endsWith('/api')) {
    return '/api';
  }
  return p;
}

function getCacheKey(env) {
  const token = String(env.NOTION_TOKEN || '');
  const dbs = JSON.stringify(getConfiguredDatabases(env));
  return `${token.slice(-8)}::${dbs}`;
}

export function clearSnapshotCache() {
  snapshotCache.clear();
}

export async function handleApiRequest(request, env = {}, options = {}) {
  const url = new URL(request.url);
  const apiPath = normalizeApiPath(url.pathname);
  const method = request.method.toUpperCase();
  const isHttps = url.protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';

  const liveNotion = hasLiveNotionConfig(env);
  const configuredDbs = getConfiguredDatabases(env);

  // 1. 健康检查
  if (apiPath === '/api/health' && method === 'GET') {
    const policy = getAuthPolicy(env, request.url);
    return jsonResponse({
      ok: true,
      mode: liveNotion ? 'notion-live' : 'snapshot',
      authRequired: policy.authRequired,
      misconfigured: policy.misconfigured,
      localPreview: policy.localPreview,
      configuredDatabases: Object.keys(configuredDbs),
      timestamp: new Date().toISOString()
    });
  }

  // 2. 当前登录态检查
  if (apiPath === '/api/auth/me' && method === 'GET') {
    const { authenticated, policy } = await isRequestAuthenticated(request, env);
    return jsonResponse({
      authenticated,
      authRequired: policy.authRequired,
      misconfigured: policy.misconfigured,
      localPreview: policy.localPreview,
      reason: policy.reason,
      mode: liveNotion ? 'notion-live' : 'snapshot'
    });
  }

  // 3. 口令登录
  if (apiPath === '/api/auth/login' && method === 'POST') {
    const policy = getAuthPolicy(env, request.url);
    if (policy.misconfigured) {
      return jsonResponse({ error: policy.reason, misconfigured: true }, 503);
    }
    if (!policy.authRequired) {
      return jsonResponse({ ok: true, authenticated: true, authRequired: false });
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: '请求体必须为 JSON' }, 400);
    }

    const submitted = String(body?.password || '');
    const expected = String(env.WORKSHOP_PASSWORD || '');
    const ok = await constantTimeEqual(submitted, expected);
    if (!ok) {
      return jsonResponse({ error: '访问口令不正确' }, 401);
    }

    const token = await signSessionToken(resolveSessionSecret(env));
    return jsonResponse(
      { ok: true, authenticated: true },
      200,
      { 'Set-Cookie': buildSessionCookie(token, isHttps) }
    );
  }

  // 4. 退出登录
  if (apiPath === '/api/auth/logout' && method === 'POST') {
    return jsonResponse(
      { ok: true, authenticated: false },
      200,
      { 'Set-Cookie': buildClearCookie(isHttps) }
    );
  }

  // ---- 以下接口全部受 Fail-Closed + 会话鉴权保护 ----
  const { authenticated, policy } = await isRequestAuthenticated(request, env);
  if (policy.misconfigured) {
    return jsonResponse({ error: policy.reason, misconfigured: true }, 503);
  }
  if (!authenticated) {
    return jsonResponse({ error: '需要输入访问口令后才能读写卡片数据', authRequired: true }, 401);
  }

  // 5. 获取全库快照（直连 Notion 时带 30s 内存缓存，支持 ?refresh=1 强制刷新）
  if (apiPath === '/api/snapshot' && method === 'GET') {
    try {
      if (liveNotion) {
        const refresh = url.searchParams.get('refresh') === '1';
        const cacheKey = getCacheKey(env);
        const cached = snapshotCache.get(cacheKey);
        if (!refresh && cached && Date.now() - cached.at < SNAPSHOT_CACHE_TTL_MS) {
          return jsonResponse({ ...cached.data, cached: true });
        }
        const liveData = await fetchLiveSnapshot(env);
        snapshotCache.set(cacheKey, { at: Date.now(), data: liveData });
        return jsonResponse({ ...liveData, cached: false });
      }

      if (typeof options.readLocalSnapshot === 'function') {
        const localData = await options.readLocalSnapshot();
        return jsonResponse(localData || createEmptySnapshot());
      }
      return jsonResponse(createEmptySnapshot());
    } catch (err) {
      return jsonResponse({ error: err.message || '拉取快照失败' }, err.status || 502);
    }
  }

  // 6. 懒加载单张卡片正文
  if (apiPath.startsWith('/api/cards/') && method === 'GET') {
    const pageId = decodeURIComponent(apiPath.slice('/api/cards/'.length)).trim();
    if (!pageId) return jsonResponse({ error: '缺少卡片 ID' }, 400);

    if (!liveNotion) {
      return jsonResponse({ id: pageId, body: null, mode: 'snapshot' });
    }
    try {
      const body = await fetchCardBody(env, pageId);
      return jsonResponse({ id: pageId, body, mode: 'notion-live' });
    } catch (err) {
      return jsonResponse({ error: err.message || '读取卡片正文失败' }, err.status || 502);
    }
  }

  // 7. 单卡直写（仅 Notion 直连模式）
  if (apiPath === '/api/cards' && method === 'POST') {
    if (!liveNotion) {
      return jsonResponse({ error: '当前为本地快照模式，请使用草稿保存或补丁同步' }, 501);
    }
    try {
      const payload = await request.json();
      const created = await createNotionCard(env, payload.typeKey, payload.card);
      clearSnapshotCache();
      return jsonResponse({ ok: true, card: created }, 201);
    } catch (err) {
      return jsonResponse({ error: err.message || '创建 Notion 卡片失败' }, err.status || 502);
    }
  }

  if (apiPath.startsWith('/api/cards/') && method === 'PATCH') {
    if (!liveNotion) {
      return jsonResponse({ error: '当前为本地快照模式，请使用草稿保存或补丁同步' }, 501);
    }
    const pageId = decodeURIComponent(apiPath.slice('/api/cards/'.length)).trim();
    try {
      const payload = await request.json();
      const updated = await updateNotionCard(env, payload.typeKey, pageId, payload.fields || {});
      clearSnapshotCache();
      return jsonResponse({ ok: true, card: updated });
    } catch (err) {
      return jsonResponse({ error: err.message || '更新 Notion 卡片失败' }, err.status || 502);
    }
  }

  // 8. 批量 Diff 同步（直连推送到 Notion，或保存本地补丁）
  if (apiPath === '/api/sync' && method === 'POST') {
    let patch = null;
    try {
      patch = await request.json();
    } catch {
      return jsonResponse({ error: '无效的补丁 JSON' }, 400);
    }

    if (liveNotion) {
      try {
        const result = await applyPatchToNotion(env, patch);
        clearSnapshotCache();
        const snapshot = await fetchLiveSnapshot(env);
        snapshotCache.set(getCacheKey(env), { at: Date.now(), data: snapshot });
        return jsonResponse({
          ok: true,
          mode: 'notion-live',
          result,
          snapshot
        });
      } catch (err) {
        return jsonResponse({ error: err.message || '同步到 Notion 失败' }, err.status || 502);
      }
    }

    if (typeof options.saveLocalPatch === 'function') {
      try {
        const savedPath = await options.saveLocalPatch(patch);
        return jsonResponse({
          ok: true,
          mode: 'local-patch',
          savedPath,
          summary: patch?.summary || {}
        });
      } catch (err) {
        return jsonResponse({ error: err.message || '保存本地补丁失败' }, 500);
      }
    }

    return jsonResponse({
      ok: true,
      mode: 'download-only',
      patch
    });
  }

  return jsonResponse({ error: `未找到接口: ${method} ${apiPath}` }, 404);
}
