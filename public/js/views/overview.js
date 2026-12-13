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
import { mediaUrl } from '../utils/media.js';

const DECK_ORDER = ['char', 'camp', 'fac', 'loc', 'rule', 'beat', 'clue'];

const DECK_STAMPS = {
  char: '人',
  camp: '阵',
  fac: '势',
  loc: '地',
  rule: '器',
  beat: '节',
  clue: '伏'
};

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

function pickHeroChapter(state) {
  const parts = Array.isArray(state.outline?.parts) ? state.outline.parts : [];
  let partCount = parts.length;
  let volCount = 0;
  let chCount = 0;
  const allChapters = [];
  const preferredId = state.plotUi?.selectedChapterId || '';
  let preferredCtx = null;

  for (const part of parts) {
    const vols = Array.isArray(part.volumes) ? part.volumes : [];
    volCount += vols.length;
    for (const volume of vols) {
      const chs = Array.isArray(volume.chapters) ? volume.chapters : [];
      chCount += chs.length;
      for (const chapter of chs) {
        const entry = { part, volume, chapter };
        if (preferredId && chapter.id === preferredId) preferredCtx = entry;
        allChapters.push(entry);
      }
    }
  }

  let picked = preferredCtx;
  if (!picked && allChapters.length > 0) {
    const dated = [...allChapters].sort(
      (a, b) => (Date.parse(b.chapter.updatedAt || '') || 0) - (Date.parse(a.chapter.updatedAt || '') || 0)
    );
    picked = dated[0] || allChapters[0];
  }

  return {
    part: picked?.part || null,
    volume: picked?.volume || null,
    chapter: picked?.chapter || null,
    stats: { partCount, volCount, chCount }
  };
}

function getHeroChapterExcerpt(chapter) {
  if (!chapter) return '';
  if (String(chapter.summary || '').trim()) return chapter.summary.trim();
  const scenes = Array.isArray(chapter.scenes) ? chapter.scenes : [];
  for (const sc of scenes) {
    const snippet = String(sc.plot || sc.turn || '').trim();
    if (snippet) return snippet;
  }
  return String(chapter.goalConflictOutcome || '').trim() || '本章尚在起笔构思，可点击右侧卡片或直接进入场景推演。';
}

function renderBookCoverFrame(projectTitle, activeProject, isDemo) {
  const cleanName = String(projectTitle || '未命名新作').replace(/^[《「【]+|[》」】]+$/g, '').trim() || '未命名';
  const sealGlyph = Array.from(cleanName)[0] || '卷';
  const hasCover = !isDemo && Boolean(activeProject?.coverMediaId);
  const canEditCover = !isDemo && Boolean(activeProject?.id);

  const innerHtml = hasCover
    ? `<img class="overview-cover-img" src="${escapeHtml(mediaUrl(activeProject.coverMediaId))}" alt="${escapeHtml(projectTitle)}封面" />`
    : `
      <span class="overview-cover-spine" aria-hidden="true"></span>
      <span class="overview-cover-vertical">${escapeHtml(cleanName)}</span>
      <span class="overview-cover-seal" aria-hidden="true">${escapeHtml(sealGlyph)}</span>
    `;

  if (canEditCover) {
    return `
      <button
        type="button"
        class="overview-book-cover${hasCover ? ' has-image' : ' is-placeholder'}"
        id="ov-edit-cover"
        title="点击上传或更换作品封面"
      >
        ${innerHtml}
      </button>
    `;
  }

  return `
    <div class="overview-book-cover${hasCover ? ' has-image' : ' is-placeholder'}" aria-label="${escapeHtml(projectTitle)}">
      ${innerHtml}
    </div>
  `;
}

function renderEmptyOverview(container, state, actions, projectTitle) {
  const activeProject = actions.getActiveProject ? actions.getActiveProject() : null;
  const coverHtml = renderBookCoverFrame(projectTitle, activeProject, state.demoMode);
  const deckTilesHtml = DECK_ORDER.map((key) => {
    const typeDef = getCardType(key);
    if (!typeDef) return '';
    return `
      <div class="overview-deck-tile is-empty" data-deck="${escapeHtml(key)}">
        <button type="button" class="overview-tile-main" data-open-deck="${escapeHtml(key)}">
          <div class="overview-tile-top">
            <span class="overview-tile-name-wrap">
              <span class="overview-deck-stamp" aria-hidden="true">${escapeHtml(DECK_STAMPS[key] || '卡')}</span>
              <span class="overview-tile-name">${escapeHtml(typeDef.name)}</span>
            </span>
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
          <h1 class="page-title">${escapeHtml(projectTitle)} · 创作案头</h1>
          ${state.demoMode ? '<span class="pill-tag">示例沙盒</span>' : ''}
        </div>
        <p class="page-desc">
          立卷起笔：先落定人物、舞台与一则开篇伏笔，或直接打开卷章剧情台铺排大纲。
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

    <section class="overview-editorial-hero is-empty" aria-label="创作起笔">
      <div class="overview-hero-cover-col">
        ${coverHtml}
      </div>
      <div class="overview-hero-main">
        <div class="overview-hero-kicker">
          <span class="overview-eyebrow">卷首待开</span>
          <span class="overview-hero-crumb">新书筹备</span>
        </div>
        <h2 class="overview-hero-title">尚无正文卡片，从第一张人物或第一章大纲落笔</h2>
        <p class="overview-hero-summary">
          你可以先建立核心角色、划分部/卷/章并装入卡片推演剧情，或先载入《潮汐纪事》示例沙盒体会全套联动视图。
        </p>
        <div class="overview-hero-actions">
          <button type="button" class="btn btn-primary" data-open-plot-overview>打开卷章剧情台 →</button>
          <button type="button" class="btn btn-sm" id="ov-empty-create-char-hero">创建人物卡</button>
        </div>
      </div>
    </section>

    <section class="overview-block" aria-label="七类设定维度">
      <div class="overview-block-head">
        <h2 class="section-heading">设定档案</h2>
        <span class="overview-head-note">点击分类进入画廊，或点右侧直接起笔</span>
      </div>
      <div class="overview-deck-grid">
        ${deckTilesHtml}
      </div>
    </section>
  `;

  bindOverviewEvents(container, actions, activeProject);
}

export function renderOverviewView(container, state, actions) {
  const projectTitle = actions.getProjectTitle ? actions.getProjectTitle() : '《未命名新作》';
  const activeProject = actions.getActiveProject ? actions.getActiveProject() : null;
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
      <div class="overview-deck-tile${list.length === 0 ? ' is-empty' : ''}" data-deck="${escapeHtml(key)}">
        <button type="button" class="overview-tile-main" data-open-deck="${escapeHtml(key)}">
          <div class="overview-tile-top">
            <span class="overview-tile-name-wrap">
              <span class="overview-deck-stamp" aria-hidden="true">${escapeHtml(DECK_STAMPS[key] || '卡')}</span>
              <span class="overview-tile-name">${escapeHtml(typeDef.name)}</span>
            </span>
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

  // 1. 待处理事项：未闭环伏笔、双面暗桩、避讳词命中、孤立卡片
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

  const todoRows = [];

  for (const item of tabooHits.slice(0, 3)) {
    todoRows.push(`
      <button type="button" class="overview-todo-row is-critical" data-open-card="${escapeHtml(item.typeKey)}:${escapeHtml(item.card.id)}">
        <span class="overview-todo-mark" aria-hidden="true">▲</span>
        <span class="overview-todo-body">
          <strong>${escapeHtml(item.card.title)}</strong>
          <span>${escapeHtml(item.typeName)} · 避讳词命中：${escapeHtml(item.hits.map((h) => h.word).join('、'))}</span>
        </span>
        <span class="overview-todo-tag is-critical">避讳复核</span>
      </button>
    `);
  }

  for (const cl of unresolvedClues.slice(0, 4)) {
    const noPayoff = !cl.payoffBeatIds || cl.payoffBeatIds.length === 0;
    const isCritical = noPayoff || String(cl.priority || '').startsWith('P0');
    todoRows.push(`
      <button type="button" class="overview-todo-row${isCritical ? ' is-critical' : ''}" data-open-card="clue:${escapeHtml(cl.id)}">
        <span class="overview-todo-mark" aria-hidden="true">${isCritical ? '▲' : '◆'}</span>
        <span class="overview-todo-body">
          <strong>${escapeHtml(cl.title)}</strong>
          <span>${escapeHtml([cl.priority, noPayoff ? '尚未绑定回收节拍' : cl.status || '待拍板'].filter(Boolean).join(' · '))}</span>
        </span>
        <span class="overview-todo-side">${renderClueStatusIndicator(cl.status)}</span>
      </button>
    `);
  }

  for (const ch of doubleAgents.slice(0, 2)) {
    const surf = cardIndex.get(ch.surfaceCampId)?.title || '未定';
    const act = cardIndex.get(ch.actualCampId)?.title || '未定';
    todoRows.push(`
      <div class="overview-todo-row-split">
        <button type="button" class="overview-todo-split-btn" data-open-card="char:${escapeHtml(ch.id)}">
          <span class="overview-todo-mark is-info" aria-hidden="true">◆</span>
          <span class="overview-todo-body">
            <strong>${escapeHtml(ch.title)}（暗桩）</strong>
            <span>表面：${escapeHtml(surf)} → 实际：${escapeHtml(act)}</span>
          </span>
        </button>
        <button type="button" class="text-link-btn" data-open-graph="power:${escapeHtml(ch.id)}">图谱</button>
      </div>
    `);
  }

  for (const item of isolatedCards.slice(0, 3)) {
    todoRows.push(`
      <button type="button" class="overview-todo-row" data-open-card="${escapeHtml(item.typeKey)}:${escapeHtml(item.card.id)}">
        <span class="overview-todo-mark is-muted" aria-hidden="true">◇</span>
        <span class="overview-todo-body">
          <strong>${escapeHtml(item.card.title)}</strong>
          <span>${escapeHtml(item.typeName)} · 暂未建立关联</span>
        </span>
        <span class="overview-row-meta">补充关联</span>
      </button>
    `);
  }

  const todoHtml =
    todoRows.length > 0
      ? `<div class="overview-todo-list">${todoRows.join('')}</div>`
      : '<p class="overview-clean-note">设定结构齐整：无悬空伏笔、无避讳词命中，全库已自然咬合。</p>';

  // 2. 今日案头 · 最近编辑便签（保留断言兼容的标题与 recent-slip-card 类名，呈无框细线清单风格）
  const recentSlips = collectRecentDeskCards(state, cardIndex, 5);
  const recentSlipsHtml =
    recentSlips.length > 0
      ? `
      <div class="recent-slips-ledger">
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
                <span class="recent-slip-stamp" aria-hidden="true">${escapeHtml(DECK_STAMPS[item.typeKey] || '卡')}</span>
                <span class="recent-slip-main">
                  <span class="recent-slip-title-row">
                    <strong class="recent-slip-title" title="${escapeHtml(item.card.title || '(未命名)')}">${escapeHtml(
                      item.card.title || '(未命名)'
                    )}</strong>
                    <span class="recent-slip-type">${escapeHtml(typeDef?.name || item.typeKey)}</span>
                  </span>
                  <span class="recent-slip-sub">${escapeHtml(subText)}</span>
                </span>
                <span class="recent-slip-time tabular-nums">${escapeHtml(timeText)}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `
      : '<p class="overview-clean-note">暂无近期编辑记录，新建或打开任意卡片即会呈现在案头。</p>';

  // 3. 主视觉「正在编排」章节与「章末钩子」
  const heroOutline = pickHeroChapter(state);
  const sortedBeats = [...(state.cards.beat || [])].sort(
    (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
  );
  const topBeat = sortedBeats[0] || null;
  const activeClueCount = clues.filter((c) => c.status !== '已确认闭合' && c.status !== '已废弃归档').length;
  const camps = state.cards.camp || [];
  const facs = state.cards.fac || [];
  const coverHtml = renderBookCoverFrame(projectTitle, activeProject, state.demoMode);

  let heroCenterHtml = '';
  let heroHookTitle = '章末钩子';
  let heroHookText = '';
  let heroHookAction = '';

  if (heroOutline.chapter) {
    const ch = heroOutline.chapter;
    const crumbText = [
      heroOutline.part?.title,
      heroOutline.volume?.title,
      `第 ${ch.number ?? 1} 章`
    ]
      .filter(Boolean)
      .join(' › ');
    const relTime = formatRelativeTime(ch.updatedAt) || ch.status || '进行中';
    heroCenterHtml = `
      <div class="overview-hero-kicker">
        <span class="overview-eyebrow">正在编排</span>
        <span class="overview-hero-crumb">${escapeHtml(crumbText)}</span>
        <span class="overview-hero-time tabular-nums">${escapeHtml(relTime)}</span>
      </div>
      <h2 class="overview-hero-title">${escapeHtml(ch.title || `第 ${ch.number ?? 1} 章`)}</h2>
      <p class="overview-hero-summary">${escapeHtml(getHeroChapterExcerpt(ch))}</p>
      <div class="overview-hero-actions">
        <button type="button" class="btn btn-primary" data-open-plot-chapter="${escapeHtml(ch.id)}">
          继续编排本章 →
        </button>
        <button type="button" class="btn btn-sm" data-open-plot-overview>
          卷章总览（${heroOutline.stats.volCount}卷 ${heroOutline.stats.chCount}章）
        </button>
      </div>
    `;
    heroHookText = String(ch.hook || '').trim() || unresolvedClues[0]?.surfaceVsTruth || '本章尚未写下章末钩子，可在剧情台章级收束中补齐。';
    if (String(ch.hook || '').trim()) {
      heroHookAction = `<button type="button" class="text-link-btn" data-open-plot-chapter="${escapeHtml(ch.id)}">前往章级收束 →</button>`;
    } else if (unresolvedClues[0]) {
      heroHookAction = `<button type="button" class="text-link-btn" data-open-card="clue:${escapeHtml(unresolvedClues[0].id)}">查看关联伏笔 →</button>`;
    }
  } else if (topBeat) {
    heroCenterHtml = `
      <div class="overview-hero-kicker">
        <span class="overview-eyebrow">正在编排</span>
        <span class="overview-hero-crumb">${escapeHtml(topBeat.worldTrack || '主线')} · 拍序 #${escapeHtml(topBeat.order ?? 1)}</span>
      </div>
      <h2 class="overview-hero-title">${escapeHtml(topBeat.title)}</h2>
      <p class="overview-hero-summary">${escapeHtml(topBeat.goalConflictOutcome || topBeat.infoGapShift || '已有章节节拍，尚未在「卷章剧情台」展开部卷章结构。')}</p>
      <div class="overview-hero-actions">
        <button type="button" class="btn btn-primary" data-open-plot-overview>进入卷章剧情台 →</button>
        <button type="button" class="btn btn-sm" data-open-card="beat:${escapeHtml(topBeat.id)}">查看节拍卡</button>
      </div>
    `;
    heroHookTitle = '悬念与钩子';
    heroHookText = String(topBeat.hookAndExpectation || '').trim() || unresolvedClues[0]?.surfaceVsTruth || '可在双轨排章板或卷章剧情台记录章节悬念。';
    heroHookAction = `<button type="button" class="text-link-btn" data-jump-view="beats">打开双轨排章板 →</button>`;
  } else {
    heroCenterHtml = `
      <div class="overview-hero-kicker">
        <span class="overview-eyebrow">正在编排</span>
        <span class="overview-hero-crumb">共 ${totalCards} 张设定卡 · 尚未立卷分章</span>
      </div>
      <h2 class="overview-hero-title">设定已初具规模，进入卷章剧情台铺排章节</h2>
      <p class="overview-hero-summary">将人物、地点、道具与伏笔装入「部 › 卷 › 章」场景槽中，随时推演每一幕的冲突与转折。</p>
      <div class="overview-hero-actions">
        <button type="button" class="btn btn-primary" data-open-plot-overview>打开卷章剧情台 →</button>
        <button type="button" class="btn btn-sm" data-jump-view="graph">查看关系图谱</button>
      </div>
    `;
    heroHookTitle = '待收伏笔';
    heroHookText = unresolvedClues[0]?.surfaceVsTruth || unresolvedClues[0]?.title || '记录的跨章节伏笔与悬念会呈现在这里，提示下一章承接。';
    heroHookAction = `<button type="button" class="text-link-btn" data-jump-view="radar">打开伏笔雷达 →</button>`;
  }

  container.innerHTML = `
    <header class="page-header overview-compact-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">${escapeHtml(projectTitle)} · 创作案头</h1>
          <span class="page-count tabular-nums">共 ${totalCards} 张 · ${edgeCount} 关联</span>
          ${
            state.demoMode
              ? '<span class="pill-tag">示例数据</span><button type="button" class="text-link-btn" id="ov-exit-demo">切回纯净空库</button>'
              : ''
          }
        </div>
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

    <section class="overview-editorial-hero" aria-label="创作案头主视觉">
      <div class="overview-hero-cover-col">
        ${coverHtml}
      </div>
      <div class="overview-hero-main">
        ${heroCenterHtml}
      </div>
      <aside class="overview-hero-hook" aria-label="${escapeHtml(heroHookTitle)}">
        <div class="overview-hook-label">${escapeHtml(heroHookTitle)}</div>
        <p class="overview-hook-text">${escapeHtml(heroHookText)}</p>
        ${heroHookAction ? `<div class="overview-hook-foot">${heroHookAction}</div>` : ''}
      </aside>
    </section>

    <section class="overview-desk-split" aria-label="最近编辑与待处理">
      <div class="overview-desk-col">
        <div class="overview-block-head">
          <h2 class="section-heading">今日案头 · 最近编辑便签</h2>
          <span class="overview-head-note">点开直接续写</span>
        </div>
        ${recentSlipsHtml}
      </div>

      <div class="overview-desk-col">
        <div class="overview-block-head">
          <h2 class="section-heading">待处理事项</h2>
          <button type="button" class="text-link-btn" data-jump-view="radar">伏笔雷达 →</button>
        </div>
        ${todoHtml}
      </div>
    </section>

    <section class="overview-archive-strip" aria-label="设定档案与定稿进度">
      <div class="overview-archive-head">
        <div class="overview-block-head">
          <h2 class="section-heading">设定档案</h2>
          <span class="overview-progress-legend tabular-nums">
            <span><i class="legend-dot is-locked"></i>已锁定 ${maturityStats.locked}</span>
            <span><i class="legend-dot is-draft"></i>草案 ${maturityStats.draft}</span>
            <span><i class="legend-dot is-pending"></i>待定 ${maturityStats.pending}</span>
            ${maturityStats.archived > 0 ? `<span><i class="legend-dot is-archived"></i>已归档 ${maturityStats.archived}</span>` : ''}
          </span>
        </div>
        <div class="overview-progress-bar is-slim" role="img" aria-label="已锁定 ${maturityStats.locked}，暂定草案 ${maturityStats.draft}，待定 ${maturityStats.pending}">
          <span class="bar-seg is-locked" style="width:${pct(maturityStats.locked)}%"></span>
          <span class="bar-seg is-draft" style="width:${pct(maturityStats.draft)}%"></span>
          <span class="bar-seg is-pending" style="width:${pct(maturityStats.pending)}%"></span>
          <span class="bar-seg is-archived" style="width:${pct(maturityStats.archived)}%"></span>
        </div>
      </div>

      <div class="overview-deck-grid">
        ${deckTilesHtml}
      </div>

      <div class="overview-view-bar" aria-label="结构视图与工具">
        <div class="overview-view-links">
          <button type="button" class="overview-view-pill" data-jump-view="beats">双轨排章板 <span class="tabular-nums">${sortedBeats.length}</span></button>
          <button type="button" class="overview-view-pill" data-jump-view="matrix">势力×阵营矩阵 <span class="tabular-nums">${camps.length}·${facs.length}</span></button>
          <button type="button" class="overview-view-pill" data-jump-view="graph">关系图谱 <span class="tabular-nums">${edgeCount}</span></button>
          <button type="button" class="overview-view-pill" data-jump-view="radar">伏笔账本 <span class="tabular-nums">${activeClueCount}</span></button>
        </div>
        <div class="overview-foot-inline">
          <button type="button" class="text-link-btn" id="ov-open-settings">词典与避讳 (${tabooWords.length})</button>
          <button type="button" class="text-link-btn" id="ov-open-projects">管理项目</button>
          <button type="button" class="text-link-btn" id="ov-open-sync-secondary">同步清单</button>
        </div>
      </div>
    </section>
  `;

  bindOverviewEvents(container, actions, activeProject);
}

function bindOverviewEvents(container, actions, activeProject = null) {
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

  container.querySelectorAll('[data-open-plot-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chId = btn.dataset.openPlotChapter;
      if (chId && actions.openPlotChapter) actions.openPlotChapter(chId);
    });
  });

  container.querySelectorAll('[data-open-plot-overview]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (actions.openPlotScope) actions.openPlotScope('overview', '');
    });
  });

  document.getElementById('ov-edit-cover')?.addEventListener('click', () => {
    if (activeProject?.id && actions.openEditProjectModal) {
      actions.openEditProjectModal(activeProject.id);
    }
  });
  document.getElementById('ov-empty-create-char')?.addEventListener('click', () => actions.createCard('char'));
  document.getElementById('ov-empty-create-char-hero')?.addEventListener('click', () => actions.createCard('char'));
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
