import {
  CARD_TYPES,
  checkTabooWords,
  classifyMaturityStats,
  collectCardSearchableText,
  getCardType,
  isCardLocked
} from '../core/schema.js';
import { computeDiff, isDoubleAgent } from '../core/store.js';
import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  formatRelativeTime,
  renderClueStatusIndicator,
  renderMaturityIndicator
} from '../utils/dom.js';

const DECK_ORDER = ['char', 'camp', 'fac', 'loc', 'rule', 'beat', 'clue'];

const DECK_DESCS = {
  char: '欲望、恐惧、信息盲区与表面/实际双面阵营',
  camp: '宏观政治/理念阵营与跨地域核心冲突方向',
  fac: '具体组织实体、据点及表面/暗地议程',
  loc: '世界版图、特殊规则地域与环境进入门槛',
  rule: '器物、能力现象、获取代价与传播限制',
  beat: '故事线拍序（拖曳重排）与世界内真实时间锚点',
  clue: '跨章节悬念、信息差秘密与待回收伏笔'
};

function collectRelationStats(cards = {}) {
  const index = buildCardIndex(cards);
  const degreeMap = new Map();
  const seenEdges = new Set();

  for (const typeDef of CARD_TYPES) {
    const list = Array.isArray(cards[typeDef.key]) ? cards[typeDef.key] : [];
    const relationFields = typeDef.fields.filter((f) => f.type === 'relation');
    for (const card of list) {
      if (!degreeMap.has(card.id)) degreeMap.set(card.id, 0);
      for (const f of relationFields) {
        const raw = card[f.key];
        const ids = Array.isArray(raw) ? raw : raw ? [raw] : [];
        for (const targetId of ids) {
          if (!targetId || targetId === card.id || !index.has(targetId)) continue;
          const pairKey = card.id < targetId ? `${card.id}::${targetId}::${f.key}` : `${targetId}::${card.id}::${f.key}`;
          if (seenEdges.has(pairKey)) continue;
          seenEdges.add(pairKey);
          degreeMap.set(card.id, (degreeMap.get(card.id) || 0) + 1);
          degreeMap.set(targetId, (degreeMap.get(targetId) || 0) + 1);
        }
      }
    }
  }

  return { degreeMap, edgeCount: seenEdges.size };
}

function getDeckSecondaryStat(typeKey, list, allCards) {
  if (list.length === 0) return '暂无卡片';
  if (typeKey === 'char') {
    const spies = list.filter((c) => isDoubleAgent(c)).length;
    if (spies > 0) return `含 ${spies} 位暗桩`;
  }
  if (typeKey === 'clue') {
    const unresolved = list.filter((c) => c.status !== '已确认闭合' && c.status !== '已废弃归档').length;
    return unresolved > 0 ? `待闭环 ${unresolved}` : '已全部闭环';
  }
  if (typeKey === 'beat') {
    const tracks = new Set(list.map((b) => b.worldTrack).filter(Boolean));
    return tracks.size > 0 ? `${tracks.size} 条世界线` : `${list.length} 个节拍`;
  }
  if (typeKey === 'fac') {
    const unlinked = list.filter((f) => !f.campId).length;
    if (unlinked > 0) return `${unlinked} 个未归属阵营`;
  }
  const locked = list.filter((c) => isCardLocked(c, typeKey)).length;
  return `已锁定 ${locked}`;
}

function getRecentSlipSub(typeKey, card) {
  if (!card) return '';
  if (typeKey === 'char') return card.alias || card.role || card.publicIdentity || '角色设定';
  if (typeKey === 'beat') return card.goalConflictOutcome || card.inWorldTime || '章节节拍';
  if (typeKey === 'clue') return card.surfaceVsTruth || card.clueType || '伏笔悬念';
  if (typeKey === 'fac') return card.publicImage || card.facType || '组织势力';
  if (typeKey === 'camp') return card.stanceGoal || '阵营立场';
  if (typeKey === 'loc') return card.narrativeRole || card.realm || '地域舞台';
  if (typeKey === 'rule') return card.phenomenon || card.category || '器物与规则';
  return '';
}

function collectRecentDeskCards(state, cardIndex, limit = 4) {
  const picked = [];
  const seenIds = new Set();

  for (const entry of state.recentCards || []) {
    if (picked.length >= limit) break;
    if (!entry?.id || seenIds.has(entry.id)) continue;
    const card = cardIndex.get(entry.id);
    if (!card) continue;
    seenIds.add(card.id);
    picked.push({
      typeKey: card._typeKey || entry.typeKey,
      card,
      touchedAt: entry.touchedAt || card.updatedAt || ''
    });
  }

  if (picked.length < limit) {
    const dated = [];
    for (const typeKey of DECK_ORDER) {
      for (const card of state.cards?.[typeKey] || []) {
        if (!card?.id || seenIds.has(card.id) || !card.updatedAt) continue;
        const ts = Date.parse(card.updatedAt);
        if (Number.isFinite(ts)) dated.push({ typeKey, card, touchedAt: card.updatedAt, ts });
      }
    }
    dated.sort((a, b) => b.ts - a.ts);
    for (const item of dated) {
      if (picked.length >= limit) break;
      seenIds.add(item.card.id);
      picked.push({ typeKey: item.typeKey, card: item.card, touchedAt: item.touchedAt });
    }
  }

  if (picked.length < limit) {
    const roundOrder = ['char', 'beat', 'clue', 'fac', 'camp', 'loc', 'rule'];
    let idx = 0;
    let progressed = true;
    while (picked.length < limit && progressed) {
      progressed = false;
      for (const typeKey of roundOrder) {
        const list = state.cards?.[typeKey] || [];
        if (idx < list.length) {
          progressed = true;
          const card = list[idx];
          if (card?.id && !seenIds.has(card.id)) {
            seenIds.add(card.id);
            picked.push({ typeKey, card, touchedAt: card.updatedAt || '' });
            if (picked.length >= limit) break;
          }
        }
      }
      idx += 1;
    }
  }

  return picked;
}

function renderEmptyOverview(container, state, actions, projectTitle) {
  const deckTilesHtml = DECK_ORDER.map((key) => {
    const typeDef = getCardType(key);
    if (!typeDef) return '';
    return `
      <div class="overview-deck-tile is-empty" data-deck="${escapeHtml(key)}">
        <button type="button" class="overview-tile-main" data-open-deck="${escapeHtml(key)}">
          <div class="overview-tile-top">
            <span class="overview-tile-name">${escapeHtml(typeDef.name)}</span>
            <span class="overview-tile-num tabular-nums">0</span>
          </div>
          <p class="overview-tile-sub">${escapeHtml(DECK_DESCS[key] || '')}</p>
        </button>
        <div class="overview-tile-foot">
          <span class="overview-tile-meta">从空白起笔</span>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            data-create-deck="${escapeHtml(key)}"
          >
            ${ICONS.plus}<span>新建</span>
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">${escapeHtml(projectTitle)}</h1>
          <span class="page-count">案头总览</span>
          ${state.demoMode ? '<span class="pill-tag">示例沙盒</span>' : ''}
        </div>
        <p class="page-desc">
          七类核心设定维度与四大结构透视视图，让人物动机、势力关系、双轨时间线与伏笔回收各自归位。
        </p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-sm" id="ov-open-projects">切换 / 管理项目</button>
        <button type="button" class="btn btn-sm" id="ov-open-settings">词典与规则</button>
        <button type="button" class="btn btn-sm" id="ov-enter-demo">载入示例沙盒</button>
        <button type="button" class="btn btn-primary" id="ov-empty-create-char">
          ${ICONS.plus}<span>新建第一张角色卡</span>
        </button>
      </div>
    </header>

    <section class="overview-block">
      <div class="overview-block-head">
        <h2 class="section-heading">七类设定维度</h2>
        <span class="overview-head-note">点击卡片进入画廊，或点右侧直接新建</span>
      </div>
      <div class="overview-deck-grid">
        ${deckTilesHtml}
      </div>
    </section>

    <section class="overview-section">
      <div class="overview-block-head">
        <h2 class="section-heading">四大结构工作台</h2>
        <span class="overview-head-note">随卡片积累自动联动</span>
      </div>
      <div class="overview-list">
        <button type="button" class="overview-row" data-jump-view="beats">
          <span class="overview-row-main">
            <strong>双轨排章板</strong>
            <span class="overview-row-sub">分开排列叙述拍序（写给读者看的顺序）与世界内真实时间线</span>
          </span>
          <span class="overview-row-meta">进入视图</span>
        </button>
        <button type="button" class="overview-row" data-jump-view="matrix">
          <span class="overview-row-main">
            <strong>势力×阵营矩阵</strong>
            <span class="overview-row-sub">横向对照公开立场、隐秘议程与双面暗桩归属</span>
          </span>
          <span class="overview-row-meta">进入视图</span>
        </button>
        <button type="button" class="overview-row" data-jump-view="graph">
          <span class="overview-row-main">
            <strong>分层关系图谱</strong>
            <span class="overview-row-sub">切换「权力与人物 / 人物与舞台 / 剧情与伏笔 / 单卡透视」四重视角</span>
          </span>
          <span class="overview-row-meta">进入视图</span>
        </button>
        <button type="button" class="overview-row" data-jump-view="radar">
          <span class="overview-row-main">
            <strong>伏笔雷达</strong>
            <span class="overview-row-sub">追踪已埋设但尚未绑定回收节拍的悬念与架构缺口</span>
          </span>
          <span class="overview-row-meta">进入视图</span>
        </button>
      </div>
    </section>
  `;

  bindOverviewEvents(container, actions);
}

export function renderOverviewView(container, state, actions) {
  const projectTitle = actions.getProjectTitle ? actions.getProjectTitle() : '《未命名新作》';
  const totalCards = CARD_TYPES.reduce((sum, t) => sum + (state.cards[t.key]?.length || 0), 0);

  if (totalCards === 0) {
    renderEmptyOverview(container, state, actions, projectTitle);
    return;
  }

  const cardIndex = buildCardIndex(state.cards);
  const { degreeMap, edgeCount } = collectRelationStats(state.cards);
  const maturityStats = classifyMaturityStats(state.cards);
  const diff = computeDiff(actions.getBaseline ? actions.getBaseline() : null, state.cards);

  const pct = (n) => (maturityStats.total > 0 ? ((n / maturityStats.total) * 100).toFixed(2) : '0');

  const deckTilesHtml = DECK_ORDER.map((key) => {
    const typeDef = getCardType(key);
    if (!typeDef) return '';
    const list = state.cards[key] || [];
    const subStat = getDeckSecondaryStat(key, list, state.cards);
    return `
      <div class="overview-deck-tile" data-deck="${escapeHtml(key)}">
        <button type="button" class="overview-tile-main" data-open-deck="${escapeHtml(key)}">
          <div class="overview-tile-top">
            <span class="overview-tile-name">${escapeHtml(typeDef.name)}</span>
            <span class="overview-tile-num tabular-nums">${list.length}</span>
          </div>
          <p class="overview-tile-sub">${escapeHtml(subStat)}</p>
        </button>
        <button
          type="button"
          class="btn btn-icon btn-ghost overview-tile-add"
          data-create-deck="${escapeHtml(key)}"
          aria-label="新建${escapeHtml(typeDef.name)}卡"
          title="新建${escapeHtml(typeDef.name)}卡"
        >
          ${ICONS.plus}
        </button>
      </div>
    `;
  }).join('');

  // 1. 架构诊断项
  const clues = state.cards.clue || [];
  const unresolvedClues = clues.filter(
    (cl) =>
      cl.status !== '已确认闭合' &&
      cl.status !== '已废弃归档' &&
      ((cl.payoffBeatIds || []).length === 0 || cl.status === '待拍板')
  );
  const doubleAgents = (state.cards.char || []).filter((c) => isDoubleAgent(c));

  const tabooWords = state.dictionary?.tabooWords || [];
  const tabooHits = [];
  if (tabooWords.length > 0) {
    for (const typeDef of CARD_TYPES) {
      for (const card of state.cards[typeDef.key] || []) {
        const hits = checkTabooWords(collectCardSearchableText(card), tabooWords);
        if (hits.length > 0) {
          tabooHits.push({ typeKey: typeDef.key, typeName: typeDef.name, card, hits });
        }
      }
    }
  }

  const isolatedCards = [];
  for (const typeDef of CARD_TYPES) {
    for (const card of state.cards[typeDef.key] || []) {
      if ((degreeMap.get(card.id) || 0) === 0) {
        isolatedCards.push({ typeKey: typeDef.key, typeName: typeDef.name, card });
      }
    }
  }

  const diagnosticGroupsHtml = [];

  if (unresolvedClues.length > 0) {
    diagnosticGroupsHtml.push(`
      <div class="overview-diag-group">
        <div class="overview-diag-label">未闭环伏笔与待拍板（${unresolvedClues.length}）</div>
        <div class="overview-list">
          ${unresolvedClues
            .slice(0, 5)
            .map((cl) => {
              const noPayoff = !cl.payoffBeatIds || cl.payoffBeatIds.length === 0;
              return `
                <button type="button" class="overview-row" data-open-card="clue:${escapeHtml(cl.id)}">
                  <span class="overview-row-main">
                    <strong>${escapeHtml(cl.title)}</strong>
                    ${cl.priority ? `<span class="overview-row-sub">${escapeHtml(cl.priority)}</span>` : ''}
                  </span>
                  <span class="overview-row-right">
                    ${noPayoff ? '<span class="accent-tag">未绑回收节拍</span>' : ''}
                    ${renderClueStatusIndicator(cl.status)}
                  </span>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>
    `);
  }

  if (doubleAgents.length > 0) {
    diagnosticGroupsHtml.push(`
      <div class="overview-diag-group">
        <div class="overview-diag-label">双面暗桩角色（${doubleAgents.length}）</div>
        <div class="overview-list">
          ${doubleAgents
            .map((ch) => {
              const surf = cardIndex.get(ch.surfaceCampId)?.title || '未定';
              const act = cardIndex.get(ch.actualCampId)?.title || '未定';
              return `
                <div class="overview-row-split">
                  <button type="button" class="overview-row-split-main" data-open-card="char:${escapeHtml(ch.id)}">
                    <strong>${escapeHtml(ch.title)}</strong>
                    <span class="overview-row-sub">表面：${escapeHtml(surf)} → 实际：${escapeHtml(act)}</span>
                  </button>
                  <button
                    type="button"
                    class="text-link-btn"
                    data-open-graph="power:${escapeHtml(ch.id)}"
                  >图谱查看</button>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `);
  }

  if (tabooHits.length > 0) {
    const shownTaboo = tabooHits.slice(0, 4);
    diagnosticGroupsHtml.push(`
      <div class="overview-diag-group">
        <div class="overview-diag-label">避讳词提示（${tabooHits.length}）</div>
        <div class="overview-list">
          ${shownTaboo
            .map(
              (item) => `
              <button type="button" class="overview-row" data-open-card="${escapeHtml(item.typeKey)}:${escapeHtml(item.card.id)}">
                <span class="overview-row-main">
                  <strong>${escapeHtml(item.card.title)}</strong>
                  <span class="overview-row-sub">${escapeHtml(item.typeName)} · 命中：${escapeHtml(
                    item.hits.map((h) => h.word).join('、')
                  )}</span>
                </span>
                <span class="accent-tag">需复核</span>
              </button>
            `
            )
            .join('')}
        </div>
        ${
          tabooHits.length > shownTaboo.length
            ? `<div class="overview-diag-more">其余 ${tabooHits.length - shownTaboo.length} 张暂未列出</div>`
            : ''
        }
      </div>
    `);
  }

  if (isolatedCards.length > 0) {
    const shownIsolated = isolatedCards.slice(0, 5);
    diagnosticGroupsHtml.push(`
      <div class="overview-diag-group">
        <div class="overview-diag-label">孤立卡片 · 暂未建立关联（${isolatedCards.length}）</div>
        <div class="overview-list">
          ${shownIsolated
            .map(
              (item) => `
              <button type="button" class="overview-row" data-open-card="${escapeHtml(item.typeKey)}:${escapeHtml(item.card.id)}">
                <span class="overview-row-main">
                  <strong>${escapeHtml(item.card.title)}</strong>
                  <span class="overview-row-sub">${escapeHtml(item.typeName)}</span>
                </span>
                <span class="overview-row-meta">去补充关联</span>
              </button>
            `
            )
            .join('')}
        </div>
        ${
          isolatedCards.length > shownIsolated.length
            ? `<div class="overview-diag-more">其余 ${isolatedCards.length - shownIsolated.length} 张暂未列出</div>`
            : ''
        }
      </div>
    `);
  }

  const diagnosticsBodyHtml =
    diagnosticGroupsHtml.length > 0
      ? diagnosticGroupsHtml.join('')
      : '<p class="overview-clean-note">当前设定库结构完整：无悬空伏笔、无避讳词命中、无孤立卡片。</p>';

  // 2. 章节与节拍时间线
  const sortedBeats = [...(state.cards.beat || [])].sort(
    (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
  );
  const topBeats = sortedBeats.slice(0, 6);
  const timelineHtml =
    topBeats.length > 0
      ? `
      <div class="overview-list">
        ${topBeats
          .map(
            (b) => `
            <button type="button" class="overview-row" data-open-card="beat:${escapeHtml(b.id)}">
              <span class="overview-beat-order tabular-nums">#${escapeHtml(b.order ?? '-')}</span>
              <span class="overview-row-main">
                <strong>${escapeHtml(b.title)}</strong>
                <span class="overview-row-sub">${escapeHtml(
                  [b.worldTrack || b.volume, b.inWorldTime, `登场 ${(b.charIds || []).length} 人`]
                    .filter(Boolean)
                    .join(' · ')
                )}</span>
              </span>
              <span class="overview-row-right">${renderMaturityIndicator(b.maturity)}</span>
            </button>
          `
          )
          .join('')}
      </div>
    `
      : '<p class="overview-clean-note">暂无章节节拍，可在上方新建或进入「双轨排章板」排布。</p>';

  // 3. 阵营与势力版图
  const camps = state.cards.camp || [];
  const facs = state.cards.fac || [];
  const chars = state.cards.char || [];
  const campsHtml =
    camps.length > 0
      ? `
      <div class="overview-list">
        ${camps
          .map((camp) => {
            const linkedFacs = facs.filter((f) => f.campId === camp.id);
            const facIdSet = new Set(linkedFacs.map((f) => f.id));
            const linkedChars = chars.filter(
              (ch) =>
                ch.surfaceCampId === camp.id ||
                ch.actualCampId === camp.id ||
                (ch.factionIds || []).some((fid) => facIdSet.has(fid))
            );
            const campSpies = linkedChars.filter((ch) => isDoubleAgent(ch) && ch.actualCampId === camp.id).length;
            return `
              <button type="button" class="overview-row" data-open-card="camp:${escapeHtml(camp.id)}">
                <span class="overview-row-main">
                  <strong>${escapeHtml(camp.title)}</strong>
                  <span class="overview-row-sub">${linkedFacs.length} 个势力 · ${linkedChars.length} 名相关角色${
                    campSpies > 0 ? ` · 含 ${campSpies} 名实际暗桩` : ''
                  }</span>
                </span>
                <span class="overview-row-right">${renderMaturityIndicator(camp.maturity)}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `
      : '<p class="overview-clean-note">暂无阵营定义，建立阵营后可按立场统领旗下势力与人物。</p>';

  // 4. 结构视图快捷入口计数
  const activeClueCount = clues.filter((c) => c.status !== '已确认闭合' && c.status !== '已废弃归档').length;
  const recentSlips = collectRecentDeskCards(state, cardIndex, 4);
  const recentSlipsHtml =
    recentSlips.length > 0
      ? `
      <section class="overview-recent-section" aria-label="今日案头 · 最近编辑便签">
        <div class="overview-block-head">
          <h2 class="section-heading">今日案头 · 最近编辑便签</h2>
          <span class="overview-head-note">点开直接续写，跳过层级翻找</span>
        </div>
        <div class="recent-slips-grid">
          ${recentSlips
            .map((item) => {
              const typeDef = getCardType(item.typeKey);
              const timeText = formatRelativeTime(item.touchedAt) || '案头常翻';
              const subText = getRecentSlipSub(item.typeKey, item.card);
              return `
                <button
                  type="button"
                  class="recent-slip-card"
                  data-deck="${escapeHtml(item.typeKey)}"
                  data-open-card="${escapeHtml(item.typeKey)}:${escapeHtml(item.card.id)}"
                >
                  <span class="recent-slip-top">
                    <span class="recent-slip-code tabular-nums">${escapeHtml(
                      item.card.code || typeDef?.name || item.typeKey
                    )}</span>
                    <span class="recent-slip-time">${escapeHtml(timeText)}</span>
                  </span>
                  <span class="recent-slip-title-row">
                    <span class="recent-slip-dot" aria-hidden="true"></span>
                    <strong class="recent-slip-title" title="${escapeHtml(item.card.title || '(未命名)')}">${escapeHtml(
                      item.card.title || '(未命名)'
                    )}</strong>
                  </span>
                  <span class="recent-slip-sub">${escapeHtml(subText)}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </section>
    `
      : '';

  container.innerHTML = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">${escapeHtml(projectTitle)} · 总览</h1>
          <span class="page-count tabular-nums">共 ${totalCards} 张卡片</span>
          ${
            state.demoMode
              ? '<span class="pill-tag">示例数据</span><button type="button" class="text-link-btn" id="ov-exit-demo">切回纯净空库</button>'
              : ''
          }
        </div>
        <p class="page-desc">
          全局设定盘点、架构缺口排查与结构视图快速入口。
        </p>
      </div>
      <div class="header-actions">
        <div class="overview-quick-add">
          <select id="overview-quick-type" class="filter-select" aria-label="选择新建卡片类型">
            ${DECK_ORDER.map((k) => {
              const td = getCardType(k);
              return `<option value="${escapeHtml(k)}">${escapeHtml(td?.name || k)}</option>`;
            }).join('')}
          </select>
          <button type="button" class="btn btn-primary" id="overview-quick-create">
            ${ICONS.plus}<span>新建</span>
          </button>
        </div>
        <button type="button" class="btn" id="ov-open-sync">
          <span>同步</span>
          ${diff.totalChanges > 0 ? `<span class="diff-count tabular-nums">${diff.totalChanges}</span>` : ''}
        </button>
      </div>
    </header>

    ${recentSlipsHtml}

    <section class="overview-progress-card" aria-label="定稿成熟度分布">
      <div class="overview-progress-head">
        <span class="overview-progress-title">设定定稿成熟度</span>
        <span class="overview-progress-legend tabular-nums">
          <span><i class="legend-dot is-locked"></i>已锁定 ${maturityStats.locked}</span>
          <span><i class="legend-dot is-draft"></i>暂定草案 ${maturityStats.draft}</span>
          <span><i class="legend-dot is-pending"></i>孵化 / 待拍板 ${maturityStats.pending}</span>
          ${maturityStats.archived > 0 ? `<span><i class="legend-dot is-archived"></i>已归档 ${maturityStats.archived}</span>` : ''}
        </span>
      </div>
      <div class="overview-progress-bar" role="img" aria-label="已锁定 ${maturityStats.locked}，暂定草案 ${maturityStats.draft}，待定 ${maturityStats.pending}">
        <span class="bar-seg is-locked" style="width:${pct(maturityStats.locked)}%"></span>
        <span class="bar-seg is-draft" style="width:${pct(maturityStats.draft)}%"></span>
        <span class="bar-seg is-pending" style="width:${pct(maturityStats.pending)}%"></span>
        <span class="bar-seg is-archived" style="width:${pct(maturityStats.archived)}%"></span>
      </div>
    </section>

    <section class="overview-block" aria-label="七类档案盘点">
      <div class="overview-deck-grid">
        ${deckTilesHtml}
      </div>
    </section>

    <div class="overview-columns">
      <div class="overview-col">
        <section class="overview-section">
          <div class="overview-section-head">
            <h2 class="section-heading">架构诊断与待处理</h2>
            <button type="button" class="text-link-btn" data-jump-view="radar">伏笔雷达 →</button>
          </div>
          ${diagnosticsBodyHtml}
        </section>

        <section class="overview-section">
          <div class="overview-section-head">
            <h2 class="section-heading">章节与节拍时间线</h2>
            <button type="button" class="text-link-btn" data-jump-view="beats">双轨排章板 →</button>
          </div>
          ${timelineHtml}
        </section>
      </div>

      <div class="overview-col">
        <section class="overview-section">
          <div class="overview-section-head">
            <h2 class="section-heading">阵营与势力版图</h2>
            <button type="button" class="text-link-btn" data-jump-view="matrix">阵营矩阵 →</button>
          </div>
          ${campsHtml}
        </section>

        <section class="overview-section">
          <div class="overview-section-head">
            <h2 class="section-heading">结构视图入口</h2>
          </div>
          <div class="overview-list">
            <button type="button" class="overview-row" data-jump-view="beats">
              <span class="overview-row-main">
                <strong>双轨排章板</strong>
                <span class="overview-row-sub">拖曳调整叙述拍序与时间锚点</span>
              </span>
              <span class="overview-row-meta tabular-nums">${sortedBeats.length} 节拍</span>
            </button>
            <button type="button" class="overview-row" data-jump-view="matrix">
              <span class="overview-row-main">
                <strong>势力×阵营矩阵</strong>
                <span class="overview-row-sub">按阵营分列审视势力与潜伏暗桩</span>
              </span>
              <span class="overview-row-meta tabular-nums">${camps.length} 阵营 · ${facs.length} 势力</span>
            </button>
            <button type="button" class="overview-row" data-jump-view="graph">
              <span class="overview-row-main">
                <strong>分层关系图谱</strong>
                <span class="overview-row-sub">权力与人物 / 舞台 / 伏笔 / 单卡透视</span>
              </span>
              <span class="overview-row-meta tabular-nums">${totalCards} 节点 · ${edgeCount} 条关联</span>
            </button>
            <button type="button" class="overview-row" data-jump-view="radar">
              <span class="overview-row-main">
                <strong>伏笔雷达</strong>
                <span class="overview-row-sub">按闭环状态梳理埋设与回收节点</span>
              </span>
              <span class="overview-row-meta tabular-nums">${activeClueCount} 待闭环</span>
            </button>
          </div>
        </section>

        <section class="overview-section">
          <div class="overview-section-head">
            <h2 class="section-heading">词典与同步状态</h2>
          </div>
          <dl class="meta-list">
            <div class="meta-row">
              <dt>世界 / 界域词条</dt>
              <dd class="tabular-nums">${(state.dictionary?.realms || []).length} 个</dd>
            </div>
            <div class="meta-row">
              <dt>分卷设定</dt>
              <dd class="tabular-nums">${(state.dictionary?.volumes || []).length} 卷</dd>
            </div>
            <div class="meta-row">
              <dt>避讳检测词库</dt>
              <dd class="tabular-nums">${tabooWords.length} 条</dd>
            </div>
            <div class="meta-row">
              <dt>待同步草稿变更</dt>
              <dd class="tabular-nums">${diff.totalChanges > 0 ? `${diff.totalChanges} 项` : '与基线一致'}</dd>
            </div>
          </dl>
          <div class="overview-foot-links">
            <button type="button" class="btn btn-sm" id="ov-open-settings">管理词典与规则</button>
            <button type="button" class="btn btn-sm" id="ov-open-sync-secondary">查看同步清单</button>
            <button type="button" class="btn btn-sm" id="ov-open-projects">切换 / 管理项目</button>
          </div>
        </section>
      </div>
    </div>
  `;

  bindOverviewEvents(container, actions);
}

function bindOverviewEvents(container, actions) {
  container.querySelectorAll('[data-open-deck]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setDeck(btn.dataset.openDeck));
  });

  container.querySelectorAll('[data-create-deck]').forEach((btn) => {
    btn.addEventListener('click', () => actions.createCard(btn.dataset.createDeck));
  });

  container.querySelectorAll('[data-jump-view]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setView(btn.dataset.jumpView));
  });

  container.querySelectorAll('[data-open-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [typeKey, id] = btn.dataset.openCard.split(':');
      if (typeKey && id) actions.openCard(typeKey, id);
    });
  });

  container.querySelectorAll('[data-open-graph]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [lens, id] = btn.dataset.openGraph.split(':');
      if (id) actions.openInGraph(id, lens || 'power');
    });
  });

  document.getElementById('ov-empty-create-char')?.addEventListener('click', () => actions.createCard('char'));
  document.getElementById('ov-enter-demo')?.addEventListener('click', () => actions.enterDemo());
  document.getElementById('ov-exit-demo')?.addEventListener('click', () => actions.exitDemo());
  document.getElementById('ov-open-projects')?.addEventListener('click', () => actions.setView?.('projects'));
  document.getElementById('ov-open-settings')?.addEventListener('click', () => actions.openSettings?.());
  document.getElementById('ov-open-sync')?.addEventListener('click', () => actions.openSync?.());
  document.getElementById('ov-open-sync-secondary')?.addEventListener('click', () => actions.openSync?.());

  document.getElementById('overview-quick-create')?.addEventListener('click', () => {
    const sel = document.getElementById('overview-quick-type');
    actions.createCard(sel?.value || 'char');
  });
}
