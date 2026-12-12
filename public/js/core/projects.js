/**
 * 多项目（多本书）注册表与独立本地存储管理（零外部依赖，可在浏览器与 Node 单测中运行）
 */

import { GLOBAL_APPEARANCE_KEY, LEGACY_THEME_KEY, projectAppearanceKey } from './appearance.js';
import { createEmptyOutline, hasOutlineContent, normalizeOutline } from './outline.js';
import { CARD_TYPES, createEmptySnapshot } from './schema.js';
import { cloneCardsMap, cloneValue } from './store.js';

export const DEFAULT_PROJECT_ID = 'proj_default';
export const PROJECTS_INDEX_KEY = 'ha_workshop_projects_v1';
export const ACTIVE_PROJECT_KEY = 'ha_workshop_active_project_v1';
export const CLOUD_SYNC_META_KEY = 'ha_workshop_cloud_meta_v1';

const PROJ_CARDS_PREFIX = 'ha_workshop_proj_cards_';
const PROJ_DICT_PREFIX = 'ha_workshop_proj_dict_';
const PROJ_OUTLINE_PREFIX = 'ha_workshop_proj_outline_';
const PROJ_APPEARANCE_PREFIX = 'ha_workshop_proj_appearance_';

const LEGACY_DRAFT_KEY = 'ha_workshop_real_draft_v2';
const LEGACY_DICT_KEY = 'ha_workshop_real_dict_v2';
const LEGACY_TITLE_KEY = 'ha_workshop_custom_title_v1';

export function projectCardsKey(id) {
  return `${PROJ_CARDS_PREFIX}${id}`;
}

export function projectDictKey(id) {
  return `${PROJ_DICT_PREFIX}${id}`;
}

export function projectOutlineKey(id) {
  return `${PROJ_OUTLINE_PREFIX}${id}`;
}

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function safeGet(storage, key) {
  const s = resolveStorage(storage);
  if (!s) return null;
  try {
    return s.getItem(key);
  } catch {
    return null;
  }
}

function isQuotaError(err) {
  const name = String(err?.name || '');
  const code = Number(err?.code);
  const msg = String(err?.message || '');
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014 ||
    /quota|exceeded|storage/i.test(msg)
  );
}

function safeSet(storage, key, val) {
  const s = resolveStorage(storage);
  if (!s) return { ok: true, skipped: true };
  try {
    s.setItem(key, val);
    return { ok: true, quotaExceeded: false };
  } catch (err) {
    return {
      ok: false,
      quotaExceeded: isQuotaError(err),
      error: err?.message || '浏览器本地存储写入失败（空间可能已满）'
    };
  }
}

function safeRemove(storage, key) {
  const s = resolveStorage(storage);
  if (!s) return;
  try {
    s.removeItem(key);
  } catch {
    // ignore
  }
}

function parseJsonSafe(raw) {
  if (!raw || typeof raw !== 'string') return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function stripBookTitleMarks(title) {
  return String(title ?? '')
    .trim()
    .replace(/^[《\s]+|[》\s]+$/g, '')
    .trim();
}

export function formatBookTitle(title) {
  const core = stripBookTitleMarks(title);
  return core ? `《${core}》` : '';
}

export function deriveSealChar(title, customSeal = '') {
  const cs = String(customSeal || '').trim();
  if (cs) return cs.charAt(0);
  const cleaned = String(title || '').replace(/[《》「」【】\s]/g, '');
  return cleaned ? cleaned.charAt(0) : '坊';
}

function normalizeDictionary(dict = {}) {
  const d = dict && typeof dict === 'object' ? dict : {};
  const strArr = (v) => (Array.isArray(v) ? v.map((item) => String(item).trim()).filter(Boolean) : []);
  return {
    realms: strArr(d.realms),
    volumes: strArr(d.volumes),
    worldTracks: strArr(d.worldTracks),
    tabooWords: strArr(d.tabooWords)
  };
}

export function loadProjects(storage) {
  const parsed = parseJsonSafe(safeGet(storage, PROJECTS_INDEX_KEY));
  return Array.isArray(parsed)
    ? parsed
        .filter((p) => p && typeof p === 'object' && p.id)
        .map((p) => ({
          ...p,
          title: formatBookTitle(p.title) || '《未命名新作》',
          coverMediaId: String(p.coverMediaId || '').trim()
        }))
    : [];
}

export function saveProjects(projects, storage) {
  return safeSet(storage, PROJECTS_INDEX_KEY, JSON.stringify(projects));
}

export function initProjectRegistry(baseSnapshot = null, storage) {
  const existing = loadProjects(storage);
  const now = new Date().toISOString();

  if (existing.length > 0) {
    const hasDefault = existing.some((p) => p.id === DEFAULT_PROJECT_ID);
    if (hasDefault) return existing;
    const baseTitle = baseSnapshot?.projectName
      ? String(baseSnapshot.projectName).replace(/卡片工坊$/, '').trim()
      : '';
    const primary = {
      id: DEFAULT_PROJECT_ID,
      title: formatBookTitle(baseTitle) || '《未命名新作》',
      seal: '',
      subtitle: '主项目',
      source: 'primary',
      createdAt: now,
      updatedAt: now
    };
    const next = [primary, ...existing];
    saveProjects(next, storage);
    return next;
  }

  const legacyTitle = String(safeGet(storage, LEGACY_TITLE_KEY) || '').trim();
  const baseTitle = baseSnapshot?.projectName
    ? String(baseSnapshot.projectName).replace(/卡片工坊$/, '').trim()
    : '';
  const defaultTitle = formatBookTitle(legacyTitle || baseTitle) || '《未命名新作》';

  const defaultProject = {
    id: DEFAULT_PROJECT_ID,
    title: defaultTitle,
    seal: '',
    subtitle: '主项目',
    source: 'primary',
    createdAt: now,
    updatedAt: now
  };

  // 自动迁移旧版单书草稿到默认主项目独立命名空间
  const legacyCards = parseJsonSafe(safeGet(storage, LEGACY_DRAFT_KEY));
  if (legacyCards && typeof legacyCards === 'object' && !Array.isArray(legacyCards)) {
    safeSet(storage, projectCardsKey(DEFAULT_PROJECT_ID), JSON.stringify(cloneCardsMap(legacyCards)));
  }

  const legacyDict = parseJsonSafe(safeGet(storage, LEGACY_DICT_KEY));
  if (legacyDict && typeof legacyDict === 'object' && !Array.isArray(legacyDict)) {
    safeSet(storage, projectDictKey(DEFAULT_PROJECT_ID), JSON.stringify(normalizeDictionary(legacyDict)));
  }

  const projects = [defaultProject];
  saveProjects(projects, storage);
  return projects;
}

export function getActiveProjectId(projects, preferredId = null, storage) {
  const list = Array.isArray(projects) ? projects : [];
  if (preferredId && list.some((p) => p.id === preferredId)) {
    setActiveProjectId(preferredId, storage);
    return preferredId;
  }
  const saved = safeGet(storage, ACTIVE_PROJECT_KEY);
  if (saved && list.some((p) => p.id === saved)) {
    return saved;
  }
  const fallback = list[0]?.id || DEFAULT_PROJECT_ID;
  setActiveProjectId(fallback, storage);
  return fallback;
}

export function setActiveProjectId(id, storage) {
  if (id) safeSet(storage, ACTIVE_PROJECT_KEY, String(id));
}

export function loadProjectData(project, fallbackSnapshot = null, storage) {
  const proj = project || { id: DEFAULT_PROJECT_ID, title: '《未命名新作》', source: 'primary' };
  const rawCards = parseJsonSafe(safeGet(storage, projectCardsKey(proj.id)));
  const rawDict = parseJsonSafe(safeGet(storage, projectDictKey(proj.id)));
  const rawOutline = parseJsonSafe(safeGet(storage, projectOutlineKey(proj.id)));

  const hasCardsOverlay = Boolean(rawCards && typeof rawCards === 'object' && !Array.isArray(rawCards));
  const hasDictOverlay = Boolean(rawDict && typeof rawDict === 'object' && !Array.isArray(rawDict));
  const hasOutlineOverlay = Boolean(rawOutline && typeof rawOutline === 'object' && Array.isArray(rawOutline.parts));

  let cards;
  if (hasCardsOverlay) {
    cards = cloneCardsMap(rawCards);
  } else if (proj.source === 'primary' && fallbackSnapshot?.cards) {
    cards = cloneCardsMap(fallbackSnapshot.cards);
  } else {
    cards = createEmptySnapshot(proj.title).cards;
  }

  let dictionary;
  if (hasDictOverlay) {
    dictionary = normalizeDictionary(rawDict);
  } else if (proj.source === 'primary' && fallbackSnapshot?.dictionary) {
    dictionary = normalizeDictionary(fallbackSnapshot.dictionary);
  } else {
    dictionary = normalizeDictionary();
  }

  let outline;
  if (hasOutlineOverlay) {
    outline = normalizeOutline(rawOutline);
  } else if (proj.source === 'primary' && fallbackSnapshot?.outline) {
    outline = normalizeOutline(fallbackSnapshot.outline);
  } else {
    outline = createEmptyOutline();
  }

  return {
    cards,
    dictionary,
    outline,
    hasLocalOverlay: hasCardsOverlay || hasDictOverlay || hasOutlineOverlay
  };
}

export function saveProjectData(projectId, cards, dictionary, storageOrOutline, outlineOrStorage) {
  if (!projectId) return { ok: false, quotaExceeded: false, error: '缺少项目 ID' };
  const looksLikeOutline = (val) =>
    Boolean(val && typeof val === 'object' && !Array.isArray(val) && Array.isArray(val.parts));

  let storage;
  let outline;
  if (looksLikeOutline(storageOrOutline)) {
    outline = storageOrOutline;
    storage = outlineOrStorage;
  } else {
    storage = storageOrOutline;
    outline = looksLikeOutline(outlineOrStorage) ? outlineOrStorage : undefined;
  }

  const results = [
    safeSet(storage, projectCardsKey(projectId), JSON.stringify(cloneCardsMap(cards || {}))),
    safeSet(storage, projectDictKey(projectId), JSON.stringify(normalizeDictionary(dictionary || {})))
  ];
  if (outline !== undefined) {
    results.push(safeSet(storage, projectOutlineKey(projectId), JSON.stringify(normalizeOutline(outline))));
  }

  const projects = loadProjects(storage);
  const idx = projects.findIndex((p) => p.id === projectId);
  if (idx !== -1) {
    projects[idx] = { ...projects[idx], updatedAt: new Date().toISOString() };
    results.push(saveProjects(projects, storage));
  }

  const failed = results.find((r) => r && r.ok === false);
  if (failed) {
    return {
      ok: false,
      quotaExceeded: results.some((r) => r && r.quotaExceeded),
      error: failed.error || '浏览器本地存储已满，草稿未能落盘'
    };
  }
  return { ok: true, quotaExceeded: false };
}

export function clearProjectOverlay(projectId, storage) {
  if (!projectId) return;
  safeRemove(storage, projectCardsKey(projectId));
  safeRemove(storage, projectDictKey(projectId));
  safeRemove(storage, projectOutlineKey(projectId));
  safeRemove(storage, projectAppearanceKey(projectId));
}

export function createProject({ title, seal = '', subtitle = '', coverMediaId = '' }, storage) {
  const formattedTitle = formatBookTitle(title);
  if (!formattedTitle) {
    throw new Error('请输入书名或项目名称');
  }

  const now = new Date().toISOString();
  const id = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    id,
    title: formattedTitle,
    seal: String(seal || '').trim().slice(0, 2),
    subtitle: String(subtitle || '').trim() || '独立本地书目',
    coverMediaId: String(coverMediaId || '').trim(),
    source: 'local',
    createdAt: now,
    updatedAt: now
  };

  const empty = createEmptySnapshot(formattedTitle);
  safeSet(storage, projectCardsKey(id), JSON.stringify(cloneCardsMap(empty.cards)));
  safeSet(storage, projectDictKey(id), JSON.stringify(normalizeDictionary(empty.dictionary)));
  safeSet(storage, projectOutlineKey(id), JSON.stringify(createEmptyOutline()));

  const projects = loadProjects(storage);
  projects.push(entry);
  saveProjects(projects, storage);
  return entry;
}

export function updateProjectMeta(projectId, { title, seal, subtitle, coverMediaId }, storage) {
  const projects = loadProjects(storage);
  const idx = projects.findIndex((p) => p.id === projectId);
  if (idx === -1) {
    throw new Error('未找到对应项目');
  }

  const current = projects[idx];
  const nextTitle = title !== undefined ? formatBookTitle(title) : formatBookTitle(current.title);
  if (!nextTitle) {
    throw new Error('书名或项目名称不能为空');
  }

  const updated = {
    ...current,
    title: nextTitle,
    seal: seal !== undefined ? String(seal).trim().slice(0, 2) : current.seal,
    subtitle: subtitle !== undefined ? String(subtitle).trim() : current.subtitle,
    coverMediaId: coverMediaId !== undefined ? String(coverMediaId || '').trim() : current.coverMediaId || '',
    updatedAt: new Date().toISOString()
  };

  projects[idx] = updated;
  saveProjects(projects, storage);
  return updated;
}

export function deleteProject(projectId, storage) {
  if (projectId === DEFAULT_PROJECT_ID) {
    throw new Error('主项目不可删除');
  }
  const projects = loadProjects(storage);
  if (projects.length <= 1) {
    throw new Error('至少需要保留一个项目');
  }
  const next = projects.filter((p) => p.id !== projectId);
  if (next.length === projects.length) {
    throw new Error('未找到对应项目');
  }
  saveProjects(next, storage);
  clearProjectOverlay(projectId, storage);
  return next;
}

export function getProjectStats(project, fallbackSnapshot = null, storage) {
  const { cards } = loadProjectData(project, fallbackSnapshot, storage);
  const totalCards = CARD_TYPES.reduce((sum, t) => sum + (cards[t.key]?.length || 0), 0);
  const charCount = cards.char?.length || 0;
  const facCount = cards.fac?.length || 0;
  const beatCount = cards.beat?.length || 0;
  const openClueCount = (cards.clue || []).filter(
    (c) => c.status !== '已确认闭合' && c.status !== '已废弃归档'
  ).length;
  return { totalCards, charCount, facCount, beatCount, openClueCount };
}

export function collectProjectMediaRefs(project, cards = {}) {
  const refs = [];
  const seen = new Set();
  const pushRef = (mediaId, role, cardId = '', caption = '') => {
    const id = String(mediaId || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    refs.push({
      mediaId: id,
      role: String(role || 'gallery'),
      cardId: String(cardId || ''),
      caption: String(caption || '')
    });
  };

  pushRef(project?.coverMediaId, 'book-cover', '', project?.title || '');
  for (const t of CARD_TYPES) {
    for (const card of Array.isArray(cards?.[t.key]) ? cards[t.key] : []) {
      if (!card || typeof card !== 'object') continue;
      pushRef(card.coverMediaId, 'card-cover', card.id, card.title || '');
      if (Array.isArray(card.gallery)) {
        for (const item of card.gallery) {
          pushRef(item?.id, 'gallery', card.id, item?.caption || card.title || '');
        }
      }
    }
  }
  return refs;
}

export function rewriteProjectMediaIds(project = {}, cards = {}, idMap = null) {
  const lookup = (oldId) => {
    const clean = String(oldId || '').trim();
    if (!clean || !idMap) return clean;
    if (idMap instanceof Map) return idMap.get(clean) || clean;
    if (typeof idMap === 'object') return idMap[clean] || clean;
    return clean;
  };

  const nextProject = {
    ...(project && typeof project === 'object' ? project : {}),
    coverMediaId: lookup(project?.coverMediaId)
  };

  const nextCards = cloneCardsMap(cards || {});
  for (const t of CARD_TYPES) {
    for (const card of nextCards[t.key] || []) {
      if (!card || typeof card !== 'object') continue;
      if (card.coverMediaId) {
        card.coverMediaId = lookup(card.coverMediaId);
      }
      if (Array.isArray(card.gallery)) {
        card.gallery = card.gallery.map((item) =>
          item && typeof item === 'object' && item.id
            ? { ...item, id: lookup(item.id) }
            : item
        );
      }
    }
  }
  return { project: nextProject, cards: nextCards };
}

export function buildProjectExportBundle(project, cards, dictionary, outline = null, mediaAssets = null) {
  const embeddedMedia = Array.isArray(mediaAssets) ? mediaAssets.filter((m) => m && m.id && m.dataBase64) : [];
  return {
    format: 'ha-card-workshop-project',
    version: embeddedMedia.length > 0 ? 3 : 2,
    exportedAt: new Date().toISOString(),
    project: {
      title: project?.title || '未命名项目',
      seal: project?.seal || '',
      subtitle: project?.subtitle || '',
      coverMediaId: project?.coverMediaId || ''
    },
    dictionary: normalizeDictionary(dictionary),
    outline: normalizeOutline(outline),
    cards: cloneCardsMap(cards || {}),
    ...(embeddedMedia.length > 0 ? { media: embeddedMedia } : {})
  };
}

export function parseProjectExportBundle(rawJson) {
  let bundle = rawJson;
  if (typeof rawJson === 'string') {
    try {
      bundle = JSON.parse(rawJson);
    } catch {
      throw new Error('导入文件不是有效的 JSON 格式');
    }
  }

  if (
    !bundle ||
    typeof bundle !== 'object' ||
    !bundle.cards ||
    typeof bundle.cards !== 'object' ||
    Array.isArray(bundle.cards)
  ) {
    throw new Error('导入文件缺少有效的卡片数据（cards）');
  }

  const hasKnownArray = CARD_TYPES.some((t) => Array.isArray(bundle.cards[t.key]));
  if (!hasKnownArray) {
    throw new Error('导入文件缺少可识别的卡片数组结构');
  }

  const rawMeta = bundle.project && typeof bundle.project === 'object' ? bundle.project : {};
  const rawTitle = String(rawMeta.title || bundle.projectName || '《导入书目》')
    .replace(/卡片工坊$/, '')
    .trim();
  const title = rawTitle || '《导入书目》';
  const seal = String(rawMeta.seal || '').trim().slice(0, 2);
  const subtitle = String(rawMeta.subtitle || '导入的独立书目').trim();
  const coverMediaId = String(rawMeta.coverMediaId || '').trim();
  const cards = cloneCardsMap(bundle.cards);
  const dictionary = normalizeDictionary(bundle.dictionary || {});
  const outline = normalizeOutline(bundle.outline || null);
  const mediaAssets = Array.isArray(bundle.media)
    ? bundle.media.filter((m) => m && typeof m === 'object' && m.id && m.dataBase64)
    : [];

  return {
    bundle,
    meta: { title, seal, subtitle, coverMediaId },
    cards,
    dictionary,
    outline,
    mediaAssets,
    mediaRefs: collectProjectMediaRefs({ title, coverMediaId }, cards)
  };
}

export function importProjectFromBundle(rawJson, storage, { mediaIdMap = null } = {}) {
  const parsed = parseProjectExportBundle(rawJson);
  const rewritten = mediaIdMap
    ? rewriteProjectMediaIds(parsed.meta, parsed.cards, mediaIdMap)
    : { project: parsed.meta, cards: parsed.cards };

  const totalCards = CARD_TYPES.reduce((sum, t) => sum + (rewritten.cards[t.key]?.length || 0), 0);
  const project = createProject(
    {
      title: rewritten.project.title,
      seal: rewritten.project.seal,
      subtitle: rewritten.project.subtitle,
      coverMediaId: rewritten.project.coverMediaId
    },
    storage
  );
  const saveRes = saveProjectData(project.id, cloneValue(rewritten.cards), parsed.dictionary, storage, parsed.outline);
  if (saveRes && saveRes.ok === false) {
    throw new Error(saveRes.error || '导入保存失败：本地存储空间不足');
  }

  return { project, totalCards };
}

export function loadCloudSyncMeta(storage) {
  const parsed = parseJsonSafe(safeGet(storage, CLOUD_SYNC_META_KEY));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { revision: 0, updatedAt: null, dirty: false };
  }
  return {
    revision: Number(parsed.revision) || 0,
    updatedAt: parsed.updatedAt ? String(parsed.updatedAt) : null,
    dirty: Boolean(parsed.dirty)
  };
}

export function saveCloudSyncMeta(meta, storage) {
  const next = {
    revision: Number(meta?.revision) || 0,
    updatedAt: meta?.updatedAt ? String(meta.updatedAt) : null,
    dirty: Boolean(meta?.dirty)
  };
  safeSet(storage, CLOUD_SYNC_META_KEY, JSON.stringify(next));
  return next;
}

export function markLocalWorkspaceDirty(dirty = true, storage) {
  const current = loadCloudSyncMeta(storage);
  return saveCloudSyncMeta({ ...current, dirty: Boolean(dirty) }, storage);
}

/**
 * 打包本地多项目索引、各书目卡片与词典及外观偏好，用于全量同步至云端
 */
export function exportFullWorkspace(
  storage,
  {
    activeProjectId = null,
    baseSnapshot = null,
    liveNotionMode = false,
    memoryProjects = null,
    memoryProjectData = null
  } = {}
) {
  let projects =
    Array.isArray(memoryProjects) && memoryProjects.length > 0
      ? cloneValue(memoryProjects)
          .filter((p) => p && typeof p === 'object' && p.id)
          .map((p) => ({
            ...p,
            title: formatBookTitle(p.title) || '《未命名新作》',
            coverMediaId: String(p.coverMediaId || '').trim()
          }))
      : loadProjects(storage);
  if (projects.length === 0) {
    projects = initProjectRegistry(baseSnapshot, storage);
  }
  const resolvedActiveId =
    activeProjectId && projects.some((p) => p.id === activeProjectId)
      ? activeProjectId
      : getActiveProjectId(projects, activeProjectId, storage);

  const projectData = {};
  const overrides = {};

  for (const proj of projects) {
    const memEntry = memoryProjectData && typeof memoryProjectData === 'object' ? memoryProjectData[proj.id] : undefined;
    if (memEntry && typeof memEntry === 'object' && memEntry.cards) {
      projectData[proj.id] = {
        cards: cloneCardsMap(memEntry.cards),
        dictionary: normalizeDictionary(memEntry.dictionary || {}),
        outline: normalizeOutline(memEntry.outline || null)
      };
    } else {
      const rawCards = parseJsonSafe(safeGet(storage, projectCardsKey(proj.id)));
      const rawDict = parseJsonSafe(safeGet(storage, projectDictKey(proj.id)));
      const rawOutline = parseJsonSafe(safeGet(storage, projectOutlineKey(proj.id)));
      const hasOverlay = Boolean(
        (rawCards && typeof rawCards === 'object' && !Array.isArray(rawCards)) ||
          (rawDict && typeof rawDict === 'object' && !Array.isArray(rawDict)) ||
          (rawOutline && typeof rawOutline === 'object' && Array.isArray(rawOutline.parts))
      );

      if (liveNotionMode && proj.source === 'primary' && !hasOverlay) {
        projectData[proj.id] = null;
      } else {
        const fallback = proj.source === 'primary' ? baseSnapshot : null;
        const loaded = loadProjectData(proj, fallback, storage);
        projectData[proj.id] = {
          cards: loaded.cards,
          dictionary: loaded.dictionary,
          outline: loaded.outline
        };
      }
    }

    const rawOverride = parseJsonSafe(safeGet(storage, projectAppearanceKey(proj.id)));
    if (rawOverride && typeof rawOverride === 'object' && !Array.isArray(rawOverride)) {
      overrides[proj.id] = rawOverride;
    }
  }

  const rawGlobal = parseJsonSafe(safeGet(storage, GLOBAL_APPEARANCE_KEY));
  const globalAppearance =
    rawGlobal && typeof rawGlobal === 'object' && !Array.isArray(rawGlobal) ? rawGlobal : null;

  return {
    version: 1,
    activeProjectId: resolvedActiveId,
    projects: cloneValue(projects),
    projectData,
    appearance: {
      global: globalAppearance,
      overrides
    }
  };
}

/**
 * 判断浏览器本地是否已存在用户主动创建/编辑过的实质内容（用于首次迁移上云判定）
 */
export function hasMeaningfulLocalWorkspace(storage) {
  if (safeGet(storage, LEGACY_DRAFT_KEY) || safeGet(storage, LEGACY_DICT_KEY) || safeGet(storage, LEGACY_TITLE_KEY)) {
    return true;
  }
  if (safeGet(storage, GLOBAL_APPEARANCE_KEY) || safeGet(storage, LEGACY_THEME_KEY)) {
    return true;
  }

  const projects = loadProjects(storage);
  if (projects.length > 1) return true;

  for (const proj of projects) {
    if (proj.id === DEFAULT_PROJECT_ID && proj.title && proj.title !== '《未命名新作》') {
      return true;
    }
    if (safeGet(storage, projectAppearanceKey(proj.id))) {
      return true;
    }
    const loaded = loadProjectData(proj, null, storage);
    const cardCount = CARD_TYPES.reduce((sum, t) => sum + (loaded.cards[t.key]?.length || 0), 0);
    if (cardCount > 0) return true;

    const dict = loaded.dictionary || {};
    if (
      (dict.realms?.length || 0) > 0 ||
      (dict.volumes?.length || 0) > 0 ||
      (dict.worldTracks?.length || 0) > 0 ||
      (dict.tabooWords?.length || 0) > 0 ||
      hasOutlineContent(loaded.outline)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * 用云端返回的工作区文档全量水合浏览器本地存储，并清理已删除书目的残留键
 */
export function hydrateFullWorkspace(workspaceDoc, storage) {
  if (!workspaceDoc || typeof workspaceDoc !== 'object' || !Array.isArray(workspaceDoc.projects)) {
    throw new Error('云端工作区文档格式无效');
  }

  const projects = cloneValue(workspaceDoc.projects)
    .filter((p) => p && typeof p === 'object' && p.id)
    .map((p) => ({
      ...p,
      title: formatBookTitle(p.title) || '《未命名新作》',
      coverMediaId: String(p.coverMediaId || '').trim()
    }));
  const incomingIds = new Set(projects.map((p) => p.id));

  for (const oldProj of loadProjects(storage)) {
    if (!incomingIds.has(oldProj.id)) {
      clearProjectOverlay(oldProj.id, storage);
    }
  }

  const s = resolveStorage(storage);
  if (s && typeof s.length === 'number' && typeof s.key === 'function') {
    const staleKeys = [];
    for (let i = 0; i < s.length; i += 1) {
      const k = s.key(i);
      if (!k) continue;
      for (const prefix of [PROJ_CARDS_PREFIX, PROJ_DICT_PREFIX, PROJ_OUTLINE_PREFIX, PROJ_APPEARANCE_PREFIX]) {
        if (k.startsWith(prefix)) {
          const projId = k.slice(prefix.length);
          if (!incomingIds.has(projId)) staleKeys.push(k);
        }
      }
    }
    for (const k of staleKeys) {
      safeRemove(storage, k);
    }
  }

  saveProjects(projects, storage);
  getActiveProjectId(projects, workspaceDoc.activeProjectId || null, storage);

  const pdataMap =
    workspaceDoc.projectData && typeof workspaceDoc.projectData === 'object' ? workspaceDoc.projectData : {};
  for (const proj of projects) {
    const entry = pdataMap[proj.id];
    if (entry === null) {
      safeRemove(storage, projectCardsKey(proj.id));
      safeRemove(storage, projectDictKey(proj.id));
      safeRemove(storage, projectOutlineKey(proj.id));
    } else if (entry && typeof entry === 'object') {
      safeSet(storage, projectCardsKey(proj.id), JSON.stringify(cloneCardsMap(entry.cards || {})));
      safeSet(storage, projectDictKey(proj.id), JSON.stringify(normalizeDictionary(entry.dictionary || {})));
      safeSet(storage, projectOutlineKey(proj.id), JSON.stringify(normalizeOutline(entry.outline || null)));
    }
  }

  const appearance =
    workspaceDoc.appearance && typeof workspaceDoc.appearance === 'object' ? workspaceDoc.appearance : {};
  if (appearance.global && typeof appearance.global === 'object' && !Array.isArray(appearance.global)) {
    safeSet(storage, GLOBAL_APPEARANCE_KEY, JSON.stringify(appearance.global));
  } else {
    safeRemove(storage, GLOBAL_APPEARANCE_KEY);
    safeRemove(storage, LEGACY_THEME_KEY);
  }

  const overrides =
    appearance.overrides && typeof appearance.overrides === 'object' ? appearance.overrides : {};
  for (const proj of projects) {
    const ov = overrides[proj.id];
    if (ov && typeof ov === 'object' && !Array.isArray(ov)) {
      safeSet(storage, projectAppearanceKey(proj.id), JSON.stringify(ov));
    } else {
      safeRemove(storage, projectAppearanceKey(proj.id));
    }
  }

  return saveCloudSyncMeta(
    {
      revision: Number(workspaceDoc.revision) || 0,
      updatedAt: workspaceDoc.updatedAt || null,
      dirty: false
    },
    storage
  );
}

/**
 * 退出登录时清理所有卡片工坊本地缓存键（保留其它无关网站/插件数据）
 */
export function clearAllWorkshopLocalStorage(storage) {
  const s = resolveStorage(storage);
  if (!s) return;

  for (const proj of loadProjects(s)) {
    clearProjectOverlay(proj.id, s);
  }
  for (const key of [
    PROJECTS_INDEX_KEY,
    ACTIVE_PROJECT_KEY,
    CLOUD_SYNC_META_KEY,
    LEGACY_DRAFT_KEY,
    LEGACY_DICT_KEY,
    LEGACY_TITLE_KEY,
    GLOBAL_APPEARANCE_KEY,
    LEGACY_THEME_KEY
  ]) {
    safeRemove(s, key);
  }

  if (typeof s.length === 'number' && typeof s.key === 'function') {
    const keysToRemove = [];
    for (let i = 0; i < s.length; i += 1) {
      const k = s.key(i);
      if (k && k.startsWith('ha_workshop_')) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      safeRemove(s, k);
    }
  }
}
