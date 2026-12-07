/**
 * 传输安全、CSP 响应头、同源 CSRF 校验与登录防爆破限流（Web Standard / Edge / Node 通用，零外部依赖）
 */

import { isLocalRequestUrl } from './auth.mjs';

export const LOGIN_MAX_ATTEMPTS = 5;
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const MAX_IN_MEMORY_RATE_LIMIT_ENTRIES = 2000;
const RATE_LIMIT_PREFIX = 'workshop:ratelimit:login:v1:';
const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export const CSP_HTML_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net; font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net data:; img-src 'self' data: blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

export const CSP_SW_POLICY = "default-src 'self'; script-src 'self'; connect-src 'self'";

export const CSP_API_POLICY = "default-src 'none'; frame-ancestors 'none'";

const inMemoryRateLimits = new Map();
const encoder = new TextEncoder();

export function resetInMemoryRateLimits() {
  inMemoryRateLimits.clear();
}

export function getInMemoryRateLimitSize() {
  return inMemoryRateLimits.size;
}

export function pruneInMemoryRateLimits(nowMs = Date.now(), maxEntries = MAX_IN_MEMORY_RATE_LIMIT_ENTRIES) {
  for (const [k, rec] of inMemoryRateLimits.entries()) {
    if (!rec || !rec.count || nowMs - Number(rec.firstFailedAt || 0) >= LOGIN_WINDOW_MS) {
      inMemoryRateLimits.delete(k);
    }
  }
  while (inMemoryRateLimits.size >= maxEntries) {
    const oldestKey = inMemoryRateLimits.keys().next().value;
    if (oldestKey === undefined) break;
    inMemoryRateLimits.delete(oldestKey);
  }
  return inMemoryRateLimits.size;
}

export function isHttpsRequest(request, options = {}) {
  try {
    const url = new URL(request.url);
    if (url.protocol === 'https:') return true;
    const trustProxyHeaders = options?.trustProxy === true || options?.clientIp === undefined;
    if (!trustProxyHeaders) return false;
    const xfProto = String(request.headers?.get?.('x-forwarded-proto') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return xfProto === 'https';
  } catch {
    return false;
  }
}

export function buildSecurityHeaders({ isHttps = false, isHtml = false, isServiceWorker = false } = {}) {
  const csp = isServiceWorker ? CSP_SW_POLICY : isHtml ? CSP_HTML_POLICY : CSP_API_POLICY;
  const headers = {
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': csp
  };
  if (isHttps) {
    headers['Strict-Transport-Security'] = 'max-age=31536000';
  }
  return headers;
}

export function withSecurityHeaders(response, { isHttps = false, isHtml = false, isServiceWorker = false } = {}) {
  const headers = new Headers(response.headers);
  const sec = buildSecurityHeaders({ isHttps, isHtml, isServiceWorker });
  for (const [k, v] of Object.entries(sec)) {
    if (isServiceWorker && k === 'Content-Security-Policy') {
      headers.set(k, v);
    } else if (!headers.has(k)) {
      headers.set(k, v);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

/**
 * 在公网非本地主机上强制升级 HTTP -> HTTPS（GET/HEAD 301 重定向；写接口拒绝为 403）
 */
export function enforceHttpsRedirect(request, options = {}) {
  const isLocal =
    isLocalRequestUrl(request.url) &&
    (typeof options?.isLoopbackClient === 'boolean' ? options.isLoopbackClient : true);
  if (isHttpsRequest(request, options) || isLocal) {
    return null;
  }
  const method = String(request.method || 'GET').toUpperCase();
  const secHeaders = buildSecurityHeaders({ isHttps: false, isHtml: false });

  if (method === 'GET' || method === 'HEAD') {
    const target = new URL(request.url);
    target.protocol = 'https:';
    return new Response(null, {
      status: 301,
      headers: {
        Location: target.toString(),
        'Cache-Control': 'no-store',
        ...secHeaders
      }
    });
  }

  return new Response(JSON.stringify({ error: '请使用 HTTPS 加密连接访问写入接口' }), {
    status: 403,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...secHeaders
    }
  });
}

/**
 * 写操作同源防跨站（CSRF）校验：防跨站表单提交或兄弟子域越权请求
 */
export function validateSameOriginMutation(request) {
  const method = String(request.method || 'GET').toUpperCase();
  if (!MUTATION_METHODS.has(method)) {
    return { ok: true };
  }

  let expectedOrigin;
  try {
    expectedOrigin = new URL(request.url).origin;
  } catch {
    return { ok: false, error: '请求地址无效' };
  }

  const origin = String(request.headers?.get?.('origin') || '').trim();
  if (origin) {
    if (origin !== expectedOrigin) {
      return { ok: false, error: '跨站写请求已被拒绝（Origin 校验未通过）' };
    }
    return { ok: true };
  }

  const fetchSite = String(request.headers?.get?.('sec-fetch-site') || '')
    .trim()
    .toLowerCase();
  if (fetchSite) {
    if (fetchSite !== 'same-origin' && fetchSite !== 'none') {
      return { ok: false, error: '跨站写请求已被拒绝（Sec-Fetch-Site 校验未通过）' };
    }
    return { ok: true };
  }

  const referer = String(request.headers?.get?.('referer') || '').trim();
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (refOrigin !== expectedOrigin) {
        return { ok: false, error: '跨站写请求已被拒绝（Referer 校验未通过）' };
      }
    } catch {
      return { ok: false, error: '跨站写请求已被拒绝（Referer 格式无效）' };
    }
  }

  return { ok: true };
}

export function getClientIdentifier(request, options = {}) {
  if (options?.clientIp !== undefined) {
    if (options?.trustProxy === true) {
      const cfIp = String(request.headers?.get?.('cf-connecting-ip') || '').trim();
      if (cfIp) return cfIp;
      const xff = String(request.headers?.get?.('x-forwarded-for') || '')
        .split(',')[0]
        .trim();
      if (xff) return xff;
    }
    return String(options.clientIp || 'local').trim().toLowerCase() || 'local';
  }

  const cfIp = String(request.headers?.get?.('cf-connecting-ip') || '').trim();
  if (cfIp) return cfIp;
  const xff = String(request.headers?.get?.('x-forwarded-for') || '')
    .split(',')[0]
    .trim();
  if (xff) return xff;
  return 'local';
}

async function getRateLimitKey(request, options = {}) {
  const ip = getClientIdentifier(request, options);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(`login::${ip}`));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
  return `${RATE_LIMIT_PREFIX}${hex}`;
}

async function readRateLimitRecord(key, env, nowMs) {
  let rec = inMemoryRateLimits.get(key) || null;
  if (typeof env?.WORKSHOP_KV?.get === 'function') {
    try {
      const kvRec = await env.WORKSHOP_KV.get(key, 'json');
      if (kvRec && typeof kvRec === 'object' && kvRec.count > (rec?.count || 0)) {
        rec = kvRec;
      }
    } catch {
      // ignore KV lookup errors for rate limiting
    }
  }
  if (!rec || !rec.count || nowMs - Number(rec.firstFailedAt || 0) >= LOGIN_WINDOW_MS) {
    inMemoryRateLimits.delete(key);
    return null;
  }
  return {
    count: Number(rec.count) || 0,
    firstFailedAt: Number(rec.firstFailedAt) || nowMs
  };
}

export async function checkLoginRateLimit(request, env = {}, nowMs = Date.now(), options = {}) {
  const key = await getRateLimitKey(request, options);
  const rec = await readRateLimitRecord(key, env, nowMs);
  if (!rec || rec.count < LOGIN_MAX_ATTEMPTS) {
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: LOGIN_MAX_ATTEMPTS - (rec?.count || 0)
    };
  }
  const retryAfterSeconds = Math.max(1, Math.ceil((rec.firstFailedAt + LOGIN_WINDOW_MS - nowMs) / 1000));
  return {
    allowed: false,
    retryAfterSeconds,
    remaining: 0
  };
}

export async function recordLoginFailure(request, env = {}, nowMs = Date.now(), options = {}) {
  const key = await getRateLimitKey(request, options);
  const existing = await readRateLimitRecord(key, env, nowMs);
  const next = existing
    ? { count: existing.count + 1, firstFailedAt: existing.firstFailedAt }
    : { count: 1, firstFailedAt: nowMs };

  if (!inMemoryRateLimits.has(key) && inMemoryRateLimits.size >= 256) {
    pruneInMemoryRateLimits(nowMs);
  }
  // 刷新 Map 插入顺序，保证达到上限时优先淘汰最旧记录
  inMemoryRateLimits.delete(key);
  inMemoryRateLimits.set(key, next);
  if (typeof env?.WORKSHOP_KV?.put === 'function') {
    try {
      const ttlSeconds = Math.max(60, Math.ceil(LOGIN_WINDOW_MS / 1000));
      await env.WORKSHOP_KV.put(key, JSON.stringify(next), { expirationTtl: ttlSeconds });
    } catch {
      // ignore KV write errors
    }
  }

  const locked = next.count >= LOGIN_MAX_ATTEMPTS;
  const retryAfterSeconds = locked
    ? Math.max(1, Math.ceil((next.firstFailedAt + LOGIN_WINDOW_MS - nowMs) / 1000))
    : 0;
  return { count: next.count, locked, retryAfterSeconds };
}

export async function clearLoginFailures(request, env = {}, options = {}) {
  const key = await getRateLimitKey(request, options);
  inMemoryRateLimits.delete(key);
  if (typeof env?.WORKSHOP_KV?.delete === 'function') {
    try {
      await env.WORKSHOP_KV.delete(key);
    } catch {
      // ignore
    }
  } else if (typeof env?.WORKSHOP_KV?.put === 'function') {
    try {
      await env.WORKSHOP_KV.put(key, JSON.stringify({ count: 0, firstFailedAt: 0 }), { expirationTtl: 60 });
    } catch {
      // ignore
    }
  }
}
