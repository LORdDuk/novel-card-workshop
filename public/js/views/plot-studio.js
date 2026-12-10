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
  return state.plotUi;
}

function getSelectedChapterContext(outline, plotUi) {
  let ctx = plotUi.selectedChapterId
    ? findOutlineNode(outline, 'chapter', plotUi.selectedChapterId)
    : null;
  if (!ctx) {
    const first = findFirstChapter(outline);
    if (first) {
      plotUi.selectedChapterId = first.chapter.id;
      ctx = findOutlineNode(outline, 'chapter', first.chapter.id);
    } else {
      plotUi.selectedChapterId = '';
    }
  }
  if (ctx?.chapter) {
    const scenes = ctx.chapter.scenes || [];
    if (!scenes.some((s) => s.id === plotUi.activeSceneId)) {
      plotUi.activeSceneId = scenes[0]?.id || '';
    }
  } else {
    plotUi.activeSceneId = '';
  }
  return ctx;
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
        <p class="plot-muted-copy">点击上方「+ 新建部」，或下方从现有节拍卡一键生成骨架。</p>
      </div>
    `;
  }

  return parts
    .map((part, pIdx) => {
      const partMatch = !q || String(part.title || '').toLowerCase().includes(q);
      const volumes = Array.isArray(part.volumes) ? part.volumes : [];
      const partEditing =
        plotUi.editingNode?.kind === 'part' && plotUi.editingNode?.id === part.id;

      const volumesHtml = part.collapsed
        ? ''
        : `
          <div class="plot-tree-volumes">
            ${
              plotUi.inlineAdd?.kind === 'volume' && plotUi.inlineAdd?.parentId === part.id
                ? `
                  <form class="plot-inline-form" data-plot-inline-form>
                    <input type="text" name="title" class="input-control plot-inline-input" placeholder="输入卷名，如：第一卷" required />
                    <button type="submit" class="btn btn-primary btn-sm">建卷</button>
                    <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>取消</button>
                  </form>
                `
                : ''
            }
            ${
              volumes.length === 0
                ? '<div class="plot-tree-hint">本部分卷为空，点「+ 卷」创建</div>'
                : volumes
                    .map((vol, vIdx) => {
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
                      const volEditing =
                        plotUi.editingNode?.kind === 'volume' && plotUi.editingNode?.id === vol.id;

                      return `
                        <div class="plot-vol-box">
                          <div class="plot-vol-head">
                            ${
                              volEditing
                                ? `
                                  <form class="plot-inline-form is-tight" data-plot-rename-form="volume:${escapeHtml(vol.id)}">
                                    <input type="text" name="title" class="input-control plot-inline-input" value="${escapeHtml(vol.title)}" required />
                                    <button type="submit" class="btn btn-primary btn-sm">存</button>
                                    <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-rename>×</button>
                                  </form>
                                `
                                : `
                                  <button type="button" class="plot-tree-toggle" data-plot-toggle-vol="${escapeHtml(vol.id)}">
                                    <span class="plot-caret">${vol.collapsed ? '▸' : '▾'}</span>
                                    <span class="plot-vol-name">${escapeHtml(vol.title)}</span>
                                  </button>
                                  <div class="plot-node-actions">
                                    <button type="button" class="plot-mini-btn" data-plot-open-inline="chapter" data-parent-id="${escapeHtml(vol.id)}" title="在本卷下新建章节">+ 章</button>
                                    <button type="button" class="plot-mini-btn" data-plot-start-rename="volume:${escapeHtml(vol.id)}" title="重命名卷">改</button>
                                    <button type="button" class="plot-mini-btn" data-plot-move-node="volume:${escapeHtml(vol.id)}:-1" ${vIdx === 0 ? 'disabled' : ''} title="上移">↑</button>
                                    <button type="button" class="plot-mini-btn" data-plot-move-node="volume:${escapeHtml(vol.id)}:1" ${vIdx === volumes.length - 1 ? 'disabled' : ''} title="下移">↓</button>
                                    <button type="button" class="plot-mini-btn is-danger" data-plot-del-node="volume:${escapeHtml(vol.id)}" title="删除卷">删</button>
                                  </div>
                                `
                            }
                          </div>
                          ${
                            plotUi.inlineAdd?.kind === 'chapter' && plotUi.inlineAdd?.parentId === vol.id
                              ? `
                                <form class="plot-inline-form" data-plot-inline-form>
                                  <input type="text" name="title" class="input-control plot-inline-input" placeholder="输入章节标题…" required />
                                  <button type="submit" class="btn btn-primary btn-sm">建章</button>
                                  <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>×</button>
                                </form>
                              `
                              : ''
                          }
                          ${
                            vol.collapsed
                              ? ''
                              : `
                                <div class="plot-chap-list">
                                  ${
                                    visibleChaps.length === 0
                                      ? '<div class="plot-tree-hint">本卷暂无章节</div>'
                                      : visibleChaps
                                          .map((ch) => {
                                            const active = ch.id === plotUi.selectedChapterId;
                                            const slotCount = ch.cardSlots?.length || 0;
                                            const sceneCount = ch.scenes?.length || 0;
                                            return `
                                              <button
                                                type="button"
                                                class="plot-chap-item${active ? ' is-active' : ''}"
                                                data-plot-select-chapter="${escapeHtml(ch.id)}"
                                              >
                                                <div class="plot-chap-title-row">
                                                  <span class="plot-status-dot" data-ch-status="${escapeHtml(ch.status)}"></span>
                                                  <span class="plot-chap-title">第${escapeHtml(ch.number)}章 · ${escapeHtml(ch.title)}</span>
                                                </div>
                                                <div class="plot-chap-meta tabular-nums">
                                                  <span>${slotCount} 卡</span>
                                                  <span>·</span>
                                                  <span>${sceneCount} 场</span>
                                                  ${ch.linkedBeatId ? '<span>· 🔗拍</span>' : ''}
                                                </div>
                                              </button>
                                            `;
                                          })
                                          .join('')
                                  }
                                </div>
                              `
                          }
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        `;

      return `
        <section class="plot-part-box">
          <div class="plot-part-head">
            ${
              partEditing
                ? `
                  <form class="plot-inline-form is-tight" data-plot-rename-form="part:${escapeHtml(part.id)}">
                    <input type="text" name="title" class="input-control plot-inline-input" value="${escapeHtml(part.title)}" required />
                    <button type="submit" class="btn btn-primary btn-sm">存</button>
                    <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-rename>×</button>
                  </form>
                `
                : `
                  <button type="button" class="plot-tree-toggle" data-plot-toggle-part="${escapeHtml(part.id)}">
                    <span class="plot-caret">${part.collapsed ? '▸' : '▾'}</span>
                    <span class="plot-part-name">${escapeHtml(part.title)}</span>
                  </button>
                  <div class="plot-node-actions">
                    <button type="button" class="plot-mini-btn" data-plot-open-inline="volume" data-parent-id="${escapeHtml(part.id)}" title="在该部下新建卷">+ 卷</button>
                    <button type="button" class="plot-mini-btn" data-plot-start-rename="part:${escapeHtml(part.id)}" title="重命名部">改</button>
                    <button type="button" class="plot-mini-btn" data-plot-move-node="part:${escapeHtml(part.id)}:-1" ${pIdx === 0 ? 'disabled' : ''} title="上移">↑</button>
                    <button type="button" class="plot-mini-btn" data-plot-move-node="part:${escapeHtml(part.id)}:1" ${pIdx === parts.length - 1 ? 'disabled' : ''} title="下移">↓</button>
                    <button type="button" class="plot-mini-btn is-danger" data-plot-del-node="part:${escapeHtml(part.id)}" title="删除部">删</button>
                  </div>
                `
            }
          </div>
          ${volumesHtml}
        </section>
      `;
    })
    .join('');
}

function renderTreePaneMarkup(outline, state, plotUi, isDrawer = false) {
  const beatCount = (state.cards?.beat || []).length;
  return `
    <div class="plot-pane-inner plot-tree-pane-inner">
      <div class="plot-pane-head">
        <div class="plot-pane-head-row">
          <h2 class="plot-pane-title">部 · 卷 · 章目录</h2>
          <div class="plot-pane-head-btns">
            <button type="button" class="btn btn-sm" data-plot-open-inline="part">+ 新建部</button>
            ${
              isDrawer
                ? '<button type="button" class="btn btn-sm btn-ghost" data-plot-close-drawers>关闭</button>'
                : ''
            }
          </div>
        </div>
        <input
          type="search"
          class="input-control plot-search-input"
          data-plot-tree-filter
          value="${escapeHtml(plotUi.treeFilter || '')}"
          placeholder="筛选部 / 卷 / 章标题…"
          aria-label="筛选部卷章标题"
        />
        ${
          plotUi.inlineAdd?.kind === 'part'
            ? `
              <form class="plot-inline-form" data-plot-inline-form>
                <input type="text" name="title" class="input-control plot-inline-input" placeholder="输入部标题，如：第一部" required />
                <button type="submit" class="btn btn-primary btn-sm">确定</button>
                <button type="button" class="btn btn-sm btn-ghost" data-plot-cancel-inline>取消</button>
              </form>
            `
            : ''
        }
      </div>

      <div class="plot-pane-scroll" id="plot-tree-list">
        ${renderTreeListMarkup(outline, plotUi)}
      </div>

      <div class="plot-pane-foot">
        ${
          beatCount > 0
            ? `<button type="button" class="btn btn-sm plot-full-btn" data-plot-seed-beats>从现有节拍（${beatCount} 张）生成目录</button>`
            : '<div class="plot-tree-hint">点选章节后，从右侧卡片池放入卡片</div>'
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

function renderCenterPaneMarkup(outline, state, plotUi, ctx, cardIndex) {
  if (!ctx?.chapter) {
    const beatCount = (state.cards?.beat || []).length;
    return `
      <div class="plot-center-empty">
        <div class="plot-empty-card">
          <h2>卷章剧情台</h2>
          <p>按「部 → 卷 → 章」组织整本书，把人物、地域、势力、规则与伏笔卡片拖进指定章节来编排分场剧情。</p>
          <div class="plot-empty-actions">
            ${
              beatCount > 0
                ? `<button type="button" class="btn btn-primary" data-plot-seed-beats>按现有分卷与节拍（${beatCount} 张）一键生成目录</button>`
                : ''
            }
            <button type="button" class="btn${beatCount > 0 ? '' : ' btn-primary'}" data-plot-quick-init-part>新建第一部与第一章</button>
          </div>
        </div>
      </div>
    `;
  }

  const { part, volume, chapter: ch } = ctx;
  const locCards = state.cards?.loc || [];
  const linkedBeat = ch.linkedBeatId
    ? (state.cards?.beat || []).find((b) => b.id === ch.linkedBeatId) || null
    : null;
  const stats = getOutlineStats(outline);

  return `
    <div class="plot-center-inner">
      <!-- 章头：面包屑、标题、状态、节拍同步、避讳词 -->
      <section class="plot-card plot-chapter-header">
        <div class="plot-chapter-crumb-row">
          <div class="plot-breadcrumb">
            <span>${escapeHtml(part.title)}</span>
            <span aria-hidden="true">›</span>
            <span>${escapeHtml(volume.title)}</span>
            <span aria-hidden="true">›</span>
            <span class="plot-crumb-current">第 ${escapeHtml(ch.number)} 章</span>
            <span class="plot-crumb-stats tabular-nums">（全书 ${stats.partCount} 部 · ${stats.volumeCount} 卷 · ${stats.chapterCount} 章）</span>
          </div>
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
          <button type="button" class="btn btn-primary btn-sm" data-plot-add-scene>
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
  const ctx = getSelectedChapterContext(outline, plotUi);
  const activeChapter = ctx?.chapter || null;

  container.innerHTML = `
    <div class="plot-studio-shell">
      <div class="plot-mobile-subbar">
        <button type="button" class="btn btn-sm" data-plot-open-left-drawer>☰ 卷章目录</button>
        <span class="plot-mobile-subbar-title">${activeChapter ? escapeHtml(`第${activeChapter.number}章 · ${activeChapter.title}`) : '卷章剧情台'}</span>
        <button type="button" class="btn btn-primary btn-sm" data-plot-open-right-drawer>+ 卡片池</button>
      </div>

      <div class="plot-studio-grid">
        <aside class="plot-tree-pane" aria-label="部卷章目录树">
          ${renderTreePaneMarkup(outline, state, plotUi, false)}
        </aside>
        <section class="plot-center-pane" aria-label="当前章节剧情构建台">
          ${renderCenterPaneMarkup(outline, state, plotUi, ctx, cardIndex)}
        </section>
        <aside class="plot-pool-pane" aria-label="全库卡片池">
          ${renderPoolPaneMarkup(state, plotUi, activeChapter, false)}
        </aside>
      </div>

      ${
        plotUi.leftDrawerOpen || plotUi.rightDrawerOpen
          ? '<div class="plot-drawer-backdrop" data-plot-close-drawers></div>'
          : ''
      }
      ${
        plotUi.leftDrawerOpen
          ? `<div class="plot-mobile-drawer is-left" role="dialog" aria-label="部卷章目录">${renderTreePaneMarkup(outline, state, plotUi, true)}</div>`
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

function bindTreeNodeEvents(root, state, actions, outline, plotUi) {
  root.querySelectorAll('[data-plot-toggle-part]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const partId = btn.dataset.plotTogglePart;
      const found = findOutlineNode(outline, 'part', partId);
      if (!found?.part) return;
      const { nextOutline } = updateOutlineNode(outline, 'part', partId, {
        collapsed: !found.part.collapsed
      });
      actions.updateOutline(nextOutline);
    });
  });

  root.querySelectorAll('[data-plot-toggle-vol]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const volId = btn.dataset.plotToggleVol;
      const found = findOutlineNode(outline, 'volume', volId);
      if (!found?.volume) return;
      const { nextOutline } = updateOutlineNode(outline, 'volume', volId, {
        collapsed: !found.volume.collapsed
      });
      actions.updateOutline(nextOutline);
    });
  });

  root.querySelectorAll('[data-plot-select-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.selectedChapterId = btn.dataset.plotSelectChapter;
      const found = findOutlineNode(outline, 'chapter', plotUi.selectedChapterId);
      plotUi.activeSceneId = found?.chapter?.scenes?.[0]?.id || '';
      plotUi.scenePickerId = null;
      plotUi.leftDrawerOpen = false;
      actions.rerenderCurrentView();
    });
  });

  root.querySelectorAll('[data-plot-open-inline]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.inlineAdd = {
        kind: btn.dataset.plotOpenInline,
        parentId: btn.dataset.parentId || null
      };
      actions.rerenderCurrentView();
      setTimeout(() => {
        root.querySelector('[data-plot-inline-form] input[name="title"]')?.focus();
      }, 0);
    });
  });

  root.querySelectorAll('[data-plot-cancel-inline]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.inlineAdd = null;
      actions.rerenderCurrentView();
    });
  });

  root.querySelectorAll('[data-plot-inline-form]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const title = form.querySelector('input[name="title"]')?.value?.trim();
      if (!title || !plotUi.inlineAdd) return;
      const spec = plotUi.inlineAdd;
      plotUi.inlineAdd = null;

      if (spec.kind === 'part') {
        const { nextOutline, part } = addPart(outline, { title });
        const withVol = addVolume(nextOutline, part.id, { title: '第一卷' });
        actions.updateOutline(withVol.nextOutline, { undoLabel: `新建部「${title}」`, toast: `已新建「${part.title}」` });
      } else if (spec.kind === 'volume') {
        const { nextOutline, volume } = addVolume(outline, spec.parentId, { title });
        actions.updateOutline(nextOutline, { undoLabel: `新建卷「${title}」`, toast: `已新建「${volume.title}」` });
      } else if (spec.kind === 'chapter') {
        const { nextOutline, chapter } = addChapter(outline, spec.parentId, { title });
        plotUi.selectedChapterId = chapter.id;
        plotUi.activeSceneId = chapter.scenes[0]?.id || '';
        plotUi.leftDrawerOpen = false;
        actions.updateOutline(nextOutline, {
          undoLabel: `新建章节「${title}」`,
          toast: `已新建第 ${chapter.number} 章「${chapter.title}」`
        });
      }
    });
  });

  root.querySelectorAll('[data-plot-start-rename]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [kind, id] = String(btn.dataset.plotStartRename || '').split(':');
      plotUi.editingNode = { kind, id };
      actions.rerenderCurrentView();
      setTimeout(() => {
        root.querySelector('[data-plot-rename-form] input[name="title"]')?.focus();
      }, 0);
    });
  });

  root.querySelectorAll('[data-plot-cancel-rename]').forEach((btn) => {
    btn.addEventListener('click', () => {
      plotUi.editingNode = null;
      actions.rerenderCurrentView();
    });
  });

  root.querySelectorAll('[data-plot-rename-form]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const [kind, id] = String(form.dataset.plotRenameForm || '').split(':');
      const title = form.querySelector('input[name="title"]')?.value?.trim();
      plotUi.editingNode = null;
      if (!title) {
        actions.rerenderCurrentView();
        return;
      }
      const { nextOutline } = updateOutlineNode(outline, kind, id, { title });
      actions.updateOutline(nextOutline, { undoLabel: '重命名目录', toast: `已更名为「${title}」` });
    });
  });

  root.querySelectorAll('[data-plot-move-node]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [kind, id, dirStr] = String(btn.dataset.plotMoveNode || '').split(':');
      const { nextOutline, moved } = moveOutlineNode(outline, kind, id, Number(dirStr));
      if (moved) {
        actions.updateOutline(nextOutline, { undoLabel: '调整目录顺序' });
      }
    });
  });

  root.querySelectorAll('[data-plot-del-node]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [kind, id] = String(btn.dataset.plotDelNode || '').split(':');
      const { nextOutline, removed } = deleteOutlineNode(outline, kind, id);
      if (kind === 'chapter' && plotUi.selectedChapterId === id) {
        plotUi.selectedChapterId = '';
      }
      actions.updateOutline(nextOutline, {
        undoLabel: `删除「${removed?.title || '目录节点'}」`,
        toast: `已移除「${removed?.title || '目录节点'}」`,
        allowUndoToast: true
      });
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
      plotUi.selectedChapterId = chRes.chapter.id;
      plotUi.activeSceneId = chRes.chapter.scenes[0]?.id || '';
      actions.updateOutline(chRes.nextOutline, { undoLabel: '初始化卷章骨架', toast: '已创建「第一部 › 第一卷 › 第 1 章」' });
    });
  });

  // 局部无闪烁过滤（保留输入框焦距）
  container.querySelectorAll('[data-plot-tree-filter]').forEach((input) => {
    input.addEventListener('input', (e) => {
      plotUi.treeFilter = e.target.value;
      const listEl = input.closest('.plot-tree-pane-inner')?.querySelector('#plot-tree-list');
      if (listEl) {
        listEl.innerHTML = renderTreeListMarkup(outline, plotUi);
        bindTreeNodeEvents(listEl, state, actions, outline, plotUi);
      }
    });
  });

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

  bindTreeNodeEvents(container, state, actions, outline, plotUi);
  bindPoolDragAndClick(container, state, actions, plotUi, outline, ctx);

  if (!ctx?.chapter) return;
  const ch = ctx.chapter;

  const refreshLiveTabooDom = () => {
    const badge = document.getElementById('plot-taboo-badge');
    if (!badge) return;
    const hits = checkTabooWords(collectChapterTabooText(ch), state.dictionary?.tabooWords || []);
    if (hits.length > 0) {
      const words = hits.map((h) => h.word).filter(Boolean).join('、');
      badge.className = 'plot-taboo-badge is-warn';
      badge.textContent = `⚠ 命中避讳词：${words}`;
    } else {
      badge.className = 'plot-taboo-badge is-ok';
      badge.textContent = '✓ 避讳词通过';
    }
  };

  container.querySelector('[data-plot-ch-status]')?.addEventListener('change', (e) => {
    const { nextOutline } = updateOutlineNode(outline, 'chapter', ch.id, { status: e.target.value });
    actions.updateOutline(nextOutline, { undoLabel: '修改章节状态', toast: `章节状态已切换为「${e.target.value}」` });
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
        const treeBtn = container.querySelector(`[data-plot-select-chapter="${CSS.escape(ch.id)}"] .plot-chap-title`);
        if (treeBtn) treeBtn.textContent = `第${ch.number}章 · ${ch.title || '(未命名)'}`;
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

  // 拖放区：整章卡槽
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
        actions.updateOutline(nextOutline, { undoLabel: `放入「${cardTitle}」`, toast: `已将「${cardTitle}」放入本章` });
      }
    });
  }

  // 卡槽操作：备注、伏笔埋收、移出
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
      actions.updateOutline(nextOutline, { undoLabel: '调整伏笔在本章动作', toast: '已更新该伏笔在本章的埋/收角色' });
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

  // 场景操作：新增、聚焦、拖放、编辑、上下移、删场、选卡
  container.querySelector('[data-plot-add-scene]')?.addEventListener('click', () => {
    const { nextOutline, scene } = addChapterScene(outline, ch.id);
    plotUi.activeSceneId = scene.id;
    actions.updateOutline(nextOutline, { undoLabel: '添加剧情场景' });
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
