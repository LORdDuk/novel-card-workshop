import {
  CLUE_SLOT_ACTIONS,
  OUTLINE_CHAPTER_STATUSES,
  addChapter,
  addChapterScene,
  addPart,
  addVolume,
  collectChapterTabooText,
  createEmptyOutline,
  deleteChapterScene,
  deleteOutlineNode,
  findFirstChapter,
  findOutlineNode,
  getOutlineStats,
  moveChapterScene,
  moveOutlineNode,
  removeChapterCardSlot,
  toggleSceneCardRef,
  updateChapterScene,
  updateOutlineNode,
  upsertChapterCardSlot
} from '../core/outline.js';
import { CARD_TYPES, checkTabooWords, getCardType } from '../core/schema.js';
import { isDoubleAgent } from '../core/store.js';
import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  renderClueStatusIndicator,
  renderMaturityIndicator
} from '../utils/dom.js';

let draggingCardRef = null;

const CLUE_ACTION_LABELS = {
  plant: '伏笔 · 埋设',
  hint: '伏笔 · 推进',
  payoff: '伏笔 · 回收'
};

function getDeckShortName(typeDef) {
  return typeDef ? typeDef.name.replace(/与.+$/, '') : '卡片';
}

function resolvePlotUi(state) {
  if (!state.plotUi || typeof state.plotUi !== 'object') {
    state.plotUi = {
      selectedKind: 'overview',
      selectedPartId: '',
      selectedVolumeId: '',
      selectedChapterId: '',
      activeSceneId: '',
      peekCard: null,
      treeFilter: '',
      poolDeck: 'all',
      poolQuery: '',
      poolOnlyUnslotted: false,
      showWrap: false,
      scenePickerId: null,
      leftDrawerOpen: false,
      rightDrawerOpen: false,
      inlineAdd: null,
      editingNode: null
    };
  }
  if (!state.plotUi.selectedKind) {
    state.plotUi.selectedKind = state.plotUi.selectedChapterId ? 'chapter' : 'overview';
  }
  return state.plotUi;
}

function resolveScopeContext(outline, plotUi) {
  const kind = plotUi.selectedKind || 'overview';

  if (kind === 'chapter') {
    let ctx = plotUi.selectedChapterId
      ? findOutlineNode(outline, 'chapter', plotUi.selectedChapterId)
      : null;
    if (!ctx) {
      const first = findFirstChapter(outline);
      if (first?.chapter) {
        ctx = findOutlineNode(outline, 'chapter', first.chapter.id);
      }
    }
    if (ctx?.chapter) {
      plotUi.selectedPartId = ctx.part.id;
      plotUi.selectedVolumeId = ctx.volume.id;
      plotUi.selectedChapterId = ctx.chapter.id;
      const scenes = ctx.chapter.scenes || [];
      if (!scenes.some((s) => s.id === plotUi.activeSceneId)) {
        plotUi.activeSceneId = scenes[0]?.id || '';
      }
      return { mode: 'chapter', ...ctx };
    }
    plotUi.selectedKind = 'overview';
    plotUi.selectedChapterId = '';
    plotUi.activeSceneId = '';
  }

  if (kind === 'volume') {
    const ctx = plotUi.selectedVolumeId
      ? findOutlineNode(outline, 'volume', plotUi.selectedVolumeId)
      : null;
    if (ctx?.volume) {
      plotUi.selectedPartId = ctx.part.id;
      plotUi.selectedVolumeId = ctx.volume.id;
      return { mode: 'volume', ...ctx };
    }
    plotUi.selectedKind = 'overview';
    plotUi.selectedVolumeId = '';
  }

  if (kind === 'part') {
    const ctx = plotUi.selectedPartId
      ? findOutlineNode(outline, 'part', plotUi.selectedPartId)
      : null;
    if (ctx?.part) {
      plotUi.selectedPartId = ctx.part.id;
      return { mode: 'part', ...ctx };
    }
    plotUi.selectedKind = 'overview';
    plotUi.selectedPartId = '';
  }

  return { mode: 'overview', part: null, volume: null, chapter: null };
}

function getAdjacentChapters(outline, chapterId) {
  const flat = [];
  for (const part of outline?.parts || []) {
    for (const vol of part.volumes || []) {
      for (const ch of vol.chapters || []) {
        flat.push({ part, volume: vol, chapter: ch });
      }
    }
  }
  const idx = flat.findIndex((item) => item.chapter.id === chapterId);
  return {
    prev: idx > 0 ? flat[idx - 1] : null,
    next: idx !== -1 && idx < flat.length - 1 ? flat[idx + 1] : null
  };
}

function getCardMetaBadge(card, typeKey) {
  if (typeKey === 'char' && isDoubleAgent(card)) {
    return '<span class="plot-mini-badge is-warn">暗桩</span>';
  }
  if (typeKey === 'clue' && card.status && card.status !== '已确认闭合' && card.status !== '已废弃归档') {
    return `<span class="plot-mini-badge is-accent">${escapeHtml(card.status)}</span>`;
  }
  return '';
}

function getCardSubtitle(card, typeDef) {
  if (!card || !typeDef) return '';
  const bits = [];
  if (card.code) bits.push(card.code);
  if (card.role) bits.push(card.role);
  else if (card.category) bits.push(card.category);
  else if (card.facType) bits.push(card.facType);
  else if (card.realm) bits.push(card.realm);
  else if (card.clueType) bits.push(card.clueType);
  else if (card.volume) bits.push(card.volume);
  if (card.alias) bits.push(card.alias);
  return bits.filter(Boolean).join(' · ') || typeDef.name;
}

function renderTreeListMarkup(outline, plotUi) {
  const q = String(plotUi.treeFilter || '').trim().toLowerCase();
  const parts = Array.isArray(outline?.parts) ? outline.parts : [];

  if (parts.length === 0) {
    return `
      <div class="plot-tree-empty">
        <p class="plot-muted-copy">尚未建立「部 → 卷 → 章」目录结构。</p>
      </div>
    `;
  }

  return parts
    .map((part) => {
      const partMatch = !q || String(part.title || '').toLowerCase().includes(q);
      const volumes = Array.isArray(part.volumes) ? part.volumes : [];

      return `
        <section class="plot-part-box">
          <div class="plot-part-head">
            <button type="button" class="plot-tree-toggle" data-plot-toggle-part="${escapeHtml(part.id)}">
              <span class="plot-caret">${part.collapsed ? '▸' : '▾'}</span>
              <span class="splot-level-tag is-part">部</span>
              <span class="plot-part-name">${escapeHtml(part.title)}</span>
            </button>
            <button type="button" class="plot-mini-btn" data-plot-nav="part:${escapeHtml(part.id)}">管</button>
          </div>
          ${
            part.collapsed
              ? ''
              : `
                <div class="plot-tree-volumes">
                  ${
                    volumes.length === 0
                      ? '<div class="plot-tree-hint">暂无分卷</div>'
                      : volumes
                          .map((vol) => {
                            const volMatch = !q || String(vol.title || '').toLowerCase().includes(q);
                            const chapters = Array.isArray(vol.chapters) ? vol.chapters : [];
                            const visibleChaps = chapters.filter(
                              (ch) =>
                                !q ||
                                partMatch ||
                                volMatch ||
                                String(ch.title || '').toLowerCase().includes(q) ||
                                `第${ch.number}章`.includes(q)
                            );
                            if (q && !partMatch && !volMatch && visibleChaps.length === 0) return '';
                            return `
                              <div class="plot-vol-box">
                                <div class="plot-vol-head">
                                  <button type="button" class="plot-tree-toggle" data-plot-toggle-vol="${escapeHtml(vol.id)}">
                                    <span class="plot-caret">${vol.collapsed ? '▸' : '▾'}</span>
                                    <span class="splot-level-tag is-vol">卷</span>
                                    <span class="plot-vol-name">${escapeHtml(vol.title)}</span>
                                  </button>
                                  <button type="button" class="plot-mini-btn" data-plot-nav="volume:${escapeHtml(vol.id)}">管</button>
                                </div>
                                ${
                                  vol.collapsed
                                    ? ''
                                    : `
                                      <div class="plot-chap-list">
                                        ${visibleChaps
                                          .map((ch) => {
                                            const active =
                                              plotUi.selectedKind === 'chapter' && ch.id === plotUi.selectedChapterId;
                                            return `
                                              <button
                                                type="button"
                                                class="plot-chap-item${active ? ' is-active' : ''}"
                                                data-plot-nav="chapter:${escapeHtml(ch.id)}"
                                              >
                                                <div class="plot-chap-title-row">
                                                  <span class="plot-status-dot" data-ch-status="${escapeHtml(ch.status)}"></span>
                                                  <span class="splot-level-tag is-chap">章</span>
                                                  <span class="plot-chap-title">第${escapeHtml(ch.number)}章 · ${escapeHtml(ch.title)}</span>
                                                </div>
                                              </button>
                                            `;
                                          })
                                          .join('')}
                                      </div>
                                    `
                                }
                              </div>
                            `;
                          })
                          .join('')
                  }
                </div>
              `
          }
        </section>
      `;
    })
    .join('');
}

function renderMobileTreeDrawerMarkup(outline, state, plotUi) {
  const beatCount = (state.cards?.beat || []).length;
  return `
    <div class="plot-pane-inner plot-tree-pane-inner">
      <div class="plot-pane-head">
        <div class="plot-pane-head-row">
          <h2 class="plot-pane-title">部 · 卷 · 章目录</h2>
          <div class="plot-pane-head-btns">
            <button type="button" class="btn btn-sm" data-plot-nav="overview">总览</button>
            <button type="button" class="btn btn-sm btn-ghost" data-plot-close-drawers>关闭</button>
          </div>
        </div>
        <input
          type="search"
          class="input-control plot-search-input"
          data-plot-tree-filter
          value="${escapeHtml(plotUi.treeFilter || '')}"
          placeholder="筛选部 / 卷 / 章…"
          aria-label="筛选部卷章"
        />
      </div>
      <div class="plot-pane-scroll" id="plot-drawer-tree-list">
        ${renderTreeListMarkup(outline, plotUi)}
      </div>
      <div class="plot-pane-foot">
        ${
          beatCount > 0
            ? `<button type="button" class="btn btn-sm plot-full-btn" data-plot-seed-beats>从现有节拍（${beatCount} 张）生成目录</button>`
            : '<div class="plot-tree-hint">点选任意部/卷/章切换工作台视图</div>'
        }
      </div>
    </div>
  `;
}

function renderPoolListMarkup(state, plotUi, activeChapter) {
  const slottedIds = new Set((activeChapter?.cardSlots || []).map((s) => s.cardId));
  const activeScene =
    (activeChapter?.scenes || []).find((s) => s.id === plotUi.activeSceneId) ||
    activeChapter?.scenes?.[0] ||
    null;
  const q = String(plotUi.poolQuery || '').trim().toLowerCase();

  const items = [];
  for (const typeDef of CARD_TYPES) {
    if (plotUi.poolDeck && plotUi.poolDeck !== 'all' && plotUi.poolDeck !== typeDef.key) continue;
    for (const card of state.cards?.[typeDef.key] || []) {
      if (!card || !card.id) continue;
      if (plotUi.poolOnlyUnslotted && slottedIds.has(card.id)) continue;
      if (q) {
        const hay = `${card.title || ''} ${card.alias || ''} ${card.code || ''} ${getCardSubtitle(card, typeDef)}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      items.push({ typeDef, card });
    }
  }

  if (items.length === 0) {
    return '<div class="plot-empty-box">当前筛选下没有匹配的卡片</div>';
  }

  return items
    .map(({ typeDef, card }) => {
      const inChapter = slottedIds.has(card.id);
      const inScene = activeScene
        ? (activeScene.cardRefs || []).some((r) => r.cardId === card.id)
        : false;
      const shortType = getDeckShortName(typeDef);
      return `
        <article
          class="plot-pool-card"
          data-deck="${escapeHtml(typeDef.key)}"
          draggable="true"
          data-plot-drag-card="${escapeHtml(typeDef.key)}:${escapeHtml(card.id)}"
        >
          <div class="plot-pool-card-top">
            <button
              type="button"
              class="plot-pool-card-btn"
              data-plot-peek="${escapeHtml(typeDef.key)}:${escapeHtml(card.id)}"
            >
              <div class="plot-pool-card-title-row">
                <span class="plot-pool-card-title">${escapeHtml(card.title || '(未命名)')}</span>
                <span class="plot-deck-chip">${escapeHtml(shortType)}</span>
                ${getCardMetaBadge(card, typeDef.key)}
              </div>
              <div class="plot-pool-card-sub">${escapeHtml(getCardSubtitle(card, typeDef))}</div>
            </button>
            ${inChapter ? '<span class="plot-slotted-pill">已入章</span>' : ''}
          </div>
          ${
            activeChapter
              ? `
                <div class="plot-pool-card-actions">
                  <button
                    type="button"
                    class="btn btn-sm"
                    data-plot-add-chapter="${escapeHtml(typeDef.key)}:${escapeHtml(card.id)}"
                    ${inChapter ? 'disabled' : ''}
                  >${inChapter ? '已在卡槽' : '+ 放入本章'}</button>
                  ${
                    activeScene
                      ? `
                        <button
                          type="button"
                          class="btn btn-sm${inScene ? '' : ' is-accent-outline'}"
                          data-plot-add-scene="${escapeHtml(typeDef.key)}:${escapeHtml(card.id)}"
                        >${inScene ? '✓ 在当前场' : '+ 入当前场'}</button>
                      `
                      : ''
                  }
                </div>
              `
              : ''
          }
        </article>
      `;
    })
    .join('');
}

function renderPoolPaneMarkup(state, plotUi, activeChapter, isDrawer = false) {
  const counts = { all: 0 };
  for (const t of CARD_TYPES) {
    const len = (state.cards?.[t.key] || []).length;
    counts[t.key] = len;
    counts.all += len;
  }

  return `
    <div class="plot-pane-inner plot-pool-pane-inner">
      <div class="plot-pane-head">
        <div class="plot-pane-head-row">
          <h2 class="plot-pane-title">全库卡片池</h2>
          ${
            isDrawer
              ? '<button type="button" class="btn btn-sm btn-ghost" data-plot-close-drawers>关闭</button>'
              : '<span class="plot-pane-tip">可拖拽或点选入章</span>'
          }
        </div>
        <input
          type="search"
          class="input-control plot-search-input"
          data-plot-pool-query
          value="${escapeHtml(plotUi.poolQuery || '')}"
          placeholder="搜索角色 / 地点 / 规则 / 伏笔…"
          aria-label="搜索全库卡片池"
        />
        <div class="plot-deck-pills">
          <button
            type="button"
            class="plot-filter-pill${!plotUi.poolDeck || plotUi.poolDeck === 'all' ? ' is-active' : ''}"
            data-plot-pool-deck="all"
          >全部 ${counts.all}</button>
          ${CARD_TYPES.map((t) => {
            const active = plotUi.poolDeck === t.key;
            return `
              <button
                type="button"
                class="plot-filter-pill${active ? ' is-active' : ''}"
                data-plot-pool-deck="${escapeHtml(t.key)}"
              >${escapeHtml(getDeckShortName(t))} ${counts[t.key] || 0}</button>
            `;
          }).join('')}
        </div>
        <label class="plot-pool-check">
          <input type="checkbox" data-plot-pool-unslotted ${plotUi.poolOnlyUnslotted ? 'checked' : ''} />
          <span>仅看尚未放入本章的卡片</span>
        </label>
      </div>

      <div class="plot-pane-scroll" id="plot-pool-list">
        ${renderPoolListMarkup(state, plotUi, activeChapter)}
      </div>
    </div>
  `;
}

function renderTabooBadgeMarkup(chapter, dictionary) {
  const hits = checkTabooWords(collectChapterTabooText(chapter), dictionary?.tabooWords || []);
  if (hits.length > 0) {
    const words = hits.map((h) => h.word).filter(Boolean).join('、');
    return `<span class="plot-taboo-badge is-warn" id="plot-taboo-badge">⚠ 命中避讳词：${escapeHtml(words)}</span>`;
  }
  return '<span class="plot-taboo-badge is-ok" id="plot-taboo-badge">✓ 避讳词通过</span>';
}

function renderPeekDrawerMarkup(state, plotUi, activeChapter, cardIndex) {
  const peek = plotUi.peekCard;
  if (!peek) return '';
  const typeDef = getCardType(peek.typeKey);
  const card =
    (state.cards?.[peek.typeKey] || []).find((c) => c.id === peek.cardId) ||
    cardIndex.get(peek.cardId);
  if (!typeDef || !card) return '';

  const inChapter = Boolean(activeChapter?.cardSlots?.some((s) => s.cardId === card.id));
  const detailBlocks = [];

  for (const field of typeDef.fields) {
    if (field.key === 'title') continue;
    if (field.isPrivate && !state.showPrivate) continue;
    const raw = card[field.key];
    if (raw === undefined || raw === null || raw === '') continue;
    if (Array.isArray(raw) && raw.length === 0) continue;

    let displayText = '';
    if (field.type === 'relation') {
      const ids = Array.isArray(raw) ? raw : [raw];
      displayText = ids
        .map((id) => cardIndex.get(id)?.title || id)
        .filter(Boolean)
        .join('、');
    } else if (Array.isArray(raw)) {
      displayText = raw.join('、');
    } else {
      displayText = String(raw);
    }
    if (!displayText) continue;

    detailBlocks.push(`
      <div class="plot-peek-block${field.isPrivate ? ' is-private' : ''}">
        <div class="plot-peek-label">${escapeHtml(field.label)}</div>
        <div class="plot-peek-val">${escapeHtml(displayText)}</div>
      </div>
    `);
  }

  if (card.body) {
    detailBlocks.push(`
      <div class="plot-peek-block">
        <div class="plot-peek-label">补充正文笔记</div>
        <div class="plot-peek-val">${escapeHtml(card.body)}</div>
      </div>
    `);
  }

  return `
    <div class="plot-peek-backdrop" data-plot-close-peek></div>
    <aside class="plot-peek-drawer" data-deck="${escapeHtml(typeDef.key)}" aria-label="卡片速览">
      <div class="plot-peek-head">
        <div class="plot-peek-head-main">
          <div class="plot-peek-meta">
            <span class="plot-deck-chip">${escapeHtml(typeDef.name)}</span>
            ${card.code ? `<span class="detail-code-pill tabular-nums">${escapeHtml(card.code)}</span>` : ''}
            ${getCardMetaBadge(card, typeDef.key)}
          </div>
          <h3 class="plot-peek-title">${escapeHtml(card.title || '(未命名)')}</h3>
          <div class="plot-peek-status">
            ${
              typeDef.key === 'clue'
                ? renderClueStatusIndicator(card.status || '待拍板')
                : renderMaturityIndicator(card.maturity || '💡 灵感孵化')
            }
          </div>
        </div>
        <button type="button" class="btn btn-sm" data-plot-close-peek>关闭</button>
      </div>

      <div class="plot-peek-body">
        ${
          peek.typeKey === 'char' && !state.showPrivate
            ? '<div class="plot-peek-private-hint">私有刻度当前已隐藏，可在卡片详情页展开查看。</div>'
            : ''
        }
        ${
          detailBlocks.length > 0
            ? detailBlocks.join('')
            : '<div class="plot-empty-box">该卡片暂无详细设定内容</div>'
        }
      </div>

      <div class="plot-peek-foot">
        ${
          activeChapter
            ? `
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-plot-add-chapter="${escapeHtml(typeDef.key)}:${escapeHtml(card.id)}"
                ${inChapter ? 'disabled' : ''}
              >${inChapter ? '已在当前章卡槽' : '+ 放入当前章节'}</button>
            `
            : ''
        }
        <button
          type="button"
          class="btn btn-sm"
          data-plot-open-full-card="${escapeHtml(typeDef.key)}:${escapeHtml(card.id)}"
        >打开完整卡片页 ↗</button>
      </div>
    </aside>
  `;
}

function renderOverviewStageMarkup(outline, state, plotUi) {
  const stats = getOutlineStats(outline);
  const parts = Array.isArray(outline?.parts) ? outline.parts : [];
  const beatCount = (state.cards?.beat || []).length;

  const headerHtml = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">卷章剧情台</h1>
          <span class="page-count tabular-nums">${stats.partCount} 部 · ${stats.volumeCount} 卷 · ${stats.chapterCount} 章</span>
          ${state.demoMode ? '<span class="pill-tag">示例数据</span>' : ''}
        </div>
        <p class="page-desc">
          独立于设定牌库的层级剧情目录：按「部 → 卷 → 章」拆解整本书结构，再点进单章装配设定卡并推演分场剧情。
        </p>
      </div>
      <div class="header-actions">
        ${
          beatCount > 0
            ? `<button type="button" class="btn" data-plot-seed-beats>从现有节拍生成目录（${beatCount} 张）</button>`
            : ''
        }
        <button type="button" class="btn btn-primary" data-plot-open-inline="part">
          ${ICONS.plus}
          <span>新建部</span>
        </button>
      </div>
    </header>
  `;

  const inlinePartForm =
    plotUi.inlineAdd?.kind === 'part'
      ? `
        <form class="plot-card plot-inline-create-bar" data-plot-inline-form>
          <span class="splot-level-tag is-part">部</span>
          <input type="text" name="title" class="input-control" placeholder="输入新一部标题（如：第一部 · 灰港起风）…" required />
          <button type="submit" class="btn btn-primary btn-sm">创建部</button>
          <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>取消</button>
        </form>
      `
      : '';

  if (parts.length === 0) {
    return `
      <div class="plot-stage-wide">
        ${headerHtml}
        ${inlinePartForm}
        <div class="plot-center-empty">
          <div class="plot-empty-card">
            <h2>尚未划分「部 → 卷 → 章」</h2>
            <p>先建立一个「部 / 卷 / 章」结构，或直接从双轨排章板的现有节拍卡一键导入生成。</p>
            <div class="plot-empty-actions">
              ${
                beatCount > 0
                  ? `<button type="button" class="btn btn-primary" data-plot-seed-beats>按现有分卷与节拍（${beatCount} 张）一键生成</button>`
                  : ''
              }
              <button type="button" class="btn${beatCount > 0 ? '' : ' btn-primary'}" data-plot-quick-init-part>新建第一部与第一章</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="plot-stage-wide">
      ${headerHtml}
      ${inlinePartForm}
      <div class="plot-part-stack">
        ${parts
          .map((part, pIdx) => {
            const volumes = Array.isArray(part.volumes) ? part.volumes : [];
            const partChaps = volumes.reduce((s, v) => s + (v.chapters?.length || 0), 0);
            const inlineVol =
              plotUi.inlineAdd?.kind === 'volume' && plotUi.inlineAdd?.parentId === part.id;

            return `
              <section class="plot-card plot-part-overview-card">
                <div class="plot-part-card-head">
                  <div class="plot-part-card-title-group">
                    <span class="splot-level-tag is-part">部</span>
                    <button type="button" class="plot-level-title-btn" data-plot-nav="part:${escapeHtml(part.id)}">${escapeHtml(part.title)}</button>
                    <span class="page-count tabular-nums">${volumes.length} 卷 · ${partChaps} 章</span>
                  </div>
                  <div class="plot-level-actions">
                    <button type="button" class="btn btn-sm" data-plot-open-inline="volume" data-parent-id="${escapeHtml(part.id)}">+ 新建卷</button>
                    <button type="button" class="btn btn-sm" data-plot-nav="part:${escapeHtml(part.id)}">进入部视图</button>
                    <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="part:${escapeHtml(part.id)}:-1" ${pIdx === 0 ? 'disabled' : ''} aria-label="上移部">${ICONS.up}</button>
                    <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="part:${escapeHtml(part.id)}:1" ${pIdx === parts.length - 1 ? 'disabled' : ''} aria-label="下移部">${ICONS.down}</button>
                    <button type="button" class="btn btn-sm btn-ghost is-danger" data-plot-del-node="part:${escapeHtml(part.id)}">删除</button>
                  </div>
                </div>
                ${
                  part.summary
                    ? `<p class="plot-level-summary">${escapeHtml(part.summary)}</p>`
                    : ''
                }
                ${
                  inlineVol
                    ? `
                      <form class="plot-inline-create-bar is-sub" data-plot-inline-form>
                        <span class="splot-level-tag is-vol">卷</span>
                        <input type="text" name="title" class="input-control" placeholder="输入在「${escapeHtml(part.title)}」下新建的卷名…" required />
                        <button type="submit" class="btn btn-primary btn-sm">建卷</button>
                        <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>取消</button>
                      </form>
                    `
                    : ''
                }
                <div class="plot-vol-grid">
                  ${
                    volumes.length === 0
                      ? '<div class="plot-empty-box">本部暂无分卷，点上方「+ 新建卷」创建。</div>'
                      : volumes
                          .map((vol) => {
                            const chapters = Array.isArray(vol.chapters) ? vol.chapters : [];
                            const inlineChap =
                              plotUi.inlineAdd?.kind === 'chapter' && plotUi.inlineAdd?.parentId === vol.id;
                            return `
                              <article class="plot-vol-card">
                                <div class="plot-vol-card-head">
                                  <div class="plot-vol-title-row">
                                    <span class="splot-level-tag is-vol">卷</span>
                                    <button type="button" class="plot-vol-title-btn" data-plot-nav="volume:${escapeHtml(vol.id)}">${escapeHtml(vol.title)}</button>
                                  </div>
                                  <div class="plot-vol-mini-acts">
                                    <span class="tabular-nums plot-pane-tip">${chapters.length} 章</span>
                                    <button type="button" class="plot-mini-btn" data-plot-open-inline="chapter" data-parent-id="${escapeHtml(vol.id)}">+ 章</button>
                                  </div>
                                </div>
                                ${
                                  vol.summary
                                    ? `<p class="plot-vol-summary">${escapeHtml(vol.summary)}</p>`
                                    : ''
                                }
                                ${
                                  inlineChap
                                    ? `
                                      <form class="plot-inline-form" data-plot-inline-form>
                                        <input type="text" name="title" class="input-control plot-inline-input" placeholder="输入章节标题…" required />
                                        <button type="submit" class="btn btn-primary btn-sm">建章</button>
                                        <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>×</button>
                                      </form>
                                    `
                                    : ''
                                }
                                <div class="plot-chap-pills">
                                  ${
                                    chapters.length === 0
                                      ? '<span class="plot-pane-tip">暂无章节</span>'
                                      : chapters
                                          .map(
                                            (ch) => `
                                            <button
                                              type="button"
                                              class="plot-overview-chap-pill"
                                              data-plot-nav="chapter:${escapeHtml(ch.id)}"
                                            >
                                              <span class="plot-status-dot" data-ch-status="${escapeHtml(ch.status)}"></span>
                                              <span class="splot-level-tag is-chap">章</span>
                                              <span>第${escapeHtml(ch.number)}章 · ${escapeHtml(ch.title)}</span>
                                              <span class="plot-pill-meta tabular-nums">${ch.cardSlots?.length || 0}卡</span>
                                            </button>
                                          `
                                          )
                                          .join('')
                                  }
                                </div>
                              </article>
                            `;
                          })
                          .join('')
                  }
                </div>
              </section>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function renderPartStageMarkup(outline, plotUi, partCtx) {
  const { part, partIndex } = partCtx;
  const parts = outline.parts || [];
  const volumes = part.volumes || [];
  const totalChaps = volumes.reduce((s, v) => s + (v.chapters?.length || 0), 0);

  return `
    <div class="plot-stage-wide">
      <nav class="plot-level-bar" aria-label="卷章层级导航">
        <button type="button" class="plot-crumb-btn" data-plot-nav="overview">卷章总览</button>
        <span aria-hidden="true">›</span>
        <span class="plot-crumb-current-pill"><span class="splot-level-tag is-part">部</span> ${escapeHtml(part.title)}</span>
      </nav>

      <section class="plot-card plot-level-header-card">
        <div class="plot-part-card-head">
          <div class="plot-level-title-input-row">
            <span class="splot-level-tag is-part">部</span>
            <input
              type="text"
              class="input-control plot-ch-title-input"
              data-plot-node-field="part:${escapeHtml(part.id)}:title"
              value="${escapeHtml(part.title)}"
              aria-label="部标题"
            />
            <span class="page-count tabular-nums">${volumes.length} 卷 · ${totalChaps} 章</span>
          </div>
          <div class="plot-level-actions">
            <button type="button" class="btn btn-primary btn-sm" data-plot-open-inline="volume" data-parent-id="${escapeHtml(part.id)}">+ 在本部新建卷</button>
            <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="part:${escapeHtml(part.id)}:-1" ${partIndex === 0 ? 'disabled' : ''} aria-label="上移部">${ICONS.up}</button>
            <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="part:${escapeHtml(part.id)}:1" ${partIndex === parts.length - 1 ? 'disabled' : ''} aria-label="下移部">${ICONS.down}</button>
            <button type="button" class="btn btn-sm btn-ghost is-danger" data-plot-del-node="part:${escapeHtml(part.id)}">删除本部</button>
          </div>
        </div>
        <textarea
          class="textarea-control"
          rows="2"
          data-plot-node-field="part:${escapeHtml(part.id)}:summary"
          placeholder="记录这一部的阶段主线定位与核心矛盾…"
          aria-label="本部阶段主线梗概"
        >${escapeHtml(part.summary || '')}</textarea>
      </section>

      ${
        plotUi.inlineAdd?.kind === 'volume' && plotUi.inlineAdd?.parentId === part.id
          ? `
            <form class="plot-card plot-inline-create-bar" data-plot-inline-form>
              <span class="splot-level-tag is-vol">卷</span>
              <input type="text" name="title" class="input-control" placeholder="输入新卷名，如：第二卷 · 潮底" required />
              <button type="submit" class="btn btn-primary btn-sm">创建卷</button>
              <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>取消</button>
            </form>
          `
          : ''
      }

      <div class="plot-vol-grid is-two-col">
        ${
          volumes.length === 0
            ? '<div class="plot-empty-box">本部暂无分卷，点右上角「+ 在本部新建卷」开始规划分卷。</div>'
            : volumes
                .map((vol, vIdx) => {
                  const chapters = vol.chapters || [];
                  const slotSum = chapters.reduce((s, c) => s + (c.cardSlots?.length || 0), 0);
                  const inlineChap =
                    plotUi.inlineAdd?.kind === 'chapter' && plotUi.inlineAdd?.parentId === vol.id;
                  return `
                    <article class="plot-card plot-vol-card">
                      <div class="plot-vol-card-head">
                        <div class="plot-vol-title-row">
                          <span class="splot-level-tag is-vol">卷</span>
                          <button type="button" class="plot-vol-title-btn" data-plot-nav="volume:${escapeHtml(vol.id)}">${escapeHtml(vol.title)}</button>
                        </div>
                        <div class="plot-level-actions">
                          <button type="button" class="btn btn-sm" data-plot-open-inline="chapter" data-parent-id="${escapeHtml(vol.id)}">+ 加章</button>
                          <button type="button" class="btn btn-sm" data-plot-nav="volume:${escapeHtml(vol.id)}">进入卷</button>
                          <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="volume:${escapeHtml(vol.id)}:-1" ${vIdx === 0 ? 'disabled' : ''} aria-label="上移卷">${ICONS.up}</button>
                          <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="volume:${escapeHtml(vol.id)}:1" ${vIdx === volumes.length - 1 ? 'disabled' : ''} aria-label="下移卷">${ICONS.down}</button>
                          <button type="button" class="btn btn-sm btn-ghost is-danger" data-plot-del-node="volume:${escapeHtml(vol.id)}">删</button>
                        </div>
                      </div>
                      <div class="plot-pane-tip tabular-nums">${chapters.length} 章 · 共挂载 ${slotSum} 次卡片</div>
                      ${vol.summary ? `<p class="plot-vol-summary">${escapeHtml(vol.summary)}</p>` : ''}
                      ${
                        inlineChap
                          ? `
                            <form class="plot-inline-form" data-plot-inline-form>
                              <input type="text" name="title" class="input-control plot-inline-input" placeholder="输入章节标题…" required />
                              <button type="submit" class="btn btn-primary btn-sm">建章</button>
                              <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>×</button>
                            </form>
                          `
                          : ''
                      }
                      <div class="plot-chap-pills">
                        ${
                          chapters.length === 0
                            ? '<span class="plot-pane-tip">本卷暂无章节</span>'
                            : chapters
                                .map(
                                  (ch) => `
                                  <button type="button" class="plot-overview-chap-pill" data-plot-nav="chapter:${escapeHtml(ch.id)}">
                                    <span class="plot-status-dot" data-ch-status="${escapeHtml(ch.status)}"></span>
                                    <span class="splot-level-tag is-chap">章</span>
                                    <span>第${escapeHtml(ch.number)}章 · ${escapeHtml(ch.title)}</span>
                                    <span class="plot-pill-meta tabular-nums">${ch.cardSlots?.length || 0}卡</span>
                                  </button>
                                `
                                )
                                .join('')
                        }
                      </div>
                    </article>
                  `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

function renderVolumeStageMarkup(partCtx, plotUi, cardIndex) {
  const { part, volume: vol, volumeIndex } = partCtx;
  const volumes = part.volumes || [];
  const chapters = vol.chapters || [];

  return `
    <div class="plot-stage-wide">
      <nav class="plot-level-bar" aria-label="卷章层级导航">
        <button type="button" class="plot-crumb-btn" data-plot-nav="overview">卷章总览</button>
        <span aria-hidden="true">›</span>
        <button type="button" class="plot-crumb-btn" data-plot-nav="part:${escapeHtml(part.id)}">
          <span class="splot-level-tag is-part">部</span> ${escapeHtml(part.title)}
        </button>
        <span aria-hidden="true">›</span>
        <span class="plot-crumb-current-pill"><span class="splot-level-tag is-vol">卷</span> ${escapeHtml(vol.title)}</span>
      </nav>

      <section class="plot-card plot-level-header-card">
        <div class="plot-part-card-head">
          <div class="plot-level-title-input-row">
            <span class="splot-level-tag is-vol">卷</span>
            <input
              type="text"
              class="input-control plot-ch-title-input"
              data-plot-node-field="volume:${escapeHtml(vol.id)}:title"
              value="${escapeHtml(vol.title)}"
              aria-label="卷标题"
            />
            <span class="page-count tabular-nums">${chapters.length} 章</span>
          </div>
          <div class="plot-level-actions">
            <button type="button" class="btn btn-primary btn-sm" data-plot-open-inline="chapter" data-parent-id="${escapeHtml(vol.id)}">+ 在本卷新建章</button>
            <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="volume:${escapeHtml(vol.id)}:-1" ${volumeIndex === 0 ? 'disabled' : ''} aria-label="上移卷">${ICONS.up}</button>
            <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="volume:${escapeHtml(vol.id)}:1" ${volumeIndex === volumes.length - 1 ? 'disabled' : ''} aria-label="下移卷">${ICONS.down}</button>
            <button type="button" class="btn btn-sm btn-ghost is-danger" data-plot-del-node="volume:${escapeHtml(vol.id)}">删除本卷</button>
          </div>
        </div>
        <textarea
          class="textarea-control"
          rows="2"
          data-plot-node-field="volume:${escapeHtml(vol.id)}:summary"
          placeholder="记录本卷的核心冲突、阶段目标与高潮收束点…"
          aria-label="本卷卷纲梗概"
        >${escapeHtml(vol.summary || '')}</textarea>
      </section>

      ${
        plotUi.inlineAdd?.kind === 'chapter' && plotUi.inlineAdd?.parentId === vol.id
          ? `
            <form class="plot-card plot-inline-create-bar" data-plot-inline-form>
              <span class="splot-level-tag is-chap">章</span>
              <input type="text" name="title" class="input-control" placeholder="输入本章标题…" required />
              <button type="submit" class="btn btn-primary btn-sm">创建并打开本章</button>
              <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>取消</button>
            </form>
          `
          : ''
      }

      <div class="plot-chap-deck-list">
        ${
          chapters.length === 0
            ? '<div class="plot-empty-box">本卷尚无章节，点上方「+ 在本卷新建章」创建本章并放入所需卡片。</div>'
            : chapters
                .map((ch, cIdx) => {
                  const slots = ch.cardSlots || [];
                  const scenes = ch.scenes || [];
                  return `
                    <article class="plot-card plot-chap-deck-row">
                      <div class="plot-chap-deck-main">
                        <div class="plot-chap-deck-head">
                          <div class="plot-chap-deck-title-group">
                            <span class="plot-status-dot" data-ch-status="${escapeHtml(ch.status)}"></span>
                            <span class="splot-level-tag is-chap">章</span>
                            <button type="button" class="plot-level-title-btn" data-plot-nav="chapter:${escapeHtml(ch.id)}">
                              第 ${escapeHtml(ch.number)} 章 · ${escapeHtml(ch.title)}
                            </button>
                            <span class="pill-tag">${escapeHtml(ch.status)}</span>
                            <span class="plot-pane-tip tabular-nums">${slots.length} 卡 · ${scenes.length} 场</span>
                            ${ch.linkedBeatId ? '<span class="plot-mini-badge is-accent">🔗 已绑排章节拍</span>' : ''}
                          </div>
                          <div class="plot-level-actions">
                            <button type="button" class="btn btn-primary btn-sm" data-plot-nav="chapter:${escapeHtml(ch.id)}">编排本章剧情 →</button>
                            <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="chapter:${escapeHtml(ch.id)}:-1" ${cIdx === 0 ? 'disabled' : ''} aria-label="上移章">${ICONS.up}</button>
                            <button type="button" class="btn btn-icon btn-sm" data-plot-move-node="chapter:${escapeHtml(ch.id)}:1" ${cIdx === chapters.length - 1 ? 'disabled' : ''} aria-label="下移章">${ICONS.down}</button>
                            <button type="button" class="btn btn-sm btn-ghost is-danger" data-plot-del-node="chapter:${escapeHtml(ch.id)}">删除</button>
                          </div>
                        </div>
                        ${
                          ch.summary
                            ? `<p class="plot-chap-deck-summary">${escapeHtml(ch.summary)}</p>`
                            : ''
                        }
                        <div class="plot-chap-deck-slots">
                          ${
                            slots.length === 0
                              ? '<span class="plot-pane-tip">尚未放入设定卡片</span>'
                              : slots
                                  .map((s) => {
                                    const c = cardIndex.get(s.cardId);
                                    if (!c) return '';
                                    return `
                                      <span class="plot-scene-chip" data-deck="${escapeHtml(s.typeKey)}">
                                        <span class="plot-chip-name">${escapeHtml(c.title || '(未命名)')}</span>
                                      </span>
                                    `;
                                  })
                                  .join('')
                          }
                        </div>
                      </div>
                    </article>
                  `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

function renderChapterCenterMarkup(outline, state, plotUi, ctx, cardIndex) {
  const { part, volume, chapter: ch } = ctx;
  const locCards = state.cards?.loc || [];
  const linkedBeat = ch.linkedBeatId
    ? (state.cards?.beat || []).find((b) => b.id === ch.linkedBeatId) || null
    : null;
  const adjacent = getAdjacentChapters(outline, ch.id);

  return `
    <div class="plot-center-inner">
      <div class="plot-focus-bar" aria-label="专注编排顶栏">
        <div class="plot-focus-bar-left">
          <span class="plot-focus-crumb">${escapeHtml(part.title)} › ${escapeHtml(volume.title)} › 第 ${escapeHtml(ch.number)} 章</span>
          <span class="plot-taboo-badge ${
            checkTabooWords(collectChapterTabooText(ch), state.dictionary?.tabooWords || []).length > 0 ? 'is-warn' : 'is-ok'
          }" data-plot-focus-taboo>${
            checkTabooWords(collectChapterTabooText(ch), state.dictionary?.tabooWords || []).length > 0
              ? '⚠ 命中避讳词'
              : '✓ 避讳词通过'
          }</span>
        </div>
        <button type="button" class="btn btn-sm" data-plot-toggle-focus aria-pressed="${plotUi.focusMode ? 'true' : 'false'}">退出专注 (Esc)</button>
      </div>

      <!-- 顶层部/卷/章面包屑与章节跳转 -->
      <nav class="plot-level-bar" aria-label="卷章层级导航">
        <div class="plot-breadcrumb">
          <button type="button" class="plot-crumb-btn" data-plot-nav="overview">卷章总览</button>
          <span aria-hidden="true">›</span>
          <button type="button" class="plot-crumb-btn" data-plot-nav="part:${escapeHtml(part.id)}">
            <span class="splot-level-tag is-part">部</span> ${escapeHtml(part.title)}
          </button>
          <span aria-hidden="true">›</span>
          <button type="button" class="plot-crumb-btn" data-plot-nav="volume:${escapeHtml(volume.id)}">
            <span class="splot-level-tag is-vol">卷</span> ${escapeHtml(volume.title)}
          </button>
          <span aria-hidden="true">›</span>
          <span class="plot-crumb-current-pill"><span class="splot-level-tag is-chap">章</span> 第 ${escapeHtml(ch.number)} 章</span>
        </div>
        <div class="plot-sibling-nav">
          <button
            type="button"
            class="btn btn-sm plot-focus-toggle-btn${plotUi.focusMode ? ' is-active' : ''}"
            data-plot-toggle-focus
            aria-pressed="${plotUi.focusMode ? 'true' : 'false'}"
            title="隐藏侧栏与卡池，专注正文与场景推演（Esc 退出）"
          >${plotUi.focusMode ? '退出专注' : '专注编排'}</button>
          <button
            type="button"
            class="btn btn-sm"
            ${adjacent.prev ? `data-plot-nav="chapter:${escapeHtml(adjacent.prev.chapter.id)}"` : 'disabled'}
          >‹ 上一章</button>
          <button
            type="button"
            class="btn btn-sm"
            ${adjacent.next ? `data-plot-nav="chapter:${escapeHtml(adjacent.next.chapter.id)}"` : 'disabled'}
          >下一章 ›</button>
        </div>
      </nav>

      <!-- 章头：标题、状态、节拍同步、避讳词 -->
      <section class="plot-card plot-chapter-header">
        <div class="plot-chapter-crumb-row">
          <span class="plot-crumb-stats tabular-nums">本章已装入 ${ch.cardSlots.length} 张设定卡 · ${ch.scenes.length} 个剧情场景</span>
          <div class="plot-header-controls">
            ${renderTabooBadgeMarkup(ch, state.dictionary)}
            <select class="select-control plot-compact-select" data-plot-ch-status aria-label="章节进度状态">
              ${OUTLINE_CHAPTER_STATUSES.map(
                (st) => `<option value="${escapeHtml(st)}" ${ch.status === st ? 'selected' : ''}>${escapeHtml(st)}</option>`
              ).join('')}
            </select>
          </div>
        </div>

        <div class="plot-chapter-title-row">
          <label class="plot-ch-num-wrap" title="章节序号">
            <span>第</span>
            <input
              type="number"
              min="1"
              class="input-control plot-ch-num-input tabular-nums"
              data-plot-ch-number
              value="${escapeHtml(ch.number)}"
            />
            <span>章</span>
          </label>
          <input
            type="text"
            class="input-control plot-ch-title-input"
            data-plot-ch-field="title"
            value="${escapeHtml(ch.title)}"
            placeholder="输入本章标题…"
            aria-label="本章标题"
          />
          <div class="plot-chapter-actions">
            <button type="button" class="btn btn-sm" data-plot-move-node="chapter:${escapeHtml(ch.id)}:-1" title="在卷内上移本章">↑</button>
            <button type="button" class="btn btn-sm" data-plot-move-node="chapter:${escapeHtml(ch.id)}:1" title="在卷内下移本章">↓</button>
            <button type="button" class="btn btn-sm btn-ghost is-danger" data-plot-del-node="chapter:${escapeHtml(ch.id)}">删除本章</button>
          </div>
        </div>

        <div class="plot-beat-sync-bar">
          <button type="button" class="btn btn-sm" data-plot-sync-beat>
            ${linkedBeat ? `🔗 更新已绑节拍卡（${escapeHtml(linkedBeat.code || 'BEAT')}）` : '同步至排章板（生成节拍卡）'}
          </button>
          ${
            linkedBeat
              ? `
                <button type="button" class="btn btn-sm btn-ghost" data-plot-pull-beat>从节拍拉取</button>
                <button type="button" class="btn btn-sm btn-ghost" data-plot-goto-beats>去排章板查看 ↗</button>
              `
              : ''
          }
        </div>
      </section>

      <!-- 区块一：本章出场卡槽（支持拖拽落入） -->
      <section class="plot-card plot-slots-section" data-chapter-dropzone>
        <div class="plot-sec-head">
          <div>
            <h3 class="plot-sec-title">
              <span>本章出场卡槽</span>
              <span class="page-count tabular-nums">${ch.cardSlots.length} 张</span>
            </h3>
            <p class="plot-sec-desc">从右侧卡片池拖拽或点击「+ 放入本章」，点任意卡片名字可原地侧览设定详情。</p>
          </div>
          <button type="button" class="btn btn-sm plot-mobile-only-btn" data-plot-open-right-drawer>+ 从卡片池选卡</button>
        </div>

        ${
          ch.cardSlots.length === 0
            ? `<div class="plot-drop-empty">本章暂未装入卡片 —— 将右侧的人物、地点、规则或伏笔卡拖放至此，或点击卡片右下角「+ 放入本章」。</div>`
            : `
              <div class="plot-slots-grid">
                ${ch.cardSlots
                  .map((slot) => {
                    const typeDef = getCardType(slot.typeKey);
                    const card =
                      (state.cards?.[slot.typeKey] || []).find((c) => c.id === slot.cardId) ||
                      cardIndex.get(slot.cardId);
                    if (!card || !typeDef) return '';
                    const shortType = getDeckShortName(typeDef);
                    return `
                      <div class="plot-slot-card" data-deck="${escapeHtml(typeDef.key)}">
                        <div class="plot-slot-head">
                          <div class="plot-slot-title-group">
                            <span class="plot-deck-chip">${escapeHtml(shortType)}</span>
                            <button
                              type="button"
                              class="plot-slot-name-btn"
                              data-plot-peek="${escapeHtml(typeDef.key)}:${escapeHtml(card.id)}"
                              title="点击原地侧览卡片详细设定"
                            >${escapeHtml(card.title || '(未命名)')}</button>
                            ${getCardMetaBadge(card, typeDef.key)}
                          </div>
                          <div class="plot-slot-controls">
                            ${
                              typeDef.key === 'clue'
                                ? `
                                  <select class="select-control plot-mini-select" data-plot-slot-clue-action="${escapeHtml(card.id)}" aria-label="伏笔在本章动作">
                                    ${CLUE_SLOT_ACTIONS.map(
                                      (act) => `<option value="${act}" ${slot.clueAction === act ? 'selected' : ''}>${escapeHtml(CLUE_ACTION_LABELS[act])}</option>`
                                    ).join('')}
                                  </select>
                                `
                                : ''
                            }
                            <button type="button" class="btn btn-sm btn-ghost" data-plot-remove-slot="${escapeHtml(card.id)}">移出</button>
                          </div>
                        </div>
                        <input
                          type="text"
                          class="input-control plot-slot-note-input"
                          data-plot-slot-note="${escapeHtml(card.id)}"
                          value="${escapeHtml(slot.roleNote || '')}"
                          placeholder="写一句该卡在本章的作用（如：出场动机 / 触发哪条规则 / 制造什么误判）…"
                          aria-label="本章作用备注"
                        />
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>

      <!-- 区块二：分场景剧情流 -->
      <section class="plot-card plot-scenes-section">
        <div class="plot-sec-head">
          <div>
            <h3 class="plot-sec-title">分场景剧情流</h3>
            <p class="plot-sec-desc">按场景拆解本章冲突与推进；也可直接把右侧卡片拖进具体某一场（会自动补入本章卡槽）。</p>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-plot-new-scene>
            ${ICONS.plus}
            <span>添加场景</span>
          </button>
        </div>

        ${
          ch.scenes.length === 0
            ? '<div class="plot-empty-box">暂无场景，点击右上角「+ 添加场景」开始搭剧情。</div>'
            : `
              <div class="plot-scene-spine">
                ${ch.scenes
                  .map((sc, idx) => {
                    const isActive = sc.id === plotUi.activeSceneId;
                    const pickerOpen = plotUi.scenePickerId === sc.id;
                    return `
                      <div class="plot-scene-item${isActive ? ' is-active' : ''}" data-scene-box="${escapeHtml(sc.id)}">
                        <div class="plot-scene-rail" aria-hidden="true">
                          <span class="plot-scene-node"></span>
                          <span class="plot-scene-line"></span>
                        </div>
                        <div class="plot-scene-card" data-plot-focus-scene="${escapeHtml(sc.id)}">
                          <div class="plot-scene-head">
                            <input
                              type="text"
                              class="input-control plot-scene-title-input"
                              data-plot-scene-field="${escapeHtml(sc.id)}:title"
                              value="${escapeHtml(sc.title)}"
                              aria-label="场景标题"
                            />
                            <div class="plot-scene-head-actions">
                              <select class="select-control plot-mini-select" data-plot-scene-field="${escapeHtml(sc.id)}:locationId" aria-label="本场发生地域">
                                <option value="">地点：未选</option>
                                ${locCards
                                  .map(
                                    (loc) => `<option value="${escapeHtml(loc.id)}" ${sc.locationId === loc.id ? 'selected' : ''}>${escapeHtml(loc.title || '(未命名地点)')}</option>`
                                  )
                                  .join('')}
                              </select>
                              <button type="button" class="btn btn-icon btn-sm" data-plot-move-scene="${escapeHtml(sc.id)}:-1" ${idx === 0 ? 'disabled' : ''} aria-label="上移场景">${ICONS.up}</button>
                              <button type="button" class="btn btn-icon btn-sm" data-plot-move-scene="${escapeHtml(sc.id)}:1" ${idx === ch.scenes.length - 1 ? 'disabled' : ''} aria-label="下移场景">${ICONS.down}</button>
                              <button type="button" class="btn btn-sm btn-ghost" data-plot-del-scene="${escapeHtml(sc.id)}">删场</button>
                            </div>
                          </div>

                          <div class="plot-scene-refs-bar">
                            <span class="plot-refs-label">本场卡片：</span>
                            ${(sc.cardRefs || [])
                              .map((ref) => {
                                const card =
                                  (state.cards?.[ref.typeKey] || []).find((c) => c.id === ref.cardId) ||
                                  cardIndex.get(ref.cardId);
                                if (!card) return '';
                                return `
                                  <span class="plot-scene-chip" data-deck="${escapeHtml(ref.typeKey)}">
                                    <button type="button" class="plot-chip-name" data-plot-peek="${escapeHtml(ref.typeKey)}:${escapeHtml(card.id)}">${escapeHtml(card.title || '(未命名)')}</button>
                                    <button type="button" class="plot-chip-remove" data-plot-remove-scene-card="${escapeHtml(sc.id)}:${escapeHtml(card.id)}" aria-label="从本场移出">×</button>
                                  </span>
                                `;
                              })
                              .join('')}
                            <div class="plot-picker-wrap">
                              <button type="button" class="btn btn-sm" data-plot-toggle-scene-picker="${escapeHtml(sc.id)}">+ 从本章卡槽挑选</button>
                              ${
                                pickerOpen
                                  ? `
                                    <div class="plot-picker-popover">
                                      <div class="plot-picker-head">点选加入本场（来自本章卡槽）</div>
                                      ${
                                        ch.cardSlots.length === 0
                                          ? '<div class="plot-tree-hint">本章卡槽为空，先从右侧加卡</div>'
                                          : ch.cardSlots
                                              .map((s) => {
                                                const c = cardIndex.get(s.cardId);
                                                if (!c) return '';
                                                const picked = (sc.cardRefs || []).some((r) => r.cardId === c.id);
                                                return `
                                                  <button
                                                    type="button"
                                                    class="plot-picker-item${picked ? ' is-picked' : ''}"
                                                    data-plot-pick-scene-card="${escapeHtml(sc.id)}:${escapeHtml(s.typeKey)}:${escapeHtml(c.id)}"
                                                  >
                                                    <span>${escapeHtml(c.title || '(未命名)')}</span>
                                                    <span>${picked ? '✓' : '+'}</span>
                                                  </button>
                                                `;
                                              })
                                              .join('')
                                      }
                                    </div>
                                  `
                                  : ''
                              }
                            </div>
                          </div>

                          <div class="plot-scene-editors">
                            <div class="form-field">
                              <label>本场剧情推演（人物行动 / 冲突 / 规则触发）</label>
                              <textarea
                                class="textarea-control plot-scene-textarea"
                                rows="3"
                                data-plot-scene-field="${escapeHtml(sc.id)}:plot"
                                placeholder="写这一幕谁想做什么、遇到什么阻挠、设定规则或道具如何发挥作用…"
                              >${escapeHtml(sc.plot || '')}</textarea>
                            </div>
                            <div class="form-field">
                              <label>转折与情绪落点</label>
                              <input
                                type="text"
                                class="input-control"
                                data-plot-scene-field="${escapeHtml(sc.id)}:turn"
                                value="${escapeHtml(sc.turn || '')}"
                                placeholder="这一幕结束时局势改变了什么？"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>

      <!-- 区块三：章级收束与排章同步字段 -->
      <section class="plot-card plot-wrap-section">
        <button type="button" class="plot-wrap-toggle" data-plot-toggle-wrap aria-expanded="${plotUi.showWrap ? 'true' : 'false'}">
          <span class="plot-sec-title">章级收束与排章字段</span>
          <span class="plot-pane-tip">${plotUi.showWrap ? '收起 ▴' : '展开编辑梗概 / 目标冲突 / 信息差 / 章末钩子 ▾'}</span>
        </button>
        ${
          plotUi.showWrap
            ? `
              <div class="plot-wrap-body">
                <div class="form-field">
                  <label>本章梗概</label>
                  <textarea class="textarea-control" rows="2" data-plot-ch-field="summary" placeholder="一句话概括本章核心推进…">${escapeHtml(ch.summary || '')}</textarea>
                </div>
                <div class="form-field">
                  <label>目标 → 冲突 → 结果（同步到排章节拍卡）</label>
                  <textarea class="textarea-control" rows="2" data-plot-ch-field="goalConflictOutcome" placeholder="人物想做什么 → 遇到什么阻力/意外 → 本章落点">${escapeHtml(ch.goalConflictOutcome || '')}</textarea>
                </div>
                <div class="plot-wrap-two-col">
                  <div class="form-field">
                    <label>信息差变化</label>
                    <textarea class="textarea-control" rows="2" data-plot-ch-field="infoGapShift" placeholder="谁知道了什么？谁仍被蒙在鼓里？">${escapeHtml(ch.infoGapShift || '')}</textarea>
                  </div>
                  <div class="form-field">
                    <label>期待感与章末钩子</label>
                    <textarea class="textarea-control" rows="2" data-plot-ch-field="hook" placeholder="章末留下什么悬念诱使读者点开下一章？">${escapeHtml(ch.hook || '')}</textarea>
                  </div>
                </div>
              </div>
            `
            : ''
        }
      </section>
    </div>
  `;
}

export function renderPlotStudioView(container, state, actions) {
  const outline = state.outline || createEmptyOutline();
  const plotUi = resolvePlotUi(state);
  const cardIndex = buildCardIndex(state.cards);
  const ctx = resolveScopeContext(outline, plotUi);
  const activeChapter = ctx.mode === 'chapter' ? ctx.chapter : null;

  let mainStageHtml = '';
  if (ctx.mode === 'overview') {
    mainStageHtml = renderOverviewStageMarkup(outline, state, plotUi);
  } else if (ctx.mode === 'part') {
    mainStageHtml = renderPartStageMarkup(outline, plotUi, ctx);
  } else if (ctx.mode === 'volume') {
    mainStageHtml = renderVolumeStageMarkup(ctx, plotUi, cardIndex);
  } else {
    mainStageHtml = `
      <div class="plot-mobile-subbar">
        <button type="button" class="btn btn-sm" data-plot-open-left-drawer>☰ 部 / 卷 / 章</button>
        <span class="plot-mobile-subbar-title">${escapeHtml(`第${activeChapter.number}章 · ${activeChapter.title}`)}</span>
        <button type="button" class="btn btn-primary btn-sm" data-plot-open-right-drawer>+ 卡片池</button>
      </div>
      <div class="plot-studio-grid">
        <section class="plot-center-pane" aria-label="当前章节剧情构建台">
          ${renderChapterCenterMarkup(outline, state, plotUi, ctx, cardIndex)}
        </section>
        <aside class="plot-pool-pane" aria-label="全库卡片池">
          ${renderPoolPaneMarkup(state, plotUi, activeChapter, false)}
        </aside>
      </div>
    `;
  }

  container.innerHTML = `
    <div class="plot-studio-shell">
      ${mainStageHtml}
      ${
        plotUi.leftDrawerOpen || plotUi.rightDrawerOpen
          ? '<div class="plot-drawer-backdrop" data-plot-close-drawers></div>'
          : ''
      }
      ${
        plotUi.leftDrawerOpen
          ? `<div class="plot-mobile-drawer is-left" role="dialog" aria-label="部卷章目录">${renderMobileTreeDrawerMarkup(outline, state, plotUi)}</div>`
          : ''
      }
      ${
        plotUi.rightDrawerOpen
          ? `<div class="plot-mobile-drawer is-right" role="dialog" aria-label="全库卡片池">${renderPoolPaneMarkup(state, plotUi, activeChapter, true)}</div>`
          : ''
      }
      ${renderPeekDrawerMarkup(state, plotUi, activeChapter, cardIndex)}
    </div>
  `;

  bindPlotStudioEvents(container, state, actions, outline, plotUi, ctx, cardIndex);
}

function bindPoolDragAndClick(root, state, actions, plotUi, outline, ctx) {
  root.querySelectorAll('[data-plot-drag-card]').forEach((el) => {
    el.addEventListener('dragstart', (e) => {
      const [typeKey, cardId] = String(el.dataset.plotDragCard || '').split(':');
      if (!typeKey || !cardId) return;
      draggingCardRef = { typeKey, cardId };
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('application/json', JSON.stringify(draggingCardRef));
        e.dataTransfer.setData('text/plain', `${typeKey}:${cardId}`);
      }
    });
    el.addEventListener('dragend', () => {
      draggingCardRef = null;
      root.querySelectorAll('.is-dragover').forEach((n) => n.classList.remove('is-dragover'));
    });
  });

  root.querySelectorAll('[data-plot-add-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!ctx?.chapter) return;
      const [typeKey, cardId] = String(btn.dataset.plotAddChapter || '').split(':');
      if (!typeKey || !cardId) return;
      const { nextOutline } = upsertChapterCardSlot(outline, ctx.chapter.id, { typeKey, cardId });
      actions.updateOutline(nextOutline, { undoLabel: '放入卡片到章节', toast: '已放入当前章节卡槽' });
    });
  });

  root.querySelectorAll('[data-plot-add-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!ctx?.chapter) return;
      const targetSceneId = plotUi.activeSceneId || ctx.chapter.scenes?.[0]?.id;
      if (!targetSceneId) return;
      const [typeKey, cardId] = String(btn.dataset.plotAddScene || '').split(':');
      if (!typeKey || !cardId) return;
      const { nextOutline, active } = toggleSceneCardRef(
        outline,
        ctx.chapter.id,
        targetSceneId,
        { typeKey, cardId }
      );
      actions.updateOutline(nextOutline, {
        undoLabel: active ? '加入场景卡片' : '移出场景卡片',
        toast: active ? '已加入当前场景并同步入章卡槽' : '已从当前场景移出'
      });
    });
  });

  root.querySelectorAll('[data-plot-peek]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [typeKey, cardId] = String(btn.dataset.plotPeek || '').split(':');
      if (!typeKey || !cardId) return;
      plotUi.peekCard = { typeKey, cardId };
      actions.rerenderCurrentView();
    });
  });
}

function bindDrawerTreeEvents(root, outline, plotUi, actions) {
  root.querySelectorAll('[data-plot-toggle-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = findOutlineNode(outline, 'part', btn.dataset.plotTogglePart);
      if (!found?.part) return;
      const { nextOutline } = updateOutlineNode(outline, 'part', found.part.id, {
        collapsed: !found.part.collapsed
      });
      actions.updateOutline(nextOutline);
    });
  });

  root.querySelectorAll('[data-plot-toggle-vol]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const found = findOutlineNode(outline, 'volume', btn.dataset.plotToggleVol);
      if (!found?.volume) return;
      const { nextOutline } = updateOutlineNode(outline, 'volume', found.volume.id, {
        collapsed: !found.volume.collapsed
      });
      actions.updateOutline(nextOutline);
    });
  });

  root.querySelectorAll('[data-plot-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [kind, id = ''] = String(btn.dataset.plotNav || '').split(':');
      plotUi.leftDrawerOpen = false;
      actions.openPlotScope?.(kind || 'overview', id);
    });
  });
}

function readDraggedCardRef(e) {
  if (draggingCardRef?.typeKey && draggingCardRef?.cardId) return draggingCardRef;
  try {
    const rawJson = e.dataTransfer?.getData('application/json');
    if (rawJson) {
      const parsed = JSON.parse(rawJson);
      if (parsed?.typeKey && parsed?.cardId) return parsed;
    }
    const rawText = e.dataTransfer?.getData('text/plain');
    if (rawText && rawText.includes(':')) {
      const [typeKey, cardId] = rawText.split(':');
      if (typeKey && cardId) return { typeKey, cardId };
    }
  } catch {
    // ignore transfer read errors
  }
  return null;
}

function bindPlotStudioEvents(container, state, actions, outline, plotUi, ctx, cardIndex) {
  container.querySelectorAll('[data-plot-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [kind, id = ''] = String(btn.dataset.plotNav || '').split(':');
      plotUi.leftDrawerOpen = false;
      plotUi.rightDrawerOpen = false;
      actions.openPlotScope?.(kind || 'overview', id);
    });
  });

  container.querySelectorAll('[data-plot-open-left-drawer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.leftDrawerOpen = true;
      plotUi.rightDrawerOpen = false;
      actions.rerenderCurrentView();
    });
  });

  container.querySelectorAll('[data-plot-open-right-drawer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.rightDrawerOpen = true;
      plotUi.leftDrawerOpen = false;
      actions.rerenderCurrentView();
    });
  });

  container.querySelectorAll('[data-plot-close-drawers]').forEach((el) => {
    el.addEventListener('click', () => {
      plotUi.leftDrawerOpen = false;
      plotUi.rightDrawerOpen = false;
      actions.rerenderCurrentView();
    });
  });

  container.querySelectorAll('[data-plot-close-peek]').forEach((el) => {
    el.addEventListener('click', () => {
      plotUi.peekCard = null;
      actions.rerenderCurrentView();
    });
  });

  container.querySelectorAll('[data-plot-open-full-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [typeKey, cardId] = String(btn.dataset.plotOpenFullCard || '').split(':');
      if (typeKey && cardId) actions.openCard(typeKey, cardId);
    });
  });

  container.querySelectorAll('[data-plot-seed-beats]').forEach((btn) => {
    btn.addEventListener('click', () => actions.seedOutlineFromCurrentBeats?.());
  });

  container.querySelectorAll('[data-plot-quick-init-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { nextOutline, part } = addPart(outline, { title: '第一部' });
      const volRes = addVolume(nextOutline, part.id, { title: '第一卷' });
      const chRes = addChapter(volRes.nextOutline, volRes.volume.id, { title: '第一章 · 开篇' });
      plotUi.selectedKind = 'chapter';
      plotUi.selectedPartId = part.id;
      plotUi.selectedVolumeId = volRes.volume.id;
      plotUi.selectedChapterId = chRes.chapter.id;
      plotUi.activeSceneId = chRes.chapter.scenes[0]?.id || '';
      actions.updateOutline(chRes.nextOutline, {
        undoLabel: '初始化卷章骨架',
        toast: '已创建「第一部 › 第一卷 › 第 1 章」'
      });
    });
  });

  // 节点行内创建表单（部 / 卷 / 章）
  container.querySelectorAll('[data-plot-open-inline]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.inlineAdd = {
        kind: btn.dataset.plotOpenInline,
        parentId: btn.dataset.parentId || null
      };
      actions.rerenderCurrentView();
      setTimeout(() => {
        container.querySelector('[data-plot-inline-form] input[name="title"]')?.focus();
      }, 0);
    });
  });

  container.querySelectorAll('[data-plot-cancel-inline]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.inlineAdd = null;
      actions.rerenderCurrentView();
    });
  });

  container.querySelectorAll('[data-plot-inline-form]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = form.querySelector('input[name="title"]')?.value?.trim();
      if (!title || !plotUi.inlineAdd) return;
      const spec = plotUi.inlineAdd;
      plotUi.inlineAdd = null;

      if (spec.kind === 'part') {
        const { nextOutline, part } = addPart(outline, { title });
        const withVol = addVolume(nextOutline, part.id, { title: '第一卷' });
        plotUi.selectedKind = 'part';
        plotUi.selectedPartId = part.id;
        plotUi.selectedVolumeId = '';
        plotUi.selectedChapterId = '';
        actions.updateOutline(withVol.nextOutline, {
          undoLabel: `新建部「${title}」`,
          toast: `已新建「${part.title}」`
        });
      } else if (spec.kind === 'volume') {
        const { nextOutline, volume } = addVolume(outline, spec.parentId, { title });
        plotUi.selectedKind = 'volume';
        plotUi.selectedPartId = spec.parentId;
        plotUi.selectedVolumeId = volume.id;
        plotUi.selectedChapterId = '';
        actions.updateOutline(nextOutline, {
          undoLabel: `新建卷「${title}」`,
          toast: `已新建「${volume.title}」`
        });
      } else if (spec.kind === 'chapter') {
        const volFound = findOutlineNode(outline, 'volume', spec.parentId);
        const { nextOutline, chapter } = addChapter(outline, spec.parentId, { title });
        plotUi.selectedKind = 'chapter';
        plotUi.selectedPartId = volFound?.part?.id || '';
        plotUi.selectedVolumeId = spec.parentId;
        plotUi.selectedChapterId = chapter.id;
        plotUi.activeSceneId = chapter.scenes[0]?.id || '';
        actions.updateOutline(nextOutline, {
          undoLabel: `新建章节「${title}」`,
          toast: `已新建第 ${chapter.number} 章「${chapter.title}」`
        });
      }
    });
  });

  // 部 / 卷字段原地编辑（无刷新闪烁，并同步左侧侧栏文本）
  container.querySelectorAll('[data-plot-node-field]').forEach((el) => {
    el.addEventListener('input', (e) => {
      const [kind, id, field] = String(el.dataset.plotNodeField || '').split(':');
      const found = findOutlineNode(outline, kind, id);
      const target = kind === 'part' ? found?.part : kind === 'volume' ? found?.volume : null;
      if (!target) return;
      target[field] = e.target.value;
      if (field === 'title') {
        const sideSelector =
          kind === 'part'
            ? `[data-sidebar-select-part="${CSS.escape(id)}"] .splot-label`
            : `[data-sidebar-select-vol$=":${CSS.escape(id)}"] .splot-label`;
        const sideLabel = document.querySelector(sideSelector);
        if (sideLabel) sideLabel.textContent = target.title || '(未命名)';
      }
      actions.saveOutlineQuiet?.();
    });
  });

  // 上下移与删除（部 / 卷 / 章）
  container.querySelectorAll('[data-plot-move-node]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [kind, id, dirStr] = String(btn.dataset.plotMoveNode || '').split(':');
      const { nextOutline, moved } = moveOutlineNode(outline, kind, id, Number(dirStr));
      if (moved) actions.updateOutline(nextOutline, { undoLabel: '调整目录顺序' });
    });
  });

  container.querySelectorAll('[data-plot-del-node]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [kind, id] = String(btn.dataset.plotDelNode || '').split(':');
      const beforeFound = findOutlineNode(outline, kind, id);
      const { nextOutline, removed } = deleteOutlineNode(outline, kind, id);

      if (kind === 'part' && plotUi.selectedPartId === id) {
        plotUi.selectedKind = 'overview';
        plotUi.selectedPartId = '';
        plotUi.selectedVolumeId = '';
        plotUi.selectedChapterId = '';
      } else if (kind === 'volume' && plotUi.selectedVolumeId === id) {
        plotUi.selectedKind = beforeFound?.part ? 'part' : 'overview';
        plotUi.selectedPartId = beforeFound?.part?.id || '';
        plotUi.selectedVolumeId = '';
        plotUi.selectedChapterId = '';
      } else if (kind === 'chapter' && plotUi.selectedChapterId === id) {
        plotUi.selectedKind = beforeFound?.volume ? 'volume' : 'overview';
        plotUi.selectedPartId = beforeFound?.part?.id || '';
        plotUi.selectedVolumeId = beforeFound?.volume?.id || '';
        plotUi.selectedChapterId = '';
        plotUi.activeSceneId = '';
      }

      actions.updateOutline(nextOutline, {
        undoLabel: `删除「${removed?.title || '目录节点'}」`,
        toast: `已移除「${removed?.title || '目录节点'}」`,
        allowUndoToast: true
      });
    });
  });

  // 移动端目录抽屉事件
  container.querySelectorAll('[data-plot-tree-filter]').forEach((input) => {
    input.addEventListener('input', (e) => {
      plotUi.treeFilter = e.target.value;
      const listEl = input.closest('.plot-tree-pane-inner')?.querySelector('#plot-drawer-tree-list');
      if (listEl) {
        listEl.innerHTML = renderTreeListMarkup(outline, plotUi);
        bindDrawerTreeEvents(listEl, outline, plotUi, actions);
      }
    });
  });
  const drawerTreeEl = container.querySelector('#plot-drawer-tree-list');
  if (drawerTreeEl) {
    bindDrawerTreeEvents(drawerTreeEl, outline, plotUi, actions);
  }

  // 右侧卡片池过滤与拖拽
  container.querySelectorAll('[data-plot-pool-query]').forEach((input) => {
    input.addEventListener('input', (e) => {
      plotUi.poolQuery = e.target.value;
      const listEl = input.closest('.plot-pool-pane-inner')?.querySelector('#plot-pool-list');
      if (listEl) {
        listEl.innerHTML = renderPoolListMarkup(state, plotUi, ctx?.chapter || null);
        bindPoolDragAndClick(listEl, state, actions, plotUi, outline, ctx);
      }
    });
  });

  container.querySelectorAll('[data-plot-pool-deck]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.poolDeck = btn.dataset.plotPoolDeck || 'all';
      actions.rerenderCurrentView();
    });
  });

  container.querySelectorAll('[data-plot-pool-unslotted]').forEach((cb) => {
    cb.addEventListener('change', (e) => {
      plotUi.poolOnlyUnslotted = Boolean(e.target.checked);
      actions.rerenderCurrentView();
    });
  });

  bindPoolDragAndClick(container, state, actions, plotUi, outline, ctx);

  if (ctx.mode !== 'chapter' || !ctx.chapter) return;
  const ch = ctx.chapter;

  const refreshLiveTabooDom = () => {
    const hits = checkTabooWords(collectChapterTabooText(ch), state.dictionary?.tabooWords || []);
    const words = hits.map((h) => h.word).filter(Boolean).join('、');
    const cls = hits.length > 0 ? 'plot-taboo-badge is-warn' : 'plot-taboo-badge is-ok';
    const text = hits.length > 0 ? `⚠ 命中避讳词：${words}` : '✓ 避讳词通过';
    const badge = document.getElementById('plot-taboo-badge');
    if (badge) {
      badge.className = cls;
      badge.textContent = text;
    }
    const focusBadge = container.querySelector('[data-plot-focus-taboo]');
    if (focusBadge) {
      focusBadge.className = cls;
      focusBadge.textContent = text;
    }
  };

  container.querySelectorAll('[data-plot-toggle-focus]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.focusMode = !plotUi.focusMode;
      actions.rerenderCurrentView?.();
    });
  });

  container.querySelector('[data-plot-ch-status]')?.addEventListener('change', (e) => {
    const { nextOutline } = updateOutlineNode(outline, 'chapter', ch.id, { status: e.target.value });
    actions.updateOutline(nextOutline, {
      undoLabel: '修改章节状态',
      toast: `章节状态已切换为「${e.target.value}」`
    });
  });

  container.querySelector('[data-plot-ch-number]')?.addEventListener('change', (e) => {
    const num = Math.max(1, Math.round(Number(e.target.value) || ch.number));
    const { nextOutline } = updateOutlineNode(outline, 'chapter', ch.id, { number: num });
    actions.updateOutline(nextOutline, { undoLabel: '修改章号' });
  });

  container.querySelectorAll('[data-plot-ch-field]').forEach((el) => {
    el.addEventListener('input', (e) => {
      const field = el.dataset.plotChField;
      ch[field] = e.target.value;
      ch.updatedAt = new Date().toISOString();
      if (field === 'title') {
        const sideLabel = document.querySelector(`[data-sidebar-select-chap="${CSS.escape(ch.id)}"] .splot-label`);
        if (sideLabel) sideLabel.textContent = `第${ch.number}章 · ${ch.title || '(未命名)'}`;
      }
      refreshLiveTabooDom();
      actions.saveOutlineQuiet?.();
    });
  });

  container.querySelector('[data-plot-sync-beat]')?.addEventListener('click', () => {
    actions.syncChapterWithBeat?.(ch.id, ctx.volume?.title || '');
  });
  container.querySelector('[data-plot-pull-beat]')?.addEventListener('click', () => {
    actions.pullBeatForChapter?.(ch.id);
  });
  container.querySelector('[data-plot-goto-beats]')?.addEventListener('click', () => {
    actions.setView('beats');
  });

  const dropZone = container.querySelector('[data-chapter-dropzone]');
  if (dropZone) {
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('is-dragover');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('is-dragover'));
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('is-dragover');
      const ref = readDraggedCardRef(e);
      if (ref) {
        const { nextOutline } = upsertChapterCardSlot(outline, ch.id, ref);
        const cardTitle = cardIndex.get(ref.cardId)?.title || '卡片';
        actions.updateOutline(nextOutline, {
          undoLabel: `放入「${cardTitle}」`,
          toast: `已将「${cardTitle}」放入本章`
        });
      }
    });
  }

  container.querySelectorAll('[data-plot-slot-note]').forEach((el) => {
    el.addEventListener('input', (e) => {
      const slot = ch.cardSlots.find((s) => s.cardId === el.dataset.plotSlotNote);
      if (slot) {
        slot.roleNote = e.target.value;
        ch.updatedAt = new Date().toISOString();
        refreshLiveTabooDom();
        actions.saveOutlineQuiet?.();
      }
    });
  });

  container.querySelectorAll('[data-plot-slot-clue-action]').forEach((el) => {
    el.addEventListener('change', (e) => {
      const { nextOutline } = upsertChapterCardSlot(outline, ch.id, {
        typeKey: 'clue',
        cardId: el.dataset.plotSlotClueAction,
        clueAction: e.target.value
      });
      actions.updateOutline(nextOutline, {
        undoLabel: '调整伏笔在本章动作',
        toast: '已更新该伏笔在本章的埋/收角色'
      });
    });
  });

  container.querySelectorAll('[data-plot-remove-slot]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cardId = btn.dataset.plotRemoveSlot;
      if (plotUi.peekCard?.cardId === cardId) plotUi.peekCard = null;
      const { nextOutline } = removeChapterCardSlot(outline, ch.id, cardId);
      actions.updateOutline(nextOutline, { undoLabel: '移出章节卡片', toast: '已从本章卡槽移出' });
    });
  });

  container.querySelectorAll('[data-plot-new-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { nextOutline, scene } = addChapterScene(outline, ch.id);
      plotUi.activeSceneId = scene.id;
      actions.updateOutline(nextOutline, { undoLabel: '添加剧情场景' });
    });
  });

  container.querySelectorAll('[data-plot-focus-scene]').forEach((el) => {
    el.addEventListener('mousedown', () => {
      plotUi.activeSceneId = el.dataset.plotFocusScene;
    });
  });

  container.querySelectorAll('[data-scene-box]').forEach((box) => {
    box.addEventListener('dragover', (e) => {
      e.preventDefault();
      box.classList.add('is-dragover');
    });
    box.addEventListener('dragleave', () => box.classList.remove('is-dragover'));
    box.addEventListener('drop', (e) => {
      e.preventDefault();
      box.classList.remove('is-dragover');
      const ref = readDraggedCardRef(e);
      if (ref) {
        const sceneId = box.dataset.sceneBox;
        const { nextOutline } = toggleSceneCardRef(outline, ch.id, sceneId, ref, true);
        const cardTitle = cardIndex.get(ref.cardId)?.title || '卡片';
        plotUi.activeSceneId = sceneId;
        actions.updateOutline(nextOutline, {
          undoLabel: `放入「${cardTitle}」到场景`,
          toast: `已将「${cardTitle}」加入该场景并同步入章卡槽`
        });
      }
    });
  });

  container.querySelectorAll('[data-plot-scene-field]').forEach((el) => {
    const [sceneId, field] = String(el.dataset.plotSceneField || '').split(':');
    const isSelect = el.tagName === 'SELECT';
    el.addEventListener(isSelect ? 'change' : 'input', (e) => {
      const sc = ch.scenes.find((s) => s.id === sceneId);
      if (!sc) return;
      if (isSelect) {
        const { nextOutline } = updateChapterScene(outline, ch.id, sceneId, { [field]: e.target.value });
        actions.updateOutline(nextOutline, { undoLabel: '修改场景地点' });
      } else {
        sc[field] = e.target.value;
        ch.updatedAt = new Date().toISOString();
        refreshLiveTabooDom();
        actions.saveOutlineQuiet?.();
      }
    });
  });

  container.querySelectorAll('[data-plot-move-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [sceneId, dirStr] = String(btn.dataset.plotMoveScene || '').split(':');
      const { nextOutline, moved } = moveChapterScene(outline, ch.id, sceneId, Number(dirStr));
      if (moved) actions.updateOutline(nextOutline, { undoLabel: '调整场景顺序' });
    });
  });

  container.querySelectorAll('[data-plot-del-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const { nextOutline } = deleteChapterScene(outline, ch.id, btn.dataset.plotDelScene);
      if (plotUi.activeSceneId === btn.dataset.plotDelScene) plotUi.activeSceneId = '';
      actions.updateOutline(nextOutline, { undoLabel: '删除场景', allowUndoToast: true, toast: '已删除该场景' });
    });
  });

  container.querySelectorAll('[data-plot-remove-scene-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [sceneId, cardId] = String(btn.dataset.plotRemoveSceneCard || '').split(':');
      const { nextOutline } = toggleSceneCardRef(
        outline,
        ch.id,
        sceneId,
        { typeKey: 'char', cardId },
        false
      );
      actions.updateOutline(nextOutline, { undoLabel: '从场景移出卡片' });
    });
  });

  container.querySelectorAll('[data-plot-toggle-scene-picker]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const scId = btn.dataset.plotToggleScenePicker;
      plotUi.scenePickerId = plotUi.scenePickerId === scId ? null : scId;
      actions.rerenderCurrentView();
    });
  });

  container.querySelectorAll('[data-plot-pick-scene-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [sceneId, typeKey, cardId] = String(btn.dataset.plotPickSceneCard || '').split(':');
      const { nextOutline } = toggleSceneCardRef(outline, ch.id, sceneId, { typeKey, cardId });
      actions.updateOutline(nextOutline, { undoLabel: '调整场景出场卡' });
    });
  });

  container.querySelector('[data-plot-toggle-wrap]')?.addEventListener('click', () => {
    plotUi.showWrap = !plotUi.showWrap;
    actions.rerenderCurrentView();
  });
}
