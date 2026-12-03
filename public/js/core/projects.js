/**
 * 多项目（多本书）注册表与独立本地存储管理（零外部依赖，可在浏览器与 Node 单测中运行）
 */

import { CARD_TYPES, createEmptySnapshot } from './schema.js';
import { cloneCardsMap, cloneValue } from './store.js';

export const DEFAULT_PROJECT_ID = 'proj_default';
export const PROJECTS_INDEX_KEY = 'ha_workshop_projects_v1';
export const ACTIVE_PROJECT_KEY = 'ha_workshop_active_project_v1';

const LEGACY_DRAFT_KEY = 'ha_workshop_real_draft_v2';
const LEGACY_DICT_KEY = 'ha_workshop_real_dict_v2';
const LEGACY_TITLE_KEY = 'ha_workshop_custom_title_v1';

export function projectCardsKey(id) {
  return `ha_workshop_proj_cards_${id}`;
}

export function projectDictKey(id) {
  return `ha_workshop_proj_dict_${id}`;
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

function safeSet(storage, key, val) {
  const s = resolveStorage(storage);
  if (!s) return;
  try {
    s.setItem(key, val);
  } catch {
    // 忽略配额或隐私模式异常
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
  return Array.isArray(parsed) ? parsed.filter((p) => p && typeof p === 'object' && p.id) : [];
}

export function saveProjects(projects, storage) {
  safeSet(storage, PROJECTS_INDEX_KEY, JSON.stringify(projects));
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
      title: baseTitle || '《未命名新作》',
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
  const defaultTitle = legacyTitle || baseTitle || '《未命名新作》';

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

  const hasCardsOverlay = Boolean(rawCards && typeof rawCards === 'object' && !Array.isArray(rawCards));
  const hasDictOverlay = Boolean(rawDict && typeof rawDict === 'object' && !Array.isArray(rawDict));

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

  return {
    cards,
    dictionary,
    hasLocalOverlay: hasCardsOverlay || hasDictOverlay
  };
}

export function saveProjectData(projectId, cards, dictionary, storage) {
  if (!projectId) return;
  safeSet(storage, projectCardsKey(projectId), JSON.stringify(cloneCardsMap(cards || {})));
  safeSet(storage, projectDictKey(projectId), JSON.stringify(normalizeDictionary(dictionary || {})));

  const projects = loadProjects(storage);
  const idx = projects.findIndex((p) => p.id === projectId);
  if (idx !== -1) {
    projects[idx] = { ...projects[idx], updatedAt: new Date().toISOString() };
    saveProjects(projects, storage);
  }
}

export function clearProjectOverlay(projectId, storage) {
  if (!projectId) return;
  safeRemove(storage, projectCardsKey(projectId));
  safeRemove(storage, projectDictKey(projectId));
  safeRemove(storage, `ha_workshop_proj_appearance_${projectId}`);
}

export function createProject({ title, seal = '', subtitle = '' }, storage) {
  const trimmedTitle = String(title || '').trim();
  if (!trimmedTitle) {
    throw new Error('请输入书名或项目名称');
  }

  const now = new Date().toISOString();
  const id = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const entry = {
    id,
    title: trimmedTitle,
    seal: String(seal || '').trim().slice(0, 2),
    subtitle: String(subtitle || '').trim() || '独立本地书目',
    source: 'local',
    createdAt: now,
    updatedAt: now
  };

  const empty = createEmptySnapshot(trimmedTitle);
  safeSet(storage, projectCardsKey(id), JSON.stringify(cloneCardsMap(empty.cards)));
  safeSet(storage, projectDictKey(id), JSON.stringify(normalizeDictionary(empty.dictionary)));

  const projects = loadProjects(storage);
  projects.push(entry);
  saveProjects(projects, storage);
  return entry;
}

export function updateProjectMeta(projectId, { title, seal, subtitle }, storage) {
  const projects = loadProjects(storage);
  const idx = projects.findIndex((p) => p.id === projectId);
  if (idx === -1) {
    throw new Error('未找到对应项目');
  }

  const current = projects[idx];
  const nextTitle = title !== undefined ? String(title).trim() : current.title;
  if (!nextTitle) {
    throw new Error('书名或项目名称不能为空');
  }

  const updated = {
    ...current,
    title: nextTitle,
    seal: seal !== undefined ? String(seal).trim().slice(0, 2) : current.seal,
    subtitle: subtitle !== undefined ? String(subtitle).trim() : current.subtitle,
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

export function buildProjectExportBundle(project, cards, dictionary) {
  return {
    format: 'ha-card-workshop-project',
    version: 2,
    exportedAt: new Date().toISOString(),
    project: {
      title: project?.title || '未命名项目',
      seal: project?.seal || '',
      subtitle: project?.subtitle || ''
    },
    dictionary: normalizeDictionary(dictionary),
    cards: cloneCardsMap(cards || {})
  };
}

export function importProjectFromBundle(rawJson, storage) {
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

  const cards = cloneCardsMap(bundle.cards);
  const dictionary = normalizeDictionary(bundle.dictionary || {});
  const totalCards = CARD_TYPES.reduce((sum, t) => sum + (cards[t.key]?.length || 0), 0);

  const project = createProject({ title, seal, subtitle }, storage);
  saveProjectData(project.id, cloneValue(cards), dictionary, storage);

  return { project, totalCards };
}
