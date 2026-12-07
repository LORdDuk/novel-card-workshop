/**
 * 关系图谱纯数据建模、多维过滤与子图抽样引擎（浏览器与 Node 单测通用，零 DOM 依赖）
 */

import { isDoubleAgent } from './store.js';
import { getCardType } from './schema.js';

export const CORE_CHARACTER_ROLES = new Set(['主角', '核心配角', '关键对手', '幕后推手']);
export const MAX_EGO_SECOND_HOP_NODES = 24;
export const CAMP_ACCENT_PALETTE = [
  '#2F6A57',
  '#5B538F',
  '#B46B1E',
  '#B94437',
  '#7A6B5D',
  '#2D6A8A',
  '#8B4B72',
  '#5A7536'
];

export function shortenCampLabel(title = '') {
  const raw = String(title || '').trim();
  if (!raw) return '未定';
  const firstSeg = raw.split(/[\/／]/)[0].trim() || raw;
  if (firstSeg.length > 4 && firstSeg.endsWith('阵营')) {
    return firstSeg.slice(0, -2);
  }
  return firstSeg;
}

export const LENS_DEFS = [
  { key: 'power', label: '权力与人物', desc: '零飞线阵营名录与颜色共鸣：空阵营折叠于顶部，成员整行展示不截断，用阵营色点与分组汇总直指暗桩去向。' },
  { key: 'world', label: '人物与舞台', desc: '对照「地域 → 角色 → 器物与规则」，静止态隐藏绕行折线，聚焦核心覆盖盲区。' },
  { key: 'plot', label: '剧情与伏笔', desc: '按卷次/拍序对照「节拍 → 伏笔 → 涉事角色」，识别未埋设或未回收的悬念。' },
  { key: 'ego', label: '单卡透视', desc: '以任意一张卡片为中心，支持 1 跳 / 2 跳跨七维漫游（双击邻居即可跳转中心）。' }
];

export function normalizeGraphRuntime(rt) {
  const src = rt && typeof rt === 'object' ? rt : {};
  if (!['power', 'world', 'plot', 'ego'].includes(src.lens)) src.lens = 'power';
  if (src.focusId === undefined) src.focusId = null;
  if (src.egoId === undefined) src.egoId = null;
  src.egoDepth = src.egoDepth === 2 ? 2 : 1;
  src.panX = Number.isFinite(src.panX) ? src.panX : 0;
  src.panY = Number.isFinite(src.panY) ? src.panY : 0;
  src.scale = Number.isFinite(src.scale) ? src.scale : 1;
  if (src._listenerAbort === undefined) src._listenerAbort = null;

  src.campFilter = typeof src.campFilter === 'string' ? src.campFilter : '';
  src.realmFilter = typeof src.realmFilter === 'string' ? src.realmFilter : '';
  src.query = typeof src.query === 'string' ? src.query : '';
  src.coreOnly = Boolean(src.coreOnly);
  src.spyOnly = Boolean(src.spyOnly);
  src.hideIsolated = Boolean(src.hideIsolated);
  src.subgraphOnly = Boolean(src.subgraphOnly);
  src.showAllSpyLinks = Boolean(src.showAllSpyLinks);
  src.showBypassEdges = Boolean(src.showBypassEdges);
  src.showAllHighlights = Boolean(src.showAllHighlights);
  src.collapsedCamps =
    src.collapsedCamps && typeof src.collapsedCamps === 'object' && !Array.isArray(src.collapsedCamps)
      ? src.collapsedCamps
      : {};
  return src;
}

export function hasActiveGraphFilters(rt = {}) {
  return Boolean(
    rt.campFilter ||
      rt.realmFilter ||
      (rt.query && rt.query.trim()) ||
      rt.coreOnly ||
      rt.spyOnly ||
      rt.hideIsolated ||
      rt.subgraphOnly
  );
}

export function resetGraphFilters(rt) {
  if (!rt) return;
  rt.campFilter = '';
  rt.realmFilter = '';
  rt.query = '';
  rt.coreOnly = false;
  rt.spyOnly = false;
  rt.hideIsolated = false;
  rt.subgraphOnly = false;
}

export function collectAllEdges(cards = {}, cardIndex = new Map()) {
  const edges = [];
  const seen = new Set();

  const add = (from, to, label, opts = {}) => {
    if (!from || !to || from === to) return;
    if (!cardIndex.has(from) || !cardIndex.has(to)) return;
    const key = `${from}->${to}:${label}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({
      from,
      to,
      label,
      accent: Boolean(opts.accent),
      dashedMuted: Boolean(opts.dashedMuted)
    });
  };

  for (const fac of cards.fac || []) {
    add(fac.id, fac.campId, '所属阵营');
    (fac.baseLocIds || []).forEach((lid) => add(fac.id, lid, '据点地域'));
  }

  for (const rule of cards.rule || []) {
    (rule.locIds || []).forEach((lid) => add(rule.id, lid, '关联地域', { dashedMuted: true }));
  }

  for (const ch of cards.char || []) {
    (ch.factionIds || []).forEach((fid) => add(ch.id, fid, '所属势力'));
    if (isDoubleAgent(ch)) {
      add(ch.id, ch.surfaceCampId, '表面阵营');
      add(ch.id, ch.actualCampId, '实际阵营', { accent: true });
    } else {
      add(ch.id, ch.actualCampId || ch.surfaceCampId, '归属阵营');
    }
    (ch.locIds || []).forEach((lid) => add(ch.id, lid, '常驻地域'));
    (ch.ruleIds || []).forEach((rid) => add(ch.id, rid, '关联器物'));
  }

  for (const beat of cards.beat || []) {
    (beat.locIds || []).forEach((lid) => add(beat.id, lid, '发生地域'));
    (beat.charIds || []).forEach((cid) => add(beat.id, cid, '登场角色'));
    (beat.facIds || []).forEach((fid) => add(beat.id, fid, '涉事势力'));
    (beat.ruleIds || []).forEach((rid) => add(beat.id, rid, '涉及器物'));
  }

  for (const clue of cards.clue || []) {
    (clue.plantedBeatIds || []).forEach((bid) => add(clue.id, bid, '埋设节拍', { accent: true }));
    (clue.payoffBeatIds || []).forEach((bid) => add(clue.id, bid, '回收节拍'));
    (clue.charIds || []).forEach((cid) => add(clue.id, cid, '涉事角色'));
    (clue.facIds || []).forEach((fid) => add(clue.id, fid, '涉事势力'));
    (clue.campIds || []).forEach((campId) => add(clue.id, campId, '涉事阵营'));
    (clue.ruleIds || []).forEach((rid) => add(clue.id, rid, '涉事器物'));
  }

  return edges;
}

export function collectGraphFilterOptions(cards = {}, dictionary = {}) {
  const camps = (cards.camp || []).map((c) => ({
    id: c.id,
    title: c.title || '(未命名)',
    code: c.code || ''
  }));

  const realmSet = new Set();
  for (const r of dictionary?.realms || []) {
    if (String(r || '').trim()) realmSet.add(String(r).trim());
  }
  for (const c of cards.camp || []) {
    for (const r of c.activeRealms || []) {
      if (String(r || '').trim()) realmSet.add(String(r).trim());
    }
  }
  for (const l of cards.loc || []) {
    if (String(l.realm || '').trim()) realmSet.add(String(l.realm).trim());
  }

  const volumeSet = new Set();
  for (const v of dictionary?.volumes || []) {
    if (String(v || '').trim()) volumeSet.add(String(v).trim());
  }
  for (const b of cards.beat || []) {
    if (String(b.volume || '').trim()) volumeSet.add(String(b.volume).trim());
  }

  return {
    camps,
    realms: Array.from(realmSet),
    volumes: Array.from(volumeSet)
  };
}

export function computeFocusNeighbors(activeId, edges = [], depth = 1) {
  const nodeIds = new Set();
  const hopMap = new Map();
  if (!activeId) return { nodeIds, hopMap };

  const maxDepth = Math.max(1, Math.min(2, Number(depth) || 1));
  const adj = new Map();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from);
  }

  nodeIds.add(activeId);
  hopMap.set(activeId, 0);
  const queue = [{ id: activeId, hop: 0 }];

  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur.hop >= maxDepth) continue;
    for (const nextId of adj.get(cur.id) || []) {
      if (hopMap.has(nextId)) continue;
      const nextHop = cur.hop + 1;
      hopMap.set(nextId, nextHop);
      nodeIds.add(nextId);
      queue.push({ id: nextId, hop: nextHop });
    }
  }

  return { nodeIds, hopMap };
}

function buildDegreeMap(edges = []) {
  const counts = new Map();
  for (const e of edges) {
    counts.set(e.from, (counts.get(e.from) || 0) + 1);
    counts.set(e.to, (counts.get(e.to) || 0) + 1);
  }
  return counts;
}

function cardMatchesQuery(card, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q) return true;
  const hay = [card?.title, card?.alias, card?.code, card?.role, card?.facType, card?.locType, card?.category]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

export function isCoreCharacter(ch) {
  const role = String(ch?.role || '').trim();
  return !role || CORE_CHARACTER_ROLES.has(role);
}

function getCardRealms(card, typeKey, cardIndex) {
  const set = new Set();
  if (!card) return set;
  if (typeKey === 'camp') {
    (card.activeRealms || []).forEach((r) => r && set.add(r));
  } else if (typeKey === 'loc') {
    if (card.realm) set.add(card.realm);
  } else if (typeKey === 'fac') {
    (card.baseLocIds || []).forEach((lid) => {
      const r = cardIndex.get(lid)?.realm;
      if (r) set.add(r);
    });
    if (card.campId) {
      const c = cardIndex.get(card.campId);
      (c?.activeRealms || []).forEach((r) => r && set.add(r));
    }
  } else if (typeKey === 'rule' || typeKey === 'beat') {
    (card.locIds || []).forEach((lid) => {
      const r = cardIndex.get(lid)?.realm;
      if (r) set.add(r);
    });
  } else if (typeKey === 'char') {
    (card.locIds || []).forEach((lid) => {
      const r = cardIndex.get(lid)?.realm;
      if (r) set.add(r);
    });
    (card.factionIds || []).forEach((fid) => {
      const fac = cardIndex.get(fid);
      (fac?.baseLocIds || []).forEach((lid) => {
        const r = cardIndex.get(lid)?.realm;
        if (r) set.add(r);
      });
    });
  }
  return set;
}

function getCardCamps(card, typeKey, cardIndex) {
  const set = new Set();
  if (!card) return set;
  if (typeKey === 'camp') {
    set.add(card.id);
  } else if (typeKey === 'fac') {
    if (card.campId) set.add(card.campId);
  } else if (typeKey === 'char') {
    if (card.surfaceCampId) set.add(card.surfaceCampId);
    if (card.actualCampId) set.add(card.actualCampId);
    (card.factionIds || []).forEach((fid) => {
      const cid = cardIndex.get(fid)?.campId;
      if (cid) set.add(cid);
    });
  } else if (typeKey === 'clue') {
    (card.campIds || []).forEach((cid) => cid && set.add(cid));
    (card.facIds || []).forEach((fid) => {
      const cid = cardIndex.get(fid)?.campId;
      if (cid) set.add(cid);
    });
    (card.charIds || []).forEach((charId) => {
      const ch = cardIndex.get(charId);
      if (ch) getCardCamps(ch, 'char', cardIndex).forEach((cid) => set.add(cid));
    });
  } else if (typeKey === 'beat') {
    (card.facIds || []).forEach((fid) => {
      const cid = cardIndex.get(fid)?.campId;
      if (cid) set.add(cid);
    });
    (card.charIds || []).forEach((charId) => {
      const ch = cardIndex.get(charId);
      if (ch) getCardCamps(ch, 'char', cardIndex).forEach((cid) => set.add(cid));
    });
  } else if (typeKey === 'loc' || typeKey === 'rule') {
    // Allow campFilter in world lens via connected characters/factions
    for (const other of cardIndex.values()) {
      if (other._typeKey === 'char') {
        const arr = typeKey === 'loc' ? other.locIds || [] : other.ruleIds || [];
        if (arr.includes(card.id)) {
          getCardCamps(other, 'char', cardIndex).forEach((cid) => set.add(cid));
        }
      } else if (other._typeKey === 'fac' && typeKey === 'loc') {
        if ((other.baseLocIds || []).includes(card.id) && other.campId) {
          set.add(other.campId);
        }
      }
    }
  }
  return set;
}

/**
 * 方案 A：构建「权力与人物」阵营嵌套分区板模型
 */
export function buildPowerBoardModel(cards = {}, cardIndex = new Map(), allEdges = [], rawRt = {}) {
  const rt = normalizeGraphRuntime({ ...rawRt, collapsedCamps: { ...(rawRt?.collapsedCamps || {}) } });
  const camps = cards.camp || [];
  const facs = cards.fac || [];
  const chars = cards.char || [];
  const totalSourceNodes = camps.length + facs.length + chars.length;

  const degreeMap = buildDegreeMap(allEdges);
  const q = rt.query.trim().toLowerCase();
  const useSubgraph = Boolean(rt.subgraphOnly && rt.focusId && cardIndex.has(rt.focusId));
  const subgraphIds = useSubgraph ? computeFocusNeighbors(rt.focusId, allEdges, 1).nodeIds : null;

  const passesBaseStructural = (id) => {
    if (rt.hideIsolated && (degreeMap.get(id) || 0) === 0) return false;
    if (subgraphIds && !subgraphIds.has(id)) return false;
    return true;
  };

  // 1. 先筛选角色
  const keptChars = [];
  const keptCharSet = new Set();

  for (const ch of chars) {
    if (!passesBaseStructural(ch.id)) continue;
    if (rt.coreOnly && !isCoreCharacter(ch)) continue;
    if (rt.spyOnly && !isDoubleAgent(ch)) continue;
    if (rt.realmFilter && !getCardRealms(ch, 'char', cardIndex).has(rt.realmFilter)) continue;

    const charCamps = getCardCamps(ch, 'char', cardIndex);
    if (rt.campFilter && !charCamps.has(rt.campFilter)) continue;

    if (q) {
      const selfHit = cardMatchesQuery(ch, q);
      const facHit = (ch.factionIds || []).some((fid) => cardMatchesQuery(cardIndex.get(fid), q));
      const campHit = Array.from(charCamps).some((cid) => cardMatchesQuery(cardIndex.get(cid), q));
      if (!selfHit && !facHit && !campHit) continue;
    }

    keptChars.push(ch);
    keptCharSet.add(ch.id);
  }

  // 2. 确定保留的势力
  const keptFacs = [];
  const keptFacSet = new Set();

  for (const f of facs) {
    if (!passesBaseStructural(f.id)) continue;

    const hasKeptMember = keptChars.some((ch) => (ch.factionIds || []).includes(f.id));
    if (rt.spyOnly && !hasKeptMember) continue;

    if (rt.campFilter && f.campId !== rt.campFilter && !hasKeptMember) continue;
    if (rt.realmFilter && !getCardRealms(f, 'fac', cardIndex).has(rt.realmFilter) && !hasKeptMember) continue;

    if (q) {
      const selfHit = cardMatchesQuery(f, q);
      const campHit = f.campId ? cardMatchesQuery(cardIndex.get(f.campId), q) : false;
      if (!selfHit && !campHit && !hasKeptMember) continue;
    }

    keptFacs.push(f);
    keptFacSet.add(f.id);
  }

  // 3. 确定保留的阵营（确保跨阵营暗桩目的阵营在上下文里也保底存在，从而画出完整弧线）
  const spyTargetCampIds = new Set();
  for (const ch of keptChars) {
    if (isDoubleAgent(ch) && ch.actualCampId && cardIndex.has(ch.actualCampId)) {
      spyTargetCampIds.add(ch.actualCampId);
    }
    if (isDoubleAgent(ch) && ch.surfaceCampId && cardIndex.has(ch.surfaceCampId)) {
      spyTargetCampIds.add(ch.surfaceCampId);
    }
  }

  const keptCamps = [];
  const keptCampSet = new Set();
  for (const c of camps) {
    if (rt.hideIsolated && (degreeMap.get(c.id) || 0) === 0 && !spyTargetCampIds.has(c.id)) continue;
    if (subgraphIds && !subgraphIds.has(c.id) && !spyTargetCampIds.has(c.id)) continue;

    const hasFac = keptFacs.some((f) => f.campId === c.id);
    const hasChar = keptChars.some((ch) => getCardCamps(ch, 'char', cardIndex).has(c.id));
    const isSpyEndpoint = spyTargetCampIds.has(c.id);

    if (rt.spyOnly && !isSpyEndpoint) continue;
    if (rt.campFilter && c.id !== rt.campFilter && !isSpyEndpoint && !hasChar) continue;
    if (rt.realmFilter && !getCardRealms(c, 'camp', cardIndex).has(rt.realmFilter) && !hasFac && !hasChar && !isSpyEndpoint) {
      continue;
    }
    if (q && !cardMatchesQuery(c, q) && !hasFac && !hasChar && !isSpyEndpoint) continue;

    keptCamps.push(c);
    keptCampSet.add(c.id);
  }

  // 4. 构建阵营分区并归位势力与角色（每个角色只出现一次，杜绝 ID 重复）
  const UNALIGNED_ID = '__unaligned__';
  const campColorMap = new Map();
  camps.forEach((c, idx) => {
    campColorMap.set(c.id, CAMP_ACCENT_PALETTE[idx % CAMP_ACCENT_PALETTE.length]);
  });

  const zoneMap = new Map();
  const zones = [];

  for (const camp of keptCamps) {
    const zone = {
      id: camp.id,
      isVirtual: false,
      camp,
      title: camp.title || '(未命名阵营)',
      shortTitle: shortenCampLabel(camp.title || '(未命名阵营)'),
      accentColor: campColorMap.get(camp.id) || CAMP_ACCENT_PALETTE[0],
      code: camp.code || '',
      collapsed: Boolean(rt.collapsedCamps?.[camp.id]),
      factions: [],
      independentChars: [],
      totalChars: 0,
      spyCount: 0,
      incomingSpyCount: 0
    };
    zones.push(zone);
    zoneMap.set(zone.id, zone);
  }

  const virtualZone = {
    id: UNALIGNED_ID,
    isVirtual: true,
    camp: null,
    title: '游离势力与未定归属',
    shortTitle: '未定归属',
    accentColor: '#7A6B5D',
    code: 'UNALIGNED',
    collapsed: Boolean(rt.collapsedCamps?.[UNALIGNED_ID]),
    factions: [],
    independentChars: [],
    totalChars: 0,
    spyCount: 0,
    incomingSpyCount: 0
  };
  zoneMap.set(UNALIGNED_ID, virtualZone);

  const facContainerMap = new Map();
  for (const fac of keptFacs) {
    const targetZoneId = fac.campId && zoneMap.has(fac.campId) ? fac.campId : UNALIGNED_ID;
    const facEntry = {
      id: fac.id,
      fac,
      title: fac.title || '(未命名势力)',
      tier: fac.tier || '',
      facType: fac.facType || '',
      zoneId: targetZoneId,
      chars: []
    };
    zoneMap.get(targetZoneId).factions.push(facEntry);
    facContainerMap.set(fac.id, facEntry);
  }

  const spyLinks = [];
  const visibleNodeIds = new Set([...keptCampSet, ...keptFacSet, ...keptCharSet]);

  for (const ch of keptChars) {
    const isSpy = isDoubleAgent(ch);
    const visFacEntries = (ch.factionIds || []).map((fid) => facContainerMap.get(fid)).filter(Boolean);

    // 选择角色所在的主阵营容器：暗桩以表面阵营优先，其余优先主所属势力所在阵营
    let primaryZoneId = UNALIGNED_ID;
    if (isSpy && ch.surfaceCampId && zoneMap.has(ch.surfaceCampId)) {
      primaryZoneId = ch.surfaceCampId;
    } else if (visFacEntries.length > 0) {
      primaryZoneId = visFacEntries[0].zoneId;
    } else if (ch.actualCampId && zoneMap.has(ch.actualCampId)) {
      primaryZoneId = ch.actualCampId;
    } else if (ch.surfaceCampId && zoneMap.has(ch.surfaceCampId)) {
      primaryZoneId = ch.surfaceCampId;
    }

    const matchingFac = visFacEntries.find((fe) => fe.zoneId === primaryZoneId) || null;
    const extraFactions = visFacEntries.filter((fe) => fe !== matchingFac);
    const actualCampCard = isSpy && ch.actualCampId ? cardIndex.get(ch.actualCampId) : null;
    const surfaceCampCard = ch.surfaceCampId ? cardIndex.get(ch.surfaceCampId) : null;

    const actualCampTitle = actualCampCard?.title || '未定阵营';
    const actualCampColor =
      isSpy && ch.actualCampId ? campColorMap.get(ch.actualCampId) || '#B94437' : '';
    const surfaceCampTitle = surfaceCampCard?.title || '';
    const primaryZone = zoneMap.get(primaryZoneId);

    const charItem = {
      id: ch.id,
      card: ch,
      title: ch.title || '(未命名角色)',
      role: ch.role || '',
      code: ch.code || '',
      isSpy,
      isCore: isCoreCharacter(ch),
      zoneId: primaryZoneId,
      facId: matchingFac?.id || null,
      extraFactionCount: extraFactions.length,
      extraFactionNames: extraFactions.map((fe) => fe.title),
      surfaceCampTitle,
      surfaceCampShortTitle: shortenCampLabel(surfaceCampTitle || primaryZone?.title || ''),
      actualCampId: ch.actualCampId || '',
      actualCampTitle,
      actualCampShortTitle: isSpy ? shortenCampLabel(actualCampTitle) : '',
      actualCampColor
    };

    if (matchingFac) {
      matchingFac.chars.push(charItem);
    } else {
      primaryZone.independentChars.push(charItem);
    }
    primaryZone.totalChars += 1;

    if (isSpy) {
      primaryZone.spyCount += 1;
      if (ch.actualCampId && keptCampSet.has(ch.actualCampId) && ch.actualCampId !== primaryZoneId) {
        zoneMap.get(ch.actualCampId).incomingSpyCount += 1;
        spyLinks.push({
          charId: ch.id,
          charTitle: charItem.title,
          fromCampId: primaryZoneId,
          toCampId: ch.actualCampId,
          toCampTitle: charItem.actualCampTitle,
          label: '暗桩实属'
        });
      }
    }
  }

  if (virtualZone.factions.length > 0 || virtualZone.independentChars.length > 0) {
    zones.push(virtualZone);
  }

  const emptyZones = zones.filter((z) => !z.isVirtual && z.totalChars === 0);
  const populatedZones = zones.filter((z) =>
    z.isVirtual ? z.factions.length > 0 || z.independentChars.length > 0 : z.totalChars > 0
  );

  // 按视觉预估高度降序贪心分两栏（LPT），避免「长街市井阵营 vs 小阵营」出现巨型空白区
  const estimateZoneWeight = (z) =>
    z.collapsed ? 1.5 : 3 + z.factions.length * 1.4 + z.totalChars * 1.15;
  const colA = [];
  const colB = [];
  let weightA = 0;
  let weightB = 0;
  const weightedOrder = populatedZones
    .map((z, idx) => ({ z, idx, weight: estimateZoneWeight(z) }))
    .sort((a, b) => b.weight - a.weight || a.idx - b.idx);

  for (const item of weightedOrder) {
    if (populatedZones.length <= 1 || weightA <= weightB) {
      colA.push(item.z);
      weightA += item.weight;
    } else {
      colB.push(item.z);
      weightB += item.weight;
    }
  }
  const balancedColumns = colB.length > 0 ? [colA, colB] : [colA, []];

  // 按真实效力阵营聚合所有可见暗桩（供右侧分组汇总渲染）
  const spyGroupMap = new Map();
  for (const z of populatedZones) {
    const zoneChars = [
      ...z.factions.flatMap((fe) => fe.chars),
      ...z.independentChars
    ];
    for (const ch of zoneChars) {
      if (!ch.isSpy) continue;
      const key = ch.actualCampId || '__unknown__';
      if (!spyGroupMap.has(key)) {
        spyGroupMap.set(key, {
          actualCampId: ch.actualCampId || '',
          actualCampTitle: ch.actualCampTitle || '未定阵营',
          actualCampShortTitle: ch.actualCampShortTitle || '未定',
          accentColor: ch.actualCampColor || '#B94437',
          chars: []
        });
      }
      spyGroupMap.get(key).chars.push({
        id: ch.id,
        title: ch.title,
        role: ch.role,
        zoneId: ch.zoneId,
        surfaceCampTitle: ch.surfaceCampTitle || z.title,
        surfaceCampShortTitle: ch.surfaceCampShortTitle || z.shortTitle
      });
    }
  }
  const spyGroups = Array.from(spyGroupMap.values()).sort((a, b) => b.chars.length - a.chars.length);

  return {
    zones,
    emptyZones,
    populatedZones,
    balancedColumns,
    spyGroups,
    spyLinks,
    visibleNodeIds,
    totalSourceNodes,
    visibleNodeCount: visibleNodeIds.size
  };
}

export function makeGraphNode(card, typeKey, { isCenter = false, hop = null, cardW = 176, cardH = 54 } = {}) {
  const typeDef = getCardType(typeKey);
  const shortType = typeDef ? typeDef.name.replace(/与.+$/, '') : typeKey;
  return {
    id: card.id,
    typeKey,
    typeName: shortType,
    fullTypeName: typeDef?.name || shortType,
    title: card.title || '(未命名)',
    code: card.code || typeDef?.prefix || '',
    card,
    isCenter,
    hop,
    w: isCenter ? 204 : cardW,
    h: isCenter ? 74 : cardH,
    isSpy: typeKey === 'char' && isDoubleAgent(card),
    isOpenClue:
      typeKey === 'clue' &&
      card.status !== '已确认闭合' &&
      card.status !== '已废弃归档' &&
      !(card.payoffBeatIds || []).length
  };
}

function sortByConnectedBarycenter(targetNodes, refIndexMap, edgeList, fallbackMap = null) {
  const originalIdx = new Map(targetNodes.map((n, i) => [n.id, i]));
  const adj = new Map();

  for (const e of edgeList) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    if (!adj.has(e.to)) adj.set(e.to, []);
    adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from);
  }

  const scoreFor = (id) => {
    const neighbors = adj.get(id) || [];
    const vals = neighbors.map((nid) => refIndexMap.get(nid)).filter((v) => v !== undefined);
    if (vals.length > 0) return vals.reduce((s, v) => s + v, 0) / vals.length;
    if (fallbackMap) {
      const fb = neighbors.map((nid) => fallbackMap.get(nid)).filter((v) => v !== undefined);
      if (fb.length > 0) return fb.reduce((s, v) => s + v, 0) / fb.length + 0.05;
    }
    return 10000 + (originalIdx.get(id) ?? 0);
  };

  return [...targetNodes].sort((a, b) => {
    const diff = scoreFor(a.id) - scoreFor(b.id);
    if (Math.abs(diff) > 0.001) return diff;
    return (originalIdx.get(a.id) ?? 0) - (originalIdx.get(b.id) ?? 0);
  });
}

/**
 * 方案 B & C：构建 world / plot / ego 三透镜带过滤、2-hop 邻域与紧凑化场景模型
 */
export function buildFilteredLensScene(lens, cards = {}, cardIndex = new Map(), allEdges = [], rawRt = {}) {
  const rt = normalizeGraphRuntime(rawRt);
  const degreeMap = buildDegreeMap(allEdges);
  const q = rt.query.trim().toLowerCase();
  const useSubgraph = Boolean(lens !== 'ego' && rt.subgraphOnly && rt.focusId && cardIndex.has(rt.focusId));
  const subgraphIds = useSubgraph ? computeFocusNeighbors(rt.focusId, allEdges, 1).nodeIds : null;

  const columns = [];
  const edges = [];
  let totalSourceNodes = 0;
  let truncatedSecondHopCount = 0;

  const passesCommonFilter = (card, typeKey) => {
    if (!card) return false;
    if (rt.hideIsolated && (degreeMap.get(card.id) || 0) === 0) return false;
    if (subgraphIds && !subgraphIds.has(card.id)) return false;
    if (typeKey === 'char' && rt.coreOnly && !isCoreCharacter(card)) return false;
    if (rt.campFilter && !getCardCamps(card, typeKey, cardIndex).has(rt.campFilter)) return false;
    if (lens === 'plot') {
      if (rt.realmFilter && typeKey === 'beat' && card.volume !== rt.realmFilter) return false;
      if (rt.realmFilter && typeKey !== 'beat') {
        // 剧情透镜按卷次筛选时，关联的伏笔/角色在后一步由保留节拍拉通
      }
    } else if (rt.realmFilter && !getCardRealms(card, typeKey, cardIndex).has(rt.realmFilter)) {
      return false;
    }
    return true;
  };

  if (lens === 'world') {
    const srcLocs = cards.loc || [];
    const srcChars = cards.char || [];
    const srcRules = cards.rule || [];
    totalSourceNodes = srcLocs.length + srcChars.length + srcRules.length;

    let locs = srcLocs.filter((l) => passesCommonFilter(l, 'loc'));
    let chars = srcChars.filter((c) => passesCommonFilter(c, 'char'));
    let rules = srcRules.filter((r) => passesCommonFilter(r, 'rule'));

    if (q) {
      const charMatched = chars.filter((c) => cardMatchesQuery(c, q));
      const locMatched = locs.filter((l) => cardMatchesQuery(l, q));
      const ruleMatched = rules.filter((r) => cardMatchesQuery(r, q));

      const keepLoc = new Set(locMatched.map((x) => x.id));
      const keepChar = new Set(charMatched.map((x) => x.id));
      const keepRule = new Set(ruleMatched.map((x) => x.id));

      for (const c of charMatched) {
        (c.locIds || []).forEach((id) => keepLoc.add(id));
        (c.ruleIds || []).forEach((id) => keepRule.add(id));
      }
      for (const l of locMatched) {
        chars.forEach((c) => (c.locIds || []).includes(l.id) && keepChar.add(c.id));
        rules.forEach((r) => (r.locIds || []).includes(l.id) && keepRule.add(r.id));
      }
      for (const r of ruleMatched) {
        chars.forEach((c) => (c.ruleIds || []).includes(r.id) && keepChar.add(c.id));
        (r.locIds || []).forEach((id) => keepLoc.add(id));
      }

      locs = locs.filter((l) => keepLoc.has(l.id));
      chars = chars.filter((c) => keepChar.has(c.id));
      rules = rules.filter((r) => keepRule.has(r.id));
    }

    const locNodes = locs.map((l) => makeGraphNode(l, 'loc'));
    const charNodes = chars.map((c) => makeGraphNode(c, 'char'));
    const ruleNodes = rules.map((r) => makeGraphNode(r, 'rule'));
    const nodeSet = new Set([...locNodes, ...charNodes, ...ruleNodes].map((n) => n.id));

    const addEdge = (from, to, label, opts = {}) => {
      if (!from || !to || !nodeSet.has(from) || !nodeSet.has(to)) return;
      edges.push({
        from,
        to,
        label,
        accent: Boolean(opts.accent),
        dashedMuted: Boolean(opts.dashedMuted),
        bypass: Boolean(opts.bypass)
      });
    };

    for (const ch of chars) {
      (ch.locIds || []).forEach((lid) => addEdge(ch.id, lid, '常驻'));
      (ch.ruleIds || []).forEach((rid) => addEdge(ch.id, rid, '关联'));
    }
    for (const rule of rules) {
      (rule.locIds || []).forEach((lid) => addEdge(rule.id, lid, '关联地域', { bypass: true, dashedMuted: true }));
    }

    columns.push(
      { key: 'loc', title: '地域与地图', nodes: locNodes },
      { key: 'char', title: '角色', nodes: charNodes },
      { key: 'rule', title: '器物与规则', nodes: ruleNodes }
    );
  } else if (lens === 'plot') {
    const srcBeats = [...(cards.beat || [])].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    const srcClues = cards.clue || [];
    const relatedCharIds = new Set();
    for (const cl of srcClues) {
      (cl.charIds || []).forEach((cid) => relatedCharIds.add(cid));
    }
    const baseChars =
      relatedCharIds.size > 0 ? (cards.char || []).filter((c) => relatedCharIds.has(c.id)) : cards.char || [];
    totalSourceNodes = srcBeats.length + srcClues.length + baseChars.length;

    let beats = srcBeats.filter((b) => passesCommonFilter(b, 'beat'));
    const beatIdSet = new Set(beats.map((b) => b.id));

    let clues = srcClues.filter((cl) => {
      if (rt.hideIsolated && (degreeMap.get(cl.id) || 0) === 0) return false;
      if (subgraphIds && !subgraphIds.has(cl.id)) return false;
      if (rt.campFilter && !getCardCamps(cl, 'clue', cardIndex).has(rt.campFilter)) return false;
      if (rt.realmFilter) {
        const linkedBeats = [...(cl.plantedBeatIds || []), ...(cl.payoffBeatIds || [])];
        if (!linkedBeats.some((bid) => beatIdSet.has(bid))) return false;
      }
      return true;
    });

    const clueCharIds = new Set();
    clues.forEach((cl) => (cl.charIds || []).forEach((cid) => clueCharIds.add(cid)));

    let chars = baseChars.filter((c) => {
      if (rt.hideIsolated && (degreeMap.get(c.id) || 0) === 0) return false;
      if (subgraphIds && !subgraphIds.has(c.id)) return false;
      if (rt.coreOnly && !isCoreCharacter(c)) return false;
      if (rt.campFilter && !getCardCamps(c, 'char', cardIndex).has(rt.campFilter)) return false;
      if ((rt.realmFilter || rt.campFilter) && relatedCharIds.size > 0 && !clueCharIds.has(c.id)) return false;
      return true;
    });

    if (q) {
      const keepB = new Set(beats.filter((b) => cardMatchesQuery(b, q)).map((b) => b.id));
      const keepCl = new Set(clues.filter((cl) => cardMatchesQuery(cl, q)).map((cl) => cl.id));
      const keepCh = new Set(chars.filter((c) => cardMatchesQuery(c, q)).map((c) => c.id));

      for (const cl of clues) {
        const linkedBeats = [...(cl.plantedBeatIds || []), ...(cl.payoffBeatIds || [])];
        const touchesBeat = linkedBeats.some((id) => keepB.has(id));
        const touchesChar = (cl.charIds || []).some((id) => keepCh.has(id));
        if (keepCl.has(cl.id) || touchesBeat || touchesChar) {
          keepCl.add(cl.id);
          linkedBeats.forEach((id) => keepB.add(id));
          (cl.charIds || []).forEach((id) => keepCh.add(id));
        }
      }
      beats = beats.filter((b) => keepB.has(b.id));
      clues = clues.filter((cl) => keepCl.has(cl.id));
      chars = chars.filter((c) => keepCh.has(c.id));
    }

    const beatNodes = beats.map((b) => makeGraphNode(b, 'beat'));
    const clueNodes = clues.map((cl) => makeGraphNode(cl, 'clue'));
    const charNodes = chars.map((c) => makeGraphNode(c, 'char'));
    const nodeSet = new Set([...beatNodes, ...clueNodes, ...charNodes].map((n) => n.id));

    const addEdge = (from, to, label, opts = {}) => {
      if (!from || !to || !nodeSet.has(from) || !nodeSet.has(to)) return;
      edges.push({
        from,
        to,
        label,
        accent: Boolean(opts.accent),
        dashedMuted: Boolean(opts.dashedMuted),
        bypass: false
      });
    };

    for (const cl of clues) {
      (cl.plantedBeatIds || []).forEach((bid) => addEdge(bid, cl.id, '埋设', { accent: true }));
      (cl.payoffBeatIds || []).forEach((bid) => addEdge(bid, cl.id, '回收'));
      (cl.charIds || []).forEach((cid) => addEdge(cl.id, cid, '涉事角色'));
    }

    columns.push(
      { key: 'beat', title: '章节节拍', nodes: beatNodes },
      { key: 'clue', title: '伏笔与待定', nodes: clueNodes },
      { key: 'char', title: '涉事角色', nodes: charNodes }
    );
  } else {
    // lens === 'ego'
    const fallbackCard =
      cards.char?.[0] ||
      cards.fac?.[0] ||
      cards.camp?.[0] ||
      cards.beat?.[0] ||
      cards.clue?.[0] ||
      cards.loc?.[0] ||
      cards.rule?.[0] ||
      null;
    const egoId =
      (rt.egoId && cardIndex.has(rt.egoId) ? rt.egoId : null) ||
      (rt.focusId && cardIndex.has(rt.focusId) ? rt.focusId : null) ||
      fallbackCard?.id ||
      null;

    if (egoId && cardIndex.has(egoId)) {
      rt.egoId = egoId;
      const centerRaw = cardIndex.get(egoId);
      const centerNode = makeGraphNode(centerRaw, centerRaw._typeKey, { isCenter: true, hop: 0 });
      const leftGroupTypes = new Set(['camp', 'fac', 'loc', 'rule']);

      // 1-hop edges & neighbors
      const hop1Map = new Map();
      const hop1Edges = [];
      for (const e of allEdges) {
        if (e.from !== egoId && e.to !== egoId) continue;
        const otherId = e.from === egoId ? e.to : e.from;
        const otherCard = cardIndex.get(otherId);
        if (!otherCard) continue;
        if (rt.coreOnly && otherCard._typeKey === 'char' && !isCoreCharacter(otherCard)) continue;
        if (q && !cardMatchesQuery(otherCard, q) && !cardMatchesQuery(centerRaw, q)) continue;
        if (!hop1Map.has(otherId)) {
          hop1Map.set(otherId, makeGraphNode(otherCard, otherCard._typeKey, { hop: 1 }));
        }
        hop1Edges.push({ ...e, bypass: false, hop: 1 });
      }

      const left1 = [];
      const right1 = [];
      for (const node of hop1Map.values()) {
        if (leftGroupTypes.has(node.typeKey)) left1.push(node);
        else right1.push(node);
      }
      if (left1.length === 0 && right1.length >= 4) {
        const half = Math.ceil(right1.length / 2);
        left1.push(...right1.splice(0, half));
      } else if (right1.length === 0 && left1.length >= 4) {
        const half = Math.ceil(left1.length / 2);
        right1.push(...left1.splice(half));
      }

      edges.push(...hop1Edges);
      totalSourceNodes = 1 + hop1Map.size;

      if (rt.egoDepth === 2 && hop1Map.size > 0) {
        // 2-hop neighbors connected to 1-hop nodes
        const hop2Candidates = new Map();
        const hop2EdgePool = [];
        for (const e of allEdges) {
          const fromIn1 = hop1Map.has(e.from);
          const toIn1 = hop1Map.has(e.to);
          if (!fromIn1 && !toIn1) continue;
          const otherId = fromIn1 ? e.to : e.from;
          if (otherId === egoId || hop1Map.has(otherId)) continue;
          const otherCard = cardIndex.get(otherId);
          if (!otherCard) continue;
          if (rt.coreOnly && otherCard._typeKey === 'char' && !isCoreCharacter(otherCard)) continue;
          if (q && !cardMatchesQuery(otherCard, q)) continue;

          if (!hop2Candidates.has(otherId)) {
            hop2Candidates.set(otherId, {
              card: otherCard,
              score: degreeMap.get(otherId) || 1,
              viaLeft: 0,
              viaRight: 0
            });
          }
          const rec = hop2Candidates.get(otherId);
          const hop1Anchor = hop1Map.get(fromIn1 ? e.from : e.to);
          if (left1.includes(hop1Anchor)) rec.viaLeft += 1;
          else rec.viaRight += 1;
          rec.score += 5;
          hop2EdgePool.push({ ...e, bypass: false, hop: 2 });
        }

        const sortedHop2 = Array.from(hop2Candidates.values()).sort((a, b) => b.score - a.score);
        totalSourceNodes += sortedHop2.length;
        truncatedSecondHopCount = Math.max(0, sortedHop2.length - MAX_EGO_SECOND_HOP_NODES);
        const keptHop2 = sortedHop2.slice(0, MAX_EGO_SECOND_HOP_NODES);
        const keptHop2Ids = new Set(keptHop2.map((x) => x.card.id));

        const left2 = [];
        const right2 = [];
        for (const item of keptHop2) {
          const node = makeGraphNode(item.card, item.card._typeKey, { hop: 2 });
          if (item.viaLeft > item.viaRight || (item.viaLeft === item.viaRight && leftGroupTypes.has(node.typeKey))) {
            left2.push(node);
          } else {
            right2.push(node);
          }
        }

        for (const e of hop2EdgePool) {
          if (keptHop2Ids.has(e.from) || keptHop2Ids.has(e.to)) {
            edges.push(e);
          }
        }

        columns.push(
          { key: 'left2', title: '二跳背景延伸', nodes: left2 },
          { key: 'left', title: '背景 / 舞台关联', nodes: left1 },
          { key: 'center', title: '焦点档案', nodes: [centerNode] },
          { key: 'right', title: '人物 / 剧情关联', nodes: right1 },
          { key: 'right2', title: '二跳剧情延伸', nodes: right2 }
        );
      } else {
        columns.push(
          { key: 'left', title: '背景 / 舞台关联', nodes: left1 },
          { key: 'center', title: '焦点档案', nodes: [centerNode] },
          { key: 'right', title: '人物 / 剧情关联', nodes: right1 }
        );
      }
    }
  }

  const activeCols = columns.filter((col) => col.nodes.length > 0);

  // 自适应紧凑密度（任一列节点 > 12 时缩小节点高与行距，避免画布拉成极长竖条）
  const maxNodesInCol = Math.max(0, ...activeCols.map((c) => c.nodes.length));
  const compact = maxNodesInCol > 12;
  if (compact) {
    for (const col of activeCols) {
      for (const n of col.nodes) {
        if (!n.isCenter) n.h = 44;
      }
    }
  }

  // 交叉最小化排序（非 ego 从左到右+中列细化；ego 按左右对称邻接重排）
  if (lens !== 'ego' && activeCols.length >= 2) {
    const col0Map = new Map(activeCols[0].nodes.map((n, idx) => [n.id, idx]));
    activeCols[1].nodes = sortByConnectedBarycenter(activeCols[1].nodes, col0Map, edges);
    if (activeCols.length === 3) {
      const col1Map = new Map(activeCols[1].nodes.map((n, idx) => [n.id, idx]));
      activeCols[2].nodes = sortByConnectedBarycenter(activeCols[2].nodes, col1Map, edges, col0Map);
      const col2Map = new Map(activeCols[2].nodes.map((n, idx) => [n.id, idx]));
      const combinedScore = new Map();
      for (const n of activeCols[1].nodes) {
        const adjIds = edges
          .filter((e) => e.from === n.id || e.to === n.id)
          .map((e) => (e.from === n.id ? e.to : e.from));
        const leftScores = adjIds.map((id) => col0Map.get(id)).filter((v) => v !== undefined);
        const rightScores = adjIds.map((id) => col2Map.get(id)).filter((v) => v !== undefined);
        const lAvg = leftScores.length ? leftScores.reduce((s, v) => s + v, 0) / leftScores.length : null;
        const rAvg = rightScores.length ? rightScores.reduce((s, v) => s + v, 0) / rightScores.length : null;
        if (lAvg !== null && rAvg !== null) combinedScore.set(n.id, lAvg * 0.6 + rAvg * 0.4);
        else if (lAvg !== null) combinedScore.set(n.id, lAvg);
        else if (rAvg !== null) combinedScore.set(n.id, rAvg + 0.1);
        else combinedScore.set(n.id, 10000);
      }
      activeCols[1].nodes.sort((a, b) => (combinedScore.get(a.id) ?? 0) - (combinedScore.get(b.id) ?? 0));
    }
  } else if (lens === 'ego' && activeCols.length >= 4) {
    const leftInner = activeCols.find((c) => c.key === 'left');
    const leftOuter = activeCols.find((c) => c.key === 'left2');
    const rightInner = activeCols.find((c) => c.key === 'right');
    const rightOuter = activeCols.find((c) => c.key === 'right2');
    if (leftInner && leftOuter) {
      const ref = new Map(leftInner.nodes.map((n, idx) => [n.id, idx]));
      leftOuter.nodes = sortByConnectedBarycenter(leftOuter.nodes, ref, edges);
    }
    if (rightInner && rightOuter) {
      const ref = new Map(rightInner.nodes.map((n, idx) => [n.id, idx]));
      rightOuter.nodes = sortByConnectedBarycenter(rightOuter.nodes, ref, edges);
    }
  }

  const visibleNodeIds = new Set(activeCols.flatMap((c) => c.nodes.map((n) => n.id)));
  return {
    columns: activeCols,
    edges,
    visibleNodeIds,
    compact,
    totalSourceNodes,
    visibleNodeCount: visibleNodeIds.size,
    truncatedSecondHopCount
  };
}
