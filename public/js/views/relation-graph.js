import { CARD_TYPES, getCardType } from '../core/schema.js';
import { isDoubleAgent } from '../core/store.js';
import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  renderClueStatusIndicator,
  renderEmptyState,
  renderMaturityIndicator
} from '../utils/dom.js';

const SVG_WIDTH = 840;
const CARD_W = 176;
const CARD_H = 54;
const CENTER_W = 204;
const CENTER_H = 74;
const PITCH_Y = 76;
const PAD_TOP = 92;
const PAD_BOTTOM = 84;

const LENS_DEFS = [
  { key: 'power', label: '权力与人物', desc: '按「阵营 → 势力 → 角色」三列梳理归属，虚线孤桥标出暗桩的真实阵营。' },
  { key: 'world', label: '人物与舞台', desc: '对照「地域 → 角色 → 器物与规则」，查看活动版图与力量体系的覆盖盲区。' },
  { key: 'plot', label: '剧情与伏笔', desc: '按时间/拍序对照「节拍 → 伏笔 → 涉事角色」，识别未埋设或未回收的悬念。' },
  { key: 'ego', label: '单卡透视', desc: '以任意一张卡片为中心，展开全库跨七维度的直接关联网络。' }
];

function collectAllEdges(cards = {}, cardIndex = new Map()) {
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

function makeNode(card, typeKey, isCenter = false) {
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
    w: isCenter ? CENTER_W : CARD_W,
    h: isCenter ? CENTER_H : CARD_H,
    isSpy: typeKey === 'char' && isDoubleAgent(card),
    isOpenClue: typeKey === 'clue' && card.status !== '已确认闭合' && card.status !== '已废弃归档' && !(card.payoffBeatIds || []).length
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

function buildLensScene(lens, cards, cardIndex, allEdges, rt) {
  const columns = [];
  const edges = [];

  if (lens === 'power') {
    const camps = (cards.camp || []).map((c) => makeNode(c, 'camp'));
    const facs = (cards.fac || []).map((f) => makeNode(f, 'fac'));
    const chars = (cards.char || []).map((c) => makeNode(c, 'char'));

    const nodeSet = new Set([...camps, ...facs, ...chars].map((n) => n.id));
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

    for (const f of cards.fac || []) {
      addEdge(f.id, f.campId, '所属阵营');
    }

    for (const ch of cards.char || []) {
      const facIds = ch.factionIds || [];
      facIds.forEach((fid) => addEdge(ch.id, fid, '所属势力'));

      const coveredCamps = new Set(
        facIds.map((fid) => cardIndex.get(fid)?.campId).filter(Boolean)
      );

      if (isDoubleAgent(ch)) {
        if (ch.surfaceCampId && !coveredCamps.has(ch.surfaceCampId)) {
          addEdge(ch.id, ch.surfaceCampId, '表面阵营', { bypass: true });
        }
        if (ch.actualCampId) {
          addEdge(ch.id, ch.actualCampId, '实际阵营', { accent: true, bypass: true });
        }
      } else {
        const campId = ch.actualCampId || ch.surfaceCampId;
        if (campId && !coveredCamps.has(campId)) {
          addEdge(ch.id, campId, '归属阵营', { bypass: true });
        }
      }
    }

    columns.push(
      { key: 'camp', title: '阵营', nodes: camps },
      { key: 'fac', title: '势力', nodes: facs },
      { key: 'char', title: '角色', nodes: chars }
    );
  } else if (lens === 'world') {
    const locs = (cards.loc || []).map((l) => makeNode(l, 'loc'));
    const chars = (cards.char || []).map((c) => makeNode(c, 'char'));
    const rules = (cards.rule || []).map((r) => makeNode(r, 'rule'));

    const nodeSet = new Set([...locs, ...chars, ...rules].map((n) => n.id));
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

    for (const ch of cards.char || []) {
      (ch.locIds || []).forEach((lid) => addEdge(ch.id, lid, '常驻'));
      (ch.ruleIds || []).forEach((rid) => addEdge(ch.id, rid, '关联'));
    }
    for (const rule of cards.rule || []) {
      (rule.locIds || []).forEach((lid) => addEdge(rule.id, lid, '关联地域', { bypass: true, dashedMuted: true }));
    }

    columns.push(
      { key: 'loc', title: '地域与地图', nodes: locs },
      { key: 'char', title: '角色', nodes: chars },
      { key: 'rule', title: '器物与规则', nodes: rules }
    );
  } else if (lens === 'plot') {
    const beats = [...(cards.beat || [])]
      .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
      .map((b) => makeNode(b, 'beat'));
    const clues = (cards.clue || []).map((cl) => makeNode(cl, 'clue'));

    const relatedCharIds = new Set();
    for (const cl of cards.clue || []) {
      (cl.charIds || []).forEach((cid) => relatedCharIds.add(cid));
    }
    const charsSource =
      relatedCharIds.size > 0
        ? (cards.char || []).filter((c) => relatedCharIds.has(c.id))
        : cards.char || [];
    const chars = charsSource.map((c) => makeNode(c, 'char'));

    const nodeSet = new Set([...beats, ...clues, ...chars].map((n) => n.id));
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

    for (const cl of cards.clue || []) {
      (cl.plantedBeatIds || []).forEach((bid) => addEdge(bid, cl.id, '埋设', { accent: true }));
      (cl.payoffBeatIds || []).forEach((bid) => addEdge(bid, cl.id, '回收'));
      (cl.charIds || []).forEach((cid) => addEdge(cl.id, cid, '涉事角色'));
    }

    columns.push(
      { key: 'beat', title: '章节节拍', nodes: beats },
      { key: 'clue', title: '伏笔与待定', nodes: clues },
      { key: 'char', title: '涉事角色', nodes: chars }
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
      const centerNode = makeNode(centerRaw, centerRaw._typeKey, true);

      const leftGroupTypes = new Set(['camp', 'fac', 'loc', 'rule']);
      const neighborMap = new Map();

      for (const e of allEdges) {
        if (e.from !== egoId && e.to !== egoId) continue;
        const otherId = e.from === egoId ? e.to : e.from;
        const otherCard = cardIndex.get(otherId);
        if (!otherCard) continue;
        if (!neighborMap.has(otherId)) {
          neighborMap.set(otherId, makeNode(otherCard, otherCard._typeKey));
        }
        edges.push({
          from: e.from,
          to: e.to,
          label: e.label,
          accent: e.accent,
          dashedMuted: e.dashedMuted,
          bypass: false
        });
      }

      const leftNodes = [];
      const rightNodes = [];
      for (const node of neighborMap.values()) {
        if (leftGroupTypes.has(node.typeKey)) leftNodes.push(node);
        else rightNodes.push(node);
      }

      if (leftNodes.length === 0 && rightNodes.length >= 4) {
        const half = Math.ceil(rightNodes.length / 2);
        leftNodes.push(...rightNodes.splice(0, half));
      } else if (rightNodes.length === 0 && leftNodes.length >= 4) {
        const half = Math.ceil(leftNodes.length / 2);
        rightNodes.push(...leftNodes.splice(half));
      }

      columns.push(
        { key: 'left', title: '背景 / 舞台关联', nodes: leftNodes },
        { key: 'center', title: '焦点档案', nodes: [centerNode] },
        { key: 'right', title: '人物 / 剧情关联', nodes: rightNodes }
      );
    }
  }

  // Filter out empty columns so layout never leaves blank gaps
  const activeCols = columns.filter((col) => col.nodes.length > 0);
  if (lens !== 'ego' && activeCols.length >= 2) {
    const col0Map = new Map(activeCols[0].nodes.map((n, idx) => [n.id, idx]));
    activeCols[1].nodes = sortByConnectedBarycenter(activeCols[1].nodes, col0Map, edges);
    if (activeCols.length === 3) {
      const col1Map = new Map(activeCols[1].nodes.map((n, idx) => [n.id, idx]));
      activeCols[2].nodes = sortByConnectedBarycenter(activeCols[2].nodes, col1Map, edges, col0Map);
      // One refinement pass on middle column using both sides
      const col2Map = new Map(activeCols[2].nodes.map((n, idx) => [n.id, idx]));
      const combinedScore = new Map();
      for (const n of activeCols[1].nodes) {
        const adjIds = edges.filter((e) => e.from === n.id || e.to === n.id).map((e) => (e.from === n.id ? e.to : e.from));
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
  }

  return { columns: activeCols, edges };
}

function layoutScene(columns, edges) {
  const allNodes = [];
  const nodeMap = new Map();

  const colCenters =
    columns.length === 3
      ? [118, 420, 722]
      : columns.length === 2
        ? [210, 630]
        : [420];

  const maxCount = Math.max(1, ...columns.map((c) => c.nodes.length));
  const svgHeight = Math.max(460, maxCount * PITCH_Y + PAD_TOP + PAD_BOTTOM);
  const centerY = (PAD_TOP + (svgHeight - PAD_BOTTOM)) / 2;

  columns.forEach((col, colIdx) => {
    const cx = colCenters[colIdx] ?? 420;
    const count = col.nodes.length;
    const startY = centerY - ((count - 1) * PITCH_Y) / 2;
    col.x = cx;
    col.nodes.forEach((node, rowIdx) => {
      node.x = cx;
      node.y = startY + rowIdx * PITCH_Y;
      node.colIndex = colIdx;
      allNodes.push(node);
      nodeMap.set(node.id, node);
    });
  });

  // Assign vertical arch bounds above/below middle column so bypass edges never touch cards
  const midCol = columns.length === 3 ? columns[1] : null;
  let globalMinTop = svgHeight;
  let globalMaxBot = 0;
  for (const n of midCol ? midCol.nodes : allNodes) {
    globalMinTop = Math.min(globalMinTop, n.y - n.h / 2);
    globalMaxBot = Math.max(globalMaxBot, n.y + n.h / 2);
  }
  if (!Number.isFinite(globalMinTop)) globalMinTop = PAD_TOP;
  if (globalMaxBot === 0) globalMaxBot = svgHeight - PAD_BOTTOM;

  // Group edges for port offsets and bypass lanes
  const pairGroups = new Map();
  let topBypassCount = 0;
  let botBypassCount = 0;

  edges.forEach((e) => {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b) return;
    const key = a.id < b.id ? `${a.id}::${b.id}` : `${b.id}::${a.id}`;
    if (!pairGroups.has(key)) pairGroups.set(key, []);
    pairGroups.get(key).push(e);
  });

  const routedEdges = [];
  for (const e of edges) {
    const a = nodeMap.get(e.from);
    const b = nodeMap.get(e.to);
    if (!a || !b) continue;

    const left = a.colIndex <= b.colIndex ? a : b;
    const right = a.colIndex <= b.colIndex ? b : a;
    const colSpan = Math.abs(right.colIndex - left.colIndex);
    const group = pairGroups.get(a.id < b.id ? `${a.id}::${b.id}` : `${b.id}::${a.id}`) || [e];
    const groupIdx = group.indexOf(e);
    const portOffset = (groupIdx - (group.length - 1) / 2) * 10;

    let pathD = '';
    let x1 = 0;
    let y1 = 0;
    let x2 = 0;
    let y2 = 0;
    let labelX = 0;
    let labelY = 0;

    if (e.bypass && colSpan >= 2 && columns.length === 3) {
      // Corridor routing through vertical channels [206..332] and [508..634], arching above or below Column 1
      x1 = left.x + left.w / 2;
      y1 = left.y + portOffset;
      x2 = right.x - right.w / 2;
      y2 = right.y + portOffset;

      const avgY = (y1 + y2) / 2;
      const useTop = avgY <= centerY;
      const laneIdx = useTop ? topBypassCount++ : botBypassCount++;
      const laneY = useTop
        ? Math.max(46, globalMinTop - 24 - laneIdx * 18)
        : Math.min(svgHeight - 24, globalMaxBot + 24 + laneIdx * 18);

      const gutterL = x1 + 22 + (laneIdx % 3) * 8;
      const gutterR = x2 - 22 - (laneIdx % 3) * 8;
      const dir1 = laneY < y1 ? -1 : 1;
      const dir2 = y2 < laneY ? -1 : 1;
      const r1 = Math.min(10, Math.abs(laneY - y1) / 2);
      const r2 = Math.min(10, Math.abs(y2 - laneY) / 2);
      const rSpan = Math.min(10, r1, r2);

      if (Math.abs(laneY - y1) < 4 || Math.abs(y2 - laneY) < 4) {
        pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + 56).toFixed(1)} ${y1.toFixed(1)}, ${(
          x2 - 56
        ).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
        labelY = (y1 + y2) / 2;
      } else {
        pathD = [
          `M ${x1.toFixed(1)} ${y1.toFixed(1)}`,
          `L ${(gutterL - r1).toFixed(1)} ${y1.toFixed(1)}`,
          `Q ${gutterL.toFixed(1)} ${y1.toFixed(1)} ${gutterL.toFixed(1)} ${(y1 + dir1 * r1).toFixed(1)}`,
          `L ${gutterL.toFixed(1)} ${(laneY - dir1 * r1).toFixed(1)}`,
          `Q ${gutterL.toFixed(1)} ${laneY.toFixed(1)} ${(gutterL + rSpan).toFixed(1)} ${laneY.toFixed(1)}`,
          `L ${(gutterR - rSpan).toFixed(1)} ${laneY.toFixed(1)}`,
          `Q ${gutterR.toFixed(1)} ${laneY.toFixed(1)} ${gutterR.toFixed(1)} ${(laneY + dir2 * r2).toFixed(1)}`,
          `L ${gutterR.toFixed(1)} ${(y2 - dir2 * r2).toFixed(1)}`,
          `Q ${gutterR.toFixed(1)} ${y2.toFixed(1)} ${(gutterR + r2).toFixed(1)} ${y2.toFixed(1)}`,
          `L ${x2.toFixed(1)} ${y2.toFixed(1)}`
        ].join(' ');
        labelY = laneY;
      }

      labelX = (gutterL + gutterR) / 2;
    } else {
      x1 = left.x + left.w / 2;
      y1 = left.y + portOffset;
      x2 = right.x - right.w / 2;
      y2 = right.y + portOffset;
      const dx = Math.max(42, (x2 - x1) * 0.48);
      pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(
        x2 - dx
      ).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      labelX = (x1 + x2) / 2;
      labelY = (y1 + y2) / 2;
    }

    routedEdges.push({
      ...e,
      x1,
      y1,
      x2,
      y2,
      pathD,
      labelX,
      labelY
    });
  }

  return {
    svgHeight,
    allNodes,
    nodeMap,
    routedEdges
  };
}

function getCardBrief(typeKey, card) {
  if (typeKey === 'char') return card.publicIdentity || card.desireAndFear || card.hiddenTruth || '暂无人物简介';
  if (typeKey === 'camp') return card.stanceGoal || card.conflictDirection || '暂无阵营诉求';
  if (typeKey === 'fac') return card.publicImage || card.coreResources || '暂无势力描述';
  if (typeKey === 'loc') return card.narrativeRole || card.entryThreshold || '暂无地域说明';
  if (typeKey === 'rule') return card.phenomenon || card.costAndLimit || '暂无规则现象描述';
  if (typeKey === 'beat') return card.goalConflictOutcome || card.hookAndExpectation || '暂无节拍梗概';
  if (typeKey === 'clue') return card.surfaceVsTruth || '暂无表象与真相说明';
  return '';
}

function renderNodeSvg(node, rt, activeId, focusNeighbors, isEgoCenter) {
  const halfW = node.w / 2;
  const halfH = node.h / 2;
  const maxTitleLen = isEgoCenter ? 13 : 10;
  const shortTitle = node.title.length > maxTitleLen ? `${node.title.slice(0, maxTitleLen - 1)}…` : node.title;
  const isSelected = activeId === node.id;
  const isDimmed = activeId && !focusNeighbors.has(node.id);
  const isNeighbor = activeId && focusNeighbors.has(node.id);

  const classes = ['graph-node', `graph-node--${node.typeKey}`];
  if (isSelected) classes.push('is-selected');
  if (isNeighbor && !isSelected) classes.push('is-active');
  if (isDimmed) classes.push('is-dimmed');
  if (node.isSpy) classes.push('is-spy');
  if (node.isOpenClue) classes.push('is-open-clue');
  if (isEgoCenter) classes.push('is-ego-center');

  let fill = 'var(--surface)';
  if (node.typeKey === 'camp') fill = 'var(--sidebar-bg)';
  else if (node.typeKey === 'rule') fill = 'var(--surface-muted)';

  const rightFlag = node.isSpy
    ? `<text x="${halfW - 10}" y="-8" text-anchor="end" class="graph-node-flag is-accent">暗桩</text>`
    : node.isOpenClue
      ? `<text x="${halfW - 10}" y="-8" text-anchor="end" class="graph-node-flag is-accent">待回收</text>`
      : node.typeKey === 'beat'
        ? `<text x="${halfW - 10}" y="-8" text-anchor="end" class="graph-node-flag tabular-nums">#${escapeHtml(
            node.card.order ?? '-'
          )}</text>`
        : '';

  const stripeFill = node.isSpy ? 'var(--accent)' : node.typeKey === 'fac' ? 'var(--ink-body)' : '';
  const stripeSvg = stripeFill
    ? `<rect x="${-halfW}" y="${-halfH}" width="3.5" height="${node.h}" rx="2" fill="${stripeFill}" />`
    : '';

  return `
    <g
      class="${classes.join(' ')}"
      data-node-id="${escapeHtml(node.id)}"
      data-node-type="${escapeHtml(node.typeKey)}"
      transform="translate(${node.x.toFixed(1)}, ${node.y.toFixed(1)})"
    >
      <title>${escapeHtml(node.fullTypeName)} · ${escapeHtml(node.title)}</title>
      <rect
        class="graph-node-box"
        x="${-halfW}"
        y="${-halfH}"
        width="${node.w}"
        height="${node.h}"
        rx="6"
        fill="${fill}"
        ${node.typeKey === 'clue' ? 'stroke-dasharray="4 3"' : ''}
      />
      ${stripeSvg}
      <text x="${-halfW + 10}" y="-8" text-anchor="start" class="graph-node-meta">
        ${escapeHtml(node.typeName)}${node.code ? ` · ${escapeHtml(node.code)}` : ''}
      </text>
      ${rightFlag}
      <text
        x="0"
        y="${isEgoCenter ? '15' : '11'}"
        text-anchor="middle"
        class="graph-node-title${isEgoCenter ? ' is-center' : ''}"
      >
        ${escapeHtml(shortTitle)}
      </text>
    </g>
  `;
}

function renderInspectorHtml({
  activeCard,
  rt,
  cards,
  cardIndex,
  allEdges,
  lensDef,
  sceneNodeIds
}) {
  if (activeCard) {
    const typeDef = getCardType(activeCard._typeKey);
    const brief = getCardBrief(activeCard._typeKey, activeCard);
    const indicatorHtml =
      activeCard._typeKey === 'clue'
        ? renderClueStatusIndicator(activeCard.status)
        : renderMaturityIndicator(activeCard.maturity);

    const spyCallout =
      activeCard._typeKey === 'char' && isDoubleAgent(activeCard)
        ? `
          <div class="graph-spy-note">
            <strong>双面暗桩</strong>
            <span>表面：${escapeHtml(cardIndex.get(activeCard.surfaceCampId)?.title || '未定')} → 实际：${escapeHtml(
              cardIndex.get(activeCard.actualCampId)?.title || '未定'
            )}</span>
          </div>
        `
        : '';

    const relatedItems = [];
    const seenRel = new Set();
    for (const e of allEdges) {
      if (e.from !== activeCard.id && e.to !== activeCard.id) continue;
      const otherId = e.from === activeCard.id ? e.to : e.from;
      const other = cardIndex.get(otherId);
      if (!other) continue;
      const relKey = `${other.id}:${e.label}`;
      if (seenRel.has(relKey)) continue;
      seenRel.add(relKey);
      const otherType = getCardType(other._typeKey);
      relatedItems.push({
        id: other.id,
        title: other.title,
        typeName: otherType?.name.replace(/与.+$/, '') || other._typeKey,
        label: e.label,
        accent: e.accent
      });
    }

    const relationsHtml =
      relatedItems.length > 0
        ? `
          <div class="graph-inspector-rel">
            <div class="graph-inspector-subhead">直接关联（${relatedItems.length}）</div>
            <div class="graph-rel-list">
              ${relatedItems
                .map(
                  (r) => `
                  <button type="button" class="graph-rel-item" data-inspect-jump="${escapeHtml(r.id)}">
                    <span class="graph-rel-tag${r.accent ? ' is-accent' : ''}">${escapeHtml(r.label)}</span>
                    <span class="graph-rel-name">${escapeHtml(r.title)}</span>
                    <span class="graph-rel-type">${escapeHtml(r.typeName)}</span>
                  </button>
                `
                )
                .join('')}
            </div>
          </div>
        `
        : '<div class="graph-inspector-empty">该卡片暂未建立任何跨卡关联。</div>';

    const canCenterEgo = rt.lens !== 'ego' || rt.egoId !== activeCard.id;

    return `
      <aside class="graph-inspector" aria-label="节点关系检视栏">
        <div class="graph-inspector-head">
          <div class="graph-inspector-meta">
            <span>${escapeHtml(typeDef?.name || activeCard._typeKey)}</span>
            ${indicatorHtml}
          </div>
          ${
            rt.focusId
              ? '<button type="button" class="text-link-btn" id="graph-clear-focus">清除选中</button>'
              : ''
          }
        </div>
        <h2 class="graph-inspector-title">${escapeHtml(activeCard.title)}</h2>
        <p class="graph-inspector-desc">${escapeHtml(brief)}</p>
        ${spyCallout}
        <div class="graph-inspector-actions">
          ${
            canCenterEgo
              ? `<button type="button" class="btn btn-sm" id="graph-focus-ego" data-ego-target="${escapeHtml(
                  activeCard.id
                )}">以此卡为中心透视</button>`
              : `<button type="button" class="btn btn-sm" id="graph-back-power">返回权力与人物网</button>`
          }
          <button
            type="button"
            class="btn btn-sm btn-primary"
            id="graph-open-focused"
            data-open-type="${escapeHtml(activeCard._typeKey)}"
            data-open-id="${escapeHtml(activeCard.id)}"
          >
            打开完整档案
          </button>
        </div>
        ${relationsHtml}
      </aside>
    `;
  }

  // Idle inspector: concise legend + lens-relevant highlights
  const highlights = [];
  if (rt.lens === 'power') {
    for (const ch of cards.char || []) {
      if (isDoubleAgent(ch) && sceneNodeIds.has(ch.id)) {
        const surf = cardIndex.get(ch.surfaceCampId)?.title || '未定';
        const act = cardIndex.get(ch.actualCampId)?.title || '未定';
        highlights.push({
          id: ch.id,
          title: ch.title,
          note: `暗桩 · ${surf} → ${act}`,
          accent: true
        });
      }
    }
    for (const ch of cards.char || []) {
      if (!isDoubleAgent(ch) && !(ch.factionIds || []).length && !ch.surfaceCampId && !ch.actualCampId) {
        highlights.push({
          id: ch.id,
          title: ch.title,
          note: '未加入任何势力/阵营',
          accent: false
        });
      }
    }
  } else if (rt.lens === 'world') {
    for (const ch of cards.char || []) {
      if (!(ch.locIds || []).length && sceneNodeIds.has(ch.id)) {
        highlights.push({ id: ch.id, title: ch.title, note: '未绑定常驻地域', accent: false });
      }
    }
    for (const rule of cards.rule || []) {
      if (sceneNodeIds.has(rule.id)) {
        highlights.push({
          id: rule.id,
          title: rule.title,
          note: `${(rule.locIds || []).length} 个关联地域`,
          accent: false
        });
      }
    }
  } else if (rt.lens === 'plot') {
    for (const cl of cards.clue || []) {
      if (cl.status !== '已确认闭合' && cl.status !== '已废弃归档' && !(cl.payoffBeatIds || []).length) {
        highlights.push({ id: cl.id, title: cl.title, note: '未绑定回收节拍', accent: true });
      }
    }
  }

  return `
    <aside class="graph-inspector" aria-label="关系图谱说明与要点">
      <div class="graph-inspector-head">
        <div class="graph-inspector-meta"><span>当前透镜</span></div>
      </div>
      <h2 class="graph-inspector-title">${escapeHtml(lensDef.label)}</h2>
      <p class="graph-inspector-desc">${escapeHtml(lensDef.desc)}</p>

      <div class="graph-legend">
        <div class="graph-inspector-subhead">图例</div>
        <div class="graph-legend-item"><span class="legend-line is-solid"></span><span>直接从属或涉事关联</span></div>
        <div class="graph-legend-item"><span class="legend-line is-accent"></span><span>暗桩真实归属 / 伏笔埋设</span></div>
        <div class="graph-legend-item"><span class="legend-box-dashed"></span><span>伏笔与待定卡片</span></div>
      </div>

      ${
        highlights.length > 0
          ? `
            <div class="graph-inspector-rel">
              <div class="graph-inspector-subhead">当前视图重点（点击高亮）</div>
              <div class="graph-rel-list">
                ${highlights
                  .slice(0, 6)
                  .map(
                    (h) => `
                    <button type="button" class="graph-rel-item" data-inspect-jump="${escapeHtml(h.id)}">
                      <span class="graph-rel-name">${escapeHtml(h.title)}</span>
                      <span class="graph-rel-tag${h.accent ? ' is-accent' : ''}">${escapeHtml(h.note)}</span>
                    </button>
                  `
                  )
                  .join('')}
              </div>
            </div>
          `
          : '<div class="graph-inspector-empty">点击画布中的任意卡片，可高亮关联路径并查看详情。</div>'
      }
    </aside>
  `;
}

export function renderRelationGraphView(container, state, actions) {
  if (!state.graphRuntime) {
    state.graphRuntime = {
      lens: 'power',
      focusId: null,
      egoId: null,
      panX: 0,
      panY: 0,
      scale: 1,
      _listenerAbort: null
    };
  }
  const rt = state.graphRuntime;
  rt._listenerAbort?.abort();

  const cards = state.cards || {};
  const cardIndex = buildCardIndex(cards);
  const totalCards = CARD_TYPES.reduce((sum, t) => sum + (cards[t.key]?.length || 0), 0);

  const headerHtml = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">关系图谱</h1>
          ${totalCards > 0 ? `<span class="page-count tabular-nums">${totalCards} 张卡片</span>` : ''}
          ${state.demoMode ? '<span class="pill-tag">示例数据</span>' : ''}
        </div>
        <p class="page-desc">
          按分析目的切换分层透镜；悬停或单击节点只显现当前连线标签，避免交叉线文字杂乱。
        </p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-sm" id="graph-reset-btn">重置视角</button>
      </div>
    </header>
  `;

  if (totalCards === 0) {
    container.innerHTML = `
      ${headerHtml}
      ${renderEmptyState({
        isRealMode: !state.demoMode,
        typeName: '设定',
        typeKey: 'char'
      })}
    `;
    container.querySelectorAll('[data-action="create-card"]').forEach((btn) => {
      btn.addEventListener('click', () => actions.createCard('char'));
    });
    container.querySelectorAll('[data-action="enter-demo"]').forEach((btn) => {
      btn.addEventListener('click', () => actions.enterDemo());
    });
    return;
  }

  const allEdges = collectAllEdges(cards, cardIndex);
  const { columns, edges } = buildLensScene(rt.lens, cards, cardIndex, allEdges, rt);
  const sceneNodeIds = new Set(columns.flatMap((c) => c.nodes.map((n) => n.id)));

  if (rt.focusId && !sceneNodeIds.has(rt.focusId)) {
    rt.focusId = rt.lens === 'ego' && rt.egoId && sceneNodeIds.has(rt.egoId) ? rt.egoId : null;
  }

  const activeId = rt.focusId || (rt.lens === 'ego' ? rt.egoId : null);
  const activeCard = activeId && cardIndex.has(activeId) ? cardIndex.get(activeId) : null;
  const lensDef = LENS_DEFS.find((l) => l.key === rt.lens) || LENS_DEFS[0];

  const { svgHeight, allNodes, routedEdges } = layoutScene(columns, edges);

  const focusNeighbors = new Set();
  if (activeId && sceneNodeIds.has(activeId)) {
    focusNeighbors.add(activeId);
    for (const e of routedEdges) {
      if (e.from === activeId) focusNeighbors.add(e.to);
      if (e.to === activeId) focusNeighbors.add(e.from);
    }
  }

  const showAllLabels = rt.lens === 'ego';

  const colHeadersSvg = columns
    .map(
      (col) => `
      <text x="${col.x.toFixed(1)}" y="24" text-anchor="middle" class="graph-col-header">
        ${escapeHtml(col.title)} · ${col.nodes.length}
      </text>
    `
    )
    .join('');

  const edgesSvg = routedEdges
    .map((e) => {
      const isConnected = activeId && (e.from === activeId || e.to === activeId);
      const isDimmed = activeId && !isConnected;
      const cls = ['graph-edge'];
      if (e.accent) cls.push('is-accent');
      else if (e.dashedMuted) cls.push('is-dashed-muted');
      if (isConnected) cls.push('is-active');
      if (isDimmed) cls.push('is-dimmed');

      const pillWidth = Math.max(44, e.label.length * 11 + 14);
      const strokeDash = e.accent ? 'stroke-dasharray="5 3"' : e.dashedMuted ? 'stroke-dasharray="4 4"' : '';

      return `
        <g
          class="${cls.join(' ')}"
          data-from="${escapeHtml(e.from)}"
          data-to="${escapeHtml(e.to)}"
        >
          <path
            class="graph-edge-path"
            d="${e.pathD}"
            fill="none"
            ${strokeDash}
          />
          <circle class="graph-edge-dot" cx="${e.x1.toFixed(1)}" cy="${e.y1.toFixed(1)}" r="2.2" />
          <circle class="graph-edge-dot" cx="${e.x2.toFixed(1)}" cy="${e.y2.toFixed(1)}" r="2.2" />
          <g class="graph-edge-label${showAllLabels || isConnected ? ' is-shown' : ''}" transform="translate(${e.labelX.toFixed(
        1
      )}, ${e.labelY.toFixed(1)})">
            <rect
              x="${(-pillWidth / 2).toFixed(1)}"
              y="-9"
              width="${pillWidth.toFixed(1)}"
              height="18"
              rx="4"
              class="edge-label-bg"
            />
            <text y="3.5" text-anchor="middle" class="edge-label-text">${escapeHtml(e.label)}</text>
          </g>
        </g>
      `;
    })
    .join('');

  const nodesSvg = allNodes
    .map((n) => renderNodeSvg(n, rt, activeId, focusNeighbors, Boolean(n.isCenter)))
    .join('');

  const jumpOptionsHtml = CARD_TYPES.map((t) => {
    const list = cards[t.key] || [];
    if (list.length === 0) return '';
    return `
      <optgroup label="${escapeHtml(t.name)}">
        ${list
          .map(
            (c) =>
              `<option value="${escapeHtml(c.id)}" ${activeId === c.id ? 'selected' : ''}>${escapeHtml(
                c.title
              )}</option>`
          )
          .join('')}
      </optgroup>
    `;
  }).join('');

  const toolbarHtml = `
    <div class="graph-toolbar">
      <div class="segmented" role="tablist" aria-label="关系透镜切换">
        ${LENS_DEFS.map(
          (l) => `
          <button
            type="button"
            class="segmented-btn"
            role="tab"
            aria-selected="${rt.lens === l.key ? 'true' : 'false'}"
            data-graph-lens="${escapeHtml(l.key)}"
          >
            ${escapeHtml(l.label)}
          </button>
        `
        ).join('')}
      </div>
      <div class="graph-toolbar-right">
        <select id="graph-jump-select" class="filter-select" aria-label="快速定位卡片">
          <option value="">定位任意卡片…</option>
          ${jumpOptionsHtml}
        </select>
        <div class="graph-zoom-group" aria-label="画布缩放控制">
          <button type="button" class="btn btn-sm" id="graph-zoom-out" aria-label="缩小画布">−</button>
          <button type="button" class="btn btn-sm tabular-nums" id="graph-zoom-fit" title="恢复 100% 并居中">
            ${Math.round(rt.scale * 100)}%
          </button>
          <button type="button" class="btn btn-sm" id="graph-zoom-in" aria-label="放大画布">+</button>
        </div>
      </div>
    </div>
  `;

  const canvasBodyHtml =
    allNodes.length > 0
      ? `
        <svg
          id="relation-svg"
          class="${activeId ? 'has-focus' : ''}"
          viewBox="0 0 ${SVG_WIDTH} ${svgHeight}"
          aria-label="分层关系图谱"
        >
          <g id="graph-viewport" transform="translate(${rt.panX.toFixed(1)}, ${rt.panY.toFixed(1)}) scale(${rt.scale.toFixed(
        3
      )})">
            ${colHeadersSvg}
            <g class="graph-edges-layer">${edgesSvg}</g>
            <g class="graph-nodes-layer">${nodesSvg}</g>
          </g>
        </svg>
      `
      : `
        <div class="graph-stage-empty">
          <p>「${escapeHtml(lensDef.label)}」透镜下暂无可展示的节点。请新建相关卡片或切换至其他透镜。</p>
        </div>
      `;

  const inspectorHtml = renderInspectorHtml({
    activeCard,
    rt,
    cards,
    cardIndex,
    allEdges,
    lensDef,
    sceneNodeIds
  });

  container.innerHTML = `
    ${headerHtml}
    <div class="graph-box">
      ${toolbarHtml}
      <div class="graph-layout">
        <div class="graph-canvas-wrap" id="graph-canvas-wrap">
          ${canvasBodyHtml}
        </div>
        ${inspectorHtml}
      </div>
    </div>
  `;

  bindGraphEvents(container, rt, cardIndex, sceneNodeIds, () => renderRelationGraphView(container, state, actions), actions);
}

function bindGraphEvents(container, rt, cardIndex, sceneNodeIds, rerender, actions) {
  container.querySelectorAll('[data-graph-lens]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextLens = btn.dataset.graphLens;
      if (nextLens === rt.lens) return;
      if (nextLens === 'ego' && rt.focusId) {
        rt.egoId = rt.focusId;
      }
      rt.lens = nextLens;
      rt.panX = 0;
      rt.panY = 0;
      rt.scale = 1;
      rerender();
    });
  });

  document.getElementById('graph-jump-select')?.addEventListener('change', (e) => {
    const id = e.target.value;
    if (!id) return;
    rt.focusId = id;
    if (!sceneNodeIds.has(id)) {
      rt.lens = 'ego';
      rt.egoId = id;
    }
    rt.panX = 0;
    rt.panY = 0;
    rt.scale = 1;
    rerender();
  });

  document.getElementById('graph-reset-btn')?.addEventListener('click', () => {
    rt.focusId = null;
    rt.panX = 0;
    rt.panY = 0;
    rt.scale = 1;
    rerender();
  });

  document.getElementById('graph-clear-focus')?.addEventListener('click', () => {
    rt.focusId = null;
    rerender();
  });

  document.getElementById('graph-focus-ego')?.addEventListener('click', (e) => {
    const targetId = e.currentTarget.dataset.egoTarget;
    if (!targetId) return;
    rt.lens = 'ego';
    rt.egoId = targetId;
    rt.focusId = targetId;
    rt.panX = 0;
    rt.panY = 0;
    rt.scale = 1;
    rerender();
  });

  document.getElementById('graph-back-power')?.addEventListener('click', () => {
    rt.lens = 'power';
    rt.panX = 0;
    rt.panY = 0;
    rt.scale = 1;
    rerender();
  });

  document.getElementById('graph-open-focused')?.addEventListener('click', (e) => {
    const { openType, openId } = e.currentTarget.dataset;
    if (openType && openId) actions.openCard(openType, openId);
  });

  container.querySelectorAll('[data-inspect-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.inspectJump;
      if (!targetId) return;
      rt.focusId = targetId;
      if (!sceneNodeIds.has(targetId)) {
        rt.lens = 'ego';
        rt.egoId = targetId;
        rt.panX = 0;
        rt.panY = 0;
        rt.scale = 1;
      }
      rerender();
    });
  });

  const svg = container.querySelector('#relation-svg');
  const viewport = container.querySelector('#graph-viewport');
  const zoomFitBtn = document.getElementById('graph-zoom-fit');

  const applyTransform = () => {
    if (viewport) {
      viewport.setAttribute('transform', `translate(${rt.panX.toFixed(1)}, ${rt.panY.toFixed(1)}) scale(${rt.scale.toFixed(3)})`);
    }
    if (zoomFitBtn) {
      zoomFitBtn.textContent = `${Math.round(rt.scale * 100)}%`;
    }
  };

  document.getElementById('graph-zoom-in')?.addEventListener('click', () => {
    rt.scale = Math.min(2.2, rt.scale * 1.15);
    applyTransform();
  });

  document.getElementById('graph-zoom-out')?.addEventListener('click', () => {
    rt.scale = Math.max(0.55, rt.scale / 1.15);
    applyTransform();
  });

  zoomFitBtn?.addEventListener('click', () => {
    rt.panX = 0;
    rt.panY = 0;
    rt.scale = 1;
    applyTransform();
  });

  if (!svg || !viewport) return;

  const controller = new AbortController();
  rt._listenerAbort = controller;

  const setPreview = (hoverId) => {
    svg.querySelectorAll('.is-preview').forEach((el) => el.classList.remove('is-preview'));
    svg.classList.remove('has-preview');
    if (!hoverId) return;

    svg.classList.add('has-preview');
    const touchedNodes = new Set([hoverId]);
    svg.querySelectorAll('.graph-edge').forEach((edgeEl) => {
      if (edgeEl.dataset.from === hoverId || edgeEl.dataset.to === hoverId) {
        edgeEl.classList.add('is-preview');
        touchedNodes.add(edgeEl.dataset.from);
        touchedNodes.add(edgeEl.dataset.to);
      }
    });
    svg.querySelectorAll('.graph-node').forEach((nodeEl) => {
      if (touchedNodes.has(nodeEl.dataset.nodeId)) {
        nodeEl.classList.add('is-preview');
      }
    });
  };

  svg.querySelectorAll('.graph-node').forEach((gNode) => {
    const nid = gNode.dataset.nodeId;
    gNode.addEventListener('mouseenter', () => setPreview(nid));
    gNode.addEventListener('mouseleave', () => setPreview(null));
    gNode.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const target = cardIndex.get(nid);
      if (target) actions.openCard(target._typeKey, target.id);
    });
  });

  let isDragging = false;
  let moved = false;
  let downNodeId = null;
  let startX = 0;
  let startY = 0;
  let startPanX = rt.panX;
  let startPanY = rt.panY;

  svg.addEventListener('pointerdown', (e) => {
    const nodeTarget = e.target.closest?.('.graph-node');
    downNodeId = nodeTarget ? nodeTarget.dataset.nodeId : null;
    isDragging = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    startPanX = rt.panX;
    startPanY = rt.panY;
  });

  window.addEventListener(
    'pointermove',
    (e) => {
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) moved = true;
      if (!downNodeId && moved) {
        const rect = svg.getBoundingClientRect();
        const viewBox = svg.viewBox.baseVal;
        const vbW = viewBox?.width || SVG_WIDTH;
        const vbH = viewBox?.height || 460;
        rt.panX = startPanX + (dx / Math.max(1, rect.width)) * vbW;
        rt.panY = startPanY + (dy / Math.max(1, rect.height)) * vbH;
        applyTransform();
      }
    },
    { passive: true, signal: controller.signal }
  );

  const onPointerUp = () => {
    if (!isDragging) return;
    const clickedNodeId = downNodeId;
    const didMove = moved;
    isDragging = false;
    downNodeId = null;

    if (!didMove && clickedNodeId) {
      rt.focusId = rt.focusId === clickedNodeId ? null : clickedNodeId;
      rerender();
    } else if (!didMove && !clickedNodeId && rt.focusId && rt.lens !== 'ego') {
      rt.focusId = null;
      rerender();
    }
  };

  window.addEventListener('pointerup', onPointerUp, { signal: controller.signal });
  svg.addEventListener('pointerleave', () => {
    if (!isDragging) setPreview(null);
  });

  svg.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.1 : 0.9;
      rt.scale = Math.max(0.55, Math.min(2.2, rt.scale * factor));
      applyTransform();
    },
    { passive: false }
  );
}
