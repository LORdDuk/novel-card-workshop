/**
 * 云端工作区全量存储与并发修订控制（Cloudflare KV / 本地 JSON 文件通用，零外部依赖）
 */

import { cleanupProjectMedia } from './media-store.mjs';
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
  `CREATE INDEX IF NOT EXISTS idx_workshop_media_project ON workshop_media(project_id)`
];

async function ensureD1Schema(db) {
  if (!db || initializedD1.has(db)) return;
  if (typeof db.batch === 'function') {
    await db.batch(D1_SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  } else {
    for (const sql of D1_SCHEMA_STATEMENTS) {
      await db.prepare(sql).run();
    }
  }
  initializedD1.add(db);
}

function isMissingTableError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('no such table') || msg.includes('does not exist');
}

function openD1Session(db, constraint = 'first-unconstrained') {
  if (typeof db?.withSession === 'function') {
    const session = db.withSession(constraint);
    if (session && typeof session.prepare === 'function') {
      return { session, queryDb: session };
    }
  }
  return { session: null, queryDb: db };
}

function readSessionBookmark(session) {
  if (typeof session?.getBookmark !== 'function') return null;
  const bm = session.getBookmark();
  return typeof bm === 'string' && bm.trim() ? bm.trim() : null;
}

async function runWithSchemaFallback(db, queryDb, fn) {
  try {
    return { result: await fn(queryDb), fallbackPrimary: null };
  } catch (err) {
    if (!isMissingTableError(err)) throw err;
    await ensureD1Schema(db);
    const primary = openD1Session(db, 'first-primary');
    return { result: await fn(primary.queryDb), fallbackPrimary: primary };
  }
}

function createHttpError(message, status) {
  const err = new Error(message);
  err.status = status;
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
      get: options.workspaceStore.get.bind(options.workspaceStore),
      put: options.workspaceStore.put.bind(options.workspaceStore)
    };
  }

  if (env?.WORKSHOP_DB && typeof env.WORKSHOP_DB.prepare === 'function') {
    return {
      kind: 'cloudflare-d1',
      db: env.WORKSHOP_DB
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

async function decodeRawKvWorkspace(raw, env, runtimeConfig) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.__enc === 'aes-256-gcm-v1') {
    const decrypted = await decryptJsonPayload(raw, env, runtimeConfig);
    if (!decrypted || !Array.isArray(decrypted.projects)) return null;
    return {
      ...decrypted,
      revision: Number(raw.revision) || Number(decrypted.revision) || 0,
      updatedAt: raw.updatedAt || decrypted.updatedAt || null
    };
  }
  if (!Array.isArray(raw.projects)) return null;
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
  { migratedFromKv = false, previousWorkspace = null, queryDb = null } = {}
) {
  let activeDb = queryDb || db;
  const updatedAt = doc.updatedAt || new Date().toISOString();
  const { result: existingRes, fallbackPrimary } = await runWithSchemaFallback(db, activeDb, (qdb) =>
    qdb.prepare('SELECT id FROM workshop_projects').all()
  );
  if (fallbackPrimary) activeDb = fallbackPrimary.queryDb;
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

  const statements = [];
  let writtenProjectsCount = 0;
  for (let i = 0; i < doc.projects.length; i += 1) {
    const proj = doc.projects[i];
    const pData = doc.projectData?.[proj.id];
    const normalizedPData =
      pData === null ? null : pData || { cards: normalizeCardsMap(), dictionary: normalizeDictionary() };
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
      activeDb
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
    statements.push(activeDb.prepare('DELETE FROM workshop_projects WHERE id = ?1').bind(rid));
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
      activeDb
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

  if (typeof activeDb.batch === 'function') {
    await activeDb.batch(statements);
  } else {
    for (const stmt of statements) {
      await stmt.run();
    }
  }

  return { removedIds, writtenProjectsCount };
}

async function loadD1Workspace(db, env, runtimeConfig, loadOpts = {}) {
  const knownRevision = Number(loadOpts?.knownRevision) || 0;
  const d1Bookmark = String(loadOpts?.d1Bookmark || '').trim();
  const initialConstraint = loadOpts?.forcePrimary ? 'first-primary' : d1Bookmark || 'first-unconstrained';
  let { session, queryDb } = loadOpts?.d1Session
    ? { session: loadOpts.d1Session, queryDb: loadOpts.d1Session }
    : openD1Session(db, initialConstraint);

  let metaRes;
  let projRes;
  if (knownRevision > 0) {
    const metaAttempt = await runWithSchemaFallback(db, queryDb, (qdb) =>
      qdb.prepare('SELECT key, value FROM workshop_meta').all()
    );
    if (metaAttempt.fallbackPrimary) {
      session = metaAttempt.fallbackPrimary.session || session;
      queryDb = metaAttempt.fallbackPrimary.queryDb;
    }
    metaRes = metaAttempt.result;

    const quickMetaMap = new Map((metaRes?.results || []).map((r) => [r.key, r.value]));
    const quickRev = Number(quickMetaMap.get('revision')) || 0;
    if (quickRev > 0 && quickRev === knownRevision) {
      return {
        supported: true,
        storage: 'cloudflare-d1',
        exists: true,
        encrypted: true,
        unchanged: true,
        revision: quickRev,
        updatedAt: quickMetaMap.get('updated_at') || null,
        d1Bookmark: readSessionBookmark(session),
        workspace: null
      };
    }

    projRes = await queryDb
      .prepare(
        'SELECT id, sort_order, title, seal, subtitle, cover_media_id, source, created_at, updated_at, encrypted_payload FROM workshop_projects ORDER BY sort_order ASC'
      )
      .all();
  } else {
    const bothAttempt = await runWithSchemaFallback(db, queryDb, (qdb) =>
      Promise.all([
        qdb.prepare('SELECT key, value FROM workshop_meta').all(),
        qdb
          .prepare(
            'SELECT id, sort_order, title, seal, subtitle, cover_media_id, source, created_at, updated_at, encrypted_payload FROM workshop_projects ORDER BY sort_order ASC'
          )
          .all()
      ])
    );
    if (bothAttempt.fallbackPrimary) {
      session = bothAttempt.fallbackPrimary.session || session;
      queryDb = bothAttempt.fallbackPrimary.queryDb;
    }
    [metaRes, projRes] = bothAttempt.result;
  }

  const metaMap = new Map((metaRes?.results || []).map((r) => [r.key, r.value]));
  const rows = projRes?.results || [];

  if (rows.length === 0) {
    if (typeof env?.WORKSHOP_KV?.get === 'function') {
      try {
        const kvRaw = await env.WORKSHOP_KV.get(WORKSPACE_STORAGE_KEY, 'json');
        const legacyDoc = await decodeRawKvWorkspace(kvRaw, env, runtimeConfig);
        if (legacyDoc && Array.isArray(legacyDoc.projects) && legacyDoc.projects.length > 0) {
          const sanitizedLegacy = sanitizeWorkspacePayload(legacyDoc);
          const migratedDoc = {
            ...sanitizedLegacy,
            version: 1,
            revision: Number(legacyDoc.revision) || 1,
            updatedAt: legacyDoc.updatedAt || new Date().toISOString()
          };
          const writeSession = loadOpts?.forcePrimary ? { session, queryDb } : openD1Session(db, 'first-primary');
          await writeD1Workspace(db, env, runtimeConfig, migratedDoc, {
            migratedFromKv: true,
            queryDb: writeSession.queryDb
          });
          return {
            supported: true,
            storage: 'cloudflare-d1',
            exists: true,
            encrypted: true,
            unchanged: false,
            migratedFromKv: true,
            d1Bookmark: readSessionBookmark(writeSession.session || session),
            workspace: migratedDoc
          };
        }
      } catch {
        // KV 回退读取异常时保持 D1 空库状态
      }
    }
    return {
      supported: true,
      storage: 'cloudflare-d1',
      exists: false,
      encrypted: false,
      unchanged: false,
      d1Bookmark: readSessionBookmark(session),
      workspace: null
    };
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

    let decoded = null;
    try {
      const encObj = JSON.parse(row.encrypted_payload || '{}');
      decoded = await decryptJsonPayload(encObj, env, runtimeConfig);
    } catch {
      decoded = null;
    }

    if (decoded && typeof decoded === 'object') {
      if (decoded.projectData === null) {
        projectData[row.id] = null;
      } else {
        const pd = decoded.projectData || {};
        projectData[row.id] = {
          cards: normalizeCardsMap(pd.cards),
          dictionary: normalizeDictionary(pd.dictionary)
        };
      }
      const ov = normalizeAppearanceEntry(decoded.appearanceOverride);
      if (ov) overrides[row.id] = ov;
    } else {
      projectData[row.id] = { cards: normalizeCardsMap(), dictionary: normalizeDictionary() };
    }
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
    unchanged: false,
    d1Bookmark: readSessionBookmark(session),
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
 * 读取已持久化的工作区快照（支持 D1 分表持久化 + KV 自动无损迁移 + AES-256-GCM 密文解密）
 */
export async function loadWorkspace(env = {}, options = {}, runtimeConfig = null, loadOpts = {}) {
  const store = resolveWorkspaceStore(env, options);
  if (!store) {
    return { supported: false, storage: 'none', exists: false, encrypted: false, unchanged: false, workspace: null };
  }
  try {
    if (store.kind === 'cloudflare-d1') {
      return await loadD1Workspace(store.db, env, runtimeConfig, loadOpts);
    }

    const raw = await store.get();
    if (!raw || typeof raw !== 'object') {
      return { supported: true, storage: store.kind, exists: false, encrypted: false, unchanged: false, workspace: null };
    }

    const knownRevision = Number(loadOpts?.knownRevision) || 0;
    if (knownRevision > 0 && Number(raw.revision) === knownRevision) {
      return {
        supported: true,
        storage: store.kind,
        exists: true,
        encrypted: raw.__enc === 'aes-256-gcm-v1',
        unchanged: true,
        revision: Number(raw.revision),
        updatedAt: raw.updatedAt || null,
        workspace: null
      };
    }

    if (raw.__enc === 'aes-256-gcm-v1') {
      const decrypted = await decryptJsonPayload(raw, env, runtimeConfig);
      if (!decrypted || !Array.isArray(decrypted.projects)) {
        return { supported: true, storage: store.kind, exists: false, encrypted: true, unchanged: false, workspace: null };
      }
      return {
        supported: true,
        storage: store.kind,
        exists: true,
        encrypted: true,
        unchanged: false,
        workspace: {
          ...decrypted,
          revision: Number(raw.revision) || Number(decrypted.revision) || 0,
          updatedAt: raw.updatedAt || decrypted.updatedAt || null
        }
      };
    }

    if (!Array.isArray(raw.projects)) {
      return { supported: true, storage: store.kind, exists: false, encrypted: false, unchanged: false, workspace: null };
    }
    return { supported: true, storage: store.kind, exists: true, encrypted: false, unchanged: false, workspace: raw };
  } catch {
    return { supported: true, storage: store.kind, exists: false, encrypted: false, unchanged: false, workspace: null };
  }
}

/**
 * 带修订号乐观锁校验的工作区保存（Cloudflare D1 / KV 模式下自动使用 AES-256-GCM 落盘加密）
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
  const d1SessionInfo = store.kind === 'cloudflare-d1' ? openD1Session(store.db, 'first-primary') : null;
  const current = await loadWorkspace(
    env,
    options,
    runtimeConfig,
    d1SessionInfo ? { forcePrimary: true, d1Session: d1SessionInfo.session } : {}
  );
  const currentRevision = current.exists ? Number(current.workspace?.revision) || 0 : 0;

  if (!force && expectedRevision !== null && expectedRevision !== undefined && Number(expectedRevision) !== currentRevision) {
    return {
      ok: false,
      conflict: true,
      currentRevision,
      d1Bookmark: d1SessionInfo ? readSessionBookmark(d1SessionInfo.session) : null,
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

  if (store.kind === 'cloudflare-d1') {
    const { removedIds } = await writeD1Workspace(store.db, env, runtimeConfig, nextDoc, {
      previousWorkspace: current.exists ? current.workspace : null,
      queryDb: d1SessionInfo?.queryDb
    });
    for (const rid of removedIds) {
      await cleanupProjectMedia(env, options, rid);
    }
    return {
      ok: true,
      conflict: false,
      storage: store.kind,
      encrypted: true,
      d1Bookmark: d1SessionInfo ? readSessionBookmark(d1SessionInfo.session) : null,
      workspace: nextDoc
    };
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
