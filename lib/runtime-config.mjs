/**
 * 运行时配置持久化、PBKDF2 口令哈希与 AES-256-GCM 凭据加密（Web Crypto，Edge/Node 通用）
 */

import { constantTimeEqual, fromBase64Url, toBase64Url } from './auth.mjs';
import { CARD_TYPES } from './schema.mjs';

export const RUNTIME_CONFIG_KEY = 'workshop:runtime-config:v1';
export const PBKDF2_DEFAULT_ITERATIONS = 100_000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * 从 Notion 链接或原始 UUID 中提取并格式化为标准 UUID（空字符串返回 ''，格式非法返回 null）
 */
export function extractNotionId(raw) {
  const input = String(raw ?? '').trim();
  if (!input) return '';

  const beforeQuery = input.split(/[?#]/)[0].replace(/\/+$/, '');
  const dashedMatches = beforeQuery.match(
    /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g
  );
  if (dashedMatches && dashedMatches.length > 0) {
    return dashedMatches[dashedMatches.length - 1].toLowerCase();
  }

  const hexMatch = beforeQuery.match(/([0-9a-fA-F]{32})$/);
  if (hexMatch) {
    const h = hexMatch[1].toLowerCase();
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  return null;
}

/**
 * 脱敏展示 Token（绝不向前端回传明文）
 */
export function maskSecretToken(token) {
  const s = String(token || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

async function derivePbkdf2Bits(password, saltBytes, iterations) {
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(String(password ?? '')),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256'
    },
    baseKey,
    256
  );
  return new Uint8Array(bits);
}

/**
 * 使用随机 16 字节盐与 PBKDF2-SHA256 对口令进行单向哈希
 */
export async function hashPassword(password, iterations = PBKDF2_DEFAULT_ITERATIONS) {
  const saltBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(saltBytes);
  const derived = await derivePbkdf2Bits(password, saltBytes, iterations);
  return {
    algo: 'pbkdf2-sha256',
    iterations,
    salt: toBase64Url(saltBytes),
    hash: toBase64Url(derived),
    updatedAt: new Date().toISOString()
  };
}

/**
 * 校验明文口令是否匹配已存储的 PBKDF2-SHA256 记录
 */
export async function verifyPasswordHash(password, record) {
  if (!record || record.algo !== 'pbkdf2-sha256' || !record.salt || !record.hash) {
    return false;
  }
  const iterations = Number(record.iterations) || PBKDF2_DEFAULT_ITERATIONS;
  if (iterations < 10_000 || iterations > 500_000) return false;
  try {
    const saltBytes = fromBase64Url(record.salt);
    const derived = await derivePbkdf2Bits(password, saltBytes, iterations);
    return constantTimeEqual(toBase64Url(derived), String(record.hash));
  } catch {
    return false;
  }
}

export function generateRandomSecretHex(byteLength = 32) {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

// 生产环境恒从 SESSION_SECRET、WORKSHOP_PASSWORD 或随机 32 字节 signingSecret 派生；
// 末行开发默认值仅用于纯本机无口令态，router.mjs 已禁止无口令时保存 Notion Token / Deploy Hook。
function resolveEncryptionMaterial(env = {}, runtimeConfig = null) {
  const explicit = String(env.SESSION_SECRET || '').trim();
  if (explicit) return explicit;
  const bootstrapPassword = String(env.WORKSHOP_PASSWORD || '').trim();
  if (bootstrapPassword) return bootstrapPassword;
  const runtimeSecret = String(runtimeConfig?.signingSecret || '').trim();
  if (runtimeSecret) return runtimeSecret;
  return 'local-workshop-dev-enc-key';
}

async function deriveAesGcmKey(env = {}, runtimeConfig = null, purpose = 'workshop-runtime-enc-v1') {
  const material = `${purpose}::${resolveEncryptionMaterial(env, runtimeConfig)}`;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(material));
  return globalThis.crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptAesGcmText(plaintext, env = {}, runtimeConfig = null, purpose = 'workshop-runtime-enc-v1') {
  const key = await deriveAesGcmKey(env, runtimeConfig, purpose);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(iv);
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(String(plaintext ?? ''))
  );
  return {
    algo: 'aes-256-gcm',
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(cipherBuf))
  };
}

async function decryptAesGcmText(encObj, env = {}, runtimeConfig = null, purpose = 'workshop-runtime-enc-v1') {
  if (!encObj || encObj.algo !== 'aes-256-gcm' || !encObj.iv || !encObj.ct) {
    return '';
  }
  try {
    const key = await deriveAesGcmKey(env, runtimeConfig, purpose);
    const iv = fromBase64Url(encObj.iv);
    const ct = fromBase64Url(encObj.ct);
    const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return decoder.decode(plainBuf);
  } catch {
    return '';
  }
}

/**
 * 使用 AES-256-GCM 静态加密敏感凭据（例如 NOTION_TOKEN）
 */
export async function encryptSecret(plaintext, env = {}, runtimeConfig = null) {
  const text = String(plaintext || '').trim();
  if (!text) return null;
  return encryptAesGcmText(text, env, runtimeConfig, 'workshop-runtime-enc-v1');
}

/**
 * 解密 AES-256-GCM 凭据；损坏或密钥不匹配时安全返回空串
 */
export async function decryptSecret(encObj, env = {}, runtimeConfig = null) {
  return decryptAesGcmText(encObj, env, runtimeConfig, 'workshop-runtime-enc-v1');
}

/**
 * 使用 AES-256-GCM 静态加密 JSON 工作区载荷（独立域隔离密钥派生）
 */
export async function encryptJsonPayload(obj, env = {}, runtimeConfig = null) {
  return encryptAesGcmText(JSON.stringify(obj), env, runtimeConfig, 'workshop-workspace-enc-v1');
}

/**
 * 解密 AES-256-GCM JSON 工作区载荷；损坏或密钥不匹配时安全返回 null
 */
export async function decryptJsonPayload(encObj, env = {}, runtimeConfig = null) {
  const plainText = await decryptAesGcmText(encObj, env, runtimeConfig, 'workshop-workspace-enc-v1');
  if (!plainText) return null;
  try {
    const parsed = JSON.parse(plainText);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function resolveConfigStore(env = {}, options = {}) {
  if (
    options?.runtimeConfigStore &&
    typeof options.runtimeConfigStore.get === 'function' &&
    typeof options.runtimeConfigStore.put === 'function'
  ) {
    return options.runtimeConfigStore;
  }

  if (env?.WORKSHOP_KV && typeof env.WORKSHOP_KV.get === 'function' && typeof env.WORKSHOP_KV.put === 'function') {
    return {
      async get() {
        const raw = await env.WORKSHOP_KV.get(RUNTIME_CONFIG_KEY, 'json');
        return raw && typeof raw === 'object' ? raw : null;
      },
      async put(config) {
        await env.WORKSHOP_KV.put(RUNTIME_CONFIG_KEY, JSON.stringify(config));
      }
    };
  }

  return null;
}

export function createEmptyRuntimeConfig() {
  return {
    version: 1,
    sessionEpoch: 0,
    passwordHash: null,
    signingSecret: null,
    notion: null,
    update: null,
    agentTokens: []
  };
}

export async function loadRuntimeConfig(env = {}, options = {}) {
  const store = resolveConfigStore(env, options);
  if (!store) return createEmptyRuntimeConfig();
  try {
    const raw = await store.get();
    if (!raw || typeof raw !== 'object') return createEmptyRuntimeConfig();
    return {
      version: 1,
      sessionEpoch: Number(raw.sessionEpoch) || 0,
      passwordHash: raw.passwordHash || null,
      signingSecret: raw.signingSecret || null,
      notion: raw.notion || null,
      update: raw.update && typeof raw.update === 'object' ? raw.update : null,
      agentTokens: Array.isArray(raw.agentTokens) ? raw.agentTokens : []
    };
  } catch {
    return createEmptyRuntimeConfig();
  }
}

export async function saveRuntimeConfig(env = {}, options = {}, nextConfig) {
  const store = resolveConfigStore(env, options);
  if (!store) {
    const err = new Error('当前部署未挂载持久化存储（如 Cloudflare KV WORKSHOP_KV），无法在页面内保存运行时配置');
    err.status = 501;
    throw err;
  }
  await store.put(nextConfig);
  return nextConfig;
}

/**
 * 将持久化运行时配置与部署环境变量合并，输出有效运行环境（不修改入参对象）
 */
export async function buildEffectiveEnv(env = {}, runtimeConfig = null) {
  const cfg = runtimeConfig || createEmptyRuntimeConfig();
  const effectiveEnv = { ...env };

  let runtimeNotionToken = '';
  if (cfg.notion?.tokenEnc) {
    runtimeNotionToken = await decryptSecret(cfg.notion.tokenEnc, env, cfg);
  }

  let notionSource = 'none';
  if (runtimeNotionToken) {
    notionSource = 'runtime';
    effectiveEnv.NOTION_TOKEN = runtimeNotionToken;
    const dbMap = cfg.notion?.databases || {};
    for (const typeDef of CARD_TYPES) {
      effectiveEnv[typeDef.envDbKey] = String(dbMap[typeDef.key] || '').trim();
    }
  } else if (String(env.NOTION_TOKEN || '').trim()) {
    notionSource = 'env';
  }

  const passwordSource = cfg.passwordHash
    ? 'runtime'
    : String(env.WORKSHOP_PASSWORD || '').trim()
      ? 'env'
      : 'none';

  return {
    effectiveEnv,
    passwordSource,
    notionSource,
    sessionEpoch: Number(cfg.sessionEpoch) || 0,
    hasPassword: passwordSource !== 'none',
    runtimeNotionToken
  };
}
