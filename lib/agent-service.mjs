/**
 * Agent 语义级业务层（MCP 与 REST API 共用，严格项目级隔离与私有笔记权限控制，零外部依赖）
 */

import {
  CARD_TYPES,
  checkTabooWords,
  classifyMaturityStats,
  collectCardSearchableText,
  createEmptySnapshot,
  getCardType,
  getClueStatusTone,
  getMaturityMeta
} from './schema.mjs';
import {
  cloneCardsMap,
  cloneValue,
  findReverseReferences,
  generateLocalCardId,
  isDoubleAgent,
  searchAllCards
} from './store.mjs';
import { APP_VERSION } from './updater.mjs';
import { loadWorkspace, resolveWorkspaceStore, saveWorkspace } from './workspace-store.mjs';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PRIVATE_FIELD_KEYS = new Set(
  CARD_TYPES.flatMap((t) => t.fields.filter((f) => f.isPrivate).map((f) => f.key))
);

function createServiceError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function formatBookTitle(raw) {
  const core = String(raw ?? '')
    .trim()
    .replace(/^[《\s]+|[》\s]+$/g, '')
    .trim();
  return core ? `《${core}》` : '《未命名新作》';
}

function summarizeProjectCounts(cardsMap = {}) {
  const byType = {};
  let totalCards = 0;
  for (const typeDef of CARD_TYPES) {
    const count = Array.isArray(cardsMap[typeDef.key]) ? cardsMap[typeDef.key].length : 0;
    byType[typeDef.key] = count;
    totalCards += count;
  }
  const unresolvedClues = (cardsMap.clue || []).filter(
    (cl) => cl && cl.status !== '已确认闭合' && cl.status !== '已废弃归档'
  ).length;
  return { totalCards, byType, unresolvedClues };
}

function buildCardIndex(cardsMap = {}) {
  const index = new Map();
  for (const typeDef of CARD_TYPES) {
    for (const card of cardsMap[typeDef.key] || []) {
      if (card?.id) {
        index.set(card.id, { ...card, _typeKey: typeDef.key, _typeName: typeDef.name });
      }
    }
  }
  return index;
}

function sanitizeCard(card, typeKey, allowPrivate) {
  if (!card || typeof card !== 'object') return null;
  const copy = {};
  for (const [k, v] of Object.entries(card)) {
    if (FORBIDDEN_KEYS.has(k) || k === '_bodyLoaded' || k === '_typeKey' || k === '_typeName') continue;
    if (!allowPrivate && PRIVATE_FIELD_KEYS.has(k)) continue;
    copy[k] = cloneValue(v);
  }
  if (typeKey && !copy.typeKey) {
    copy._deck = typeKey;
  }
  delete copy._deck;
  return copy;
}

function sanitizeCardsForDiagnostics(cardsMap = {}, allowPrivate = false) {
  if (allowPrivate) return cardsMap;
  const out = {};
  for (const typeDef of CARD_TYPES) {
    out[typeDef.key] = (cardsMap[typeDef.key] || []).map((c) => sanitizeCard(c, typeDef.key, false));
  }
  return out;
}

function buildFallbackWorkspaceFromSnapshot(snapshot) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot : createEmptySnapshot();
  const now = snap.updatedAt || new Date().toISOString();
  const rawName = String(snap.projectName || '').replace(/卡片工坊$/, '').trim();
  const cards = cloneCardsMap(snap.cards || createEmptySnapshot().cards);
  const dictionary = {
    realms: [...(snap.dictionary?.realms || [])],
    volumes: [...(snap.dictionary?.volumes || [])],
    worldTracks: [...(snap.dictionary?.worldTracks || [])],
    tabooWords: [...(snap.dictionary?.tabooWords || [])]
  };
  return {
    version: 1,
    activeProjectId: 'proj_default',
    projects: [
      {
        id: 'proj_default',
        title: formatBookTitle(rawName),
        seal: '',
        subtitle: '主项目',
        coverMediaId: '',
        source: 'primary',
        createdAt: now,
        updatedAt: now
      }
    ],
    projectData: {
      proj_default: { cards, dictionary }
    },
    appearance: { global: null, overrides: {} },
    revision: 0,
    updatedAt: snap.updatedAt || null
  };
}

async function loadAuthorizedWorkspace({ env = {}, options = {}, runtimeConfig = null }) {
  const loaded = await loadWorkspace(env, options, runtimeConfig);
  if (loaded.exists && loaded.workspace) {
    return {
      workspace: loaded.workspace,
      storage: loaded.storage,
      hasPersistedWorkspace: true
    };
  }

  let snap = null;
  if (typeof options?.readLocalSnapshot === 'function') {
    try {
      snap = await options.readLocalSnapshot();
    } catch {
      snap = null;
    }
  }
  return {
    workspace: buildFallbackWorkspaceFromSnapshot(snap),
    storage: loaded.storage || 'snapshot',
    hasPersistedWorkspace: false
  };
}

/**
 * 严格校验当前令牌是否被授权访问目标项目，并返回规范化项目数据
 */
export function resolveAuthorizedProject(workspace, authCtx, requestedProjectId = '') {
  const projects = Array.isArray(workspace?.projects) ? workspace.projects : [];
  const reqId = String(requestedProjectId || '').trim();
  const boundId = String(authCtx?.projectId || '*').trim() || '*';

  let targetProj = null;
  if (boundId !== '*') {
    if (reqId && reqId !== boundId) {
      throw createServiceError('当前 Agent 令牌仅授权访问绑定项目，禁止跨项目读写', 403);
    }
    targetProj = projects.find((p) => p.id === boundId);
    if (!targetProj) {
      throw createServiceError('该令牌绑定的目标项目不存在或已被移除', 404);
    }
  } else {
    if (reqId) {
      targetProj = projects.find((p) => p.id === reqId);
      if (!targetProj) {
        throw createServiceError(`未找到项目：${reqId}`, 404);
      }
    } else {
      targetProj =
        projects.find((p) => p.id === workspace?.activeProjectId) || projects[0] || null;
      if (!targetProj) {
        throw createServiceError('当前工作区暂无可用项目', 404);
      }
    }
  }

  const pData = workspace?.projectData?.[targetProj.id] || {};
  const empty = createEmptySnapshot();
  const cards = cloneCardsMap(pData.cards || empty.cards);
  const dictionary = {
    realms: [...(pData.dictionary?.realms || [])],
    volumes: [...(pData.dictionary?.volumes || [])],
    worldTracks: [...(pData.dictionary?.worldTracks || [])],
    tabooWords: [...(pData.dictionary?.tabooWords || [])]
  };

  return {
    project: targetProj,
    cards,
    dictionary
  };
}

function buildCompactSummary(typeKey, card, allowPrivate) {
  const candidates =
    typeKey === 'char'
      ? [card.publicIdentity, card.desireAndFear, card.hiddenTruth]
      : typeKey === 'camp'
        ? [card.stanceGoal, card.conflictDirection]
        : typeKey === 'fac'
          ? [card.publicImage, card.coreResources]
          : typeKey === 'loc'
            ? [card.narrativeRole, card.entryThreshold]
            : typeKey === 'rule'
              ? [card.phenomenon, card.costAndLimit]
              : typeKey === 'beat'
                ? [card.goalConflictOutcome, card.hookAndExpectation]
                : [card.surfaceVsTruth];
  const raw = candidates.find((v) => typeof v === 'string' && v.trim()) || card.body || '';
  const clean = String(raw).replace(/\s+/g, ' ').trim();
  const summary = clean.length > 160 ? `${clean.slice(0, 159)}…` : clean;
  const statusLabel =
    typeKey === 'clue'
      ? String(card.status || '待拍板')
      : getMaturityMeta(card.maturity)?.label || String(card.maturity || '');

  const base = {
    id: card.id,
    typeKey,
    typeName: getCardType(typeKey)?.name || typeKey,
    code: card.code || '',
    title: card.title || '(未命名)',
    status: statusLabel,
    summary,
    updatedAt: card.updatedAt || null
  };

  if (typeKey === 'char') {
    base.role = card.role || '';
    base.alias = card.alias || '';
    base.hasPrivateNote = Boolean(allowPrivate && String(card.privateScale || '').trim());
  } else if (typeKey === 'beat') {
    base.order = card.order ?? null;
    base.volume = card.volume || '';
    base.worldTrack = card.worldTrack || '';
    base.inWorldTime = card.inWorldTime || '';
  } else if (typeKey === 'clue') {
    base.priority = card.priority || '';
    base.clueType = card.clueType || '';
  }

  return base;
}

function collectResolvedRelations(typeKey, card, cardIndex, allCards) {
  const typeDef = getCardType(typeKey);
  const direct = [];
  if (typeDef) {
    for (const f of typeDef.fields) {
      if (f.type !== 'relation') continue;
      const raw = card[f.key];
      const ids = Array.isArray(raw) ? raw : raw ? [raw] : [];
      for (const id of ids) {
        const target = cardIndex.get(id);
        if (!target) continue;
        direct.push({
          fieldKey: f.key,
          fieldLabel: f.label,
          id: target.id,
          typeKey: target._typeKey,
          typeName: target._typeName,
          title: target.title || '(未命名)'
        });
      }
    }
  }

  const reverse = findReverseReferences(allCards, typeKey, card.id).map((r) => ({
    typeKey: r.typeKey,
    typeName: r.typeName,
    id: r.cardId,
    title: r.cardTitle,
    fieldKey: r.fieldKey,
    fieldLabel: r.fieldLabel
  }));

  return { direct, reverse };
}

function cardMatchesScopeFilters(card, typeKey, { maturity = '', campId = '', realm = '' }, cardIndex) {
  if (maturity) {
    if (typeKey === 'clue') {
      if (card.status !== maturity && card.priority !== maturity) return false;
    } else if (card.maturity !== maturity && getMaturityMeta(card.maturity)?.label !== maturity) {
      return false;
    }
  }
  if (realm) {
    const realms = new Set();
    if (card.realm) realms.add(card.realm);
    if (Array.isArray(card.activeRealms)) card.activeRealms.forEach((r) => realms.add(r));
    if (card.worldTrack) realms.add(card.worldTrack);
    for (const k of ['locIds', 'baseLocIds']) {
      if (Array.isArray(card[k])) {
        card[k].forEach((lid) => {
          const loc = cardIndex.get(lid);
          if (loc?.realm) realms.add(loc.realm);
        });
      }
    }
    if (!realms.has(realm)) return false;
  }
  if (campId) {
    const camps = new Set();
    if (typeKey === 'camp') camps.add(card.id);
    if (card.campId) camps.add(card.campId);
    if (card.surfaceCampId) camps.add(card.surfaceCampId);
    if (card.actualCampId) camps.add(card.actualCampId);
    if (Array.isArray(card.campIds)) card.campIds.forEach((cid) => camps.add(cid));
    if (Array.isArray(card.factionIds)) {
      card.factionIds.forEach((fid) => {
        const fac = cardIndex.get(fid);
        if (fac?.campId) camps.add(fac.campId);
      });
    }
    if (!camps.has(campId)) return false;
  }
  return true;
}

export async function listProjects(ctx) {
  const { workspace, storage } = await loadAuthorizedWorkspace(ctx);
  const allProjects = Array.isArray(workspace.projects) ? workspace.projects : [];
  const boundId = String(ctx.authCtx?.projectId || '*').trim() || '*';
  const visible = boundId === '*' ? allProjects : allProjects.filter((p) => p.id === boundId);

  return {
    storage,
    scope: ctx.authCtx?.scope || 'read',
    allowPrivate: Boolean(ctx.authCtx?.allowPrivate),
    boundProjectId: boundId,
    activeProjectId:
      boundId === '*' ? workspace.activeProjectId || allProjects[0]?.id || null : boundId,
    projects: visible.map((p) => {
      const stats = summarizeProjectCounts(workspace.projectData?.[p.id]?.cards || {});
      return {
        id: p.id,
        title: p.title,
        subtitle: p.subtitle || '',
        seal: p.seal || '',
        updatedAt: p.updatedAt || null,
        ...stats
      };
    })
  };
}

export async function getSchema(ctx, { projectId = '' } = {}) {
  const { workspace } = await loadAuthorizedWorkspace(ctx);
  const { project, dictionary } = resolveAuthorizedProject(workspace, ctx.authCtx, projectId);
  const allowPrivate = Boolean(ctx.authCtx?.allowPrivate);

  return {
    project: { id: project.id, title: project.title },
    dictionary,
    cardTypes: CARD_TYPES.map((t) => ({
      key: t.key,
      name: t.name,
      prefix: t.prefix,
      description: t.description,
      fields: t.fields
        .filter((f) => allowPrivate || !f.isPrivate)
        .map((f) => ({
          key: f.key,
          label: f.label,
          type: f.type,
          required: Boolean(f.required),
          multiline: Boolean(f.multiline),
          multiple: Boolean(f.multiple),
          target: f.target || null,
          options: Array.isArray(f.options) ? f.options : null,
          dictionaryKey: f.dictionaryKey || null,
          defaultValue: f.defaultValue ?? null,
          isPrivate: Boolean(f.isPrivate)
        }))
    }))
  };
}

export async function searchCards(
  ctx,
  { projectId = '', type = '', q = '', maturity = '', campId = '', realm = '', limit = 30, offset = 0 } = {}
) {
  const { workspace } = await loadAuthorizedWorkspace(ctx);
  const { project, cards } = resolveAuthorizedProject(workspace, ctx.authCtx, projectId);
  const allowPrivate = Boolean(ctx.authCtx?.allowPrivate);

  const typeKey = String(type || '').trim();
  if (typeKey && !getCardType(typeKey)) {
    throw createServiceError(`未知的卡片类型：${typeKey}`, 400);
  }

  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 30));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const cardIndex = buildCardIndex(cards);
  const query = String(q || '').trim();

  let candidates;
  if (query) {
    const rawHits = searchAllCards(cards, query, { showPrivate: allowPrivate, limit: 500 });
    candidates = rawHits
      .filter((h) => !typeKey || h.typeKey === typeKey)
      .filter((h) => cardMatchesScopeFilters(h.card, h.typeKey, { maturity, campId, realm }, cardIndex))
      .map((h) => ({ typeKey: h.typeKey, card: h.card, snippet: h.snippet, score: h.score }));
  } else {
    candidates = [];
    const targetTypes = typeKey ? [getCardType(typeKey)] : CARD_TYPES;
    for (const td of targetTypes) {
      for (const card of cards[td.key] || []) {
        if (!cardMatchesScopeFilters(card, td.key, { maturity, campId, realm }, cardIndex)) continue;
        candidates.push({ typeKey: td.key, card, snippet: '', score: 0 });
      }
    }
  }

  const page = candidates.slice(safeOffset, safeOffset + safeLimit).map((item) => {
    const summary = buildCompactSummary(item.typeKey, item.card, allowPrivate);
    if (item.snippet) summary.matchSnippet = item.snippet;
    return summary;
  });

  return {
    project: { id: project.id, title: project.title },
    total: candidates.length,
    limit: safeLimit,
    offset: safeOffset,
    items: page
  };
}

export async function getCard(ctx, { projectId = '', id = '', typeKey = '', includeRelations = true } = {}) {
  const cardId = String(id || '').trim();
  if (!cardId) {
    throw createServiceError('缺少卡片 id 参数', 400);
  }
  const { workspace } = await loadAuthorizedWorkspace(ctx);
  const { project, cards } = resolveAuthorizedProject(workspace, ctx.authCtx, projectId);
  const allowPrivate = Boolean(ctx.authCtx?.allowPrivate);

  const requestedType = String(typeKey || '').trim();
  if (requestedType && !getCardType(requestedType)) {
    throw createServiceError(`未知的卡片类型：${requestedType}`, 400);
  }

  let foundCard = null;
  let foundType = requestedType;

  if (requestedType) {
    foundCard = (cards[requestedType] || []).find((c) => c && c.id === cardId) || null;
  } else {
    for (const td of CARD_TYPES) {
      const hit = (cards[td.key] || []).find((c) => c && c.id === cardId);
      if (hit) {
        foundCard = hit;
        foundType = td.key;
        break;
      }
    }
  }

  if (!foundCard) {
    throw createServiceError(`在项目 ${project.title} 中未找到卡片：${cardId}`, 404);
  }

  const card = sanitizeCard(foundCard, foundType, allowPrivate);
  const result = {
    project: { id: project.id, title: project.title },
    typeKey: foundType,
    typeName: getCardType(foundType)?.name || foundType,
    card
  };

  if (includeRelations !== false) {
    const cardIndex = buildCardIndex(cards);
    result.relations = collectResolvedRelations(foundType, foundCard, cardIndex, cards);
  }

  return result;
}

export async function getPlotTimeline(ctx, { projectId = '', mode = 'narrative', volume = '', worldTrack = '' } = {}) {
  const { workspace } = await loadAuthorizedWorkspace(ctx);
  const { project, cards } = resolveAuthorizedProject(workspace, ctx.authCtx, projectId);
  const cardIndex = buildCardIndex(cards);
  const clues = cards.clue || [];

  const volFilter = String(volume || '').trim();
  const trackFilter = String(worldTrack || '').trim();
  const timelineMode = mode === 'world' ? 'world' : 'narrative';

  let beats = (cards.beat || []).filter((b) => {
    if (!b) return false;
    if (volFilter && b.volume !== volFilter) return false;
    if (trackFilter && b.worldTrack !== trackFilter) return false;
    return true;
  });

  if (timelineMode === 'world') {
    beats = [...beats].sort((a, b) =>
      String(a.inWorldTime || '').localeCompare(String(b.inWorldTime || ''), 'zh-CN')
    );
  } else {
    beats = [...beats].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
  }

  const items = beats.map((b) => {
    const plantedClues = clues
      .filter((cl) => Array.isArray(cl.plantedBeatIds) && cl.plantedBeatIds.includes(b.id))
      .map((cl) => ({ id: cl.id, title: cl.title, status: cl.status || '待拍板' }));
    const payoffClues = clues
      .filter((cl) => Array.isArray(cl.payoffBeatIds) && cl.payoffBeatIds.includes(b.id))
      .map((cl) => ({ id: cl.id, title: cl.title, status: cl.status || '待拍板' }));

    return {
      id: b.id,
      order: b.order ?? null,
      title: b.title || '(未命名节拍)',
      volume: b.volume || '',
      worldTrack: b.worldTrack || '',
      inWorldTime: b.inWorldTime || '',
      granularity: b.granularity || '',
      draftStatus: b.draftStatus || '',
      maturity: getMaturityMeta(b.maturity)?.label || b.maturity || '',
      goalConflictOutcome: b.goalConflictOutcome || '',
      hookAndExpectation: b.hookAndExpectation || '',
      infoGapShift: b.infoGapShift || '',
      characters: (b.charIds || []).map((id) => cardIndex.get(id)?.title).filter(Boolean),
      locations: (b.locIds || []).map((id) => cardIndex.get(id)?.title).filter(Boolean),
      plantedClues,
      payoffClues
    };
  });

  return {
    project: { id: project.id, title: project.title },
    mode: timelineMode,
    totalBeats: items.length,
    beats: items
  };
}

export async function getDiagnostics(ctx, { projectId = '' } = {}) {
  const { workspace } = await loadAuthorizedWorkspace(ctx);
  const { project, cards, dictionary } = resolveAuthorizedProject(workspace, ctx.authCtx, projectId);
  const allowPrivate = Boolean(ctx.authCtx?.allowPrivate);
  const safeCards = sanitizeCardsForDiagnostics(cards, allowPrivate);
  const cardIndex = buildCardIndex(safeCards);
  const maturityStats = classifyMaturityStats(safeCards);

  const clues = safeCards.clue || [];
  const unresolvedClues = clues
    .filter(
      (cl) =>
        cl.status !== '已确认闭合' &&
        cl.status !== '已废弃归档' &&
        (!(cl.payoffBeatIds || []).length || cl.status === '待拍板')
    )
    .map((cl) => ({
      id: cl.id,
      title: cl.title,
      status: cl.status || '待拍板',
      tone: getClueStatusTone(cl.status),
      priority: cl.priority || '',
      missingPayoffBeat: !(cl.payoffBeatIds || []).length
    }));

  const doubleAgents = (safeCards.char || [])
    .filter((ch) => isDoubleAgent(ch))
    .map((ch) => ({
      id: ch.id,
      title: ch.title,
      surfaceCamp: cardIndex.get(ch.surfaceCampId)?.title || '未定',
      actualCamp: cardIndex.get(ch.actualCampId)?.title || '未定',
      shiftTrigger: ch.shiftTrigger || ''
    }));

  const degreeMap = new Map();
  const seenEdges = new Set();
  for (const td of CARD_TYPES) {
    const relFields = td.fields.filter((f) => f.type === 'relation');
    for (const c of safeCards[td.key] || []) {
      if (!degreeMap.has(c.id)) degreeMap.set(c.id, 0);
      for (const f of relFields) {
        const ids = Array.isArray(c[f.key]) ? c[f.key] : c[f.key] ? [c[f.key]] : [];
        for (const tid of ids) {
          if (!tid || tid === c.id || !cardIndex.has(tid)) continue;
          const pk = c.id < tid ? `${c.id}::${tid}::${f.key}` : `${tid}::${c.id}::${f.key}`;
          if (seenEdges.has(pk)) continue;
          seenEdges.add(pk);
          degreeMap.set(c.id, (degreeMap.get(c.id) || 0) + 1);
          degreeMap.set(tid, (degreeMap.get(tid) || 0) + 1);
        }
      }
    }
  }

  const isolatedCards = [];
  for (const td of CARD_TYPES) {
    for (const c of safeCards[td.key] || []) {
      if ((degreeMap.get(c.id) || 0) === 0) {
        isolatedCards.push({ id: c.id, typeKey: td.key, typeName: td.name, title: c.title });
      }
    }
  }

  const tabooWords = dictionary.tabooWords || [];
  const tabooHits = [];
  if (tabooWords.length > 0) {
    for (const td of CARD_TYPES) {
      for (const c of safeCards[td.key] || []) {
        const hits = checkTabooWords(collectCardSearchableText(c), tabooWords);
        if (hits.length > 0) {
          tabooHits.push({
            id: c.id,
            typeKey: td.key,
            typeName: td.name,
            title: c.title,
            hits
          });
        }
      }
    }
  }

  return {
    project: { id: project.id, title: project.title },
    maturityStats,
    unresolvedClues,
    doubleAgents,
    isolatedCards,
    tabooHits
  };
}

export async function checkTaboo(ctx, { projectId = '', text = '' } = {}) {
  if (typeof text !== 'string') {
    throw createServiceError('text 字段必须为字符串', 400);
  }
  const { workspace } = await loadAuthorizedWorkspace(ctx);
  const { project, dictionary } = resolveAuthorizedProject(workspace, ctx.authCtx, projectId);
  const hits = checkTabooWords(text, dictionary.tabooWords || []);
  return {
    project: { id: project.id, title: project.title },
    tabooWordCount: (dictionary.tabooWords || []).length,
    hitCount: hits.length,
    passed: hits.length === 0,
    hits
  };
}

function validateAndCoerceFields(typeDef, rawFields, { allowPrivate, isCreate }) {
  if (rawFields != null && (typeof rawFields !== 'object' || Array.isArray(rawFields))) {
    throw createServiceError('fields 必须为普通 JSON 对象', 400);
  }
  const fieldsObj = rawFields || {};
  const fieldByKey = new Map(typeDef.fields.map((f) => [f.key, f]));
  const coerced = {};
  let inlineBody;

  for (const [k, v] of Object.entries(fieldsObj)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (k === 'body') {
      inlineBody = String(v ?? '');
      continue;
    }
    if (!allowPrivate && PRIVATE_FIELD_KEYS.has(k)) {
      throw createServiceError('当前 Agent 令牌未开启读取/写入私有笔记权限', 403);
    }
    if (k === 'code') {
      coerced.code = String(v ?? '').trim();
      continue;
    }
    const def = fieldByKey.get(k);
    if (!def) {
      throw createServiceError(`卡片类型 ${typeDef.name} 不存在字段：${k}`, 400);
    }
    if (def.type === 'number') {
      if (v === '' || v === null || v === undefined) {
        coerced[k] = null;
      } else {
        const num = Number(v);
        if (!Number.isFinite(num)) {
          throw createServiceError(`字段 ${def.label} (${k}) 必须为有效数字`, 400);
        }
        coerced[k] = num;
      }
    } else if (def.type === 'multi_select' || (def.type === 'relation' && def.multiple)) {
      if (!Array.isArray(v)) {
        throw createServiceError(`字段 ${def.label} (${k}) 必须为字符串数组`, 400);
      }
      coerced[k] = Array.from(new Set(v.map((item) => String(item ?? '').trim()).filter(Boolean)));
    } else {
      coerced[k] = v == null ? '' : String(v);
      if (def.type === 'title' || def.type === 'select' || def.type === 'status' || def.type === 'relation') {
        coerced[k] = coerced[k].trim();
      }
    }
  }

  if (isCreate && !String(coerced.title || '').trim()) {
    throw createServiceError(`新建${typeDef.name}卡必须提供非空 title（${typeDef.fields[0]?.label || '名称'}）`, 400);
  }

  return { coerced, inlineBody };
}

async function mutateProjectWithRetry(ctx, requestedProjectId, mutatorFn) {
  if (ctx.authCtx?.scope !== 'read_write') {
    throw createServiceError('当前 Agent 令牌为只读权限，未开放创建或修改卡片', 403);
  }
  const store = resolveWorkspaceStore(ctx.env, ctx.options);
  if (!store) {
    throw createServiceError('当前部署未挂载持久化存储，无法写入卡片改动', 501);
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { workspace } = await loadAuthorizedWorkspace(ctx);
    const { project, cards, dictionary } = resolveAuthorizedProject(
      workspace,
      ctx.authCtx,
      requestedProjectId
    );
    const outcome = mutatorFn({ workspace, project, cards, dictionary });

    const nextWorkspace = {
      ...workspace,
      projectData: {
        ...(workspace.projectData || {}),
        [project.id]: {
          cards: outcome.nextCards || cards,
          dictionary: outcome.nextDictionary || dictionary
        }
      },
      projects: (workspace.projects || []).map((p) =>
        p.id === project.id ? { ...p, updatedAt: outcome.updatedAt } : p
      )
    };

    const saveRes = await saveWorkspace(ctx.env, ctx.options, nextWorkspace, {
      expectedRevision: workspace.revision || 0,
      runtimeConfig: ctx.runtimeConfig
    });
    if (!saveRes.conflict) {
      return {
        ...outcome.result,
        revision: saveRes.workspace?.revision ?? (workspace.revision || 0) + 1
      };
    }
  }

  throw createServiceError('并发保存冲突，请稍后重试', 409);
}

export async function createCard(ctx, { projectId = '', typeKey = '', fields = {}, body } = {}) {
  const typeDef = getCardType(String(typeKey || '').trim());
  if (!typeDef) {
    throw createServiceError(`无效的卡片类型 typeKey：${typeKey}`, 400);
  }
  const allowPrivate = Boolean(ctx.authCtx?.allowPrivate);
  const { coerced, inlineBody } = validateAndCoerceFields(typeDef, fields, {
    allowPrivate,
    isCreate: true
  });

  return mutateProjectWithRetry(ctx, projectId, ({ project, cards }) => {
    const now = new Date().toISOString();
    const nextCards = cloneCardsMap(cards);
    const list = nextCards[typeDef.key] || [];
    let newId = generateLocalCardId(typeDef.key, list);
    while (list.some((c) => c && c.id === newId)) {
      newId = generateLocalCardId(typeDef.key, list);
    }

    const card = {
      id: newId,
      code: coerced.code || `${typeDef.prefix}-${list.length + 1}`,
      createdAt: now,
      updatedAt: now
    };

    for (const f of typeDef.fields) {
      if (Object.prototype.hasOwnProperty.call(coerced, f.key)) {
        card[f.key] = coerced[f.key];
      } else if (f.type === 'multi_select' || (f.type === 'relation' && f.multiple)) {
        card[f.key] = [];
      } else if (f.type === 'number') {
        if (typeDef.key === 'beat' && f.key === 'order') {
          const maxOrder = list.reduce((max, item) => Math.max(max, Number(item?.order) || 0), 0);
          card[f.key] = maxOrder + 10;
        } else {
          card[f.key] = f.defaultValue ?? null;
        }
      } else {
        card[f.key] = f.defaultValue ?? '';
      }
    }

    const finalBody = typeof body === 'string' ? body : inlineBody !== undefined ? inlineBody : '';
    card.body = finalBody;
    list.push(card);
    nextCards[typeDef.key] = list;

    return {
      nextCards,
      updatedAt: now,
      result: {
        project: { id: project.id, title: project.title },
        typeKey: typeDef.key,
        card: sanitizeCard(card, typeDef.key, allowPrivate)
      }
    };
  });
}

export async function updateCard(
  ctx,
  { projectId = '', id = '', typeKey = '', fields = {}, body, appendBody } = {}
) {
  const cardId = String(id || '').trim();
  if (!cardId) {
    throw createServiceError('缺少要更新的卡片 id', 400);
  }
  const requestedType = String(typeKey || '').trim();
  if (requestedType && !getCardType(requestedType)) {
    throw createServiceError(`无效的卡片类型 typeKey：${requestedType}`, 400);
  }
  const allowPrivate = Boolean(ctx.authCtx?.allowPrivate);

  return mutateProjectWithRetry(ctx, projectId, ({ project, cards }) => {
    const nextCards = cloneCardsMap(cards);
    let targetType = requestedType;
    let targetIdx = -1;

    if (targetType) {
      targetIdx = (nextCards[targetType] || []).findIndex((c) => c && c.id === cardId);
    } else {
      for (const td of CARD_TYPES) {
        const idx = (nextCards[td.key] || []).findIndex((c) => c && c.id === cardId);
        if (idx !== -1) {
          targetType = td.key;
          targetIdx = idx;
          break;
        }
      }
    }

    if (targetIdx === -1) {
      throw createServiceError(`在项目 ${project.title} 中未找到卡片：${cardId}`, 404);
    }

    const typeDef = getCardType(targetType);
    const { coerced, inlineBody } = validateAndCoerceFields(typeDef, fields, {
      allowPrivate,
      isCreate: false
    });

    if (
      Object.prototype.hasOwnProperty.call(coerced, 'title') &&
      !String(coerced.title || '').trim()
    ) {
      throw createServiceError('卡片标题不能为空', 400);
    }

    const existing = nextCards[targetType][targetIdx];
    const now = new Date().toISOString();
    const updated = {
      ...existing,
      ...coerced,
      id: existing.id,
      updatedAt: now
    };

    if (typeof body === 'string') {
      updated.body = body;
    } else if (inlineBody !== undefined) {
      updated.body = inlineBody;
    }

    if (typeof appendBody === 'string' && appendBody.trim()) {
      const prevBody = String(updated.body || '').trim();
      updated.body = prevBody ? `${prevBody}\n\n${appendBody.trim()}` : appendBody.trim();
    }

    nextCards[targetType][targetIdx] = updated;

    return {
      nextCards,
      updatedAt: now,
      result: {
        project: { id: project.id, title: project.title },
        typeKey: targetType,
        card: sanitizeCard(updated, targetType, allowPrivate)
      }
    };
  });
}

export function buildOpenApiSpec({ serverUrl = 'http://127.0.0.1:4173', tokenRecord = null } = {}) {
  const cleanServer = String(serverUrl || 'http://127.0.0.1:4173').replace(/\/+$/, '');
  const boundProject =
    tokenRecord?.projectId && tokenRecord.projectId !== '*' ? tokenRecord.projectId : null;
  const scopeNote = boundProject
    ? `当前令牌绑定于单项目 \`${boundProject}\`，所有接口默认并强制隔离在该项目内。`
    : '可通过可选 `projectId` 参数指定目标书目（留空则操作当前活跃书目）。';

  return {
    openapi: '3.1.0',
    info: {
      title: '小说卡片工坊 Agent REST API',
      version: APP_VERSION,
      description: `提供给 AI Agent、Dify、Coze、n8n 与自动化脚本使用的项目级语义读写接口。${scopeNote}`
    },
    servers: [{ url: cleanServer }],
    security: [{ BearerAuth: [] }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: '在「设置 → 账户与集成 → Agent 接口」签发的 cw_ag_... Bearer Token'
        }
      }
    },
    paths: {
      '/api/agent/v1/projects': {
        get: {
          operationId: 'listProjects',
          summary: '列出授权书目与卡片统计',
          responses: { 200: { description: '授权书目列表' } }
        }
      },
      '/api/agent/v1/schema': {
        get: {
          operationId: 'getSchema',
          summary: '读取 7 类卡片字段 Schema 与词典配置',
          parameters: [{ name: 'projectId', in: 'query', required: false, schema: { type: 'string' } }],
          responses: { 200: { description: 'Schema 与词典' } }
        }
      },
      '/api/agent/v1/cards': {
        get: {
          operationId: 'searchCards',
          summary: '检索或按条件列出项目卡片摘要',
          parameters: [
            { name: 'projectId', in: 'query', required: false, schema: { type: 'string' } },
            {
              name: 'type',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: CARD_TYPES.map((t) => t.key) }
            },
            { name: 'q', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'maturity', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'campId', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'realm', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer', default: 30 } },
            { name: 'offset', in: 'query', required: false, schema: { type: 'integer', default: 0 } }
          ],
          responses: { 200: { description: '卡片摘要列表' } }
        },
        post: {
          operationId: 'createCard',
          summary: '在项目内新建单张设定卡片（需 read_write 权限）',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['typeKey', 'fields'],
                  properties: {
                    projectId: { type: 'string' },
                    typeKey: { type: 'string', enum: CARD_TYPES.map((t) => t.key) },
                    fields: { type: 'object' },
                    body: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: { 201: { description: '创建后的卡片详情' } }
        }
      },
      '/api/agent/v1/cards/{id}': {
        get: {
          operationId: 'getCard',
          summary: '读取单张卡片完整设定与正反向关联',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
            { name: 'projectId', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'typeKey', in: 'query', required: false, schema: { type: 'string' } }
          ],
          responses: { 200: { description: '卡片完整详情' } }
        },
        patch: {
          operationId: 'updateCard',
          summary: '增量更新单张卡片字段或追加正文笔记（需 read_write 权限）',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    projectId: { type: 'string' },
                    typeKey: { type: 'string' },
                    fields: { type: 'object' },
                    body: { type: 'string' },
                    appendBody: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: { 200: { description: '更新后的卡片详情' } }
        }
      },
      '/api/agent/v1/timeline': {
        get: {
          operationId: 'getPlotTimeline',
          summary: '获取叙事拍序或世界时间线大纲',
          parameters: [
            { name: 'projectId', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'mode', in: 'query', required: false, schema: { type: 'string', enum: ['narrative', 'world'] } },
            { name: 'volume', in: 'query', required: false, schema: { type: 'string' } },
            { name: 'worldTrack', in: 'query', required: false, schema: { type: 'string' } }
          ],
          responses: { 200: { description: '双轨排章列表' } }
        }
      },
      '/api/agent/v1/diagnostics': {
        get: {
          operationId: 'getDiagnostics',
          summary: '获取未闭环伏笔、双面暗桩、孤立卡与避讳词诊断',
          parameters: [{ name: 'projectId', in: 'query', required: false, schema: { type: 'string' } }],
          responses: { 200: { description: '结构诊断报告' } }
        }
      },
      '/api/agent/v1/check-taboo': {
        post: {
          operationId: 'checkTaboo',
          summary: '实时扫描文本片段是否命中项目避讳词库',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['text'],
                  properties: {
                    projectId: { type: 'string' },
                    text: { type: 'string' }
                  }
                }
              }
            }
          },
          responses: { 200: { description: '避讳词体检结果' } }
        }
      }
    }
  };
}
