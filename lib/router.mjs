/**
 * 统一 Web Standard API 路由（Node / Vercel / Cloudflare Workers & Pages / Netlify 通用）
 */

import {
  buildClearAllCookies,
  buildSessionCookie,
  constantTimeEqual,
  getAuthPolicy,
  isRequestAuthenticated,
  resolveSessionSecret,
  signSessionToken
} from './auth.mjs';
import {
  MAX_AGENT_TOKENS,
  checkAgentRateLimit,
  clearAgentFailures,
  createAgentTokenRecord,
  extractBearerToken,
  normalizeAgentLabel,
  normalizeAgentProjectId,
  normalizeAgentScope,
  recordAgentFailure,
  sanitizeAgentTokenForClient,
  verifyAgentBearerToken
} from './agent-auth.mjs';
import {
  buildOpenApiSpec,
  checkTaboo,
  createCard,
  deleteOutlineNode,
  getCard,
  getChapter,
  getDiagnostics,
  getOutline,
  getPlotTimeline,
  getSchema,
  listProjects,
  searchCards,
  updateCard,
  updateChapterPlot,
  upsertOutlineNode
} from './agent-service.mjs';
import { handleMcpRequest } from './mcp-handler.mjs';
import {
  applyPatchToNotion,
  createNotionCard,
  fetchCardBody,
  fetchLiveSnapshot,
  getConfiguredDatabases,
  hasLiveNotionConfig,
  testNotionConnection,
  updateNotionCard
} from './notion-api.mjs';
import {
  buildEffectiveEnv,
  decryptSecret,
  encryptSecret,
  extractNotionId,
  generateRandomSecretHex,
  hashPassword,
  loadRuntimeConfig,
  maskSecretToken,
  resolveConfigStore,
  saveRuntimeConfig,
  verifyPasswordHash
} from './runtime-config.mjs';
import {
  APP_VERSION,
  DEFAULT_UPDATE_REPO,
  checkLatestRelease,
  maskDeployHookUrl,
  normalizeUpdatePrefs,
  triggerCloudflareDeployHook,
  validateDeployHookUrl
} from './updater.mjs';
import { CARD_TYPES, createEmptySnapshot } from './schema.mjs';
import {
  buildSecurityHeaders,
  checkLoginRateLimit,
  clearLoginFailures,
  enforceHttpsRedirect,
  isHttpsRequest,
  recordLoginFailure,
  validateSameOriginMutation,
  withSecurityHeaders
} from './security.mjs';
import {
  MAX_MEDIA_BYTES,
  cleanupProjectMedia,
  deleteMediaBatch,
  deleteMediaObject,
  getMediaObject,
  getMediaStats,
  resolveMediaStore,
  uploadMedia
} from './media-store.mjs';
import { collectWorkspaceMediaOwners, loadWorkspace, resolveWorkspaceStore, saveWorkspace } from './workspace-store.mjs';

const SNAPSHOT_CACHE_TTL_MS = 30_000;
const snapshotCache = new Map();
const AGENT_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id'
};

function isAgentApiPath(pathname) {
  const apiPath = normalizeApiPath(pathname);
  return apiPath === '/api/mcp' || apiPath.startsWith('/api/agent/v1');
}

function withAgentCors(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(AGENT_CORS_HEADERS)) {
    headers.set(k, v);
  }
  headers.delete('Access-Control-Allow-Credentials');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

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

async function readJsonBody(request) {
  try {
    return { ok: true, data: await request.json() };
  } catch {
    return { ok: false, data: null };
  }
}

function safeDecodeURIComponent(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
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

async function verifySubmittedPassword(submitted, env, runtimeConfig) {
  if (runtimeConfig?.passwordHash) {
    return verifyPasswordHash(submitted, runtimeConfig.passwordHash);
  }
  return constantTimeEqual(submitted, String(env.WORKSHOP_PASSWORD || ''));
}

function normalizeDatabasesInput(rawDatabases = {}) {
  const databases = {};
  for (const typeDef of CARD_TYPES) {
    const rawVal = String(rawDatabases?.[typeDef.key] ?? '').trim();
    if (!rawVal) continue;
    const normalized = extractNotionId(rawVal);
    if (!normalized) {
      return {
        ok: false,
        error: `「${typeDef.name}」数据库 ID 格式无效，请填写 32 位 Notion UUID 或完整数据库链接`,
        databases: {}
      };
    }
    databases[typeDef.key] = normalized;
  }
  return { ok: true, error: null, databases };
}

function formatNotionStatusPayload({ effectiveEnv, runtimeConfig, notionSource, canPersist }) {
  const hasToken = Boolean(String(effectiveEnv.NOTION_TOKEN || '').trim());
  const configured = hasLiveNotionConfig(effectiveEnv);
  const databases = getConfiguredDatabases(effectiveEnv);
  return {
    configured,
    hasToken,
    source: notionSource,
    canPersist,
    tokenHint: hasToken ? maskSecretToken(effectiveEnv.NOTION_TOKEN) : '',
    databases,
    updatedAt: notionSource === 'runtime' ? runtimeConfig?.notion?.updatedAt || null : null
  };
}

function detectUpdateEnvironment(workspaceStorage, localCaps) {
  if (localCaps?.isDocker) return 'docker';
  if (localCaps?.supported) return 'local-node';
  if (workspaceStorage === 'cloudflare-d1' || workspaceStorage === 'cloudflare-kv') {
    return 'cloudflare';
  }
  return 'serverless';
}

async function resolveUpdateState({ env, runtimeConfig, options, workspaceStorage, canPersist }) {
  const upd = runtimeConfig?.update && typeof runtimeConfig.update === 'object' ? runtimeConfig.update : {};
  const prefs = normalizeUpdatePrefs(upd);
  const repo = String(env?.WORKSHOP_UPDATE_REPO || DEFAULT_UPDATE_REPO).trim();

  let local = {
    supported: false,
    isDocker: false,
    managedProcess: false,
    disabled: false,
    hasGit: false,
    branch: '',
    commit: '',
    dirty: false,
    canSelfUpdate: false,
    canRestart: false,
    inProgress: false,
    reason: ''
  };
  if (options?.localUpdater && typeof options.localUpdater.getCapabilities === 'function') {
    try {
      local = await options.localUpdater.getCapabilities();
    } catch {
      // ignore probe errors
    }
  }

  const environment = detectUpdateEnvironment(workspaceStorage, local);

  let hookUrl = '';
  let deployHookSource = 'none';
  if (upd.deployHookEnc) {
    hookUrl = await decryptSecret(upd.deployHookEnc, env, runtimeConfig);
    if (hookUrl) deployHookSource = 'runtime';
  }
  if (!hookUrl && String(env?.CF_DEPLOY_HOOK_URL || '').trim()) {
    hookUrl = String(env.CF_DEPLOY_HOOK_URL).trim();
    deployHookSource = 'env';
  }
  const hookCheck = hookUrl ? validateDeployHookUrl(hookUrl) : null;
  const deployHookKind = upd.deployHookKind || hookCheck?.kind || 'workers';

  return {
    currentVersion: APP_VERSION,
    repo,
    environment,
    canPersist,
    prefs,
    local,
    cloudflare: {
      supported: environment === 'cloudflare',
      hasDeployHook: Boolean(hookUrl),
      deployHookHint: hookUrl ? maskDeployHookUrl(hookUrl) : '',
      deployHookKind,
      deployHookSource,
      lastTriggeredAt: upd.lastTriggeredAt || null
    },
    lastLocalUpdateAt: upd.lastLocalUpdateAt || null,
    lastLocalUpdateResult: upd.lastLocalUpdateResult || null,
    hookUrl
  };
}

export async function handleApiRequest(request, env = {}, options = {}) {
  const secOptions = {
    isLoopbackClient: typeof options?.isLoopbackClient === 'boolean' ? options.isLoopbackClient : undefined,
    clientIp: options?.clientIp,
    trustProxy: Boolean(options?.trustProxy)
  };

  const httpsGuard = enforceHttpsRedirect(request, secOptions);
  if (httpsGuard) return httpsGuard;

  const isHttps = isHttpsRequest(request, secOptions);
  let requestPathname = '/';
  try {
    requestPathname = new URL(request.url).pathname;
  } catch {
    // ignore malformed URL; route handler catches below
  }
  const agentRoute = isAgentApiPath(requestPathname);

  if (agentRoute && request.method.toUpperCase() === 'OPTIONS') {
    const corsPreflight = withAgentCors(
      new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    );
    return withSecurityHeaders(corsPreflight, { isHttps, isHtml: false });
  }

  if (!agentRoute) {
    const originCheck = validateSameOriginMutation(request);
    if (!originCheck.ok) {
      return jsonResponse({ error: originCheck.error }, 403, buildSecurityHeaders({ isHttps, isHtml: false }));
    }
  }

  try {
    const response = await routeApiRequest(request, env, options, isHttps, secOptions);
    const maybeCors = agentRoute ? withAgentCors(response) : response;
    return withSecurityHeaders(maybeCors, { isHttps, isHtml: false });
  } catch {
    const errRes = jsonResponse({ error: '服务器内部错误' }, 500, buildSecurityHeaders({ isHttps, isHtml: false }));
    return agentRoute ? withAgentCors(errRes) : errRes;
  }
}

async function routeApiRequest(request, env = {}, options = {}, isHttps = false, secOptions = {}) {
  const url = new URL(request.url);
  const apiPath = normalizeApiPath(url.pathname);
  const method = request.method.toUpperCase();

  const canPersist = Boolean(resolveConfigStore(env, options));
  const workspaceStoreInfo = resolveWorkspaceStore(env, options);
  const mediaStoreInfo = resolveMediaStore(env, options);
  const cloudWorkspace = Boolean(workspaceStoreInfo);
  const workspaceStorage = workspaceStoreInfo?.kind || 'none';
  const mediaEnabled = Boolean(mediaStoreInfo);
  const mediaStorage = mediaStoreInfo?.kind || 'none';
  const runtimeConfig = await loadRuntimeConfig(env, options);
  const { effectiveEnv, passwordSource, notionSource, sessionEpoch, hasPassword } = await buildEffectiveEnv(
    env,
    runtimeConfig
  );

  const liveNotion = hasLiveNotionConfig(effectiveEnv);
  const effectiveMode = liveNotion
    ? 'notion-live'
    : workspaceStorage === 'cloudflare-d1'
      ? 'cloud-d1'
      : cloudWorkspace
        ? 'cloud-kv'
        : 'snapshot';
  const configuredDbs = getConfiguredDatabases(effectiveEnv);
  const hasNotionToken = Boolean(String(effectiveEnv.NOTION_TOKEN || '').trim());
  const runtimeContext = {
    runtimeConfig,
    hasPassword,
    hasNotionToken,
    sessionEpoch,
    isLoopbackClient: secOptions.isLoopbackClient
  };

  // 1. 健康检查（未登录状态仅返回最小公共字段）
  if (apiPath === '/api/health' && method === 'GET') {
    const { authenticated, policy } = await isRequestAuthenticated(request, env, runtimeContext);
    if (policy.authRequired && !authenticated) {
      return jsonResponse({
        ok: true,
        authenticated: false,
        authRequired: true,
        misconfigured: policy.misconfigured,
        timestamp: new Date().toISOString()
      });
    }
    return jsonResponse({
      ok: true,
      authenticated: true,
      appVersion: APP_VERSION,
      mode: effectiveMode,
      cloudWorkspace,
      workspaceStorage,
      mediaEnabled,
      mediaStorage,
      authRequired: policy.authRequired,
      misconfigured: policy.misconfigured,
      localPreview: policy.localPreview,
      canPersist,
      passwordSource,
      notionSource,
      configuredDatabases: Object.keys(configuredDbs),
      timestamp: new Date().toISOString()
    });
  }

  // 2. 当前登录态检查（未登录状态不暴露存储与凭据配置细节）
  if (apiPath === '/api/auth/me' && method === 'GET') {
    const { authenticated, policy } = await isRequestAuthenticated(request, env, runtimeContext);
    if (policy.authRequired && !authenticated) {
      return jsonResponse({
        authenticated: false,
        authRequired: true,
        misconfigured: policy.misconfigured,
        reason: policy.misconfigured ? policy.reason : null
      });
    }
    return jsonResponse({
      authenticated,
      authRequired: policy.authRequired,
      misconfigured: policy.misconfigured,
      localPreview: policy.localPreview,
      reason: policy.reason,
      appVersion: APP_VERSION,
      mode: effectiveMode,
      cloudWorkspace,
      workspaceStorage,
      mediaEnabled,
      mediaStorage,
      canPersist,
      passwordSource,
      notionSource,
      configuredDatabases: Object.keys(configuredDbs)
    });
  }

  // 3. 口令登录（带防爆破限流）
  if (apiPath === '/api/auth/login' && method === 'POST') {
    const policy = getAuthPolicy(env, request.url, runtimeContext);
    if (policy.misconfigured) {
      return jsonResponse({ error: policy.reason, misconfigured: true }, 503);
    }
    if (!policy.authRequired) {
      return jsonResponse({ ok: true, authenticated: true, authRequired: false });
    }

    const rl = await checkLoginRateLimit(request, env, Date.now(), secOptions);
    if (!rl.allowed) {
      return jsonResponse(
        {
          error: `口令尝试失败次数过多，请 ${Math.ceil(rl.retryAfterSeconds / 60)} 分钟后再试`,
          retryAfterSeconds: rl.retryAfterSeconds
        },
        429,
        { 'Retry-After': String(rl.retryAfterSeconds) }
      );
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ error: '请求体必须为 JSON' }, 400);
    }

    const submitted = String(parsed.data?.password || '');
    const ok = await verifySubmittedPassword(submitted, env, runtimeConfig);
    if (!ok) {
      const fail = await recordLoginFailure(request, env, Date.now(), secOptions);
      return jsonResponse(
        {
          error: fail.locked
            ? `访问口令不正确，连续失败 ${fail.count} 次已触发临时锁定`
            : '访问口令不正确',
          remainingAttempts: Math.max(0, 5 - fail.count)
        },
        401
      );
    }

    await clearLoginFailures(request, env, secOptions);
    const token = await signSessionToken(
      resolveSessionSecret(env, runtimeConfig),
      undefined,
      Date.now(),
      sessionEpoch
    );
    return jsonResponse(
      { ok: true, authenticated: true },
      200,
      { 'Set-Cookie': buildSessionCookie(token, isHttps) }
    );
  }

  // 4. 退出登录（同时清理新版 __Host- 与历史会话 Cookie）
  if (apiPath === '/api/auth/logout' && method === 'POST') {
    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    for (const cookieStr of buildClearAllCookies(isHttps)) {
      headers.append('Set-Cookie', cookieStr);
    }
    return new Response(JSON.stringify({ ok: true, authenticated: false }), {
      status: 200,
      headers
    });
  }

  // ---- 4.2 Agent 接口（MCP + 语义级 REST API，仅限 Bearer Token 鉴权，不认可浏览器 Cookie） ----
  if (apiPath === '/api/mcp' || apiPath.startsWith('/api/agent/v1')) {
    return handleAgentRoute({ request, apiPath, method, url, env, options, runtimeConfig, secOptions });
  }

  // ---- 以下接口全部受 Fail-Closed + 会话鉴权保护 ----
  const { authenticated, policy } = await isRequestAuthenticated(request, env, runtimeContext);
  if (policy.misconfigured) {
    return jsonResponse({ error: policy.reason, misconfigured: true }, 503);
  }
  if (!authenticated) {
    return jsonResponse({ error: '需要输入访问口令后才能读写卡片数据', authRequired: true }, 401);
  }

  // 4.5 云端工作区读取与保存（多项目卡片、词典与外观全量持久化 + KV 静态加密）
  if (apiPath === '/api/workspace' && method === 'GET') {
    try {
      const loaded = await loadWorkspace(env, options, runtimeConfig);
      return jsonResponse({ ok: true, ...loaded });
    } catch (err) {
      const code = err?.code || 'WORKSPACE_STORAGE_ERROR';
      return jsonResponse(
        {
          ok: false,
          error: err?.message || '读取工作区失败',
          code,
          corrupted: code === 'WORKSPACE_CORRUPTED' || code === 'WORKSPACE_DECRYPT_FAILED'
        },
        err?.status || 500
      );
    }
  }

  if (apiPath === '/api/workspace' && method === 'PUT') {
    const parsed = await readJsonBody(request);
    if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
      return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
    }

    const body = parsed.data;
    const payload =
      body.workspace && typeof body.workspace === 'object' && !Array.isArray(body.workspace)
        ? body.workspace
        : body;
    const expectedRevision = body.expectedRevision ?? null;
    const force = Boolean(body.force);

    try {
      const result = await saveWorkspace(env, options, payload, {
        expectedRevision,
        force,
        runtimeConfig
      });
      if (result.conflict) {
        return jsonResponse(
          {
            error: '云端已有更新版本，请先确认同步方向',
            conflict: true,
            currentRevision: result.currentRevision,
            workspace: result.workspace
          },
          409
        );
      }
      return jsonResponse({
        ok: true,
        storage: result.storage,
        revision: result.workspace.revision,
        updatedAt: result.workspace.updatedAt,
        workspace: result.workspace
      });
    } catch (err) {
      return jsonResponse(
        {
          error: err.message || '保存云端工作区失败',
          ...(err.code ? { code: err.code } : {})
        },
        err.status || 400
      );
    }
  }

  // 4.6 私有图片/附件接口（仅登录后可读写，R2 / KV / 本地磁盘通用）
  if (apiPath === '/api/media' && method === 'POST') {
    if (!mediaEnabled) {
      return jsonResponse({ error: '当前部署未启用图片存储（需绑定 WORKSHOP_R2 / WORKSHOP_KV）' }, 501);
    }
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > MAX_MEDIA_BYTES) {
      return jsonResponse({ error: '图片大小超过 5 MB 限制，请压缩后再试' }, 413);
    }
    let buf;
    try {
      buf = await request.arrayBuffer();
    } catch {
      return jsonResponse({ error: '读取上传图片失败' }, 400);
    }
    try {
      const media = await uploadMedia(env, options, {
        bytes: new Uint8Array(buf),
        contentType: request.headers.get('content-type') || '',
        projectId: url.searchParams.get('projectId') || 'proj_default',
        cardId: url.searchParams.get('cardId') || '',
        role: url.searchParams.get('role') || 'gallery',
        width: Number(url.searchParams.get('width')) || 0,
        height: Number(url.searchParams.get('height')) || 0,
        caption: url.searchParams.get('caption') || ''
      });
      return jsonResponse({ ok: true, media }, 201);
    } catch (err) {
      return jsonResponse({ error: err.message || '上传图片失败' }, err.status || 400);
    }
  }

  if (apiPath === '/api/media/cleanup' && method === 'POST') {
    if (!mediaEnabled) {
      return jsonResponse({ ok: true, deleted: 0 });
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
      return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
    }
    let keepIds = new Set();
    let reassignMap = new Map();
    try {
      const wsRes = await loadWorkspace(env, options, runtimeConfig);
      if (wsRes?.exists && wsRes.workspace) {
        const owners = collectWorkspaceMediaOwners(wsRes.workspace, {
          excludeProjectId: String(parsed.data.projectId || '')
        });
        keepIds = owners.keepIds;
        reassignMap = owners.reassignMap;
      }
    } catch {
      // 无法校验存活引用时保守跳过删除，防止跨书误删图片
      return jsonResponse({ ok: true, deleted: 0, skipped: true });
    }

    let deleted = 0;
    if (parsed.data.projectId) {
      deleted += await cleanupProjectMedia(env, options, parsed.data.projectId, { keepIds, reassignMap });
    }
    if (Array.isArray(parsed.data.ids)) {
      deleted += await deleteMediaBatch(env, options, parsed.data.ids, { keepIds });
    }
    return jsonResponse({ ok: true, deleted });
  }

  if (apiPath === '/api/media/stats' && method === 'GET') {
    const stats = await getMediaStats(env, options);
    return jsonResponse({ ok: true, ...stats });
  }

  if (apiPath.startsWith('/api/media/') && method === 'GET') {
    const rawId = safeDecodeURIComponent(apiPath.slice('/api/media/'.length));
    if (rawId === null) {
      return jsonResponse({ error: '图片 ID 格式无效' }, 400);
    }
    const mediaId = rawId.trim();
    const obj = await getMediaObject(env, options, mediaId);
    if (!obj) {
      return jsonResponse({ error: '未找到对应图片' }, 404);
    }
    const ifNoneMatch = String(request.headers.get('if-none-match') || '').trim();
    if (ifNoneMatch && obj.etag && ifNoneMatch === obj.etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: obj.etag,
          'Cache-Control': 'private, max-age=31536000, immutable'
        }
      });
    }
    return new Response(obj.bytes, {
      status: 200,
      headers: {
        'Content-Type': obj.mimeType,
        'Content-Length': String(obj.size),
        ETag: obj.etag,
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox"
      }
    });
  }

  if (apiPath.startsWith('/api/media/') && method === 'DELETE') {
    const rawId = safeDecodeURIComponent(apiPath.slice('/api/media/'.length));
    if (rawId === null) {
      return jsonResponse({ error: '图片 ID 格式无效' }, 400);
    }
    const mediaId = rawId.trim();
    const deleted = await deleteMediaObject(env, options, mediaId);
    return jsonResponse({ ok: true, deleted });
  }

  // 5. 页面内更改访问口令
  if (apiPath === '/api/auth/change-password' && method === 'POST') {
    if (!canPersist) {
      return jsonResponse(
        { error: '当前部署未挂载持久化存储（如 Cloudflare KV WORKSHOP_KV），请在平台环境变量修改口令' },
        501
      );
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ error: '请求体必须为 JSON' }, 400);
    }

    const currentPassword = typeof parsed.data?.currentPassword === 'string' ? parsed.data.currentPassword : '';
    const newPassword = parsed.data?.newPassword;
    if (
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      newPassword.length > 128 ||
      newPassword.trim().length < 8
    ) {
      return jsonResponse({ error: '新口令长度需在 8 到 128 个字符之间，且不能全为空白字符' }, 400);
    }

    if (hasPassword) {
      const rl = await checkLoginRateLimit(request, env, Date.now(), secOptions);
      if (!rl.allowed) {
        return jsonResponse(
          {
            error: `口令验证失败次数过多，请 ${Math.ceil(rl.retryAfterSeconds / 60)} 分钟后再试`,
            retryAfterSeconds: rl.retryAfterSeconds
          },
          429,
          { 'Retry-After': String(rl.retryAfterSeconds) }
        );
      }
      const ok = await verifySubmittedPassword(currentPassword, env, runtimeConfig);
      if (!ok) {
        await recordLoginFailure(request, env, Date.now(), secOptions);
        return jsonResponse({ error: '当前访问口令不正确' }, 401);
      }
      await clearLoginFailures(request, env, secOptions);
    }

    const passwordHash = await hashPassword(newPassword);
    const needRuntimeSigningSecret =
      !runtimeConfig.signingSecret &&
      !String(env.SESSION_SECRET || '').trim() &&
      !String(env.WORKSHOP_PASSWORD || '').trim();
    const nextEpoch = sessionEpoch + 1;

    const nextConfig = {
      ...runtimeConfig,
      version: 1,
      sessionEpoch: nextEpoch,
      passwordHash,
      signingSecret: needRuntimeSigningSecret ? generateRandomSecretHex(32) : runtimeConfig.signingSecret
    };

    await saveRuntimeConfig(env, options, nextConfig);

    const newToken = await signSessionToken(
      resolveSessionSecret(env, nextConfig),
      undefined,
      Date.now(),
      nextEpoch
    );

    return jsonResponse(
      {
        ok: true,
        authenticated: true,
        authRequired: true,
        passwordSource: 'runtime',
        updatedAt: passwordHash.updatedAt
      },
      200,
      { 'Set-Cookie': buildSessionCookie(newToken, isHttps) }
    );
  }

  // 6. Notion 集成状态与手动连接管理
  if (apiPath === '/api/integrations/notion' && method === 'GET') {
    return jsonResponse(
      formatNotionStatusPayload({ effectiveEnv, runtimeConfig, notionSource, canPersist })
    );
  }

  if (apiPath === '/api/integrations/notion/test' && method === 'POST') {
    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ error: '请求体必须为 JSON' }, 400);
    }

    const submittedToken = String(parsed.data?.token || '').trim();
    const resolvedToken = submittedToken || String(effectiveEnv.NOTION_TOKEN || '').trim();
    if (!resolvedToken) {
      return jsonResponse({ error: '请先输入 Notion Integration Token' }, 400);
    }

    const dbCheck = normalizeDatabasesInput(parsed.data?.databases || {});
    if (!dbCheck.ok) {
      return jsonResponse({ error: dbCheck.error }, 400);
    }

    try {
      const report = await testNotionConnection(resolvedToken, dbCheck.databases);
      return jsonResponse(report);
    } catch (err) {
      return jsonResponse({ error: err.message || 'Notion 连接测试失败' }, err.status || 502);
    }
  }

  if (apiPath === '/api/integrations/notion' && method === 'POST') {
    if (!canPersist) {
      return jsonResponse(
        { error: '当前部署未挂载持久化存储（如 Cloudflare KV WORKSHOP_KV），请在平台环境变量配置 Notion' },
        501
      );
    }
    if (!hasPassword) {
      return jsonResponse(
        { error: '为防止未授权访问你的 Notion 数据，请先在「账户与口令」中设置访问口令，再保存 Notion 连接。' },
        400
      );
    }

    const parsed = await readJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ error: '请求体必须为 JSON' }, 400);
    }

    const submittedToken = String(parsed.data?.token || '').trim();
    const resolvedToken = submittedToken || String(effectiveEnv.NOTION_TOKEN || '').trim();
    if (!resolvedToken) {
      return jsonResponse({ error: '请输入 Notion Integration Token' }, 400);
    }

    const dbCheck = normalizeDatabasesInput(parsed.data?.databases || {});
    if (!dbCheck.ok) {
      return jsonResponse({ error: dbCheck.error }, 400);
    }
    if (Object.keys(dbCheck.databases).length === 0) {
      return jsonResponse({ error: '请至少填写 1 个卡片类型的 Notion 数据库 ID 或链接' }, 400);
    }

    const updatedAt = new Date().toISOString();
    const tokenEnc = await encryptSecret(resolvedToken, env, runtimeConfig);

    const nextConfig = {
      ...runtimeConfig,
      version: 1,
      notion: {
        tokenEnc,
        databases: dbCheck.databases,
        updatedAt
      }
    };

    await saveRuntimeConfig(env, options, nextConfig);
    clearSnapshotCache();

    return jsonResponse({
      ok: true,
      configured: true,
      hasToken: true,
      source: 'runtime',
      canPersist,
      tokenHint: maskSecretToken(resolvedToken),
      databases: dbCheck.databases,
      updatedAt
    });
  }

  if (apiPath === '/api/integrations/notion' && method === 'DELETE') {
    if (!canPersist) {
      return jsonResponse({ error: '当前部署未挂载持久化存储，无法移除环境变量级 Notion 配置' }, 501);
    }

    const nextConfig = {
      ...runtimeConfig,
      version: 1,
      notion: null
    };
    await saveRuntimeConfig(env, options, nextConfig);
    clearSnapshotCache();

    const updated = await buildEffectiveEnv(env, nextConfig);
    return jsonResponse({
      ok: true,
      ...formatNotionStatusPayload({
        effectiveEnv: updated.effectiveEnv,
        runtimeConfig: nextConfig,
        notionSource: updated.notionSource,
        canPersist
      })
    });
  }

  // 6.5 Agent 令牌与集成管理（受网页会话鉴权保护）
  if (apiPath === '/api/integrations/agent/tokens' && method === 'GET') {
    const list = (runtimeConfig.agentTokens || []).map(sanitizeAgentTokenForClient).filter(Boolean);
    return jsonResponse({
      ok: true,
      canPersist,
      hasPassword,
      workspaceStorage,
      mcpPath: '/api/mcp',
      restBasePath: '/api/agent/v1',
      tokens: list
    });
  }

  if (apiPath === '/api/integrations/agent/tokens' && method === 'POST') {
    if (!canPersist) {
      return jsonResponse(
        { error: '当前部署未挂载持久化存储（如 Cloudflare KV WORKSHOP_KV 或本地 data 目录），无法签发 Agent 令牌' },
        501
      );
    }
    const existing = Array.isArray(runtimeConfig.agentTokens) ? runtimeConfig.agentTokens : [];
    if (existing.length >= MAX_AGENT_TOKENS) {
      return jsonResponse({ error: `最多保留 ${MAX_AGENT_TOKENS} 枚 Agent 令牌，请先吊销闲置令牌` }, 400);
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
      return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
    }

    const { record, token } = await createAgentTokenRecord({
      label: parsed.data.label,
      projectId: parsed.data.projectId,
      scope: parsed.data.scope,
      allowPrivate: Boolean(parsed.data.allowPrivate)
    });

    const nextConfig = {
      ...runtimeConfig,
      version: 1,
      agentTokens: [...existing, record]
    };
    await saveRuntimeConfig(env, options, nextConfig);

    return jsonResponse(
      {
        ok: true,
        token,
        record: sanitizeAgentTokenForClient(record)
      },
      201
    );
  }

  if (apiPath.startsWith('/api/integrations/agent/tokens/') && method === 'PATCH') {
    if (!canPersist) {
      return jsonResponse({ error: '当前部署未挂载持久化存储，无法更新 Agent 令牌' }, 501);
    }
    const tokenId = safeDecodeURIComponent(apiPath.slice('/api/integrations/agent/tokens/'.length))?.trim();
    if (!tokenId) return jsonResponse({ error: '令牌 ID 无效' }, 400);

    const parsed = await readJsonBody(request);
    if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
      return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
    }

    const existing = Array.isArray(runtimeConfig.agentTokens) ? [...runtimeConfig.agentTokens] : [];
    const idx = existing.findIndex((t) => t && t.id === tokenId);
    if (idx === -1) return jsonResponse({ error: '未找到指定 Agent 令牌' }, 404);

    const cur = existing[idx];
    const body = parsed.data;
    const updatedRec = {
      ...cur,
      ...(body.label !== undefined ? { label: normalizeAgentLabel(body.label) } : {}),
      ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
      ...(body.projectId !== undefined ? { projectId: normalizeAgentProjectId(body.projectId) } : {}),
      ...(body.scope !== undefined ? { scope: normalizeAgentScope(body.scope) } : {}),
      ...(body.allowPrivate !== undefined ? { allowPrivate: Boolean(body.allowPrivate) } : {}),
      updatedAt: new Date().toISOString()
    };
    existing[idx] = updatedRec;

    await saveRuntimeConfig(env, options, {
      ...runtimeConfig,
      version: 1,
      agentTokens: existing
    });

    return jsonResponse({ ok: true, record: sanitizeAgentTokenForClient(updatedRec) });
  }

  if (apiPath.startsWith('/api/integrations/agent/tokens/') && method === 'DELETE') {
    if (!canPersist) {
      return jsonResponse({ error: '当前部署未挂载持久化存储，无法吊销 Agent 令牌' }, 501);
    }
    const tokenId = safeDecodeURIComponent(apiPath.slice('/api/integrations/agent/tokens/'.length))?.trim();
    if (!tokenId) return jsonResponse({ error: '令牌 ID 无效' }, 400);

    const existing = Array.isArray(runtimeConfig.agentTokens) ? runtimeConfig.agentTokens : [];
    const nextList = existing.filter((t) => t && t.id !== tokenId);
    if (nextList.length === existing.length) {
      return jsonResponse({ error: '未找到指定 Agent 令牌' }, 404);
    }

    await saveRuntimeConfig(env, options, {
      ...runtimeConfig,
      version: 1,
      agentTokens: nextList
    });

    return jsonResponse({ ok: true, deletedId: tokenId });
  }

  if (apiPath === '/api/integrations/agent/openapi' && method === 'GET') {
    const tokenId = url.searchParams.get('tokenId') || '';
    const tokenRecord = tokenId
      ? sanitizeAgentTokenForClient(
          (runtimeConfig.agentTokens || []).find((t) => t && t.id === tokenId) || null
        )
      : null;
    return jsonResponse(buildOpenApiSpec({ serverUrl: url.origin, tokenRecord }));
  }

  // 7. 获取全库快照（直连 Notion 时带 30s 内存缓存，支持 ?refresh=1 强制刷新）
  if (apiPath === '/api/snapshot' && method === 'GET') {
    try {
      if (liveNotion) {
        const refresh = url.searchParams.get('refresh') === '1';
        const cacheKey = getCacheKey(effectiveEnv);
        const cached = snapshotCache.get(cacheKey);
        if (!refresh && cached && Date.now() - cached.at < SNAPSHOT_CACHE_TTL_MS) {
          return jsonResponse({ ...cached.data, cached: true });
        }
        const liveData = await fetchLiveSnapshot(effectiveEnv);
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

  // 8. 懒加载单张卡片正文
  if (apiPath.startsWith('/api/cards/') && method === 'GET') {
    const rawPageId = safeDecodeURIComponent(apiPath.slice('/api/cards/'.length));
    if (rawPageId === null) return jsonResponse({ error: '卡片 ID 格式无效' }, 400);
    const pageId = rawPageId.trim();
    if (!pageId) return jsonResponse({ error: '缺少卡片 ID' }, 400);

    if (!liveNotion) {
      return jsonResponse({ id: pageId, body: null, mode: 'snapshot' });
    }
    const normalizedId = extractNotionId(pageId);
    if (!normalizedId) {
      return jsonResponse({ error: 'Notion 卡片 ID 格式无效' }, 400);
    }
    try {
      const body = await fetchCardBody(effectiveEnv, normalizedId);
      return jsonResponse({ id: normalizedId, body, mode: 'notion-live' });
    } catch (err) {
      return jsonResponse({ error: err.message || '读取卡片正文失败' }, err.status || 502);
    }
  }

  // 9. 单卡直写（仅 Notion 直连模式）
  if (apiPath === '/api/cards' && method === 'POST') {
    if (!liveNotion) {
      return jsonResponse({ error: '当前为本地快照模式，请使用草稿保存或补丁同步' }, 501);
    }
    try {
      const payload = await request.json();
      const created = await createNotionCard(effectiveEnv, payload.typeKey, payload.card);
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
    const rawPageId = safeDecodeURIComponent(apiPath.slice('/api/cards/'.length));
    if (rawPageId === null) {
      return jsonResponse({ error: '卡片 ID 格式无效' }, 400);
    }
    const normalizedId = extractNotionId(rawPageId.trim());
    if (!normalizedId) {
      return jsonResponse({ error: 'Notion 卡片 ID 格式无效' }, 400);
    }
    try {
      const payload = await request.json();
      const updated = await updateNotionCard(effectiveEnv, payload.typeKey, normalizedId, payload.fields || {});
      clearSnapshotCache();
      return jsonResponse({ ok: true, card: updated });
    } catch (err) {
      return jsonResponse({ error: err.message || '更新 Notion 卡片失败' }, err.status || 502);
    }
  }

  // 10. 批量 Diff 同步（直连推送到 Notion，或保存本地补丁）
  if (apiPath === '/api/sync' && method === 'POST') {
    let patch = null;
    try {
      patch = await request.json();
    } catch {
      return jsonResponse({ error: '无效的补丁 JSON' }, 400);
    }

    if (liveNotion) {
      try {
        const result = await applyPatchToNotion(effectiveEnv, patch);
        clearSnapshotCache();
        const snapshot = await fetchLiveSnapshot(effectiveEnv);
        snapshotCache.set(getCacheKey(effectiveEnv), { at: Date.now(), data: snapshot });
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

  // 11. 版本检查、更新配置与本地/Cloudflare 更新触发（均受登录鉴权保护）
  if (apiPath === '/api/update/status' && method === 'GET') {
    const stateInfo = await resolveUpdateState({
      env,
      runtimeConfig,
      options,
      workspaceStorage,
      canPersist
    });
    const shouldCheck = url.searchParams.get('check') === '1';
    const forceCheck = url.searchParams.get('force') === '1';
    const release = shouldCheck
      ? await checkLatestRelease({
          repo: stateInfo.repo,
          currentVersion: APP_VERSION,
          force: forceCheck,
          fetchImpl: options.updateFetch || globalThis.fetch
        })
      : null;

    const { hookUrl: _omitHookUrl, ...publicStatus } = stateInfo;
    return jsonResponse({ ok: true, ...publicStatus, release });
  }

  if (apiPath === '/api/update/config' && method === 'PUT') {
    if (!canPersist) {
      return jsonResponse(
        { error: '当前部署未挂载持久化存储（如 Cloudflare KV 或本地 data 目录），无法保存更新策略' },
        501
      );
    }
    const parsed = await readJsonBody(request);
    if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
      return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
    }

    const body = parsed.data;
    const prev = runtimeConfig.update && typeof runtimeConfig.update === 'object' ? runtimeConfig.update : {};
    const nextPrefs = normalizeUpdatePrefs({
      autoCheckEnabled: body.autoCheckEnabled ?? prev.autoCheckEnabled,
      checkIntervalHours: body.checkIntervalHours ?? prev.checkIntervalHours,
      autoApplyLocal: body.autoApplyLocal ?? prev.autoApplyLocal,
      autoApplyIntervalHours: body.autoApplyIntervalHours ?? prev.autoApplyIntervalHours
    });

    let deployHookEnc = prev.deployHookEnc || null;
    let deployHookKind = prev.deployHookKind || null;

    if (body.clearDeployHook === true) {
      deployHookEnc = null;
      deployHookKind = null;
    } else if (typeof body.deployHookUrl === 'string' && body.deployHookUrl.trim()) {
      if (!hasPassword) {
        return jsonResponse(
          { error: '为防止未授权触发云端构建，请先在「账户与集成 → 账户与口令」中设置访问口令，再保存 Deploy Hook。' },
          400
        );
      }
      const check = validateDeployHookUrl(body.deployHookUrl);
      if (!check.ok) {
        return jsonResponse({ error: check.error }, 400);
      }
      deployHookEnc = await encryptSecret(check.url, env, runtimeConfig);
      deployHookKind = check.kind;
    }

    const nextConfig = {
      ...runtimeConfig,
      version: 1,
      update: {
        ...prev,
        ...nextPrefs,
        deployHookEnc,
        deployHookKind,
        updatedAt: new Date().toISOString()
      }
    };

    await saveRuntimeConfig(env, options, nextConfig);
    const updatedState = await resolveUpdateState({
      env,
      runtimeConfig: nextConfig,
      options,
      workspaceStorage,
      canPersist
    });
    const { hookUrl: _omitHookUrl, ...publicStatus } = updatedState;
    return jsonResponse({ ok: true, ...publicStatus });
  }

  if (apiPath === '/api/update/apply' && method === 'POST') {
    const parsed = await readJsonBody(request);
    const body = parsed.ok && parsed.data && typeof parsed.data === 'object' ? parsed.data : {};

    const stateInfo = await resolveUpdateState({
      env,
      runtimeConfig,
      options,
      workspaceStorage,
      canPersist
    });

    const target = body.target || (stateInfo.environment === 'cloudflare' ? 'cloudflare' : 'local');

    if (target === 'cloudflare') {
      if (!stateInfo.hookUrl) {
        return jsonResponse(
          { error: '尚未配置 Cloudflare Deploy Hook URL，请先粘贴并加密保存后再触发更新' },
          400
        );
      }
      const triggerRes = await triggerCloudflareDeployHook(stateInfo.hookUrl, {
        fetchImpl: options.updateFetch || globalThis.fetch
      });
      if (canPersist && triggerRes.triggeredAt) {
        const prev =
          runtimeConfig.update && typeof runtimeConfig.update === 'object' ? runtimeConfig.update : {};
        await saveRuntimeConfig(env, options, {
          ...runtimeConfig,
          version: 1,
          update: {
            ...prev,
            lastTriggeredAt: triggerRes.triggeredAt,
            lastTriggerOk: Boolean(triggerRes.ok)
          }
        });
      }
      return jsonResponse(triggerRes, triggerRes.ok ? 200 : triggerRes.status || 502);
    }

    if (!options.localUpdater || typeof options.localUpdater.applyUpdate !== 'function') {
      return jsonResponse(
        { error: '当前运行环境不支持页面端直接拉取 Git 代码（如边缘 Workers），请使用 Cloudflare 更新入口' },
        501
      );
    }

    const result = await options.localUpdater.applyUpdate({
      runTests: body.runTests !== false,
      restart: Boolean(body.restart)
    });

    if (canPersist) {
      const prev = runtimeConfig.update && typeof runtimeConfig.update === 'object' ? runtimeConfig.update : {};
      await saveRuntimeConfig(env, options, {
        ...runtimeConfig,
        version: 1,
        update: {
          ...prev,
          lastLocalUpdateAt: new Date().toISOString(),
          lastLocalUpdateResult: {
            ok: Boolean(result.ok),
            updated: Boolean(result.updated),
            rolledBack: Boolean(result.rolledBack),
            prevShort: result.prevShort || (result.prevHead ? result.prevHead.slice(0, 7) : ''),
            nextShort: result.nextShort || (result.nextHead ? result.nextHead.slice(0, 7) : ''),
            newVersion: result.newVersion || null,
            message: result.message || '',
            error: result.error || ''
          }
        }
      });
    }

    return jsonResponse(result, result.ok ? 200 : result.status || 500);
  }

  return jsonResponse({ error: `未找到接口: ${method} ${apiPath}` }, 404);
}

async function handleAgentRoute({ request, apiPath, method, url, env, options, runtimeConfig, secOptions }) {
  const rl = await checkAgentRateLimit(request, env, Date.now(), secOptions);
  if (!rl.allowed) {
    return jsonResponse(
      {
        error: `Agent 令牌校验失败次数过多，请 ${Math.ceil(rl.retryAfterSeconds / 60)} 分钟后再试`,
        retryAfterSeconds: rl.retryAfterSeconds
      },
      429,
      { 'Retry-After': String(rl.retryAfterSeconds) }
    );
  }

  const rawToken = extractBearerToken(request);
  if (!rawToken) {
    return jsonResponse(
      { error: '需要有效的 Agent Bearer Token（Authorization: Bearer cw_ag_...）' },
      401,
      { 'WWW-Authenticate': 'Bearer realm="card-workshop-agent"' }
    );
  }

  const verified = await verifyAgentBearerToken(rawToken, runtimeConfig?.agentTokens || []);
  if (!verified.ok || !verified.tokenRecord) {
    await recordAgentFailure(request, env, Date.now(), secOptions);
    return jsonResponse(
      { error: 'Agent Bearer Token 无效或已被停用/吊销' },
      401,
      { 'WWW-Authenticate': 'Bearer error="invalid_token"' }
    );
  }

  await clearAgentFailures(request, env, secOptions);

  const ctx = {
    env,
    options,
    runtimeConfig,
    authCtx: verified.tokenRecord
  };

  if (apiPath === '/api/mcp') {
    return handleMcpRequest(request, ctx);
  }

  try {
    if (apiPath === '/api/agent/v1/openapi.json' && method === 'GET') {
      return jsonResponse(buildOpenApiSpec({ serverUrl: url.origin, tokenRecord: ctx.authCtx }));
    }

    if (apiPath === '/api/agent/v1/projects' && method === 'GET') {
      return jsonResponse({ ok: true, ...(await listProjects(ctx)) });
    }

    if (apiPath === '/api/agent/v1/schema' && method === 'GET') {
      const projectId = url.searchParams.get('projectId') || '';
      return jsonResponse({ ok: true, ...(await getSchema(ctx, { projectId })) });
    }

    if (apiPath === '/api/agent/v1/cards' && method === 'GET') {
      const result = await searchCards(ctx, {
        projectId: url.searchParams.get('projectId') || '',
        type: url.searchParams.get('type') || '',
        q: url.searchParams.get('q') || '',
        maturity: url.searchParams.get('maturity') || '',
        campId: url.searchParams.get('campId') || '',
        realm: url.searchParams.get('realm') || '',
        limit: url.searchParams.get('limit') || 30,
        offset: url.searchParams.get('offset') || 0
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath === '/api/agent/v1/cards' && method === 'POST') {
      const parsed = await readJsonBody(request);
      if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
        return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
      }
      const created = await createCard(ctx, {
        projectId: parsed.data.projectId || '',
        typeKey: parsed.data.typeKey || '',
        fields: parsed.data.fields || {},
        body: parsed.data.body
      });
      return jsonResponse({ ok: true, ...created }, 201);
    }

    if (apiPath.startsWith('/api/agent/v1/cards/') && method === 'GET') {
      const rawId = safeDecodeURIComponent(apiPath.slice('/api/agent/v1/cards/'.length));
      if (rawId === null || !rawId.trim()) {
        return jsonResponse({ error: '卡片 ID 无效' }, 400);
      }
      const includeRelParam = url.searchParams.get('includeRelations');
      const result = await getCard(ctx, {
        projectId: url.searchParams.get('projectId') || '',
        id: rawId.trim(),
        typeKey: url.searchParams.get('typeKey') || '',
        includeRelations: includeRelParam !== '0' && includeRelParam !== 'false'
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath.startsWith('/api/agent/v1/cards/') && method === 'PATCH') {
      const rawId = safeDecodeURIComponent(apiPath.slice('/api/agent/v1/cards/'.length));
      if (rawId === null || !rawId.trim()) {
        return jsonResponse({ error: '卡片 ID 无效' }, 400);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
        return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
      }
      const updated = await updateCard(ctx, {
        projectId: parsed.data.projectId || '',
        id: rawId.trim(),
        typeKey: parsed.data.typeKey || '',
        fields: parsed.data.fields || {},
        body: parsed.data.body,
        appendBody: parsed.data.appendBody
      });
      return jsonResponse({ ok: true, ...updated });
    }

    if (apiPath === '/api/agent/v1/timeline' && method === 'GET') {
      const result = await getPlotTimeline(ctx, {
        projectId: url.searchParams.get('projectId') || '',
        mode: url.searchParams.get('mode') || 'narrative',
        volume: url.searchParams.get('volume') || '',
        worldTrack: url.searchParams.get('worldTrack') || ''
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath === '/api/agent/v1/diagnostics' && method === 'GET') {
      const result = await getDiagnostics(ctx, {
        projectId: url.searchParams.get('projectId') || ''
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath === '/api/agent/v1/check-taboo' && method === 'POST') {
      const parsed = await readJsonBody(request);
      if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
        return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
      }
      const result = await checkTaboo(ctx, {
        projectId: parsed.data.projectId || '',
        text: parsed.data.text
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath === '/api/agent/v1/outline' && method === 'GET') {
      const includeStatsParam = url.searchParams.get('includeStats');
      const result = await getOutline(ctx, {
        projectId: url.searchParams.get('projectId') || '',
        includeStats: includeStatsParam !== '0' && includeStatsParam !== 'false'
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath === '/api/agent/v1/outline/nodes' && method === 'POST') {
      const parsed = await readJsonBody(request);
      if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
        return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
      }
      const result = await upsertOutlineNode(ctx, parsed.data);
      return jsonResponse({ ok: true, ...result }, result.created ? 201 : 200);
    }

    if (apiPath.startsWith('/api/agent/v1/outline/nodes/') && method === 'DELETE') {
      const rest = apiPath.slice('/api/agent/v1/outline/nodes/'.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx <= 0) {
        return jsonResponse({ error: '节点路径格式必须为 /api/agent/v1/outline/nodes/{kind}/{id}' }, 400);
      }
      const kind = safeDecodeURIComponent(rest.slice(0, slashIdx));
      const id = safeDecodeURIComponent(rest.slice(slashIdx + 1));
      if (!kind || !id) {
        return jsonResponse({ error: '节点 kind 或 id 无效' }, 400);
      }
      const result = await deleteOutlineNode(ctx, {
        projectId: url.searchParams.get('projectId') || '',
        kind: kind.trim(),
        id: id.trim()
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath.startsWith('/api/agent/v1/chapters/') && method === 'GET') {
      const rawId = safeDecodeURIComponent(apiPath.slice('/api/agent/v1/chapters/'.length));
      if (rawId === null || !rawId.trim()) {
        return jsonResponse({ error: '章节 ID 无效' }, 400);
      }
      const includeDetailsParam = url.searchParams.get('includeCardDetails');
      const result = await getChapter(ctx, {
        projectId: url.searchParams.get('projectId') || '',
        chapterId: rawId.trim(),
        includeCardDetails: includeDetailsParam !== '0' && includeDetailsParam !== 'false'
      });
      return jsonResponse({ ok: true, ...result });
    }

    if (apiPath.startsWith('/api/agent/v1/chapters/') && method === 'PATCH') {
      const rawId = safeDecodeURIComponent(apiPath.slice('/api/agent/v1/chapters/'.length));
      if (rawId === null || !rawId.trim()) {
        return jsonResponse({ error: '章节 ID 无效' }, 400);
      }
      const parsed = await readJsonBody(request);
      if (!parsed.ok || !parsed.data || typeof parsed.data !== 'object') {
        return jsonResponse({ error: '请求体必须为 JSON 对象' }, 400);
      }
      const result = await updateChapterPlot(ctx, {
        ...parsed.data,
        chapterId: rawId.trim(),
        id: rawId.trim()
      });
      return jsonResponse({ ok: true, ...result });
    }

    return jsonResponse({ error: `未找到 Agent 接口: ${method} ${apiPath}` }, 404);
  } catch (err) {
    return jsonResponse({ error: err.message || 'Agent 接口处理失败' }, err.status || 400);
  }
}
