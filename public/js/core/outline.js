/**
 * 小说「部 → 卷 → 章」目录树、章内出场卡槽、分场景剧情编排与双轨节拍联动（零外部依赖，前后端同构）
 */

import { CARD_TYPES } from './schema.js';
import { cloneCardsMap, cloneValue, generateLocalCardId } from './store.js';

export const OUTLINE_CHAPTER_STATUSES = ['构思中', '排卡中', '细纲就绪', '已落正文'];
export const CLUE_SLOT_ACTIONS = ['plant', 'hint', 'payoff'];

const VALID_TYPE_KEYS = new Set(CARD_TYPES.map((t) => t.key));
const VALID_CHAPTER_STATUS_SET = new Set(OUTLINE_CHAPTER_STATUSES);
const VALID_CLUE_ACTION_SET = new Set(CLUE_SLOT_ACTIONS);

function makeNodeId(prefix) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function cleanStr(val) {
  return String(val ?? '').trim();
}

function cleanBodyStr(val) {
  return val == null ? '' : String(val);
}

export function createEmptyOutline() {
  return {
    version: 1,
    parts: []
  };
}

function normalizeScene(rawScene, index = 0) {
  const sc = rawScene && typeof rawScene === 'object' && !Array.isArray(rawScene) ? rawScene : {};
  const seenCardIds = new Set();
  const cardRefs = [];
  if (Array.isArray(sc.cardRefs)) {
    for (const ref of sc.cardRefs) {
      if (!ref || typeof ref !== 'object' || Array.isArray(ref)) continue;
      const typeKey = cleanStr(ref.typeKey);
      const cardId = cleanStr(ref.cardId);
      if (!VALID_TYPE_KEYS.has(typeKey) || !cardId || seenCardIds.has(cardId)) continue;
      seenCardIds.add(cardId);
      cardRefs.push({ typeKey, cardId });
    }
  }
  return {
    id: cleanStr(sc.id) || makeNodeId('scn'),
    title: cleanStr(sc.title) || `场${index + 1} · 新场景`,
    locationId: cleanStr(sc.locationId),
    cardRefs,
    plot: cleanBodyStr(sc.plot),
    turn: cleanBodyStr(sc.turn)
  };
}

function normalizeCardSlot(rawSlot) {
  if (!rawSlot || typeof rawSlot !== 'object' || Array.isArray(rawSlot)) return null;
  const typeKey = cleanStr(rawSlot.typeKey);
  const cardId = cleanStr(rawSlot.cardId);
  if (!VALID_TYPE_KEYS.has(typeKey) || !cardId) return null;
  const rawAction = cleanStr(rawSlot.clueAction);
  const clueAction = typeKey === 'clue' && VALID_CLUE_ACTION_SET.has(rawAction) ? rawAction : '';
  return {
    id: cleanStr(rawSlot.id) || makeNodeId('slot'),
    typeKey,
    cardId,
    roleNote: cleanBodyStr(rawSlot.roleNote),
    clueAction
  };
}

function normalizeChapter(rawCh, fallbackNumber = 1) {
  const ch = rawCh && typeof rawCh === 'object' && !Array.isArray(rawCh) ? rawCh : {};
  const rawNum = Number(ch.number);
  const number = Number.isFinite(rawNum) && rawNum > 0 ? Math.round(rawNum) : fallbackNumber;
  const rawStatus = cleanStr(ch.status);
  const status = VALID_CHAPTER_STATUS_SET.has(rawStatus) ? rawStatus : OUTLINE_CHAPTER_STATUSES[0];

  const seenSlotCards = new Set();
  const cardSlots = [];
  if (Array.isArray(ch.cardSlots)) {
    for (const rawSlot of ch.cardSlots) {
      const slot = normalizeCardSlot(rawSlot);
      if (!slot || seenSlotCards.has(slot.cardId)) continue;
      seenSlotCards.add(slot.cardId);
      cardSlots.push(slot);
    }
  }

  const scenes = Array.isArray(ch.scenes)
    ? ch.scenes
        .filter((s) => s && typeof s === 'object' && !Array.isArray(s))
        .map((s, idx) => normalizeScene(s, idx))
    : [];

  // 确保场景里引用的卡片也登记在本章卡槽中，保证语义一致
  for (const sc of scenes) {
    for (const ref of sc.cardRefs) {
      if (!seenSlotCards.has(ref.cardId)) {
        seenSlotCards.add(ref.cardId);
        cardSlots.push({
          id: makeNodeId('slot'),
          typeKey: ref.typeKey,
          cardId: ref.cardId,
          roleNote: '',
          clueAction: ref.typeKey === 'clue' ? 'plant' : ''
        });
      }
    }
  }

  return {
    id: cleanStr(ch.id) || makeNodeId('chap'),
    number,
    title: cleanStr(ch.title) || `第 ${number} 章`,
    status,
    summary: cleanBodyStr(ch.summary),
    goalConflictOutcome: cleanBodyStr(ch.goalConflictOutcome),
    hook: cleanBodyStr(ch.hook),
    infoGapShift: cleanBodyStr(ch.infoGapShift),
    linkedBeatId: cleanStr(ch.linkedBeatId),
    cardSlots,
    scenes,
    updatedAt: cleanStr(ch.updatedAt) || new Date().toISOString()
  };
}

function normalizeVolume(rawVol, index = 0) {
  const vol = rawVol && typeof rawVol === 'object' && !Array.isArray(rawVol) ? rawVol : {};
  const chapters = Array.isArray(vol.chapters)
    ? vol.chapters
        .filter((c) => c && typeof c === 'object' && !Array.isArray(c))
        .map((c, idx) => normalizeChapter(c, idx + 1))
    : [];
  return {
    id: cleanStr(vol.id) || makeNodeId('vol'),
    title: cleanStr(vol.title) || `第${index + 1}卷`,
    summary: cleanBodyStr(vol.summary),
    collapsed: Boolean(vol.collapsed),
    chapters
  };
}

function normalizePart(rawPart, index = 0) {
  const part = rawPart && typeof rawPart === 'object' && !Array.isArray(rawPart) ? rawPart : {};
  const volumes = Array.isArray(part.volumes)
    ? part.volumes
        .filter((v) => v && typeof v === 'object' && !Array.isArray(v))
        .map((v, idx) => normalizeVolume(v, idx))
    : [];
  return {
    id: cleanStr(part.id) || makeNodeId('part'),
    title: cleanStr(part.title) || `第${index + 1}部`,
    summary: cleanBodyStr(part.summary),
    collapsed: Boolean(part.collapsed),
    volumes
  };
}

export function normalizeOutline(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyOutline();
  }
  const parts = Array.isArray(raw.parts)
    ? raw.parts
        .filter((p) => p && typeof p === 'object' && !Array.isArray(p))
        .map((p, idx) => normalizePart(p, idx))
    : [];
  return {
    version: 1,
    parts
  };
}

export function hasOutlineContent(outline) {
  const norm = normalizeOutline(outline);
  return norm.parts.length > 0;
}

export function getOutlineStats(outline) {
  const norm = normalizeOutline(outline);
  let volumeCount = 0;
  let chapterCount = 0;
  let sceneCount = 0;
  let slotCount = 0;

  for (const part of norm.parts) {
    volumeCount += part.volumes.length;
    for (const vol of part.volumes) {
      chapterCount += vol.chapters.length;
      for (const ch of vol.chapters) {
        sceneCount += ch.scenes.length;
        slotCount += ch.cardSlots.length;
      }
    }
  }

  return {
    partCount: norm.parts.length,
    volumeCount,
    chapterCount,
    sceneCount,
    slotCount
  };
}

export function findOutlineNode(outline, kind, id) {
  const targetId = cleanStr(id);
  if (!targetId || !outline || !Array.isArray(outline.parts)) return null;

  for (let pi = 0; pi < outline.parts.length; pi += 1) {
    const part = outline.parts[pi];
    if (kind === 'part' && part.id === targetId) {
      return { part, partIndex: pi, volume: null, volumeIndex: -1, chapter: null, chapterIndex: -1 };
    }
    const volumes = Array.isArray(part.volumes) ? part.volumes : [];
    for (let vi = 0; vi < volumes.length; vi += 1) {
      const volume = volumes[vi];
      if (kind === 'volume' && volume.id === targetId) {
        return { part, partIndex: pi, volume, volumeIndex: vi, chapter: null, chapterIndex: -1 };
      }
      const chapters = Array.isArray(volume.chapters) ? volume.chapters : [];
      for (let ci = 0; ci < chapters.length; ci += 1) {
        const chapter = chapters[ci];
        if (kind === 'chapter' && chapter.id === targetId) {
          return { part, partIndex: pi, volume, volumeIndex: vi, chapter, chapterIndex: ci };
        }
      }
    }
  }
  return null;
}

export function findFirstChapter(outline) {
  for (const part of outline?.parts || []) {
    for (const volume of part.volumes || []) {
      if (Array.isArray(volume.chapters) && volume.chapters.length > 0) {
        return { part, volume, chapter: volume.chapters[0] };
      }
    }
  }
  return null;
}

export function findChapterByBeatId(outline, beatId) {
  const target = cleanStr(beatId);
  if (!target) return null;
  for (const part of outline?.parts || []) {
    for (const volume of part.volumes || []) {
      for (const chapter of volume.chapters || []) {
        if (chapter.linkedBeatId === target) {
          return { part, volume, chapter };
        }
      }
    }
  }
  return null;
}

export function findChaptersForCard(outline, typeKey, cardId) {
  const targetId = cleanStr(cardId);
  if (!targetId) return [];
  const hits = [];

  for (const part of outline?.parts || []) {
    for (const volume of part.volumes || []) {
      for (const chapter of volume.chapters || []) {
        const slot = (chapter.cardSlots || []).find((s) => s.cardId === targetId);
        const sceneMatchCount = (chapter.scenes || []).filter(
          (sc) =>
            (typeKey === 'loc' && sc.locationId === targetId) ||
            (sc.cardRefs || []).some((r) => r.cardId === targetId)
        ).length;
        const beatLinked = typeKey === 'beat' && chapter.linkedBeatId === targetId;

        if (slot || sceneMatchCount > 0 || beatLinked) {
          hits.push({
            partId: part.id,
            partTitle: part.title,
            volumeId: volume.id,
            volumeTitle: volume.title,
            chapterId: chapter.id,
            chapterNumber: chapter.number,
            chapterTitle: chapter.title,
            chapterStatus: chapter.status,
            roleNote: slot?.roleNote || '',
            clueAction: slot?.clueAction || '',
            sceneCount: sceneMatchCount,
            beatLinked
          });
        }
      }
    }
  }
  return hits;
}

function getNextChapterNumber(outline) {
  let maxNum = 0;
  for (const part of outline?.parts || []) {
    for (const vol of part.volumes || []) {
      for (const ch of vol.chapters || []) {
        const n = Number(ch.number) || 0;
        if (n > maxNum) maxNum = n;
      }
    }
  }
  return maxNum + 1;
}

export function addPart(outline, { title, summary = '' } = {}) {
  const nextOutline = normalizeOutline(outline);
  const cleanTitle = cleanStr(title) || `第${nextOutline.parts.length + 1}部`;
  const part = {
    id: makeNodeId('part'),
    title: cleanTitle,
    summary: cleanBodyStr(summary),
    collapsed: false,
    volumes: []
  };
  nextOutline.parts.push(part);
  return { nextOutline, part };
}

export function addVolume(outline, partId, { title, summary = '' } = {}) {
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'part', partId);
  if (!found?.part) {
    throw new Error('未找到目标「部」，无法创建卷');
  }
  found.part.collapsed = false;
  const volume = {
    id: makeNodeId('vol'),
    title: cleanStr(title) || `第${found.part.volumes.length + 1}卷`,
    summary: cleanBodyStr(summary),
    collapsed: false,
    chapters: []
  };
  found.part.volumes.push(volume);
  return { nextOutline, volume };
}

export function addChapter(
  outline,
  volumeId,
  { title, number = null, summary = '', status = '', linkedBeatId = '', withDefaultScene = true } = {}
) {
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'volume', volumeId);
  if (!found?.volume) {
    throw new Error('未找到目标「卷」，无法创建章节');
  }
  found.part.collapsed = false;
  found.volume.collapsed = false;

  const chNumber =
    Number.isFinite(Number(number)) && Number(number) > 0
      ? Math.round(Number(number))
      : getNextChapterNumber(nextOutline);
  const resolvedStatus = VALID_CHAPTER_STATUS_SET.has(cleanStr(status))
    ? cleanStr(status)
    : OUTLINE_CHAPTER_STATUSES[0];

  const chapter = {
    id: makeNodeId('chap'),
    number: chNumber,
    title: cleanStr(title) || `第 ${chNumber} 章`,
    status: resolvedStatus,
    summary: cleanBodyStr(summary),
    goalConflictOutcome: '',
    hook: '',
    infoGapShift: '',
    linkedBeatId: cleanStr(linkedBeatId),
    cardSlots: [],
    scenes: withDefaultScene
      ? [{ id: makeNodeId('scn'), title: '场一 · 开场切入', locationId: '', cardRefs: [], plot: '', turn: '' }]
      : [],
    updatedAt: new Date().toISOString()
  };

  found.volume.chapters.push(chapter);
  return { nextOutline, chapter };
}

export function updateOutlineNode(outline, kind, id, patch = {}) {
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, kind, id);
  if (!found) {
    throw new Error(`未找到对应${kind === 'part' ? '部' : kind === 'volume' ? '卷' : '章'}节点`);
  }

  if (kind === 'part') {
    const p = found.part;
    if (patch.title !== undefined && cleanStr(patch.title)) p.title = cleanStr(patch.title);
    if (patch.summary !== undefined) p.summary = cleanBodyStr(patch.summary);
    if (patch.collapsed !== undefined) p.collapsed = Boolean(patch.collapsed);
    return { nextOutline, node: p };
  }

  if (kind === 'volume') {
    const v = found.volume;
    if (patch.title !== undefined && cleanStr(patch.title)) v.title = cleanStr(patch.title);
    if (patch.summary !== undefined) v.summary = cleanBodyStr(patch.summary);
    if (patch.collapsed !== undefined) v.collapsed = Boolean(patch.collapsed);
    return { nextOutline, node: v };
  }

  const ch = found.chapter;
  if (patch.title !== undefined) ch.title = cleanStr(patch.title) || ch.title;
  if (patch.number !== undefined) {
    const n = Number(patch.number);
    if (Number.isFinite(n) && n > 0) ch.number = Math.round(n);
  }
  if (patch.status !== undefined && VALID_CHAPTER_STATUS_SET.has(cleanStr(patch.status))) {
    ch.status = cleanStr(patch.status);
  }
  if (patch.summary !== undefined) ch.summary = cleanBodyStr(patch.summary);
  if (patch.goalConflictOutcome !== undefined) {
    ch.goalConflictOutcome = cleanBodyStr(patch.goalConflictOutcome);
  }
  if (patch.hook !== undefined) ch.hook = cleanBodyStr(patch.hook);
  if (patch.infoGapShift !== undefined) ch.infoGapShift = cleanBodyStr(patch.infoGapShift);
  if (patch.linkedBeatId !== undefined) ch.linkedBeatId = cleanStr(patch.linkedBeatId);
  ch.updatedAt = new Date().toISOString();
  return { nextOutline, node: ch };
}

export function moveOutlineNode(outline, kind, id, direction) {
  const step = direction < 0 ? -1 : 1;
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, kind, id);
  if (!found) return { nextOutline, moved: false };

  let list = null;
  let index = -1;
  if (kind === 'part') {
    list = nextOutline.parts;
    index = found.partIndex;
  } else if (kind === 'volume') {
    list = found.part.volumes;
    index = found.volumeIndex;
  } else if (kind === 'chapter') {
    list = found.volume.chapters;
    index = found.chapterIndex;
  }

  if (!list) return { nextOutline, moved: false };
  const targetIdx = index + step;
  if (targetIdx < 0 || targetIdx >= list.length) {
    return { nextOutline, moved: false };
  }

  const [item] = list.splice(index, 1);
  list.splice(targetIdx, 0, item);
  return { nextOutline, moved: true };
}

export function deleteOutlineNode(outline, kind, id) {
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, kind, id);
  if (!found) {
    throw new Error('未找到要删除的目录节点');
  }

  if (kind === 'part') {
    const [removed] = nextOutline.parts.splice(found.partIndex, 1);
    return { nextOutline, removed };
  }
  if (kind === 'volume') {
    const [removed] = found.part.volumes.splice(found.volumeIndex, 1);
    return { nextOutline, removed };
  }
  const [removed] = found.volume.chapters.splice(found.chapterIndex, 1);
  return { nextOutline, removed };
}

export function upsertChapterCardSlot(outline, chapterId, { typeKey, cardId, roleNote, clueAction } = {}) {
  const cleanType = cleanStr(typeKey);
  const cleanCardId = cleanStr(cardId);
  if (!VALID_TYPE_KEYS.has(cleanType) || !cleanCardId) {
    throw new Error('放入章节的卡片类型或 ID 无效');
  }

  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'chapter', chapterId);
  if (!found?.chapter) {
    throw new Error('未找到目标章节');
  }

  const ch = found.chapter;
  const existing = ch.cardSlots.find((s) => s.cardId === cleanCardId);
  let created = false;
  if (existing) {
    existing.typeKey = cleanType;
    if (roleNote !== undefined) existing.roleNote = cleanBodyStr(roleNote);
    if (cleanType === 'clue' && clueAction !== undefined) {
      existing.clueAction = VALID_CLUE_ACTION_SET.has(cleanStr(clueAction)) ? cleanStr(clueAction) : '';
    }
  } else {
    const resolvedAction =
      cleanType === 'clue'
        ? VALID_CLUE_ACTION_SET.has(cleanStr(clueAction))
          ? cleanStr(clueAction)
          : 'plant'
        : '';
    ch.cardSlots.push({
      id: makeNodeId('slot'),
      typeKey: cleanType,
      cardId: cleanCardId,
      roleNote: roleNote !== undefined ? cleanBodyStr(roleNote) : '',
      clueAction: resolvedAction
    });
    created = true;
  }

  ch.updatedAt = new Date().toISOString();
  return { nextOutline, chapter: ch, created };
}

export function removeChapterCardSlot(outline, chapterId, cardId) {
  const cleanCardId = cleanStr(cardId);
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'chapter', chapterId);
  if (!found?.chapter) {
    throw new Error('未找到目标章节');
  }

  const ch = found.chapter;
  const beforeLen = ch.cardSlots.length;
  ch.cardSlots = ch.cardSlots.filter((s) => s.cardId !== cleanCardId);
  for (const sc of ch.scenes) {
    if (sc.locationId === cleanCardId) sc.locationId = '';
    sc.cardRefs = sc.cardRefs.filter((r) => r.cardId !== cleanCardId);
  }
  ch.updatedAt = new Date().toISOString();
  return { nextOutline, chapter: ch, removed: ch.cardSlots.length !== beforeLen };
}

export function addChapterScene(outline, chapterId, { title, locationId = '', plot = '', turn = '', cardRefs = [] } = {}) {
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'chapter', chapterId);
  if (!found?.chapter) {
    throw new Error('未找到目标章节');
  }

  const ch = found.chapter;
  const scene = normalizeScene(
    {
      id: makeNodeId('scn'),
      title: cleanStr(title) || `场${ch.scenes.length + 1} · 新场景`,
      locationId: cleanStr(locationId),
      cardRefs,
      plot,
      turn
    },
    ch.scenes.length
  );
  ch.scenes.push(scene);

  // 自动确保场景内卡片也写入本章卡槽
  for (const ref of scene.cardRefs) {
    if (!ch.cardSlots.some((s) => s.cardId === ref.cardId)) {
      ch.cardSlots.push({
        id: makeNodeId('slot'),
        typeKey: ref.typeKey,
        cardId: ref.cardId,
        roleNote: '',
        clueAction: ref.typeKey === 'clue' ? 'plant' : ''
      });
    }
  }
  ch.updatedAt = new Date().toISOString();
  return { nextOutline, chapter: ch, scene };
}

export function updateChapterScene(outline, chapterId, sceneId, patch = {}) {
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'chapter', chapterId);
  if (!found?.chapter) {
    throw new Error('未找到目标章节');
  }

  const ch = found.chapter;
  const sc = ch.scenes.find((s) => s.id === sceneId);
  if (!sc) {
    throw new Error('未找到目标场景');
  }

  if (patch.title !== undefined) sc.title = cleanStr(patch.title) || sc.title;
  if (patch.locationId !== undefined) sc.locationId = cleanStr(patch.locationId);
  if (patch.plot !== undefined) sc.plot = cleanBodyStr(patch.plot);
  if (patch.turn !== undefined) sc.turn = cleanBodyStr(patch.turn);
  if (Array.isArray(patch.cardRefs)) {
    const normalized = normalizeScene({ ...sc, cardRefs: patch.cardRefs });
    sc.cardRefs = normalized.cardRefs;
    for (const ref of sc.cardRefs) {
      if (!ch.cardSlots.some((s) => s.cardId === ref.cardId)) {
        ch.cardSlots.push({
          id: makeNodeId('slot'),
          typeKey: ref.typeKey,
          cardId: ref.cardId,
          roleNote: '',
          clueAction: ref.typeKey === 'clue' ? 'plant' : ''
        });
      }
    }
  }
  ch.updatedAt = new Date().toISOString();
  return { nextOutline, chapter: ch, scene: sc };
}

export function moveChapterScene(outline, chapterId, sceneId, direction) {
  const step = direction < 0 ? -1 : 1;
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'chapter', chapterId);
  if (!found?.chapter) return { nextOutline, moved: false };

  const list = found.chapter.scenes;
  const idx = list.findIndex((s) => s.id === sceneId);
  const nextIdx = idx + step;
  if (idx === -1 || nextIdx < 0 || nextIdx >= list.length) {
    return { nextOutline, moved: false };
  }
  const [item] = list.splice(idx, 1);
  list.splice(nextIdx, 0, item);
  found.chapter.updatedAt = new Date().toISOString();
  return { nextOutline, moved: true };
}

export function deleteChapterScene(outline, chapterId, sceneId) {
  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'chapter', chapterId);
  if (!found?.chapter) {
    throw new Error('未找到目标章节');
  }
  const ch = found.chapter;
  const before = ch.scenes.length;
  ch.scenes = ch.scenes.filter((s) => s.id !== sceneId);
  ch.updatedAt = new Date().toISOString();
  return { nextOutline, chapter: ch, deleted: ch.scenes.length !== before };
}

export function toggleSceneCardRef(outline, chapterId, sceneId, { typeKey, cardId } = {}, forceState = null) {
  const cleanType = cleanStr(typeKey);
  const cleanCardId = cleanStr(cardId);
  if (!VALID_TYPE_KEYS.has(cleanType) || !cleanCardId) {
    throw new Error('场景卡片引用无效');
  }

  const nextOutline = normalizeOutline(outline);
  const found = findOutlineNode(nextOutline, 'chapter', chapterId);
  if (!found?.chapter) {
    throw new Error('未找到目标章节');
  }

  const ch = found.chapter;
  const sc = ch.scenes.find((s) => s.id === sceneId);
  if (!sc) {
    throw new Error('未找到目标场景');
  }

  const exists = sc.cardRefs.some((r) => r.cardId === cleanCardId);
  const shouldAdd = forceState === null ? !exists : Boolean(forceState);

  if (shouldAdd && !exists) {
    sc.cardRefs.push({ typeKey: cleanType, cardId: cleanCardId });
    if (!ch.cardSlots.some((s) => s.cardId === cleanCardId)) {
      ch.cardSlots.push({
        id: makeNodeId('slot'),
        typeKey: cleanType,
        cardId: cleanCardId,
        roleNote: '',
        clueAction: cleanType === 'clue' ? 'plant' : ''
      });
    }
  } else if (!shouldAdd && exists) {
    sc.cardRefs = sc.cardRefs.filter((r) => r.cardId !== cleanCardId);
  }

  ch.updatedAt = new Date().toISOString();
  return { nextOutline, chapter: ch, scene: sc, active: shouldAdd };
}

export function pruneOutlineCardRefs(outline, typeKey, cardId) {
  const cleanCardId = cleanStr(cardId);
  const nextOutline = normalizeOutline(outline);
  if (!cleanCardId) return { nextOutline, removedCount: 0, removedEntries: [] };

  let removedCount = 0;
  const removedEntries = [];
  for (const part of nextOutline.parts) {
    for (const volume of part.volumes) {
      for (const ch of volume.chapters) {
        if (typeKey === 'beat' && ch.linkedBeatId === cleanCardId) {
          ch.linkedBeatId = '';
          removedCount += 1;
          removedEntries.push({ kind: 'linkedBeat', chapterId: ch.id, value: cleanCardId });
        }
        const remainingSlots = [];
        ch.cardSlots.forEach((slot, idx) => {
          if (slot.cardId === cleanCardId) {
            removedCount += 1;
            removedEntries.push({
              kind: 'cardSlot',
              chapterId: ch.id,
              index: idx,
              slot: { ...slot }
            });
          } else {
            remainingSlots.push(slot);
          }
        });
        ch.cardSlots = remainingSlots;

        for (const sc of ch.scenes) {
          if (typeKey === 'loc' && sc.locationId === cleanCardId) {
            sc.locationId = '';
            removedCount += 1;
            removedEntries.push({
              kind: 'sceneLocation',
              chapterId: ch.id,
              sceneId: sc.id,
              value: cleanCardId
            });
          }
          const remainingRefs = [];
          sc.cardRefs.forEach((ref, idx) => {
            if (ref.cardId === cleanCardId) {
              removedCount += 1;
              removedEntries.push({
                kind: 'sceneRef',
                chapterId: ch.id,
                sceneId: sc.id,
                index: idx,
                ref: { ...ref }
              });
            } else {
              remainingRefs.push(ref);
            }
          });
          sc.cardRefs = remainingRefs;
        }
      }
    }
  }

  return { nextOutline, removedCount, removedEntries };
}

/**
 * 精准恢复删除卡片时被清理的卷章大纲引用（卡槽、场景出场、地点、节拍联动）
 */
export function restoreOutlineCardRefs(outline, removedEntries = []) {
  const nextOutline = normalizeOutline(outline);
  if (!Array.isArray(removedEntries) || removedEntries.length === 0) return nextOutline;

  const findChapter = (chapterId) => {
    for (const part of nextOutline.parts) {
      for (const volume of part.volumes) {
        const ch = volume.chapters.find((c) => c.id === chapterId);
        if (ch) return ch;
      }
    }
    return null;
  };

  for (const entry of removedEntries) {
    const ch = findChapter(entry?.chapterId);
    if (!ch) continue;
    if (entry.kind === 'linkedBeat' && !ch.linkedBeatId) {
      ch.linkedBeatId = entry.value || '';
    } else if (entry.kind === 'cardSlot' && entry.slot?.cardId) {
      if (!ch.cardSlots.some((s) => s.cardId === entry.slot.cardId)) {
        const idx = Number(entry.index);
        if (Number.isInteger(idx) && idx >= 0 && idx <= ch.cardSlots.length) {
          ch.cardSlots.splice(idx, 0, { ...entry.slot });
        } else {
          ch.cardSlots.push({ ...entry.slot });
        }
      }
    } else if (entry.kind === 'sceneLocation') {
      const sc = ch.scenes.find((s) => s.id === entry.sceneId);
      if (sc && !sc.locationId) sc.locationId = entry.value || '';
    } else if (entry.kind === 'sceneRef' && entry.ref?.cardId) {
      const sc = ch.scenes.find((s) => s.id === entry.sceneId);
      if (sc && !sc.cardRefs.some((r) => r.cardId === entry.ref.cardId)) {
        const idx = Number(entry.index);
        if (Number.isInteger(idx) && idx >= 0 && idx <= sc.cardRefs.length) {
          sc.cardRefs.splice(idx, 0, { ...entry.ref });
        } else {
          sc.cardRefs.push({ ...entry.ref });
        }
      }
    }
  }

  return nextOutline;
}

function mapBeatDraftStatusToChapterStatus(draftStatus) {
  const s = cleanStr(draftStatus);
  if (s === '本地已成稿' || s === '已成稿') return '已落正文';
  if (s === '细纲就绪' || s === '本地草稿中') return '细纲就绪';
  return '排卡中';
}

function mapChapterStatusToBeatDraftStatus(chStatus) {
  const s = cleanStr(chStatus);
  if (s === '已落正文') return '本地已成稿';
  if (s === '细纲就绪') return '细纲就绪';
  return '仅大纲节拍';
}

function extractSlotsFromBeat(beat, clues = []) {
  const slots = [];
  const seen = new Set();
  const pushSlot = (typeKey, cardId, roleNote = '', clueAction = '') => {
    const cid = cleanStr(cardId);
    if (!cid || seen.has(cid)) return;
    seen.add(cid);
    slots.push({
      id: makeNodeId('slot'),
      typeKey,
      cardId: cid,
      roleNote,
      clueAction
    });
  };

  for (const cid of beat.charIds || []) pushSlot('char', cid, '登场角色');
  for (const cid of beat.locIds || []) pushSlot('loc', cid, '发生地域');
  for (const cid of beat.facIds || []) pushSlot('fac', cid, '涉及势力');
  for (const cid of beat.ruleIds || []) pushSlot('rule', cid, '涉及器物/规则');

  for (const clue of clues || []) {
    if (!clue?.id) continue;
    const isPlanted = Array.isArray(clue.plantedBeatIds) && clue.plantedBeatIds.includes(beat.id);
    const isPayoff = Array.isArray(clue.payoffBeatIds) && clue.payoffBeatIds.includes(beat.id);
    if (isPlanted) pushSlot('clue', clue.id, '埋设伏笔', 'plant');
    else if (isPayoff) pushSlot('clue', clue.id, '回收伏笔', 'payoff');
  }
  return slots;
}

export function seedOutlineFromBeats(cards = {}, dictionary = {}) {
  const beats = [...(Array.isArray(cards.beat) ? cards.beat : [])].sort(
    (a, b) => (Number(a?.order) || 0) - (Number(b?.order) || 0)
  );
  const clues = Array.isArray(cards.clue) ? cards.clue : [];

  const volumeOrder = [];
  const volumeSet = new Set();
  const registerVol = (name) => {
    const clean = cleanStr(name);
    if (!clean || volumeSet.has(clean)) return;
    volumeSet.add(clean);
    volumeOrder.push(clean);
  };

  for (const v of dictionary?.volumes || []) registerVol(v);
  let hasUnvolumedBeat = false;
  for (const b of beats) {
    if (cleanStr(b.volume)) registerVol(b.volume);
    else hasUnvolumedBeat = true;
  }
  if (hasUnvolumedBeat) registerVol('未分卷');
  if (volumeOrder.length === 0) registerVol('第一卷');

  const chaptersByVol = new Map(volumeOrder.map((v) => [v, []]));
  let chapterCounter = 1;
  for (const beat of beats) {
    const volName = cleanStr(beat.volume) || '未分卷';
    const slots = extractSlotsFromBeat(beat, clues);
    const primaryLoc = Array.isArray(beat.locIds) && beat.locIds[0] ? cleanStr(beat.locIds[0]) : '';
    const sceneRefs = slots
      .filter((s) => s.typeKey === 'char' || s.typeKey === 'loc' || s.typeKey === 'rule' || s.typeKey === 'clue')
      .map((s) => ({ typeKey: s.typeKey, cardId: s.cardId }));

    const ch = {
      id: makeNodeId('chap'),
      number: chapterCounter,
      title: cleanStr(beat.title) || `第 ${chapterCounter} 章`,
      status: mapBeatDraftStatusToChapterStatus(beat.draftStatus),
      summary: cleanBodyStr(beat.body),
      goalConflictOutcome: cleanBodyStr(beat.goalConflictOutcome),
      hook: cleanBodyStr(beat.hookAndExpectation),
      infoGapShift: cleanBodyStr(beat.infoGapShift),
      linkedBeatId: cleanStr(beat.id),
      cardSlots: slots,
      scenes: [
        {
          id: makeNodeId('scn'),
          title: '场一 · 节拍主场景',
          locationId: primaryLoc,
          cardRefs: sceneRefs,
          plot: cleanBodyStr(beat.goalConflictOutcome),
          turn: cleanBodyStr(beat.hookAndExpectation)
        }
      ],
      updatedAt: new Date().toISOString()
    };
    chapterCounter += 1;
    chaptersByVol.get(volName).push(ch);
  }

  return {
    version: 1,
    parts: [
      {
        id: makeNodeId('part'),
        title: '第一部',
        summary: '按现有分卷词典与双轨排章板自动生成的初始卷章骨架。',
        collapsed: false,
        volumes: volumeOrder.map((volTitle) => ({
          id: makeNodeId('vol'),
          title: volTitle,
          summary: '',
          collapsed: false,
          chapters: chaptersByVol.get(volTitle) || []
        }))
      }
    ]
  };
}

export function syncChapterToBeat(chapter, volumeTitle, cards = {}, dictionary = {}) {
  const ch = normalizeChapter(chapter, 1);
  const nextCards = cloneCardsMap(cards);
  const nextDictionary = cloneValue(dictionary || {});
  if (!Array.isArray(nextDictionary.volumes)) nextDictionary.volumes = [];

  const cleanVol = cleanStr(volumeTitle);
  if (cleanVol && !nextDictionary.volumes.includes(cleanVol)) {
    nextDictionary.volumes.push(cleanVol);
  }

  const charIds = new Set();
  const locIds = new Set();
  const facIds = new Set();
  const ruleIds = new Set();
  const cluePlantIds = new Set();
  const cluePayoffIds = new Set();

  const collectRef = (typeKey, cardId) => {
    const cid = cleanStr(cardId);
    if (!cid) return;
    if (typeKey === 'char') charIds.add(cid);
    else if (typeKey === 'loc') locIds.add(cid);
    else if (typeKey === 'fac') facIds.add(cid);
    else if (typeKey === 'rule') ruleIds.add(cid);
  };

  for (const slot of ch.cardSlots) {
    collectRef(slot.typeKey, slot.cardId);
    if (slot.typeKey === 'clue') {
      if (slot.clueAction === 'plant') cluePlantIds.add(slot.cardId);
      else if (slot.clueAction === 'payoff') cluePayoffIds.add(slot.cardId);
    }
  }
  for (const sc of ch.scenes) {
    if (sc.locationId) locIds.add(sc.locationId);
    for (const ref of sc.cardRefs) collectRef(ref.typeKey, ref.cardId);
  }

  const now = new Date().toISOString();
  const beats = nextCards.beat || [];
  let targetIdx = ch.linkedBeatId ? beats.findIndex((b) => b.id === ch.linkedBeatId) : -1;
  let created = false;
  let beatId = ch.linkedBeatId;

  const sceneDigest = ch.scenes
    .map((sc, i) => `${i + 1}. ${sc.title}${sc.plot ? `：${sc.plot}` : ''}`)
    .join('\n');
  const computedGoal =
    cleanStr(ch.goalConflictOutcome) ||
    cleanStr(ch.summary) ||
    (ch.scenes[0]?.plot ? cleanStr(ch.scenes[0].plot) : '');

  if (targetIdx === -1) {
    beatId = generateLocalCardId('beat', beats);
    const maxOrder = beats.reduce((max, b) => Math.max(max, Number(b?.order) || 0), 0);
    const newBeat = {
      id: beatId,
      code: `BEAT-${beats.length + 1}`,
      title: ch.title || `第 ${ch.number} 章`,
      order: maxOrder + 10,
      volume: cleanVol,
      worldTrack: nextDictionary.worldTracks?.[0] || '',
      inWorldTime: '',
      granularity: ch.status === '已落正文' ? '已落正文' : '细纲章节',
      draftStatus: mapChapterStatusToBeatDraftStatus(ch.status),
      localFileRef: '',
      goalConflictOutcome: computedGoal,
      hookAndExpectation: cleanBodyStr(ch.hook || ch.scenes[ch.scenes.length - 1]?.turn || ''),
      infoGapShift: cleanBodyStr(ch.infoGapShift),
      locIds: [...locIds],
      charIds: [...charIds],
      facIds: [...facIds],
      ruleIds: [...ruleIds],
      maturity: '💡 灵感孵化',
      body: sceneDigest || ch.summary || '',
      createdAt: now,
      updatedAt: now
    };
    beats.push(newBeat);
    created = true;
  } else {
    const prev = beats[targetIdx];
    beats[targetIdx] = {
      ...prev,
      title: ch.title || prev.title,
      volume: cleanVol || prev.volume || '',
      draftStatus: mapChapterStatusToBeatDraftStatus(ch.status),
      goalConflictOutcome: computedGoal || prev.goalConflictOutcome || '',
      hookAndExpectation: ch.hook || prev.hookAndExpectation || '',
      infoGapShift: ch.infoGapShift || prev.infoGapShift || '',
      locIds: [...locIds],
      charIds: [...charIds],
      facIds: [...facIds],
      ruleIds: [...ruleIds],
      body: sceneDigest || prev.body || '',
      updatedAt: now
    };
    beatId = prev.id;
  }

  // 同步章内明确标记「埋设 / 回收」的伏笔卡节点
  for (const clue of nextCards.clue || []) {
    if (!clue?.id) continue;
    const planted = new Set(Array.isArray(clue.plantedBeatIds) ? clue.plantedBeatIds : []);
    const payoff = new Set(Array.isArray(clue.payoffBeatIds) ? clue.payoffBeatIds : []);
    let touched = false;
    if (cluePlantIds.has(clue.id) && !planted.has(beatId)) {
      planted.add(beatId);
      touched = true;
    }
    if (cluePayoffIds.has(clue.id) && !payoff.has(beatId)) {
      payoff.add(beatId);
      touched = true;
    }
    if (touched) {
      clue.plantedBeatIds = [...planted];
      clue.payoffBeatIds = [...payoff];
      clue.updatedAt = now;
    }
  }

  return { nextCards, nextDictionary, beatId, created };
}

export function pullBeatIntoChapter(chapter, beat, clues = []) {
  if (!chapter || !beat) return chapter;
  const next = normalizeChapter(chapter, chapter.number || 1);
  next.title = cleanStr(beat.title) || next.title;
  next.linkedBeatId = cleanStr(beat.id);
  next.status = mapBeatDraftStatusToChapterStatus(beat.draftStatus);
  if (beat.goalConflictOutcome) next.goalConflictOutcome = cleanBodyStr(beat.goalConflictOutcome);
  if (beat.hookAndExpectation) next.hook = cleanBodyStr(beat.hookAndExpectation);
  if (beat.infoGapShift) next.infoGapShift = cleanBodyStr(beat.infoGapShift);
  if (!next.summary && beat.body) next.summary = cleanBodyStr(beat.body);

  const beatSlots = extractSlotsFromBeat(beat, clues);
  const existingByCard = new Map(next.cardSlots.map((s) => [s.cardId, s]));
  for (const bs of beatSlots) {
    if (!existingByCard.has(bs.cardId)) {
      next.cardSlots.push(bs);
    } else if (bs.typeKey === 'clue' && bs.clueAction) {
      existingByCard.get(bs.cardId).clueAction = bs.clueAction;
    }
  }
  next.updatedAt = new Date().toISOString();
  return next;
}

export function collectChapterTabooText(chapter) {
  if (!chapter || typeof chapter !== 'object') return '';
  const parts = [
    chapter.title,
    chapter.summary,
    chapter.goalConflictOutcome,
    chapter.hook,
    chapter.infoGapShift
  ];
  for (const s of chapter.cardSlots || []) {
    if (s?.roleNote) parts.push(s.roleNote);
  }
  for (const sc of chapter.scenes || []) {
    if (sc?.title) parts.push(sc.title);
    if (sc?.plot) parts.push(sc.plot);
    if (sc?.turn) parts.push(sc.turn);
  }
  return parts.filter(Boolean).join('\n');
}
