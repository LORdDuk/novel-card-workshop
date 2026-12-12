/**
 * 云端工作区全量存储与并发修订控制（Cloudflare KV / 本地 JSON 文件通用，零外部依赖）
 */

import { cleanupProjectMedia, reassignMediaProject } from './media-store.mjs';
import { createEmptyOutline, normalizeOutline } from './outline.mjs';
import { decryptJsonPayload, encryptJsonPayload } from './runtime-config.mjs';
import { CARD_TYPES } from './schema.mjs';

export const WORKSPACE_STORAGE_KEY = 'workshop:workspace:v1';
export const MAX_WORKSPACE_BYTES = 15 * 1024 * 1024;
export const MAX_CIPHERTEXT_BYTES = 22 * 1024 * 1024;

const DICT_KEYS = ['realms', 'volumes', 'worldTracks', 'tabooWords'];
const APPEARANCE_KEYS = ['theme', 'bgPattern', 'font', 'fontSize'];
const encoder = new TextEncoder();
const initializedD1 = new WeakSet();

const D1_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS workshop_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workshop_projects (
    id TEXT PRIMARY KEY,
    sort_order INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL,
    seal TEXT NOT NULL DEFAULT '',
    subtitle TEXT NOT NULL DEFAULT '',
    cover_media_id TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    encrypted_payload TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workshop_media (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    card_id TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'gallery',
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    width INTEGER NOT NULL DEFAULT 0,
    height INTEGER NOT NULL DEFAULT 0,
    caption TEXT NOT NULL DEFAULT '',
    r2_key TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workshop_revisions (
    rev INTEGER PRIMARY KEY,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_workshop_media_project ON workshop_media(project_id)`
];

const storeMutexMap = new WeakMap();

async function runWithStoreMutex(mutexKey, fn) {
  if (!mutexKey || (typeof mutexKey !== 'object' && typeof mutexKey !== 'function')) {
    return fn();
  }
  const prev = storeMutexMap.get(mutexKey) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => {
    release = resolve;
  });
  storeMutexMap.set(mutexKey, prev.then(() => next, () => next));
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
  }
}

async function ensureD1Schema(db) {
  if (!db || initializedD1.has(db)) return;
  for (const sql of D1_SCHEMA_STATEMENTS) {
    await db.prepare(sql).run();
  }
  initializedD1.add(db);
}

function createHttpError(message, status, code = '') {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function clonePlainValue(value) {
  if (Array.isArray(value)) return value.map((item) => clonePlainValue(item));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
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
      mutexKey: options.workspaceStore,
      runExclusive:
        typeof options.workspaceStore.runExclusive === 'function'
          ? options.workspaceStore.runExclusive.bind(options.workspaceStore)
          : null,
      get: options.workspaceStore.get.bind(options.workspaceStore),
      put: options.workspaceStore.put.bind(options.workspaceStore)
    };
  }

  if (env?.WORKSHOP_DB && typeof env.WORKSHOP_DB.prepare === 'function') {
    return {
      kind: 'cloudflare-d1',
      mutexKey: env.WORKSHOP_DB,
      db: env.WORKSHOP_DB
    };
  }

  if (env?.WORKSHOP_KV && typeof env.WORKSHOP_KV.get === 'function' && typeof env.WORKSHOP_KV.put === 'function') {
    return {
      kind: 'cloudflare-kv',
      mutexKey: env.WORKSHOP_KV,
      async get() {
        const rawText = await env.WORKSHOP_KV.get(WORKSPACE_STORAGE_KEY, 'text');
        if (rawText === null || rawText === undefined) return null;
        let parsed;
        try {
          parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
        } catch {
          throw createHttpError(
            '云端 KV 工作区数据损坏（JSON 解析失败），已暂停读取与自动覆盖以保护原数据',
            500,
            'WORKSPACE_CORRUPTED'
          );
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw createHttpError(
            '云端 KV 工作区数据格式异常，已暂停读取与自动覆盖以保护原数据',
            500,
            'WORKSPACE_CORRUPTED'
          );
        }
        return parsed;
      },
      async put(doc) {
        await env.WORKSHOP_KV.put(WORKSPACE_STORAGE_KEY, JSON.stringify(doc));
      }
    };
  }

  return null;
}

/**
 * 扫描工作区全部存活书目引用的媒体 ID 集合与首个归属项目映射（用于跨书删除防误删与新建过户）
 */
export function collectWorkspaceMediaOwners(workspace, { excludeProjectId = '' } = {}) {
  const keepIds = new Set();
  const reassignMap = new Map();
  const projects = Array.isArray(workspace?.projects) ? workspace.projects : [];
  for (const proj of projects) {
    if (!proj?.id || (excludeProjectId && proj.id === excludeProjectId)) continue;
    const recordId = (rawId) => {
      const id = String(rawId || '').trim();
      if (!id) return;
      keepIds.add(id);
      if (!reassignMap.has(id)) reassignMap.set(id, proj.id);
    };
    recordId(proj.coverMediaId);
    const cards = workspace?.projectData?.[proj.id]?.cards || {};
    for (const typeDef of CARD_TYPES) {
      for (const card of cards[typeDef.key] || []) {
        if (!card || typeof card !== 'object') continue;
        recordId(card.coverMediaId);
        if (Array.isArray(card.gallery)) {
          for (const g of card.gallery) {
            recordId(g?.id);
          }
        }
      }
    }
  }
  return { keepIds, reassignMap };
}

function collectProjectOwnedMediaIds(workspace, projectId) {
  const ids = [];
  const proj = (workspace?.projects || []).find((p) => p?.id === projectId);
  if (!proj) return ids;
  if (proj.coverMediaId) ids.push(String(proj.coverMediaId).trim());
  const cards = workspace?.projectData?.[projectId]?.cards || {};
  for (const typeDef of CARD_TYPES) {
    for (const card of cards[typeDef.key] || []) {
      if (!card || typeof card !== 'object') continue;
      if (card.coverMediaId) ids.push(String(card.coverMediaId).trim());
      if (Array.isArray(card.gallery)) {
        for (const g of card.gallery) {
          if (g?.id) ids.push(String(g.id).trim());
        }
      }
    }
  }
  return Array.from(new Set(ids.filter(Boolean)));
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
    const coverMediaId = String(item.coverMediaId ?? '').trim();
    const nowIso = new Date().toISOString();

    projects.push({
      id,
      title,
      seal,
      subtitle,
      coverMediaId,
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
        dictionary: normalizeDictionary(obj.dictionary),
        outline: normalizeOutline(obj.outline)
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

async function decodeRawKvWorkspace(raw, env, runtimeConfig) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.__enc === 'aes-256-gcm-v1') {
    let decrypted = null;
    try {
      decrypted = await decryptJsonPayload(raw, env, runtimeConfig);
    } catch {
      decrypted = null;
    }
    if (!decrypted || !Array.isArray(decrypted.projects)) {
      throw createHttpError(
        '旧版云端 KV 工作区解密失败（请检查 SESSION_SECRET 配置），已暂停迁移与自动覆盖以保护原数据',
        500,
        'WORKSPACE_DECRYPT_FAILED'
      );
    }
    return {
      ...decrypted,
      revision: Number(raw.revision) || Number(decrypted.revision) || 0,
      updatedAt: raw.updatedAt || decrypted.updatedAt || null
    };
  }
  if (!Array.isArray(raw.projects)) {
    throw createHttpError(
      '旧版云端 KV 工作区数据结构异常，已暂停迁移与自动覆盖以保护原数据',
      500,
      'WORKSPACE_CORRUPTED'
    );
  }
  return raw;
}

function buildProjectFingerprint(proj, sortOrder, projectDataEntry, overrideEntry) {
  return JSON.stringify({
    sortOrder,
    title: proj.title || '',
    seal: proj.seal || '',
    subtitle: proj.subtitle || '',
    coverMediaId: proj.coverMediaId || '',
    source: proj.source === 'primary' ? 'primary' : 'local',
    projectData: projectDataEntry === null ? null : projectDataEntry || null,
    appearanceOverride: overrideEntry || null
  });
}

async function writeD1Workspace(
  db,
  env,
  runtimeConfig,
  doc,
  { migratedFromKv = false, previousWorkspace = null } = {}
) {
  await ensureD1Schema(db);
  const updatedAt = doc.updatedAt || new Date().toISOString();
  const existingRes = await db.prepare('SELECT id FROM workshop_projects').all();
  const existingIds = (existingRes?.results || []).map((r) => r.id).filter(Boolean);
  const existingIdSet = new Set(existingIds);
  const incomingIds = new Set(doc.projects.map((p) => p.id));
  const removedIds = existingIds.filter((id) => !incomingIds.has(id));

  const prevFingerprints = new Map();
  if (!migratedFromKv && previousWorkspace && Array.isArray(previousWorkspace.projects)) {
    for (let i = 0; i < previousWorkspace.projects.length; i += 1) {
      const prevProj = previousWorkspace.projects[i];
      if (!prevProj?.id) continue;
      prevFingerprints.set(
        prevProj.id,
        buildProjectFingerprint(
          prevProj,
          i,
          previousWorkspace.projectData?.[prevProj.id],
          previousWorkspace.appearance?.overrides?.[prevProj.id] || null
        )
      );
    }
  }

  const statements = [
    db
      .prepare(
        migratedFromKv
          ? 'INSERT OR IGNORE INTO workshop_revisions (rev, updated_at) VALUES (?1, ?2)'
          : 'INSERT INTO workshop_revisions (rev, updated_at) VALUES (?1, ?2)'
      )
      .bind(Number(doc.revision) || 0, updatedAt)
  ];
  let writtenProjectsCount = 0;
  for (let i = 0; i < doc.projects.length; i += 1) {
    const proj = doc.projects[i];
    const pData = doc.projectData?.[proj.id];
    const normalizedPData =
      pData === null
        ? null
        : pData || { cards: normalizeCardsMap(), dictionary: normalizeDictionary(), outline: createEmptyOutline() };
    const ov = doc.appearance?.overrides?.[proj.id] || null;
    const nextFp = buildProjectFingerprint(proj, i, normalizedPData, ov);

    if (!migratedFromKv && existingIdSet.has(proj.id) && prevFingerprints.get(proj.id) === nextFp) {
      continue;
    }

    const encObj = await encryptJsonPayload(
      {
        projectData: normalizedPData,
        appearanceOverride: ov
      },
      env,
      runtimeConfig
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO workshop_projects (id, sort_order, title, seal, subtitle, cover_media_id, source, created_at, updated_at, encrypted_payload)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
           ON CONFLICT(id) DO UPDATE SET
             sort_order = excluded.sort_order,
             title = excluded.title,
             seal = excluded.seal,
             subtitle = excluded.subtitle,
             cover_media_id = excluded.cover_media_id,
             source = excluded.source,
             updated_at = excluded.updated_at,
             encrypted_payload = excluded.encrypted_payload`
        )
        .bind(
          proj.id,
          i,
          proj.title,
          proj.seal || '',
          proj.subtitle || '',
          proj.coverMediaId || '',
          proj.source || 'local',
          proj.createdAt || updatedAt,
          proj.updatedAt || updatedAt,
          JSON.stringify(encObj)
        )
    );
    writtenProjectsCount += 1;
  }

  for (const rid of removedIds) {
    statements.push(db.prepare('DELETE FROM workshop_projects WHERE id = ?1').bind(rid));
  }

  const nextActiveId = String(doc.activeProjectId || doc.projects[0]?.id || 'proj_default');
  const metaEntries = [
    ['revision', String(Number(doc.revision) || 0)],
    ['updated_at', updatedAt]
  ];
  if (!previousWorkspace || migratedFromKv || previousWorkspace.activeProjectId !== nextActiveId) {
    metaEntries.push(['active_project_id', nextActiveId]);
  }

  const prevGlobalStr = JSON.stringify(previousWorkspace?.appearance?.global || null);
  const nextGlobalStr = JSON.stringify(doc.appearance?.global || null);
  if (!previousWorkspace || migratedFromKv || prevGlobalStr !== nextGlobalStr) {
    let globalAppearanceJson = '';
    if (doc.appearance?.global) {
      const encGlobal = await encryptJsonPayload(doc.appearance.global, env, runtimeConfig);
      globalAppearanceJson = JSON.stringify(encGlobal);
    }
    metaEntries.push(['global_appearance_enc', globalAppearanceJson]);
  }
  if (migratedFromKv) {
    metaEntries.push(['migrated_from_kv', updatedAt]);
  }

  for (const [k, v] of metaEntries) {
    statements.push(
      db
        .prepare(
          `INSERT INTO workshop_meta (key, value, updated_at)
           VALUES (?1, ?2, ?3)
           ON CONFLICT(key) DO UPDATE SET
             value = excluded.value,
             updated_at = excluded.updated_at`
        )
        .bind(k, v, updatedAt)
    );
  }

  try {
    if (typeof db.batch === 'function') {
      await db.batch(statements);
    } else {
      for (const stmt of statements) {
        await stmt.run();
      }
    }
  } catch (err) {
    const msg = String(err?.message || '');
    if (!migratedFromKv && /UNIQUE|PRIMARY KEY|constraint|conflict/i.test(msg)) {
      return { conflict: true, removedIds: [], writtenProjectsCount: 0 };
    }
    throw err;
  }

  return { conflict: false, removedIds, writtenProjectsCount };
}

async function loadD1Workspace(db, env, runtimeConfig) {
  await ensureD1Schema(db);
  const [metaRes, projRes] = await Promise.all([
    db.prepare('SELECT key, value FROM workshop_meta').all(),
    db
      .prepare(
        'SELECT id, sort_order, title, seal, subtitle, cover_media_id, source, created_at, updated_at, encrypted_payload FROM workshop_projects ORDER BY sort_order ASC'
      )
      .all()
  ]);

  const metaMap = new Map((metaRes?.results || []).map((r) => [r.key, r.value]));
  const rows = projRes?.results || [];

  if (rows.length === 0) {
    if (typeof env?.WORKSHOP_KV?.get === 'function') {
      const kvRawText = await env.WORKSHOP_KV.get(WORKSPACE_STORAGE_KEY, 'text');
      if (kvRawText !== null && kvRawText !== undefined) {
        let kvRaw;
        try {
          kvRaw = typeof kvRawText === 'string' ? JSON.parse(kvRawText) : kvRawText;
        } catch {
          throw createHttpError(
            '旧版云端 KV 工作区数据损坏（JSON 解析失败），已暂停读取与自动覆盖以保护原数据',
            500,
            'WORKSPACE_CORRUPTED'
          );
        }
        const legacyDoc = await decodeRawKvWorkspace(kvRaw, env, runtimeConfig);
        if (legacyDoc && Array.isArray(legacyDoc.projects) && legacyDoc.projects.length > 0) {
          const sanitizedLegacy = sanitizeWorkspacePayload(legacyDoc);
          const migratedDoc = {
            ...sanitizedLegacy,
            version: 1,
            revision: Number(legacyDoc.revision) || 1,
            updatedAt: legacyDoc.updatedAt || new Date().toISOString()
          };
          await writeD1Workspace(db, env, runtimeConfig, migratedDoc, { migratedFromKv: true });
          return {
            supported: true,
            storage: 'cloudflare-d1',
            exists: true,
            encrypted: true,
            migratedFromKv: true,
            workspace: migratedDoc
          };
        }
      }
    }
    return { supported: true, storage: 'cloudflare-d1', exists: false, encrypted: false, workspace: null };
  }

  const projects = [];
  const projectData = {};
  const overrides = {};

  for (const row of rows) {
    const proj = {
      id: row.id,
      title: row.title || '《未命名新作》',
      seal: row.seal || '',
      subtitle: row.subtitle || '',
      coverMediaId: row.cover_media_id || '',
      source: row.source === 'primary' ? 'primary' : 'local',
      createdAt: row.created_at || null,
      updatedAt: row.updated_at || null
    };
    projects.push(proj);

    let encObj;
    try {
      encObj = JSON.parse(row.encrypted_payload || '');
    } catch {
      throw createHttpError(
        `书目「${proj.title}」的加密载荷格式损坏，已拒绝返回空库并暂停自动覆盖`,
        500,
        'WORKSPACE_CORRUPTED'
      );
    }

    let decoded = null;
    try {
      decoded = await decryptJsonPayload(encObj, env, runtimeConfig);
    } catch {
      decoded = null;
    }

    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
      throw createHttpError(
        `书目「${proj.title}」解密失败（请核对 SESSION_SECRET 或保留原数据备份），已暂停自动写入`,
        500,
        'WORKSPACE_DECRYPT_FAILED'
      );
    }

    if (decoded.projectData === null) {
      projectData[row.id] = null;
    } else {
      const pd = decoded.projectData || {};
      projectData[row.id] = {
        cards: normalizeCardsMap(pd.cards),
        dictionary: normalizeDictionary(pd.dictionary),
        outline: normalizeOutline(pd.outline)
      };
    }
    const ov = normalizeAppearanceEntry(decoded.appearanceOverride);
    if (ov) overrides[row.id] = ov;
  }

  let globalAppearance = null;
  const globalEncRaw = metaMap.get('global_appearance_enc');
  if (globalEncRaw) {
    try {
      globalAppearance = normalizeAppearanceEntry(await decryptJsonPayload(JSON.parse(globalEncRaw), env, runtimeConfig));
    } catch {
      globalAppearance = null;
    }
  }

  const revision = Number(metaMap.get('revision')) || 0;
  const rawActiveId = metaMap.get('active_project_id') || '';
  const activeProjectId = projects.some((p) => p.id === rawActiveId) ? rawActiveId : projects[0].id;
  const updatedAt = metaMap.get('updated_at') || projects[0]?.updatedAt || null;

  return {
    supported: true,
    storage: 'cloudflare-d1',
    exists: true,
    encrypted: true,
    workspace: {
      version: 1,
      activeProjectId,
      projects,
      projectData,
      appearance: {
        global: globalAppearance,
        overrides
      },
      revision,
      updatedAt
    }
  };
}

/**
 * 读取已持久化的工作区快照（支持 D1 分表持久化 + KV 自动无损迁移 + AES-256-GCM 密文解密；损坏或解密失败严禁退化为空库）
 */
export async function loadWorkspace(env = {}, options = {}, runtimeConfig = null) {
  const store = resolveWorkspaceStore(env, options);
  if (!store) {
    return { supported: false, storage: 'none', exists: false, encrypted: false, workspace: null };
  }
  try {
    if (store.kind === 'cloudflare-d1') {
      return await loadD1Workspace(store.db, env, runtimeConfig);
    }

    const raw = await store.get();
    if (raw === null || raw === undefined) {
      return { supported: true, storage: store.kind, exists: false, encrypted: false, workspace: null };
    }
    if (typeof raw !== 'object' || Array.isArray(raw)) {
      throw createHttpError(
        '工作区数据格式损坏，已拒绝返回空库并暂停自动覆盖',
        500,
        'WORKSPACE_CORRUPTED'
      );
    }

    if (raw.__enc === 'aes-256-gcm-v1') {
      let decrypted = null;
      try {
        decrypted = await decryptJsonPayload(raw, env, runtimeConfig);
      } catch {
        decrypted = null;
      }
      if (!decrypted || !Array.isArray(decrypted.projects)) {
        throw createHttpError(
          '加密工作区解密失败（请核对访问密钥或保留备份），已暂停自动写入以保护原数据',
          500,
          'WORKSPACE_DECRYPT_FAILED'
        );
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
      throw createHttpError(
        '工作区数据缺少有效 projects 列表，已暂停自动覆盖以保护原数据',
        500,
        'WORKSPACE_CORRUPTED'
      );
    }
    return { supported: true, storage: store.kind, exists: true, encrypted: false, workspace: raw };
  } catch (err) {
    if (err && err.code && err.status) {
      throw err;
    }
    throw createHttpError(
      `读取持久化工作区失败：${err?.message || '存储访问异常'}`,
      err?.status || 503,
      err?.code || 'WORKSPACE_STORAGE_ERROR'
    );
  }
}

async function commitNonD1Workspace(store, env, options, sanitized, { expectedRevision, force, runtimeConfig }) {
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
    throw createHttpError('工作区数据超出单次 15 MB 上限，请拆分精简后再同步', 413);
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

  // 提交成功后：清理仅被移除项目占用的私有媒体（被其他存活书目共享的媒体会过户保留），并确保新建项目封面归属更新
  const prevProjects = Array.isArray(current.workspace?.projects) ? current.workspace.projects : [];
  const nextIds = new Set(nextDoc.projects.map((p) => p.id));
  const { keepIds, reassignMap } = collectWorkspaceMediaOwners(nextDoc);
  for (const prevProj of prevProjects) {
    if (prevProj?.id && !nextIds.has(prevProj.id)) {
      await cleanupProjectMedia(env, options, prevProj.id, { keepIds, reassignMap });
    }
  }
  const prevProjIds = new Set(prevProjects.map((p) => p?.id).filter(Boolean));
  for (const nextProj of nextDoc.projects) {
    if (!prevProjIds.has(nextProj.id)) {
      const owned = collectProjectOwnedMediaIds(nextDoc, nextProj.id);
      if (owned.length > 0) await reassignMediaProject(env, options, owned, nextProj.id);
    }
  }

  return {
    ok: true,
    conflict: false,
    storage: store.kind,
    encrypted: shouldEncrypt,
    workspace: nextDoc
  };
}

/**
 * 带修订号原子并发校验与防覆盖保护的工作区保存（本地与 D1 均可严格阻止同修订号并发覆盖）
 */
export async function saveWorkspace(
  env = {},
  options = {},
  rawPayload,
  { expectedRevision = null, force = false, runtimeConfig = null } = {}
) {
  const store = resolveWorkspaceStore(env, options);
  if (!store) {
    throw createHttpError('当前部署未挂载持久化存储（如 Cloudflare D1 / KV），无法保存云端工作区', 501);
  }

  const sanitized = sanitizeWorkspacePayload(rawPayload);

  if (store.kind !== 'cloudflare-d1') {
    const exec = () =>
      commitNonD1Workspace(store, env, options, sanitized, { expectedRevision, force, runtimeConfig });
    return typeof store.runExclusive === 'function'
      ? store.runExclusive(exec)
      : runWithStoreMutex(store.mutexKey || store, exec);
  }

  const maxAttempts = force ? 3 : 1;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const current = await loadWorkspace(env, options, runtimeConfig);
    const currentRevision = current.exists ? Number(current.workspace?.revision) || 0 : 0;

    if (
      !force &&
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      Number(expectedRevision) !== currentRevision
    ) {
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
      throw createHttpError('工作区数据超出单次 15 MB 上限，请拆分精简后再同步', 413);
    }

    const writeRes = await writeD1Workspace(store.db, env, runtimeConfig, nextDoc, {
      previousWorkspace: current.exists ? current.workspace : null
    });

    if (writeRes.conflict) {
      if (force && attempt + 1 < maxAttempts) {
        continue;
      }
      const latest = await loadWorkspace(env, options, runtimeConfig);
      return {
        ok: false,
        conflict: true,
        currentRevision: latest.exists ? Number(latest.workspace?.revision) || 0 : 0,
        workspace: latest.workspace
      };
    }

    const { keepIds, reassignMap } = collectWorkspaceMediaOwners(nextDoc);
    for (const rid of writeRes.removedIds) {
      await cleanupProjectMedia(env, options, rid, { keepIds, reassignMap });
    }
    const prevProjIds = new Set((current.workspace?.projects || []).map((p) => p?.id).filter(Boolean));
    for (const nextProj of nextDoc.projects) {
      if (!prevProjIds.has(nextProj.id)) {
        const owned = collectProjectOwnedMediaIds(nextDoc, nextProj.id);
        if (owned.length > 0) await reassignMediaProject(env, options, owned, nextProj.id);
      }
    }

    return {
      ok: true,
      conflict: false,
      storage: store.kind,
      encrypted: true,
      workspace: nextDoc
    };
  }

  const fallbackLatest = await loadWorkspace(env, options, runtimeConfig);
  return {
    ok: false,
    conflict: true,
    currentRevision: fallbackLatest.exists ? Number(fallbackLatest.workspace?.revision) || 0 : 0,
    workspace: fallbackLatest.workspace
  };
}
