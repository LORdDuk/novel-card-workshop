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

/**
 * 扫描全库中引用指定目标卡片的反向关系列表（删卡预警与级联清理共用）
 */
export function findReverseReferences(cardsMap = {}, targetTypeKey, targetCardId) {
  const refs = [];
  if (!targetTypeKey || !targetCardId) return refs;

  for (const tDef of CARD_TYPES) {
    const list = Array.isArray(cardsMap[tDef.key]) ? cardsMap[tDef.key] : [];
    const relFields = tDef.fields.filter((f) => f.type === 'relation' && f.target === targetTypeKey);
    if (relFields.length === 0) continue;

    for (const card of list) {
      if (!card || (tDef.key === targetTypeKey && card.id === targetCardId)) continue;
      for (const f of relFields) {
        const val = card[f.key];
        const hit = f.multiple
          ? Array.isArray(val) && val.includes(targetCardId)
          : val === targetCardId;
        if (hit) {
          refs.push({
            typeKey: tDef.key,
            typeName: tDef.name,
            cardId: card.id,
            cardTitle: card.title || '(未命名)',
            fieldKey: f.key,
            fieldLabel: f.label
          });
        }
      }
    }
  }
  return refs;
}

/**
 * 级联删除卡片并自动解除全库中的反向关系引用，绝不留下悬空 ID
 */
export function deleteCardWithCascade(cardsMap = {}, targetTypeKey, targetCardId) {
  const nextCards = cloneCardsMap(cardsMap);
  const targetList = Array.isArray(nextCards[targetTypeKey]) ? nextCards[targetTypeKey] : [];
  const removedIndex = targetList.findIndex((c) => c.id === targetCardId);
  const removedCard = removedIndex !== -1 ? targetList[removedIndex] : null;
  nextCards[targetTypeKey] = targetList.filter((c) => c.id !== targetCardId);

  const clearedRefs = [];
  for (const tDef of CARD_TYPES) {
    const relFields = tDef.fields.filter((f) => f.type === 'relation' && f.target === targetTypeKey);
    if (relFields.length === 0) continue;
    for (const card of nextCards[tDef.key] || []) {
      for (const f of relFields) {
        if (f.multiple && Array.isArray(card[f.key]) && card[f.key].includes(targetCardId)) {
          const prevIndex = card[f.key].indexOf(targetCardId);
          card[f.key] = card[f.key].filter((id) => id !== targetCardId);
          clearedRefs.push({
            typeKey: tDef.key,
            cardId: card.id,
            cardTitle: card.title || '(未命名)',
            fieldKey: f.key,
            fieldLabel: f.label,
            multiple: true,
            prevIndex
          });
        } else if (!f.multiple && card[f.key] === targetCardId) {
          card[f.key] = '';
          clearedRefs.push({
            typeKey: tDef.key,
            cardId: card.id,
            cardTitle: card.title || '(未命名)',
            fieldKey: f.key,
            fieldLabel: f.label,
            multiple: false,
            prevIndex: -1
          });
        }
      }
    }
  }

  return { nextCards, removedCard, removedIndex, clearedRefs };
}

/**
 * 精准逆向恢复被删除的设定卡及其级联清理的关系引用（保留期间对其他卡片的编辑修改）
 */
export function restoreDeletedCardWithRefs(
  cardsMap = {},
  { typeKey, card, index = -1, clearedRefs = [] } = {}
) {
  const nextCards = cloneCardsMap(cardsMap);
  if (!typeKey || !card || !card.id) return nextCards;

  const list = Array.isArray(nextCards[typeKey]) ? nextCards[typeKey] : [];
  if (!list.some((c) => c.id === card.id)) {
    const restored = cloneValue(card);
    if (Number.isInteger(index) && index >= 0 && index <= list.length) {
      list.splice(index, 0, restored);
    } else {
      list.push(restored);
    }
    nextCards[typeKey] = list;
  }

  for (const ref of Array.isArray(clearedRefs) ? clearedRefs : []) {
    const owner = (nextCards[ref.typeKey] || []).find((c) => c.id === ref.cardId);
    if (!owner) continue;
    if (ref.multiple) {
      const arr = Array.isArray(owner[ref.fieldKey]) ? [...owner[ref.fieldKey]] : [];
      if (!arr.includes(card.id)) {
        if (Number.isInteger(ref.prevIndex) && ref.prevIndex >= 0 && ref.prevIndex <= arr.length) {
          arr.splice(ref.prevIndex, 0, card.id);
        } else {
          arr.push(card.id);
        }
        owner[ref.fieldKey] = arr;
      }
    } else if (!owner[ref.fieldKey]) {
      owner[ref.fieldKey] = card.id;
    }
  }

  return nextCards;
}

function buildSearchExcerpt(text, queryLower) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (!queryLower) return clean.slice(0, 88);
  const idx = clean.toLowerCase().indexOf(queryLower);
  if (idx === -1) return '';
  const start = Math.max(0, idx - 22);
  const end = Math.min(clean.length, idx + queryLower.length + 54);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

/**
 * 跨 7 类设定卡库零依赖全文搜索（按标题/别名/编码/字段与正文优先级排序）
 */
export function searchAllCards(cardsMap = {}, rawQuery = '', { showPrivate = true, limit = 36 } = {}) {
  const query = String(rawQuery || '').trim();
  const qLower = query.toLowerCase();
  const hits = [];

  for (const tDef of CARD_TYPES) {
    const list = Array.isArray(cardsMap[tDef.key]) ? cardsMap[tDef.key] : [];
    const shortType = tDef.name.replace(/与.+$/, '');

    for (const card of list) {
      if (!card) continue;
      const title = String(card.title || '(未命名)');
      const alias = String(card.alias || '');
      const code = String(card.code || '');

      let score = 0;
      let snippet = '';

      if (!qLower) {
        score = 1;
        const fallbackField = tDef.fields.find((f) => f.key !== 'title' && typeof card[f.key] === 'string' && card[f.key].trim());
        snippet = buildSearchExcerpt((fallbackField && card[fallbackField.key]) || card.body || '', '');
      } else {
        if (title.toLowerCase().includes(qLower)) {
          score = title.toLowerCase().startsWith(qLower) ? 120 : 100;
        } else if (alias.toLowerCase().includes(qLower) || code.toLowerCase().includes(qLower)) {
          score = 80;
          snippet = [code, alias].filter(Boolean).join(' · ');
        }

        const searchableValues = [];
        for (const f of tDef.fields) {
          if (f.key === 'title' || f.type === 'relation') continue;
          if (!showPrivate && f.key === 'privateScale') continue;
          const v = card[f.key];
          if (Array.isArray(v)) searchableValues.push(v.join(' '));
          else if (v != null && v !== '') searchableValues.push(String(v));
        }
        if (card.body) searchableValues.push(String(card.body));
        if (Array.isArray(card.gallery)) {
          card.gallery.forEach((g) => {
            if (g?.caption) searchableValues.push(String(g.caption));
          });
        }

        for (const val of searchableValues) {
          const ex = buildSearchExcerpt(val, qLower);
          if (ex) {
            if (score === 0) score = 50;
            if (!snippet) snippet = ex;
            break;
          }
        }
        if (!snippet && score > 0) {
          const fallbackField = tDef.fields.find((f) => f.key !== 'title' && typeof card[f.key] === 'string' && card[f.key].trim());
          snippet = buildSearchExcerpt((fallbackField && card[fallbackField.key]) || card.body || '', '');
        }
      }

      if (score > 0) {
        hits.push({
          score,
          typeKey: tDef.key,
          typeName: shortType,
          id: card.id,
          title,
          snippet,
          card
        });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'zh-Hans-CN'));
  return hits.slice(0, limit);
}
