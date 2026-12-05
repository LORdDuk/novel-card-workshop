/**
 * 无状态单人口令鉴权与 Fail-Closed 安全守卫（Web Crypto HMAC-SHA256，Edge/Node 通用）
 */

export const COOKIE_NAME = 'ha_workshop_session';
export const HOST_COOKIE_NAME = '__Host-ha_workshop_session';
export const DEFAULT_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 天

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(str) {
  const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret) {
  return globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * 使用一次性随机 HMAC 密钥对比两个字符串，保证恒定长度与恒定时间比较
 */
export async function constantTimeEqual(a, b) {
  const randomKeyBytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(randomKeyBytes);
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    randomKeyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const [macA, macB] = await Promise.all([
    globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(String(a ?? ''))),
    globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(String(b ?? '')))
  ]);

  const viewA = new Uint8Array(macA);
  const viewB = new Uint8Array(macB);
  let diff = viewA.length ^ viewB.length;
  for (let i = 0; i < viewA.length; i += 1) {
    diff |= viewA[i] ^ viewB[i];
  }
  return diff === 0;
}

export function resolveSessionSecret(env = {}, runtimeConfig = null) {
  const explicit = String(env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const password = String(env.WORKSHOP_PASSWORD || '').trim();
  if (password) return `workshop-derived::${password}`;
  const runtimeSecret = String(runtimeConfig?.signingSecret || '').trim();
  if (runtimeSecret) return `workshop-runtime::${runtimeSecret}`;
  return 'local-dev-ephemeral-secret';
}

export async function signSessionToken(secret, ttlSeconds = DEFAULT_TTL_SECONDS, nowMs = Date.now(), epoch = 0) {
  const nowSec = Math.floor(nowMs / 1000);
  const nonceBytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(nonceBytes);
  const payload = {
    v: 3,
    epoch: Number(epoch) || 0,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
    nonce: toBase64Url(nonceBytes)
  };
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const sigBuf = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(token, secret, nowMs = Date.now(), expectedEpoch = 0) {
  if (!token || typeof token !== 'string' || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  try {
    const key = await importHmacKey(secret);
    const expectedBuf = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(payloadB64));
    const expectedB64 = toBase64Url(new Uint8Array(expectedBuf));
    const sigMatch = await constantTimeEqual(sigB64, expectedB64);
    if (!sigMatch) return false;

    const payloadJson = decoder.decode(fromBase64Url(payloadB64));
    const payload = JSON.parse(payloadJson);
    if (!payload || typeof payload.exp !== 'number') return false;
    if (payload.exp * 1000 <= nowMs) return false;

    const reqEpoch = Number(expectedEpoch) || 0;
    const tokenEpoch = Number(payload.epoch) || 0;
    return tokenEpoch === reqEpoch;
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader = '') {
  const result = {};
  const raw = String(cookieHeader || '');
  if (!raw) return result;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(val);
    } catch {
      result[name] = val;
    }
  }
  return result;
}

function formatCookie(name, value, isHttps = false, maxAgeSeconds = DEFAULT_TTL_SECONDS) {
  const parts = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function buildSessionCookie(token, isHttps = false, maxAgeSeconds = DEFAULT_TTL_SECONDS) {
  const cookieName = isHttps ? HOST_COOKIE_NAME : COOKIE_NAME;
  return formatCookie(cookieName, encodeURIComponent(token), isHttps, maxAgeSeconds);
}

export function buildClearCookie(isHttps = false) {
  const cookieName = isHttps ? HOST_COOKIE_NAME : COOKIE_NAME;
  return formatCookie(cookieName, '', isHttps, 0);
}

export function buildClearAllCookies(isHttps = false) {
  if (!isHttps) {
    return [formatCookie(COOKIE_NAME, '', false, 0)];
  }
  return [
    formatCookie(HOST_COOKIE_NAME, '', true, 0),
    formatCookie(COOKIE_NAME, '', true, 0)
  ];
}

export function isLocalRequestUrl(requestUrl) {
  try {
    const parsed = new URL(requestUrl);
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function isLoopbackIp(ip) {
  const normalized = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === '::ffff:127.0.0.1';
}

/**
 * Fail-Closed 鉴权策略判定：
 * - 一旦检测到非纯本地访问（公网部署）或配置了 NOTION_TOKEN，但未设置访问口令，强制拒绝访问。
 * - 纯本地且未配置 Notion Token 时允许免密预览本地空库与演示沙盒。
 */
export function getAuthPolicy(env = {}, requestUrl = 'http://127.0.0.1/', overrides = {}) {
  const urlIsLocal = isLocalRequestUrl(requestUrl);
  const isLocal =
    typeof overrides?.isLoopbackClient === 'boolean'
      ? urlIsLocal && overrides.isLoopbackClient
      : urlIsLocal;
  const hasPassword =
    typeof overrides?.hasPassword === 'boolean'
      ? overrides.hasPassword
      : Boolean(String(env.WORKSHOP_PASSWORD || '').trim());
  const hasNotionToken =
    typeof overrides?.hasNotionToken === 'boolean'
      ? overrides.hasNotionToken
      : Boolean(String(env.NOTION_TOKEN || '').trim());

  if ((hasNotionToken || !isLocal) && !hasPassword) {
    return {
      authRequired: true,
      misconfigured: true,
      localPreview: isLocal,
      reason: '检测到公网访问或已配置 NOTION_TOKEN，但缺少 WORKSHOP_PASSWORD。为防止私人小说设定与 Token 权限暴露，系统已自动锁定（Fail-Closed）。'
    };
  }

  if (hasPassword) {
    return {
      authRequired: true,
      misconfigured: false,
      localPreview: isLocal,
      reason: null
    };
  }

  return {
    authRequired: false,
    misconfigured: false,
    localPreview: true,
    reason: null
  };
}

export async function isRequestAuthenticated(request, env = {}, runtimeContext = null) {
  const policy = getAuthPolicy(env, request.url, runtimeContext || {});
  if (policy.misconfigured) return { authenticated: false, policy };
  if (!policy.authRequired) return { authenticated: true, policy };

  const cookies = parseCookies(request.headers.get('cookie') || '');
  const token = cookies[HOST_COOKIE_NAME] || cookies[COOKIE_NAME];
  const secret = resolveSessionSecret(env, runtimeContext?.runtimeConfig || null);
  const epoch = Number(runtimeContext?.sessionEpoch) || 0;
  const valid = await verifySessionToken(token, secret, Date.now(), epoch);
  return { authenticated: valid, policy };
}
