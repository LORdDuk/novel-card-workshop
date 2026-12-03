/**
 * 云端工作区全量存储与并发修订控制（Cloudflare KV / 本地 JSON 文件通用，零外部依赖）
 */

import { decryptJsonPayload, encryptJsonPayload } from './runtime-config.mjs';
import { CARD_TYPES } from './schema.mjs';

export const WORKSPACE_STORAGE_KEY = 'workshop:workspace:v1';
export const MAX_WORKSPACE_BYTES = 15 * 1024 * 1024;
export const MAX_CIPHERTEXT_BYTES = 22 * 1024 * 1024;

const DICT_KEYS = ['realms', 'volumes', 'worldTracks', 'tabooWords'];
const APPEARANCE_KEYS = ['theme', 'bgPattern', 'font', 'fontSize'];
const encoder = new TextEncoder();

function createHttpError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function clonePlainValue(value) {
  if (Array.isArray(value)) return value.map((item) => clonePlainValue(item));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined && typeof v !== 'function') {
        out[k] = clonePlainValue(v);
      }
    }
    return out;
  }
  return value === undefined || typeof value === 'function' ? null : value;
}

function normalizeDictionary(rawDict = {}) {
  const dict = rawDict && typeof rawDict === 'object' && !Array.isArray(rawDict) ? rawDict : {};
  const result = {};
  for (const key of DICT_KEYS) {
    const list = Array.isArray(dict[key]) ? dict[key] : [];
    result[key] = list.map((item) => String(item ?? '').trim()).filter(Boolean);
  }
  return result;
}

function normalizeCardsMap(rawCards = {}) {
  const cardsObj = rawCards && typeof rawCards === 'object' && !Array.isArray(rawCards) ? rawCards : {};
  const result = {};
  for (const typeDef of CARD_TYPES) {
    const list = Array.isArray(cardsObj[typeDef.key]) ? cardsObj[typeDef.key] : [];
    result[typeDef.key] = list
      .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
      .map((item) => clonePlainValue(item));
  }
  return result;
}

function normalizeAppearanceEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const entry = {};
  for (const k of APPEARANCE_KEYS) {
    if (raw[k] !== undefined && raw[k] !== null) {
      entry[k] = String(raw[k]).trim();
    }
  }
  return Object.keys(entry).length > 0 ? entry : null;
}

/**
 * 解析当前部署环境中的工作区持久化存储后端（优先 options.workspaceStore，其次 env.WORKSHOP_KV）
 */
export function resolveWorkspaceStore(env = {}, options = {}) {
  if (
    options?.workspaceStore &&
    typeof options.workspaceStore.get === 'function' &&
    typeof options.workspaceStore.put === 'function'
  ) {
    return {
      kind: String(options.workspaceStore.kind || 'local-file'),
      get: options.workspaceStore.get.bind(options.workspaceStore),
      put: options.workspaceStore.put.bind(options.workspaceStore)
    };
  }

  if (env?.WORKSHOP_KV && typeof env.WORKSHOP_KV.get === 'function' && typeof env.WORKSHOP_KV.put === 'function') {
    return {
      kind: 'cloudflare-kv',
      async get() {
        const raw = await env.WORKSHOP_KV.get(WORKSPACE_STORAGE_KEY, 'json');
        return raw && typeof raw === 'object' ? raw : null;
      },
      async put(doc) {
        await env.WORKSHOP_KV.put(WORKSPACE_STORAGE_KEY, JSON.stringify(doc));
      }
    };
  }

  return null;
}

/**
 * 校验并规范化前端提交的工作区全量载荷（多项目列表、卡片与词典、外观偏好）
 */
export function sanitizeWorkspacePayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.projects)) {
    throw createHttpError('工作区数据格式无效：缺少 projects 数组', 400);
  }

  const seenIds = new Set();
  const projects = [];
  for (const item of raw.projects) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = String(item.id ?? '').trim();
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const isPrimary = id === 'proj_default' || item.source === 'primary';
    const title = String(item.title ?? '').trim() || '《未命名新作》';
    const seal = Array.from(String(item.seal ?? '').trim()).slice(0, 2).join('');
    const subtitle = String(item.subtitle ?? '').trim() || (isPrimary ? '主项目' : '独立云端书目');
    const nowIso = new Date().toISOString();

    projects.push({
      id,
      title,
      seal,
      subtitle,
      source: isPrimary ? 'primary' : 'local',
      createdAt: item.createdAt ? String(item.createdAt) : nowIso,
      updatedAt: item.updatedAt ? String(item.updatedAt) : nowIso
    });
  }

  if (projects.length === 0) {
    throw createHttpError('工作区至少需要包含 1 个有效项目', 400);
  }

  const rawActiveId = String(raw.activeProjectId ?? '').trim();
  const activeProjectId = seenIds.has(rawActiveId) ? rawActiveId : projects[0].id;

  const rawProjectData =
    raw.projectData && typeof raw.projectData === 'object' && !Array.isArray(raw.projectData)
      ? raw.projectData
      : {};
  const projectData = {};
  for (const proj of projects) {
    const entry = rawProjectData[proj.id];
    if (entry === null) {
      projectData[proj.id] = null;
    } else {
      const obj = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
      projectData[proj.id] = {
        cards: normalizeCardsMap(obj.cards),
        dictionary: normalizeDictionary(obj.dictionary)
      };
    }
  }

  const rawAppearance =
    raw.appearance && typeof raw.appearance === 'object' && !Array.isArray(raw.appearance)
      ? raw.appearance
      : {};
  const globalAppearance = normalizeAppearanceEntry(rawAppearance.global);
  const rawOverrides =
    rawAppearance.overrides &&
    typeof rawAppearance.overrides === 'object' &&
    !Array.isArray(rawAppearance.overrides)
      ? rawAppearance.overrides
      : {};
  const overrides = {};
  for (const proj of projects) {
    const ov = normalizeAppearanceEntry(rawOverrides[proj.id]);
    if (ov) overrides[proj.id] = ov;
  }

  return {
    version: 1,
    activeProjectId,
    projects,
    projectData,
    appearance: {
      global: globalAppearance,
      overrides
    }
  };
}

/**
 * 读取已持久化的工作区快照（自动解密 AES-256-GCM 密文并向下兼容历史明文格式）
 */
export async function loadWorkspace(env = {}, options = {}, runtimeConfig = null) {
  const store = resolveWorkspaceStore(env, options);
  if (!store) {
    return { supported: false, storage: 'none', exists: false, encrypted: false, workspace: null };
  }
  try {
    const raw = await store.get();
    if (!raw || typeof raw !== 'object') {
      return { supported: true, storage: store.kind, exists: false, encrypted: false, workspace: null };
    }

    if (raw.__enc === 'aes-256-gcm-v1') {
      const decrypted = await decryptJsonPayload(raw, env, runtimeConfig);
      if (!decrypted || !Array.isArray(decrypted.projects)) {
        return { supported: true, storage: store.kind, exists: false, encrypted: true, workspace: null };
      }
      return {
        supported: true,
        storage: store.kind,
        exists: true,
        encrypted: true,
        workspace: {
          ...decrypted,
          revision: Number(raw.revision) || Number(decrypted.revision) || 0,
          updatedAt: raw.updatedAt || decrypted.updatedAt || null
        }
      };
    }

    if (!Array.isArray(raw.projects)) {
      return { supported: true, storage: store.kind, exists: false, encrypted: false, workspace: null };
    }
    return { supported: true, storage: store.kind, exists: true, encrypted: false, workspace: raw };
  } catch {
    return { supported: true, storage: store.kind, exists: false, encrypted: false, workspace: null };
  }
}

/**
 * 带修订号乐观锁校验的工作区保存（Cloudflare KV 模式下自动使用 AES-256-GCM 落盘加密）
 */
export async function saveWorkspace(
  env = {},
  options = {},
  rawPayload,
  { expectedRevision = null, force = false, runtimeConfig = null } = {}
) {
  const store = resolveWorkspaceStore(env, options);
  if (!store) {
    throw createHttpError('当前部署未挂载持久化存储（如 Cloudflare KV WORKSHOP_KV），无法保存云端工作区', 501);
  }

  const sanitized = sanitizeWorkspacePayload(rawPayload);
  const current = await loadWorkspace(env, options, runtimeConfig);
  const currentRevision = current.exists ? Number(current.workspace?.revision) || 0 : 0;

  if (!force && expectedRevision !== null && expectedRevision !== undefined && Number(expectedRevision) !== currentRevision) {
    return {
      ok: false,
      conflict: true,
      currentRevision,
      workspace: current.workspace
    };
  }

  const nextDoc = {
    ...sanitized,
    version: 1,
    revision: currentRevision + 1,
    updatedAt: new Date().toISOString()
  };

  const byteSize = encoder.encode(JSON.stringify(nextDoc)).byteLength;
  if (byteSize > MAX_WORKSPACE_BYTES) {
    throw createHttpError('工作区数据超出单条 15 MB 上限，请拆分精简后再同步', 413);
  }

  const shouldEncrypt = store.kind === 'cloudflare-kv';
  if (shouldEncrypt) {
    const enc = await encryptJsonPayload(nextDoc, env, runtimeConfig);
    const envelope = {
      __enc: 'aes-256-gcm-v1',
      version: 1,
      revision: nextDoc.revision,
      updatedAt: nextDoc.updatedAt,
      algo: enc.algo,
      iv: enc.iv,
      ct: enc.ct
    };
    const cipherSize = encoder.encode(JSON.stringify(envelope)).byteLength;
    if (cipherSize > MAX_CIPHERTEXT_BYTES) {
      throw createHttpError('加密后的工作区数据超出 KV 单条存储上限，请拆分后再同步', 413);
    }
    await store.put(envelope);
  } else {
    await store.put(nextDoc);
  }

  return {
    ok: true,
    conflict: false,
    storage: store.kind,
    encrypted: shouldEncrypt,
    workspace: nextDoc
  };
}
