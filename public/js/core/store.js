/**
 * 卡片工坊状态演算：双轨拍序重排、字段级 Diff 引擎、双面阵营判断（零外部依赖）
 */

import { CARD_TYPES, getCardType } from './schema.js';

export function cloneValue(value) {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item));
  if (value && typeof value === 'object') {
    const copy = {};
    for (const [k, v] of Object.entries(value)) {
      copy[k] = cloneValue(v);
    }
    return copy;
  }
  return value;
}

export function cloneCardsMap(cardsMap = {}) {
  const result = {};
  for (const typeDef of CARD_TYPES) {
    const list = Array.isArray(cardsMap[typeDef.key]) ? cardsMap[typeDef.key] : [];
    result[typeDef.key] = list.map((c) => cloneValue(c));
  }
  return result;
}

export function isDoubleAgent(charCard) {
  if (!charCard) return false;
  const surface = String(charCard.surfaceCampId || '').trim();
  const actual = String(charCard.actualCampId || '').trim();
  return Boolean(surface && actual && surface !== actual);
}

/**
 * 拖拽调整章节/节拍卡顺序并重算 10/20/30... 等差拍序
 */
export function reorderBeats(beats, sourceId, targetId) {
  const sorted = [...(Array.isArray(beats) ? beats : [])]
    .map((b) => cloneValue(b))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));

  const fromIdx = sorted.findIndex((b) => b.id === sourceId);
  const toIdx = sorted.findIndex((b) => b.id === targetId);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) {
    return { beats: sorted, changedOrders: [] };
  }

  const [moved] = sorted.splice(fromIdx, 1);
  sorted.splice(toIdx, 0, moved);

  const changedOrders = [];
  sorted.forEach((beat, index) => {
    const nextOrder = (index + 1) * 10;
    if (Number(beat.order) !== nextOrder) {
      changedOrders.push({
        id: beat.id,
        title: beat.title,
        fromOrder: Number(beat.order) || 0,
        toOrder: nextOrder
      });
      beat.order = nextOrder;
    }
  });

  return { beats: sorted, changedOrders };
}

function normalizeFieldValue(field, value) {
  if (field.type === 'number') {
    return value === '' || value === null || value === undefined ? null : Number(value);
  }
  if (field.type === 'multi_select' || (field.type === 'relation' && field.multiple)) {
    return Array.isArray(value) ? [...value].map(String).filter(Boolean).sort() : [];
  }
  return value == null ? '' : String(value);
}

function valuesEqual(field, a, b) {
  const na = normalizeFieldValue(field, a);
  const nb = normalizeFieldValue(field, b);
  if (Array.isArray(na) && Array.isArray(nb)) {
    if (na.length !== nb.length) return false;
    return na.every((item, idx) => item === nb[idx]);
  }
  return na === nb;
}

/**
 * 计算本地工作区与基线快照之间的精细字段级 Diff
 */
export function computeDiff(baseSnapshot, workingCards) {
  const created = [];
  const updated = [];
  const deleted = [];
  const baseCards = baseSnapshot?.cards || {};
  const nextCards = workingCards || {};

  for (const typeDef of CARD_TYPES) {
    const baseList = Array.isArray(baseCards[typeDef.key]) ? baseCards[typeDef.key] : [];
    const nextList = Array.isArray(nextCards[typeDef.key]) ? nextCards[typeDef.key] : [];

    const baseMap = new Map(baseList.map((c) => [c.id, c]));
    const nextMap = new Map(nextList.map((c) => [c.id, c]));

    for (const nextCard of nextList) {
      const baseCard = baseMap.get(nextCard.id);
      if (!baseCard) {
        created.push({
          typeKey: typeDef.key,
          typeName: typeDef.name,
          id: nextCard.id,
          title: nextCard.title || '(未命名)',
          card: cloneValue(nextCard)
        });
        continue;
      }

      const changes = [];
      for (const field of typeDef.fields) {
        if (!valuesEqual(field, baseCard[field.key], nextCard[field.key])) {
          changes.push({
            fieldKey: field.key,
            label: field.label,
            from: cloneValue(baseCard[field.key] ?? (field.multiple ? [] : '')),
            to: cloneValue(nextCard[field.key] ?? (field.multiple ? [] : ''))
          });
        }
      }

      const baseBody = String(baseCard.body || '');
      const nextBody = String(nextCard.body || '');
      if (baseCard._bodyLoaded !== false && baseBody !== nextBody) {
        changes.push({
          fieldKey: 'body',
          label: '卡片正文笔记',
          from: baseBody,
          to: nextBody
        });
      }

      if (changes.length > 0) {
        updated.push({
          typeKey: typeDef.key,
          typeName: typeDef.name,
          id: nextCard.id,
          title: nextCard.title || baseCard.title || '(未命名)',
          notionPageId: nextCard.notionPageId || baseCard.notionPageId || null,
          changes
        });
      }
    }

    for (const baseCard of baseList) {
      if (!nextMap.has(baseCard.id)) {
        deleted.push({
          typeKey: typeDef.key,
          typeName: typeDef.name,
          id: baseCard.id,
          title: baseCard.title || '(未命名)',
          notionPageId: baseCard.notionPageId || null
        });
      }
    }
  }

  return {
    created,
    updated,
    deleted,
    totalChanges: created.length + updated.length + deleted.length
  };
}

export function buildSyncPatch(baseSnapshot, workingCards, dictionary = null) {
  const diff = computeDiff(baseSnapshot, workingCards);
  return {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    projectName: baseSnapshot?.projectName || '《未命名新作》卡片工坊',
    baseUpdatedAt: baseSnapshot?.updatedAt || null,
    dictionary: dictionary ? cloneValue(dictionary) : cloneValue(baseSnapshot?.dictionary || {}),
    summary: {
      created: diff.created.length,
      updated: diff.updated.length,
      deleted: diff.deleted.length,
      totalChanges: diff.totalChanges
    },
    operations: diff
  };
}

/**
 * 为本地新建卡片生成可读的临时 ID 与序号
 */
export function generateLocalCardId(typeKey, existingList = []) {
  const typeDef = getCardType(typeKey);
  const prefix = typeDef ? typeDef.prefix : 'CARD';
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `local_${prefix.toLowerCase()}_${existingList.length + 1}_${rand}`;
}
