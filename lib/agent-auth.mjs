/**
 * Agent 接口 Bearer Token 签发、SHA-256 常量时间校验与独立防爆破限流（Edge / Node 通用，零外部依赖）
 */

import { constantTimeEqual, toBase64Url } from './auth.mjs';
import { getClientIdentifier } from './security.mjs';

export const MAX_AGENT_TOKENS = 20;
export const AGENT_TOKEN_PREFIX = 'cw_ag_';
export const AGENT_RATE_LIMIT_MAX_ATTEMPTS = 20;
export const AGENT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const MAX_AGENT_RL_ENTRIES = 2000;
export const VALID_AGENT_SCOPES = new Set(['read', 'read_write']);

const AGENT_RATE_LIMIT_PREFIX = 'workshop:ratelimit:agent:v1:';
const inMemoryAgentRateLimits = new Map();
const encoder = new TextEncoder();

export function resetInMemoryAgentRateLimits() {
  inMemoryAgentRateLimits.clear();
}

export function getInMemoryAgentRateLimitSize() {
  return inMemoryAgentRateLimits.size;
}

export function pruneInMemoryAgentRateLimits(nowMs = Date.now(), maxEntries = MAX_AGENT_RL_ENTRIES) {
  for (const [k, rec] of inMemoryAgentRateLimits.entries()) {
    if (!rec || !rec.count || nowMs - Number(rec.firstFailedAt || 0) >= AGENT_RATE_LIMIT_WINDOW_MS) {
      inMemoryAgentRateLimits.delete(k);
    }
  }
  while (inMemoryAgentRateLimits.size >= maxEntries) {
    const oldestKey = inMemoryAgentRateLimits.keys().next().value;
    if (oldestKey === undefined) break;
    inMemoryAgentRateLimits.delete(oldestKey);
  }
  return inMemoryAgentRateLimits.size;
}

function randomHex(byteLength = 4) {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Base64Url(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(String(text || '')));
  return toBase64Url(new Uint8Array(digest));
}

export function normalizeAgentScope(rawScope) {
  return rawScope === 'read_write' ? 'read_write' : 'read';
}

export function normalizeAgentProjectId(rawProjectId) {
  const cleaned = String(rawProjectId ?? '').trim();
  return cleaned || '*';
}

export function normalizeAgentLabel(rawLabel) {
  const cleaned = String(rawLabel ?? '').trim().slice(0, 60);
  return cleaned || 'Agent 令牌';
}

/**
 * 签发新 Agent 令牌记录（仅返回一次 plaintext token，落盘记录只存随机盐与 SHA-256 哈希）
 */
export async function createAgentTokenRecord({
  label = 'Agent 令牌',
  projectId = '*',
  scope = 'read',
  allowPrivate = false
} = {}) {
  const id = `ag_${randomHex(8)}`;
  const tag = randomHex(4);
  const prefix = `${AGENT_TOKEN_PREFIX}${tag}`;
  const secretBytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(secretBytes);
  const secretPart = toBase64Url(secretBytes);
  const token = `${prefix}_${secretPart}`;

  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const salt = toBase64Url(saltBytes);
  const hash = await sha256Base64Url(`${salt}:${token}`);
  const now = new Date().toISOString();

  const record = {
    id,
    label: normalizeAgentLabel(label),
    prefix,
    salt,
    hash,
    enabled: true,
    projectId: normalizeAgentProjectId(projectId),
    scope: normalizeAgentScope(scope),
    allowPrivate: Boolean(allowPrivate),
    createdAt: now,
    updatedAt: now
  };

  return { record, token };
}

/**
 * 脱敏序列化给前端（严禁输出 salt / hash）
 */
export function sanitizeAgentTokenForClient(record) {
  if (!record || typeof record !== 'object') return null;
  const prefix = String(record.prefix || AGENT_TOKEN_PREFIX);
  return {
    id: String(record.id || ''),
    label: normalizeAgentLabel(record.label),
    prefix,
    maskedToken: `${prefix}_••••`,
    enabled: record.enabled !== false,
    projectId: normalizeAgentProjectId(record.projectId),
    scope: normalizeAgentScope(record.scope),
    allowPrivate: Boolean(record.allowPrivate),
    createdAt: record.createdAt || null,
    updatedAt: record.updatedAt || null
  };
}

/**
 * 从请求头提取 Bearer Token（绝不读取 Cookie）
 */
export function extractBearerToken(request) {
  const header = String(request?.headers?.get?.('authorization') || '').trim();
  if (!header) return '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

/**
 * 校验 Agent Bearer Token，返回脱敏令牌授权上下文
 */
export async function verifyAgentBearerToken(rawToken, agentTokens = []) {
  const token = String(rawToken || '').trim();
  if (!token || !token.startsWith(AGENT_TOKEN_PREFIX) || token.length < AGENT_TOKEN_PREFIX.length + 12) {
    return { ok: false, tokenRecord: null };
  }

  const list = Array.isArray(agentTokens) ? agentTokens : [];
  let matched = null;

  for (const rec of list) {
    if (!rec || rec.enabled === false || !rec.salt || !rec.hash) continue;
    const candidateHash = await sha256Base64Url(`${rec.salt}:${token}`);
    const eq = await constantTimeEqual(candidateHash, String(rec.hash));
    if (eq && !matched) {
      matched = rec;
    }
  }

  if (!matched) {
    return { ok: false, tokenRecord: null };
  }

  return {
    ok: true,
    tokenRecord: sanitizeAgentTokenForClient(matched)
  };
}

async function getAgentRateLimitKey(request, options = {}) {
  const ip = getClientIdentifier(request, options);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(`agent::${ip}`));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 24);
  return `${AGENT_RATE_LIMIT_PREFIX}${hex}`;
}

async function readAgentRateLimitRecord(key, env, nowMs) {
  let rec = inMemoryAgentRateLimits.get(key) || null;
  if (typeof env?.WORKSHOP_KV?.get === 'function') {
    try {
      const kvRec = await env.WORKSHOP_KV.get(key, 'json');
      if (kvRec && typeof kvRec === 'object' && kvRec.count > (rec?.count || 0)) {
        rec = kvRec;
      }
    } catch {
      // ignore KV read failure
    }
  }
  if (!rec || !rec.count || nowMs - Number(rec.firstFailedAt || 0) >= AGENT_RATE_LIMIT_WINDOW_MS) {
    inMemoryAgentRateLimits.delete(key);
    return null;
  }
  return {
    count: Number(rec.count) || 0,
    firstFailedAt: Number(rec.firstFailedAt) || nowMs
  };
}

export async function checkAgentRateLimit(request, env = {}, nowMs = Date.now(), options = {}) {
  const key = await getAgentRateLimitKey(request, options);
  const rec = await readAgentRateLimitRecord(key, env, nowMs);
  if (!rec || rec.count < AGENT_RATE_LIMIT_MAX_ATTEMPTS) {
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: AGENT_RATE_LIMIT_MAX_ATTEMPTS - (rec?.count || 0)
    };
  }
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((rec.firstFailedAt + AGENT_RATE_LIMIT_WINDOW_MS - nowMs) / 1000)
  );
  return {
    allowed: false,
    retryAfterSeconds,
    remaining: 0
  };
}

export async function recordAgentFailure(request, env = {}, nowMs = Date.now(), options = {}) {
  const key = await getAgentRateLimitKey(request, options);
  const existing = await readAgentRateLimitRecord(key, env, nowMs);
  const next = existing
    ? { count: existing.count + 1, firstFailedAt: existing.firstFailedAt }
    : { count: 1, firstFailedAt: nowMs };

  if (!inMemoryAgentRateLimits.has(key) && inMemoryAgentRateLimits.size >= 256) {
    pruneInMemoryAgentRateLimits(nowMs);
  }
  inMemoryAgentRateLimits.delete(key);
  inMemoryAgentRateLimits.set(key, next);

  if (typeof env?.WORKSHOP_KV?.put === 'function') {
    try {
      const ttlSeconds = Math.max(60, Math.ceil(AGENT_RATE_LIMIT_WINDOW_MS / 1000));
      await env.WORKSHOP_KV.put(key, JSON.stringify(next), { expirationTtl: ttlSeconds });
    } catch {
      // ignore KV write failure
    }
  }

  const locked = next.count >= AGENT_RATE_LIMIT_MAX_ATTEMPTS;
  const retryAfterSeconds = locked
    ? Math.max(1, Math.ceil((next.firstFailedAt + AGENT_RATE_LIMIT_WINDOW_MS - nowMs) / 1000))
    : 0;
  return { count: next.count, locked, retryAfterSeconds };
}

export async function clearAgentFailures(request, env = {}, options = {}) {
  const key = await getAgentRateLimitKey(request, options);
  inMemoryAgentRateLimits.delete(key);
  if (typeof env?.WORKSHOP_KV?.delete === 'function') {
    try {
      await env.WORKSHOP_KV.delete(key);
    } catch {
      // ignore
    }
  }
}
