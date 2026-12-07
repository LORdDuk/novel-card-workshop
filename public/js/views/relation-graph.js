import { CARD_TYPES, getCardType } from '../core/schema.js';
import { isDoubleAgent } from '../core/store.js';
import {
  LENS_DEFS,
  buildFilteredLensScene,
  buildPowerBoardModel,
  collectAllEdges,
  collectGraphFilterOptions,
  computeFocusNeighbors,
  hasActiveGraphFilters,
  normalizeGraphRuntime,
  resetGraphFilters
} from '../core/graph-model.js';
import {
  buildCardIndex,
  escapeHtml,
  renderClueStatusIndicator,
  renderEmptyState,
  renderMaturityIndicator
} from '../utils/dom.js';

function layoutScene(columns, edges, compact = false) {
  const allNodes = [];
  const nodeMap = new Map();
  const countCols = columns.length;

  const svgWidth = countCols >= 5 ? 1060 : countCols === 4 ? 940 : 840;
  const colCenters =
    countCols === 5
      ? [98, 304, 530, 756, 962]
      : countCols === 4
        ? [106, 350, 590, 834]
        : countCols === 3
          ? [118, 420, 722]
          : countCols === 2
            ? [220, 620]
            : [420];

  const cardW = countCols >= 5 ? 148 : countCols === 4 ? 156 : 176;
  const centerW = countCols >= 5 ? 180 : 204;
  for (const col of columns) {
    for (const n of col.nodes) {
      n.w = n.isCenter ? centerW : cardW;
    }
  }

  const pitchY = compact ? 56 : 76;
  const hasBypass = edges.some((e) => e.bypass);
  const padTop = hasBypass ? 88 : 66;
  const padBottom = hasBypass ? 88 : 60;
  const maxCount = Math.max(1, ...columns.map((c) => c.nodes.length));
  const svgHeight = Math.max(460, maxCount * pitchY + padTop + padBottom);
  const centerY = (padTop + (svgHeight - padBottom)) / 2;

  columns.forEach((col, colIdx) => {
    const cx = colCenters[colIdx] ?? svgWidth / 2;
    const count = col.nodes.length;
    const startY = centerY - ((count - 1) * pitchY) / 2;
    col.x = cx;
    col.nodes.forEach((node, rowIdx) => {
      node.x = cx;
      node.y = startY + rowIdx * pitchY;
      node.colIndex = colIdx;
      allNodes.push(node);
      nodeMap.set(node.id, node);
    });
  });

  const midCol = countCols >= 3 ? columns[Math.floor(countCols / 2)] : null;
  let globalMinTop = svgHeight;
  let globalMaxBot = 0;
  for (const n of midCol ? midCol.nodes : allNodes) {
    globalMinTop = Math.min(globalMinTop, n.y - n.h / 2);
    globalMaxBot = Math.max(globalMaxBot, n.y + n.h / 2);
  }
  if (!Number.isFinite(globalMinTop)) globalMinTop = padTop;
  if (globalMaxBot === 0) globalMaxBot = svgHeight - padBottom;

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
    const portOffset = (groupIdx - (group.length - 1) / 2) * 8;

    const x1 = left.x + left.w / 2;
    const y1 = left.y + portOffset;
    const x2 = right.x - right.w / 2;
    const y2 = right.y + portOffset;
    let pathD = '';
    let labelX = (x1 + x2) / 2;
    let labelY = (y1 + y2) / 2;

    if (e.bypass && colSpan >= 2 && countCols >= 3) {
      // 柔和外绕平滑三次贝塞尔弧线，取代旧版直角电路板折线
      const avgY = (y1 + y2) / 2;
      const useTop = avgY <= centerY;
      const laneIdx = useTop ? topBypassCount++ : botBypassCount++;
      const arcOffset = 28 + (laneIdx % 5) * 16;
      const laneY = useTop
        ? Math.max(28, globalMinTop - arcOffset)
        : Math.min(svgHeight - 20, globalMaxBot + arcOffset);

      const span = Math.max(40, x2 - x1);
      const cx1 = x1 + span * 0.22;
      const cx2 = x2 - span * 0.22;
      pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${cx1.toFixed(1)} ${laneY.toFixed(1)}, ${cx2.toFixed(
        1
      )} ${laneY.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      labelX = 0.125 * x1 + 0.375 * cx1 + 0.375 * cx2 + 0.125 * x2;
      labelY = 0.125 * y1 + 0.75 * laneY + 0.125 * y2;
    } else {
      const dx = Math.max(34, (x2 - x1) * 0.46);
      pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + dx).toFixed(1)} ${y1.toFixed(1)}, ${(
        x2 - dx
      ).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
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
    svgWidth,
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

function renderNodeSvg(node, activeId, focusNeighbors, isEgoCenter, compact) {
  const halfW = node.w / 2;
  const halfH = node.h / 2;
  const maxTitleLen = isEgoCenter ? 12 : node.w < 160 ? 8 : 10;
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
  if (node.hop === 2) classes.push('is-second-hop');
  if (compact && !isEgoCenter) classes.push('is-compact');

  let fill = 'var(--surface)';
  if (node.typeKey === 'camp') fill = 'var(--sidebar-bg)';
  else if (node.typeKey === 'rule') fill = 'var(--surface-muted)';

  const metaY = isEgoCenter ? -11 : compact ? -6 : -8;
  const titleY = isEgoCenter ? 14 : compact ? 11 : 11;

  const rightFlag = node.isSpy
    ? `<text x="${halfW - 9}" y="${metaY}" text-anchor="end" class="graph-node-flag is-accent">暗桩</text>`
    : node.isOpenClue
      ? `<text x="${halfW - 9}" y="${metaY}" text-anchor="end" class="graph-node-flag is-accent">待回收</text>`
      : node.hop === 2
        ? `<text x="${halfW - 9}" y="${metaY}" text-anchor="end" class="graph-node-flag">二跳</text>`
        : node.typeKey === 'beat'
          ? `<text x="${halfW - 9}" y="${metaY}" text-anchor="end" class="graph-node-flag tabular-nums">#${escapeHtml(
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
      data-node-hop="${node.hop ?? ''}"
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
        ${node.typeKey === 'clue' || node.hop === 2 ? 'stroke-dasharray="4 3"' : ''}
      />
      ${stripeSvg}
      <text x="${-halfW + 9}" y="${metaY}" text-anchor="start" class="graph-node-meta">
        ${escapeHtml(node.typeName)}${node.code && node.w >= 160 ? ` · ${escapeHtml(node.code)}` : ''}
      </text>
      ${rightFlag}
      <text
        x="0"
        y="${titleY}"
        text-anchor="middle"
        class="graph-node-title${isEgoCenter ? ' is-center' : ''}"
      >
        ${escapeHtml(shortTitle)}
      </text>
    </g>
  `;
}

function renderPowerBoardHtml(model, rt) {
  if (model.zones.length === 0) {
    return `
      <div class="graph-stage-empty">
        <p>当前筛选条件下没有可展示的阵营、势力或角色，可点击右上角「重置筛选」查看全貌。</p>
      </div>
    `;
  }

  const renderCharChip = (ch) => {
    const isSelected = rt.focusId === ch.id;
    const classes = ['power-char-chip'];
    if (ch.isSpy) classes.push('is-spy');
    if (isSelected) classes.push('is-selected');

    return `
      <button
        type="button"
        class="${classes.join(' ')}"
        data-node-id="${escapeHtml(ch.id)}"
        data-node-type="char"
        data-camp-zone="${escapeHtml(ch.zoneId)}"
        data-actual-camp="${escapeHtml(ch.actualCampId || '')}"
        title="${escapeHtml(ch.title)}${ch.role ? ` · ${escapeHtml(ch.role)}` : ''}${
          ch.isSpy ? `（暗桩 ⇢ ${escapeHtml(ch.actualCampTitle)}）` : ''
        }｜单击高亮，双击打开详情"
      >
        <span class="power-char-top">
          <span class="power-char-name">${escapeHtml(ch.title)}</span>
          ${ch.role ? `<span class="power-char-role">${escapeHtml(ch.role)}</span>` : ''}
        </span>
        ${
          ch.isSpy || ch.extraFactionCount > 0
            ? `<span class="power-char-badges">
                ${
                  ch.isSpy
                    ? `<span class="power-spy-pill">暗桩 ⇢ ${escapeHtml(ch.actualCampTitle)}</span>`
                    : ''
                }
                ${
                  ch.extraFactionCount > 0
                    ? `<span class="power-extra-fac" title="兼属：${escapeHtml(ch.extraFactionNames.join('、'))}">+${ch.extraFactionCount} 势力</span>`
                    : ''
                }
              </span>`
            : ''
        }
      </button>
    `;
  };

  const zonesHtml = model.zones
    .map((zone) => {
      const isSelected = rt.focusId === zone.id;
      const collapsed = Boolean(zone.collapsed);
      const maturityHtml = zone.camp?.maturity ? renderMaturityIndicator(zone.camp.maturity) : '';

      const factionsHtml = zone.factions
        .map((facEntry) => {
          const isFacSelected = rt.focusId === facEntry.id;
          return `
            <section class="power-fac-box${isFacSelected ? ' is-selected' : ''}" data-fac-id="${escapeHtml(facEntry.id)}">
              <div
                class="power-fac-head"
                role="button"
                tabindex="0"
                data-node-id="${escapeHtml(facEntry.id)}"
                data-node-type="fac"
                title="${escapeHtml(facEntry.title)}｜单击聚焦，双击打开详情"
              >
                <span class="power-fac-title-wrap">
                  <strong class="power-fac-title">${escapeHtml(facEntry.title)}</strong>
                  ${facEntry.tier ? `<span class="power-fac-tier">${escapeHtml(facEntry.tier)}</span>` : ''}
                </span>
                <span class="power-fac-count tabular-nums">${facEntry.chars.length} 人</span>
              </div>
              ${
                facEntry.chars.length > 0
                  ? `<div class="power-char-grid">${facEntry.chars.map(renderCharChip).join('')}</div>`
                  : `<div class="power-fac-empty">暂无挂接角色</div>`
              }
            </section>
          `;
        })
        .join('');

      const indepHtml =
        zone.independentChars.length > 0
          ? `
            <section class="power-unaligned-box">
              <div class="power-unaligned-head">
                <span>${zone.isVirtual ? '未定势力 / 无阵营人物' : '无具体势力 / 散人'}</span>
                <span class="tabular-nums">${zone.independentChars.length} 人</span>
              </div>
              <div class="power-char-grid">${zone.independentChars.map(renderCharChip).join('')}</div>
            </section>
          `
          : '';

      const emptyZoneHtml =
        !zone.factions.length && !zone.independentChars.length
          ? `<div class="power-zone-empty">该阵营暂未关联具体势力与角色</div>`
          : '';

      return `
        <article
          class="power-camp-card${collapsed ? ' is-collapsed' : ''}${isSelected ? ' is-selected' : ''}${
            zone.isVirtual ? ' is-virtual' : ''
          }"
          data-camp-card="${escapeHtml(zone.id)}"
        >
          <header class="power-camp-head" data-camp-head="${escapeHtml(zone.id)}">
            ${
              zone.isVirtual
                ? `<div class="power-camp-main">
                    <div class="power-camp-title-row">
                      <h3 class="power-camp-title">${escapeHtml(zone.title)}</h3>
                    </div>
                    <div class="power-camp-stats tabular-nums">
                      <span>${zone.factions.length} 个未归属势力</span>
                      <span>${zone.totalChars} 位角色</span>
                    </div>
                  </div>`
                : `<button
                    type="button"
                    class="power-camp-main"
                    data-node-id="${escapeHtml(zone.id)}"
                    data-node-type="camp"
                    title="${escapeHtml(zone.title)}｜单击高亮相关暗桩与成员，双击打开详情"
                  >
                    <span class="power-camp-title-row">
                      <span class="power-camp-title">${escapeHtml(zone.title)}</span>
                      ${maturityHtml}
                    </span>
                    <span class="power-camp-stats tabular-nums">
                      <span>势力 ${zone.factions.length}</span>
                      <span>角色 ${zone.totalChars}</span>
                      ${zone.spyCount > 0 ? `<span class="is-accent">驻外/暗桩 ${zone.spyCount}</span>` : ''}
                      ${zone.incomingSpyCount > 0 ? `<span class="is-accent">隐入暗桩 ${zone.incomingSpyCount}</span>` : ''}
                    </span>
                  </button>`
            }
            <button
              type="button"
              class="btn btn-icon btn-ghost power-collapse-btn"
              data-toggle-camp-collapse="${escapeHtml(zone.id)}"
              aria-expanded="${collapsed ? 'false' : 'true'}"
              aria-label="${collapsed ? `展开 ${escapeHtml(zone.title)}` : `折叠 ${escapeHtml(zone.title)}`}"
              title="${collapsed ? '展开该阵营' : '折叠该阵营'}"
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="${collapsed ? 'M5 3.5L8.5 7 5 10.5' : 'M3.5 5.25L7 8.75l3.5-3.5'}" />
              </svg>
            </button>
          </header>
          ${
            collapsed
              ? ''
              : `<div class="power-camp-body">${factionsHtml}${indepHtml}${emptyZoneHtml}</div>`
          }
        </article>
      `;
    })
    .join('');

  return `
    <div class="power-board-stage${rt.showAllSpyLinks ? ' show-all-spy' : ''}" id="power-board-stage">
      <svg class="power-overlay-svg" id="power-overlay-svg" aria-hidden="true"></svg>
      <div class="power-camp-grid">${zonesHtml}</div>
    </div>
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
                    <span class="graph-rel-name" title="${escapeHtml(r.title)}">${escapeHtml(r.title)}</span>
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
              : `<button type="button" class="btn btn-sm" id="graph-back-power">返回权力分区</button>`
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
        ${
          rt.lens === 'ego'
            ? '<div class="graph-ego-tip">提示：双击画布中任意邻居节点可漫游切换中心。</div>'
            : ''
        }
        ${relationsHtml}
      </aside>
    `;
  }

  // Idle inspector: 方案 D 两行排版重点列表，彻底避免长标签挤压角色姓名
  const highlights = [];
  if (rt.lens === 'power') {
    for (const ch of cards.char || []) {
      if (isDoubleAgent(ch) && sceneNodeIds.has(ch.id)) {
        const surf = cardIndex.get(ch.surfaceCampId)?.title || '未定';
        const act = cardIndex.get(ch.actualCampId)?.title || '未定';
        highlights.push({
          id: ch.id,
          title: ch.title,
          tag: '暗桩',
          note: `${surf} → ${act}`,
          accent: true
        });
      }
    }
    for (const ch of cards.char || []) {
      if (
        sceneNodeIds.has(ch.id) &&
        !isDoubleAgent(ch) &&
        !(ch.factionIds || []).length &&
        !ch.surfaceCampId &&
        !ch.actualCampId
      ) {
        highlights.push({
          id: ch.id,
          title: ch.title,
          tag: '无归属',
          note: '尚未加入任何势力或阵营',
          accent: false
        });
      }
    }
  } else if (rt.lens === 'world') {
    for (const ch of cards.char || []) {
      if (!(ch.locIds || []).length && sceneNodeIds.has(ch.id)) {
        highlights.push({
          id: ch.id,
          title: ch.title,
          tag: '未绑定',
          note: '未绑定常驻或初登场地域',
          accent: false
        });
      }
    }
    for (const rule of cards.rule || []) {
      if (sceneNodeIds.has(rule.id)) {
        highlights.push({
          id: rule.id,
          title: rule.title,
          tag: '规则',
          note: `${(rule.locIds || []).length} 个关联地域`,
          accent: false
        });
      }
    }
  } else if (rt.lens === 'plot') {
    for (const cl of cards.clue || []) {
      if (
        sceneNodeIds.has(cl.id) &&
        cl.status !== '已确认闭合' &&
        cl.status !== '已废弃归档' &&
        !(cl.payoffBeatIds || []).length
      ) {
        highlights.push({
          id: cl.id,
          title: cl.title,
          tag: '待回收',
          note: '尚未绑定回收节拍',
          accent: true
        });
      }
    }
  }

  const maxInitialHighlights = 8;
  const shownHighlights = rt.showAllHighlights ? highlights : highlights.slice(0, maxInitialHighlights);
  const canToggleMore = highlights.length > maxInitialHighlights;

  const legendHtml =
    rt.lens === 'power'
      ? `
        <div class="graph-legend">
          <div class="graph-inspector-subhead">图例</div>
          <div class="graph-legend-item"><span class="legend-zone-chip">阵营 → 势力 → 角色</span><span>容器嵌套直接表达归属</span></div>
          <div class="graph-legend-item"><span class="legend-line is-accent"></span><span>悬停或选中暗桩显现跨阵营虚线弧</span></div>
        </div>
      `
      : `
        <div class="graph-legend">
          <div class="graph-inspector-subhead">图例</div>
          <div class="graph-legend-item"><span class="legend-line is-solid"></span><span>直接从属或涉事关联</span></div>
          <div class="graph-legend-item"><span class="legend-line is-accent"></span><span>伏笔埋设 / 二跳关键连接</span></div>
          <div class="graph-legend-item"><span class="legend-box-dashed"></span><span>伏笔待定 / 二跳延伸卡片</span></div>
        </div>
      `;

  return `
    <aside class="graph-inspector" aria-label="关系图谱说明与要点">
      <div class="graph-inspector-head">
        <div class="graph-inspector-meta"><span>当前透镜</span></div>
      </div>
      <h2 class="graph-inspector-title">${escapeHtml(lensDef.label)}</h2>
      <p class="graph-inspector-desc">${escapeHtml(lensDef.desc)}</p>

      ${legendHtml}

      ${
        highlights.length > 0
          ? `
            <div class="graph-inspector-rel">
              <div class="graph-inspector-subhead">当前视图重点（${highlights.length} · 点击定位）</div>
              <div class="graph-rel-list">
                ${shownHighlights
                  .map(
                    (h) => `
                    <button type="button" class="graph-highlight-item" data-inspect-jump="${escapeHtml(h.id)}">
                      <div class="graph-highlight-top">
                        <span class="graph-highlight-title" title="${escapeHtml(h.title)}">${escapeHtml(h.title)}</span>
                        <span class="graph-rel-tag${h.accent ? ' is-accent' : ''}">${escapeHtml(h.tag)}</span>
                      </div>
                      <div class="graph-highlight-sub">${escapeHtml(h.note)}</div>
                    </button>
                  `
                  )
                  .join('')}
              </div>
              ${
                canToggleMore
                  ? `<button type="button" class="text-link-btn graph-highlights-more" id="graph-toggle-highlights">${
                      rt.showAllHighlights ? '收起部分重点' : `展开全部 ${highlights.length} 项`
                    }</button>`
                  : ''
              }
            </div>
          `
          : '<div class="graph-inspector-empty">点击画布中的任意卡片，可高亮关联路径并查看详情。</div>'
      }
    </aside>
  `;
}

export function renderRelationGraphView(container, state, actions, options = {}) {
  state.graphRuntime = normalizeGraphRuntime(state.graphRuntime);
  const rt = state.graphRuntime;
  rt._listenerAbort?.abort();

  const prevWrap = container.querySelector('#graph-canvas-wrap');
  const prevLensKey = prevWrap?.dataset?.lensKey || '';
  const currentLensKey = `${rt.lens}:${rt.lens === 'ego' ? rt.egoId || '' : ''}`;
  const prevScroll =
    prevWrap && prevLensKey === currentLensKey
      ? { left: prevWrap.scrollLeft, top: prevWrap.scrollTop }
      : null;

  const cards = state.cards || {};
  const dictionary = state.dictionary || {};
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
          按分析目的切换分层透镜；「权力与人物」采用阵营嵌套分区，按需显现跨阵营暗桩虚线弧并支持多维切片过滤。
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
  const filterOpts = collectGraphFilterOptions(cards, dictionary);

  let powerModel = null;
  let svgModel = null;
  let sceneNodeIds = new Set();
  let totalSourceNodes = 0;
  let visibleNodeCount = 0;
  let truncatedSecondHopCount = 0;

  if (rt.lens === 'power') {
    powerModel = buildPowerBoardModel(cards, cardIndex, allEdges, rt);
    sceneNodeIds = powerModel.visibleNodeIds;
    totalSourceNodes = powerModel.totalSourceNodes;
    visibleNodeCount = powerModel.visibleNodeCount;
  } else {
    svgModel = buildFilteredLensScene(rt.lens, cards, cardIndex, allEdges, rt);
    sceneNodeIds = svgModel.visibleNodeIds;
    totalSourceNodes = svgModel.totalSourceNodes;
    visibleNodeCount = svgModel.visibleNodeCount;
    truncatedSecondHopCount = svgModel.truncatedSecondHopCount;
  }

  if (rt.focusId && !sceneNodeIds.has(rt.focusId)) {
    if (rt.lens === 'ego' && rt.egoId && sceneNodeIds.has(rt.egoId)) {
      rt.focusId = rt.egoId;
    } else if (!rt.subgraphOnly) {
      rt.focusId = null;
    }
  }

  const activeId = rt.focusId || (rt.lens === 'ego' ? rt.egoId : null);
  const activeCard = activeId && cardIndex.has(activeId) ? cardIndex.get(activeId) : null;
  const lensDef = LENS_DEFS.find((l) => l.key === rt.lens) || LENS_DEFS[0];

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

  const allCollapsed =
    powerModel &&
    powerModel.zones.length > 0 &&
    powerModel.zones.every((z) => Boolean(rt.collapsedCamps?.[z.id]));

  const rightControlsHtml =
    rt.lens === 'power'
      ? `
        <button type="button" class="btn btn-sm" id="graph-collapse-all-btn">
          ${allCollapsed ? '全部展开' : '全部折叠'}
        </button>
      `
      : rt.lens === 'ego'
        ? `
          <div class="segmented segmented-compact" role="group" aria-label="单卡透视深度">
            <button type="button" class="segmented-btn" data-ego-depth="1" aria-pressed="${
              rt.egoDepth === 1 ? 'true' : 'false'
            }">1 跳</button>
            <button type="button" class="segmented-btn" data-ego-depth="2" aria-pressed="${
              rt.egoDepth === 2 ? 'true' : 'false'
            }">2 跳</button>
          </div>
          <div class="graph-zoom-group" aria-label="画布缩放控制">
            <button type="button" class="btn btn-sm" id="graph-zoom-out" aria-label="缩小画布">−</button>
            <button type="button" class="btn btn-sm tabular-nums" id="graph-zoom-fit" title="恢复 100% 并居中">
              ${Math.round(rt.scale * 100)}%
            </button>
            <button type="button" class="btn btn-sm" id="graph-zoom-in" aria-label="放大画布">+</button>
          </div>
        `
        : `
          <div class="graph-zoom-group" aria-label="画布缩放控制">
            <button type="button" class="btn btn-sm" id="graph-zoom-out" aria-label="缩小画布">−</button>
            <button type="button" class="btn btn-sm tabular-nums" id="graph-zoom-fit" title="恢复 100% 并居中">
              ${Math.round(rt.scale * 100)}%
            </button>
            <button type="button" class="btn btn-sm" id="graph-zoom-in" aria-label="放大画布">+</button>
          </div>
        `;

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
        ${rightControlsHtml}
      </div>
    </div>
  `;

  const isPlotLens = rt.lens === 'plot';
  const scopeList = isPlotLens ? filterOpts.volumes : filterOpts.realms;
  const scopeDefaultLabel = isPlotLens ? '全部卷次' : '全部界域';
  const filtersActive = hasActiveGraphFilters(rt);

  const filterBarHtml = `
    <div class="graph-filter-bar" aria-label="图谱筛选与降噪">
      <div class="graph-filter-controls">
        <input
          type="search"
          id="graph-search-input"
          class="input-control graph-search-input"
          placeholder="搜索人物 / 势力 / 卡片…"
          aria-label="在图谱内搜索过滤"
          value="${escapeHtml(rt.query)}"
        />
        ${
          rt.lens !== 'ego' && filterOpts.camps.length > 0
            ? `<select id="graph-camp-filter" class="filter-select graph-filter-select" aria-label="按阵营过滤">
                <option value="">全部阵营</option>
                ${filterOpts.camps
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c.id)}" ${rt.campFilter === c.id ? 'selected' : ''}>${escapeHtml(
                        c.title
                      )}</option>`
                  )
                  .join('')}
              </select>`
            : ''
        }
        ${
          rt.lens !== 'ego' && scopeList.length > 0
            ? `<select id="graph-scope-filter" class="filter-select graph-filter-select" aria-label="${escapeHtml(
                scopeDefaultLabel
              )}">
                <option value="">${escapeHtml(scopeDefaultLabel)}</option>
                ${scopeList
                  .map(
                    (s) =>
                      `<option value="${escapeHtml(s)}" ${rt.realmFilter === s ? 'selected' : ''}>${escapeHtml(
                        s
                      )}</option>`
                  )
                  .join('')}
              </select>`
            : ''
        }
        <button
          type="button"
          class="graph-chip-toggle"
          id="graph-toggle-core"
          aria-pressed="${rt.coreOnly ? 'true' : 'false'}"
          title="隐藏「群像配角」与「特殊存在」，只保留主角与核心骨干"
        >仅看核心</button>
        ${
          rt.lens === 'power'
            ? `<button
                type="button"
                class="graph-chip-toggle"
                id="graph-toggle-spy"
                aria-pressed="${rt.spyOnly ? 'true' : 'false'}"
                title="只展示表面与实际阵营不同的双面暗桩及其关联阵营"
              >仅看暗桩</button>`
            : ''
        }
        ${
          rt.lens !== 'ego'
            ? `<button
                type="button"
                class="graph-chip-toggle"
                id="graph-toggle-isolated"
                aria-pressed="${rt.hideIsolated ? 'true' : 'false'}"
                title="隐藏目前没有任何跨卡关联的孤立卡片"
              >隐藏孤立</button>`
            : ''
        }
        ${
          rt.lens === 'power'
            ? `<button
                type="button"
                class="graph-chip-toggle"
                id="graph-toggle-spylinks"
                aria-pressed="${rt.showAllSpyLinks ? 'true' : 'false'}"
                title="切换常驻展示所有跨阵营暗桩虚线弧"
              >显示暗桩连线</button>`
            : rt.lens === 'world'
              ? `<button
                  type="button"
                  class="graph-chip-toggle"
                  id="graph-toggle-bypass"
                  aria-pressed="${rt.showBypassEdges ? 'true' : 'false'}"
                  title="默认仅悬停/点击时显示「规则 → 地域」外绕弧线，开启后常驻淡显"
                >显示绕行连线</button>`
              : ''
        }
        ${
          rt.lens !== 'ego'
            ? `<button
                type="button"
                class="graph-chip-toggle"
                id="graph-toggle-subgraph"
                aria-pressed="${rt.subgraphOnly ? 'true' : 'false'}"
                ${rt.focusId || rt.subgraphOnly ? '' : 'disabled'}
                title="${
                  rt.focusId ? '只保留当前选中节点及其一跳直连邻域' : '先点击画布中的任意卡片后再启用局部子网'
                }"
              >仅看关联子网</button>`
            : ''
        }
      </div>
      <div class="graph-filter-meta">
        <span class="graph-filter-count tabular-nums">
          显示 ${visibleNodeCount} / ${totalSourceNodes} 节点
        </span>
        ${
          truncatedSecondHopCount > 0
            ? `<span class="graph-truncated-note">已精简 ${truncatedSecondHopCount} 个二跳节点</span>`
            : ''
        }
        ${
          filtersActive
            ? '<button type="button" class="text-link-btn" id="graph-clear-filters">重置筛选</button>'
            : ''
        }
      </div>
    </div>
  `;

  let canvasBodyHtml = '';
  if (rt.lens === 'power') {
    canvasBodyHtml = renderPowerBoardHtml(powerModel, rt);
  } else {
    const { svgWidth, svgHeight, allNodes, routedEdges } = layoutScene(
      svgModel.columns,
      svgModel.edges,
      svgModel.compact
    );
    const focusNeighbors = new Set();
    if (activeId && sceneNodeIds.has(activeId)) {
      const nRes = computeFocusNeighbors(activeId, routedEdges, rt.lens === 'ego' ? rt.egoDepth : 1);
      nRes.nodeIds.forEach((nid) => focusNeighbors.add(nid));
    }

    const showAllLabels = rt.lens === 'ego' && rt.egoDepth === 1;
    const colHeadersSvg = svgModel.columns
      .map(
        (col) => `
        <text x="${col.x.toFixed(1)}" y="22" text-anchor="middle" class="graph-col-header">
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
        if (e.bypass) cls.push('is-bypass');
        if (e.hop === 2) cls.push('is-second-hop');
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
            <path class="graph-edge-path" d="${e.pathD}" fill="none" ${strokeDash} />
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
      .map((n) => renderNodeSvg(n, activeId, focusNeighbors, Boolean(n.isCenter), svgModel.compact))
      .join('');

    canvasBodyHtml =
      allNodes.length > 0
        ? `
          <svg
            id="relation-svg"
            class="${activeId ? 'has-focus' : ''}${rt.showBypassEdges ? ' show-bypass' : ''}"
            viewBox="0 0 ${svgWidth} ${svgHeight}"
            data-vb-width="${svgWidth}"
            data-vb-height="${svgHeight}"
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
            <p>「${escapeHtml(lensDef.label)}」透镜与当前筛选条件下暂无可展示的节点。请调整筛选条件或切换至其他透镜。</p>
          </div>
        `;
  }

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
      ${filterBarHtml}
      <div class="graph-layout">
        <div class="graph-canvas-wrap${rt.lens === 'power' ? ' is-power-board' : ''}" id="graph-canvas-wrap" data-lens-key="${escapeHtml(currentLensKey)}">
          ${canvasBodyHtml}
        </div>
        ${inspectorHtml}
      </div>
    </div>
  `;

  if (prevScroll) {
    const nextWrap = container.querySelector('#graph-canvas-wrap');
    if (nextWrap) {
      nextWrap.scrollLeft = prevScroll.left;
      nextWrap.scrollTop = prevScroll.top;
    }
  }

  if (typeof options.restoreSearchCaret === 'number') {
    const searchEl = document.getElementById('graph-search-input');
    if (searchEl) {
      searchEl.focus();
      try {
        searchEl.setSelectionRange(options.restoreSearchCaret, options.restoreSearchCaret);
      } catch {
        // ignore selection errors
      }
    }
  }

  bindGraphEvents({
    container,
    rt,
    cardIndex,
    sceneNodeIds,
    powerModel,
    rerender: (opts) => renderRelationGraphView(container, state, actions, opts),
    actions
  });
}

function drawPowerOverlayLinks(stageEl, overlaySvg, powerModel, rt) {
  if (!stageEl || !overlaySvg || !powerModel) return;
  const links = powerModel.spyLinks || [];
  const stageW = Math.max(1, stageEl.scrollWidth);
  const stageH = Math.max(1, stageEl.scrollHeight);
  overlaySvg.setAttribute('viewBox', `0 0 ${stageW} ${stageH}`);
  overlaySvg.setAttribute('width', String(stageW));
  overlaySvg.setAttribute('height', String(stageH));

  if (links.length === 0) {
    overlaySvg.innerHTML = '';
    return;
  }

  const stageRect = stageEl.getBoundingClientRect();
  const scrollLeft = stageEl.scrollLeft || 0;
  const scrollTop = stageEl.scrollTop || 0;

  const toLocalRect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: r.left - stageRect.left + scrollLeft,
      right: r.right - stageRect.left + scrollLeft,
      top: r.top - stageRect.top + scrollTop,
      bottom: r.bottom - stageRect.top + scrollTop,
      cx: r.left - stageRect.left + scrollLeft + r.width / 2,
      cy: r.top - stageRect.top + scrollTop + r.height / 2
    };
  };

  const parts = [
    `<defs>
      <marker id="power-spy-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 1 2 L 8 5 L 1 8 z" class="power-spy-arrowhead" />
      </marker>
    </defs>`
  ];

  links.forEach((link, idx) => {
    const srcChip = stageEl.querySelector(`.power-char-chip[data-node-id="${CSS.escape(link.charId)}"]`);
    const srcFallback = stageEl.querySelector(`.power-camp-head[data-camp-head="${CSS.escape(link.fromCampId)}"]`);
    const dstHead = stageEl.querySelector(`.power-camp-head[data-camp-head="${CSS.escape(link.toCampId)}"]`);

    const srcRect = toLocalRect(srcChip || srcFallback);
    const dstRect = toLocalRect(dstHead);
    if (!srcRect || !dstRect) return;

    const srcRightOfDst = srcRect.cx > dstRect.cx + 24;
    const dstRightOfSrc = dstRect.cx > srcRect.cx + 24;

    const x1 = dstRightOfSrc ? srcRect.right : srcRightOfDst ? srcRect.left : srcRect.right;
    const y1 = srcRect.cy;
    const x2 = dstRightOfSrc ? dstRect.left + 2 : srcRightOfDst ? dstRect.right - 2 : dstRect.right - 2;
    const y2 = dstRect.cy;

    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const stagger = ((idx % 4) - 1.5) * 16;
    const curveLift = Math.min(84, Math.max(26, dist * 0.16)) * (idx % 2 === 0 ? -1 : 1) + stagger;

    const cx = (x1 + x2) / 2 + (Math.abs(dx) < 30 ? 48 : nx * curveLift);
    const cy = (y1 + y2) / 2 + ny * curveLift;

    const mx = 0.25 * x1 + 0.5 * cx + 0.25 * x2;
    const my = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
    const labelText = `${link.charTitle} ⇢ ${link.toCampTitle}`;
    const pillW = Math.max(66, Math.min(210, labelText.length * 10 + 18));

    const isFocused =
      rt.focusId === link.charId || rt.focusId === link.toCampId || rt.focusId === link.fromCampId;

    parts.push(`
      <g
        class="power-spy-arc${isFocused ? ' is-active' : ''}"
        data-spy-char="${escapeHtml(link.charId)}"
        data-from-camp="${escapeHtml(link.fromCampId)}"
        data-to-camp="${escapeHtml(link.toCampId)}"
      >
        <path
          class="power-spy-path"
          d="M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}"
          fill="none"
          marker-end="url(#power-spy-arrow)"
        />
        <g class="power-spy-pill-g" transform="translate(${mx.toFixed(1)}, ${my.toFixed(1)})">
          <rect x="${(-pillW / 2).toFixed(1)}" y="-9" width="${pillW.toFixed(1)}" height="18" rx="9" class="power-spy-pill-bg" />
          <text y="3.5" text-anchor="middle" class="power-spy-pill-text">${escapeHtml(labelText)}</text>
        </g>
      </g>
    `);
  });

  overlaySvg.innerHTML = parts.join('');
}

function bindGraphEvents({ container, rt, cardIndex, sceneNodeIds, powerModel, rerender, actions }) {
  const controller = new AbortController();
  rt._listenerAbort = controller;

  container.querySelectorAll('[data-graph-lens]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextLens = btn.dataset.graphLens;
      if (nextLens === rt.lens) return;
      if (nextLens === 'ego' && rt.focusId) {
        rt.egoId = rt.focusId;
      }
      rt.lens = nextLens;
      rt.subgraphOnly = false;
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
    rt.subgraphOnly = false;
    rt.panX = 0;
    rt.panY = 0;
    rt.scale = 1;
    rerender();
  });

  document.getElementById('graph-clear-focus')?.addEventListener('click', () => {
    rt.focusId = null;
    rt.subgraphOnly = false;
    rerender();
  });

  document.getElementById('graph-focus-ego')?.addEventListener('click', (e) => {
    const targetId = e.currentTarget.dataset.egoTarget;
    if (!targetId) return;
    rt.lens = 'ego';
    rt.egoId = targetId;
    rt.focusId = targetId;
    rt.subgraphOnly = false;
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

  document.getElementById('graph-toggle-highlights')?.addEventListener('click', () => {
    rt.showAllHighlights = !rt.showAllHighlights;
    rerender();
  });

  // 方案 B 多维过滤条绑定（含中文输入法安全支持）
  const searchEl = document.getElementById('graph-search-input');
  if (searchEl) {
    let isComposing = false;
    searchEl.addEventListener('compositionstart', () => {
      isComposing = true;
    });
    searchEl.addEventListener('compositionend', () => {
      isComposing = false;
      rt.query = searchEl.value;
      rerender({ restoreSearchCaret: searchEl.selectionStart ?? searchEl.value.length });
    });
    searchEl.addEventListener('input', () => {
      rt.query = searchEl.value;
      if (!isComposing) {
        rerender({ restoreSearchCaret: searchEl.selectionStart ?? searchEl.value.length });
      }
    });
  }

  document.getElementById('graph-camp-filter')?.addEventListener('change', (e) => {
    rt.campFilter = e.target.value || '';
    rerender();
  });

  document.getElementById('graph-scope-filter')?.addEventListener('change', (e) => {
    rt.realmFilter = e.target.value || '';
    rerender();
  });

  document.getElementById('graph-toggle-core')?.addEventListener('click', () => {
    rt.coreOnly = !rt.coreOnly;
    rerender();
  });

  document.getElementById('graph-toggle-spy')?.addEventListener('click', () => {
    rt.spyOnly = !rt.spyOnly;
    rerender();
  });

  document.getElementById('graph-toggle-isolated')?.addEventListener('click', () => {
    rt.hideIsolated = !rt.hideIsolated;
    rerender();
  });

  document.getElementById('graph-toggle-spylinks')?.addEventListener('click', () => {
    rt.showAllSpyLinks = !rt.showAllSpyLinks;
    rerender();
  });

  document.getElementById('graph-toggle-bypass')?.addEventListener('click', () => {
    rt.showBypassEdges = !rt.showBypassEdges;
    rerender();
  });

  document.getElementById('graph-toggle-subgraph')?.addEventListener('click', () => {
    rt.subgraphOnly = !rt.subgraphOnly;
    rerender();
  });

  document.getElementById('graph-clear-filters')?.addEventListener('click', () => {
    resetGraphFilters(rt);
    rerender();
  });

  container.querySelectorAll('[data-ego-depth]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextDepth = Number(btn.dataset.egoDepth) === 2 ? 2 : 1;
      if (rt.egoDepth === nextDepth) return;
      rt.egoDepth = nextDepth;
      rt.panX = 0;
      rt.panY = 0;
      rt.scale = 1;
      rerender();
    });
  });

  document.getElementById('graph-collapse-all-btn')?.addEventListener('click', () => {
    if (!powerModel) return;
    const allCollapsed =
      powerModel.zones.length > 0 &&
      powerModel.zones.every((z) => Boolean(rt.collapsedCamps?.[z.id]));
    const next = {};
    if (!allCollapsed) {
      for (const z of powerModel.zones) next[z.id] = true;
    }
    rt.collapsedCamps = next;
    rerender();
  });

  const handleNodeDoubleActivate = (nid) => {
    if (!nid) return;
    const now = Date.now();
    if (rt._lastDblHandled && rt._lastDblHandled.id === nid && now - rt._lastDblHandled.at < 120) {
      return;
    }
    rt._lastDblHandled = { id: nid, at: now };
    rt._lastNodeClick = null;

    // 方案 B：在「单卡透视」下双击邻居直接切换中心漫游，双击中心打开完整档案
    if (rt.lens === 'ego' && nid !== rt.egoId) {
      rt.egoId = nid;
      rt.focusId = nid;
      rt.panX = 0;
      rt.panY = 0;
      rt.scale = 1;
      rerender();
      return;
    }
    const target = cardIndex.get(nid);
    if (target) actions.openCard(target._typeKey, target.id);
  };

  const handleNodeSingleOrDoubleClick = (nid, detailCount = 1) => {
    if (!nid) return;
    const now = Date.now();
    const isRapidSecondClick =
      detailCount >= 2 ||
      (rt._lastNodeClick &&
        rt._lastNodeClick.id === nid &&
        rt._lastNodeClick.lens === rt.lens &&
        now - rt._lastNodeClick.at < 450);

    if (isRapidSecondClick) {
      handleNodeDoubleActivate(nid);
      return;
    }

    rt._lastNodeClick = { id: nid, lens: rt.lens, at: now };
    rt.focusId = rt.focusId === nid ? null : nid;
    if (!rt.focusId) rt.subgraphOnly = false;
    rerender();
  };

  // 方案 A：权力嵌套分区板交互 + SVG 暗桩弧线动态重绘
  if (rt.lens === 'power') {
    const stageEl = container.querySelector('#power-board-stage');
    const overlaySvg = container.querySelector('#power-overlay-svg');

    container.querySelectorAll('[data-toggle-camp-collapse]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const zoneId = btn.dataset.toggleCampCollapse;
        if (!zoneId) return;
        rt.collapsedCamps = { ...(rt.collapsedCamps || {}), [zoneId]: !rt.collapsedCamps?.[zoneId] };
        rerender();
      });
    });

    const applyPowerHighlight = (hoverId = null) => {
      if (!stageEl || !overlaySvg) return;
      const targetId = hoverId || rt.focusId || null;

      overlaySvg.querySelectorAll('.power-spy-arc').forEach((arcEl) => {
        const hit =
          targetId &&
          (arcEl.dataset.spyChar === targetId ||
            arcEl.dataset.fromCamp === targetId ||
            arcEl.dataset.toCamp === targetId);
        arcEl.classList.toggle('is-active', Boolean(hit));
      });

      const activeIds = new Set();
      if (targetId) {
        activeIds.add(targetId);
        overlaySvg.querySelectorAll('.power-spy-arc.is-active').forEach((arcEl) => {
          activeIds.add(arcEl.dataset.spyChar);
          activeIds.add(arcEl.dataset.fromCamp);
          activeIds.add(arcEl.dataset.toCamp);
        });

        const targetEl = stageEl.querySelector(`[data-node-id="${CSS.escape(targetId)}"]`);
        if (targetEl) {
          const parentCamp = targetEl.closest('.power-camp-card');
          const parentCampMain = parentCamp?.querySelector('.power-camp-main[data-node-id]');
          const parentFacHead = targetEl.closest('.power-fac-box')?.querySelector('.power-fac-head[data-node-id]');
          if (parentCampMain?.dataset?.nodeId) activeIds.add(parentCampMain.dataset.nodeId);
          if (parentFacHead?.dataset?.nodeId) activeIds.add(parentFacHead.dataset.nodeId);

          if (targetEl.classList.contains('power-camp-main') && parentCamp) {
            parentCamp.querySelectorAll('[data-node-id]').forEach((childEl) => {
              if (childEl.dataset.nodeId) activeIds.add(childEl.dataset.nodeId);
            });
          } else if (targetEl.classList.contains('power-fac-head')) {
            targetEl
              .closest('.power-fac-box')
              ?.querySelectorAll('[data-node-id]')
              .forEach((childEl) => {
                if (childEl.dataset.nodeId) activeIds.add(childEl.dataset.nodeId);
              });
          }
        }
      }

      stageEl.classList.toggle('has-highlight', Boolean(targetId));
      stageEl.querySelectorAll('[data-node-id]').forEach((el) => {
        const id = el.dataset.nodeId;
        el.classList.toggle('is-highlighted', Boolean(targetId && activeIds.has(id)));
      });
    };

    if (stageEl && overlaySvg && powerModel) {
      const rafId = window.requestAnimationFrame(() => {
        if (controller.signal.aborted) return;
        drawPowerOverlayLinks(stageEl, overlaySvg, powerModel, rt);
        applyPowerHighlight(null);
      });
      controller.signal.addEventListener('abort', () => window.cancelAnimationFrame(rafId));

      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => {
          if (controller.signal.aborted) return;
          drawPowerOverlayLinks(stageEl, overlaySvg, powerModel, rt);
          applyPowerHighlight(null);
        });
        ro.observe(stageEl);
        controller.signal.addEventListener('abort', () => ro.disconnect());
      }
    }

    container.querySelectorAll('#power-board-stage [data-node-id]').forEach((el) => {
      const nid = el.dataset.nodeId;
      el.addEventListener('mouseenter', () => applyPowerHighlight(nid));
      el.addEventListener('mouseleave', () => applyPowerHighlight(null));
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        handleNodeSingleOrDoubleClick(nid, e.detail || 1);
      });
      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        handleNodeDoubleActivate(nid);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          el.click();
        }
      });
    });

    stageEl?.addEventListener('click', (e) => {
      if (e.target === stageEl || e.target.classList.contains('power-camp-grid')) {
        if (rt.focusId) {
          rt._lastNodeClick = null;
          rt.focusId = null;
          rt.subgraphOnly = false;
          rerender();
        }
      }
    });
    return;
  }

  // SVG 透镜缩放、平移与交互（world / plot / ego）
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
      handleNodeDoubleActivate(nid);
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
        const vbW = Number(svg.dataset.vbWidth) || 840;
        const vbH = Number(svg.dataset.vbHeight) || 460;
        rt.panX = startPanX + (dx / Math.max(1, rect.width)) * vbW;
        rt.panY = startPanY + (dy / Math.max(1, rect.height)) * vbH;
        applyTransform();
      }
    },
    { passive: true, signal: controller.signal }
  );

  const onPointerUp = (e) => {
    if (!isDragging) return;
    const clickedNodeId = downNodeId;
    const didMove = moved;
    isDragging = false;
    downNodeId = null;

    if (!didMove && clickedNodeId) {
      handleNodeSingleOrDoubleClick(clickedNodeId, e?.detail || 1);
    } else if (!didMove && !clickedNodeId && rt.focusId && rt.lens !== 'ego') {
      rt._lastNodeClick = null;
      rt.focusId = null;
      rt.subgraphOnly = false;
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
