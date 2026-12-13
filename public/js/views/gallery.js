import { CLUE_STATUS_OPTIONS, MATURITY_OPTIONS, getCardType } from '../core/schema.js';
import { isDoubleAgent } from '../core/store.js';
import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  renderClueStatusIndicator,
  renderEmptyState,
  renderMaturityIndicator,
  stripEmojiLabel
} from '../utils/dom.js';
import { mediaUrl } from '../utils/media.js';

const DECK_STAMPS = {
  char: '人',
  camp: '阵',
  fac: '势',
  loc: '地',
  rule: '器',
  beat: '节',
  clue: '伏'
};

function cardMatchesFilters(card, typeKey, filters, cardIndex) {
  if (filters.maturity) {
    if (typeKey === 'clue') {
      if (card.status !== filters.maturity && card.priority !== filters.maturity) return false;
    } else if (card.maturity !== filters.maturity) {
      return false;
    }
  }

  if (filters.realm) {
    const realms = new Set();
    if (card.realm) realms.add(card.realm);
    if (Array.isArray(card.activeRealms)) card.activeRealms.forEach((r) => realms.add(r));
    if (card.worldTrack) realms.add(card.worldTrack);
    ['locIds', 'baseLocIds'].forEach((k) => {
      if (Array.isArray(card[k])) {
        card[k].forEach((lid) => {
          const loc = cardIndex.get(lid);
          if (loc?.realm) realms.add(loc.realm);
        });
      }
    });
    if (!realms.has(filters.realm)) return false;
  }

  if (filters.campId) {
    const camps = new Set();
    if (typeKey === 'camp') camps.add(card.id);
    if (card.campId) camps.add(card.campId);
    if (card.surfaceCampId) camps.add(card.surfaceCampId);
    if (card.actualCampId) camps.add(card.actualCampId);
    if (Array.isArray(card.campIds)) card.campIds.forEach((cid) => camps.add(cid));
    if (Array.isArray(card.factionIds)) {
      card.factionIds.forEach((fid) => {
        const fac = cardIndex.get(fid);
        if (fac?.campId) camps.add(fac.campId);
      });
    }
    if (!camps.has(filters.campId)) return false;
  }

  if (filters.query) {
    const q = filters.query.toLowerCase();
    const hay = JSON.stringify(card).toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

function getCardTopIdentity(typeKey, card) {
  if (typeKey === 'char') return card.alias || card.role || card.code || '角色';
  if (typeKey === 'camp') return (card.activeRealms || []).join(' / ') || card.code || '阵营';
  if (typeKey === 'fac') return [card.facType, card.tier].filter(Boolean).join(' · ') || card.code || '势力';
  if (typeKey === 'loc') return [card.realm, card.locType].filter(Boolean).join(' · ') || card.code || '地域';
  if (typeKey === 'rule') return card.category || card.code || '器物与规则';
  if (typeKey === 'beat') return [card.volume, card.inWorldTime].filter(Boolean).join(' · ') || `#${card.order ?? '-'}`;
  if (typeKey === 'clue') return [card.clueType, card.priority].filter(Boolean).join(' · ') || card.code || '伏笔';
  return card.code || '';
}

function getCardSummaryText(typeKey, card) {
  if (typeKey === 'char') return card.publicIdentity || card.desireAndFear || card.hiddenTruth || '暂无人物简介';
  if (typeKey === 'camp') return card.stanceGoal || card.knowledgeOverview || card.conflictDirection || '暂无阵营诉求';
  if (typeKey === 'fac') return card.publicImage || card.coreResources || card.hiddenAgenda || '暂无势力描述';
  if (typeKey === 'loc') return card.narrativeRole || card.entryThreshold || '暂无地域描述';
  if (typeKey === 'rule') return card.phenomenon || card.costAndLimit || '暂无规则现象描述';
  if (typeKey === 'beat') return card.goalConflictOutcome || card.hookAndExpectation || card.infoGapShift || '暂无节拍梗概';
  if (typeKey === 'clue') return card.surfaceVsTruth || '暂无表象与真相说明';
  return '';
}

function getCardFooterMeta(typeKey, card, cardIndex, allClues) {
  let meta = card.code || '';
  if (typeKey === 'char') {
    const surf = card.surfaceCampId ? cardIndex.get(card.surfaceCampId)?.title : '';
    const act = card.actualCampId ? cardIndex.get(card.actualCampId)?.title : '';
    const realm = (card.locIds || []).map((id) => cardIndex.get(id)?.realm).find(Boolean) || '';
    if (isDoubleAgent(card)) {
      meta = `${surf || '未定'} → 实际:${act || '未定'}`;
    } else {
      meta = [realm, surf || '阵营未定'].filter(Boolean).join(' · ');
    }
    const hooksCount = allClues.filter((cl) => Array.isArray(cl.charIds) && cl.charIds.includes(card.id)).length;
    const rightText = hooksCount > 0 ? `钩子 ${hooksCount}` : '暂无钩子';
    const hasPrivate = Boolean(card.privateScale);
    return { meta, rightText, hasPrivate };
  }

  if (typeKey === 'fac') {
    const camp = card.campId ? cardIndex.get(card.campId)?.title : '阵营未定';
    meta = camp;
    const hooksCount = allClues.filter((cl) => Array.isArray(cl.facIds) && cl.facIds.includes(card.id)).length;
    return { meta, rightText: hooksCount > 0 ? `钩子 ${hooksCount}` : card.tier || '', hasPrivate: false };
  }

  if (typeKey === 'beat') {
    meta = [card.worldTrack || '主线', card.draftStatus || ''].filter(Boolean).join(' · ');
    return { meta, rightText: `拍序 #${card.order ?? '-'}`, hasPrivate: false };
  }

  if (typeKey === 'clue') {
    const planted = (card.plantedBeatIds || []).length;
    const payoff = (card.payoffBeatIds || []).length;
    meta = card.clueType || '伏笔';
    return { meta, rightText: `埋 ${planted} · 收 ${payoff}`, hasPrivate: false };
  }

  if (typeKey === 'camp') {
    meta = (card.activeRealms || []).join(' / ') || '全界域';
    return { meta, rightText: card.code || 'CAMP', hasPrivate: false };
  }

  if (typeKey === 'loc') {
    meta = card.realm || '未归属界域';
    return { meta, rightText: card.locType || '地域', hasPrivate: false };
  }

  if (typeKey === 'rule') {
    meta = card.category || '器物规则';
    return { meta, rightText: card.code || 'RULE', hasPrivate: false };
  }

  return { meta, rightText: '', hasPrivate: false };
}

function renderSingleCard(typeDef, card, cardIndex, showPrivate, allClues) {
  const statusHtml =
    typeDef.key === 'clue' ? renderClueStatusIndicator(card.status) : renderMaturityIndicator(card.maturity);
  const topIdentity = getCardTopIdentity(typeDef.key, card);
  const summary = getCardSummaryText(typeDef.key, card);
  const { meta, rightText, hasPrivate } = getCardFooterMeta(typeDef.key, card, cardIndex, allClues);
  const hasCover = Boolean(card.coverMediaId);
  const isChar = typeDef.key === 'char';
  const deckStamp = DECK_STAMPS[typeDef.key] || '卡';
  const titleText = String(card.title || '').trim() || '未命名';
  const firstGlyph = Array.from(titleText.replace(/^[《「【（(]/, ''))[0] || deckStamp;
  const thumbClass = isChar ? 'gallery-card-thumb is-portrait' : 'gallery-card-thumb is-landscape';

  const mediaHtml = hasCover
    ? `<img class="${thumbClass}" src="${escapeHtml(mediaUrl(card.coverMediaId))}" alt="" loading="lazy" decoding="async" />`
    : isChar
      ? `<div class="gallery-portrait-seal" aria-hidden="true"><span class="gallery-portrait-seal-char">${escapeHtml(firstGlyph)}</span><span class="gallery-portrait-seal-tag">${escapeHtml(card.role || '人物')}</span></div>`
      : '';

  return `
    <article
      class="gallery-card${hasCover ? ' has-media' : ''}${isChar && !hasCover ? ' has-seal-portrait' : ''}"
      data-deck="${escapeHtml(typeDef.key)}"
      tabindex="0"
      role="button"
      data-open-type="${escapeHtml(typeDef.key)}"
      data-open-id="${escapeHtml(card.id)}"
      aria-label="打开卡片 ${escapeHtml(card.title || '(未命名)')}"
    >
      <div class="gallery-card-top">
        <span class="gallery-card-top-left">
          <span class="gallery-deck-stamp" aria-hidden="true">${escapeHtml(deckStamp)}</span>
          <span class="gallery-card-identity">${escapeHtml(topIdentity)}</span>
        </span>
        ${statusHtml}
      </div>
      <div class="gallery-card-body">
        ${mediaHtml}
        <div class="gallery-card-text">
          <h2 class="gallery-card-title" title="${escapeHtml(card.title || '(未命名)')}">${escapeHtml(card.title || '(未命名)')}</h2>
          <p class="gallery-card-summary">${escapeHtml(summary)}</p>
        </div>
      </div>
      <div class="gallery-card-foot">
        <span>${escapeHtml(meta)}</span>
        <span class="gallery-card-flags">
          ${hasPrivate && showPrivate ? `<span title="含私有笔记">${ICONS.lock}</span>` : ''}
          ${rightText ? `<span class="tabular-nums">${escapeHtml(rightText)}</span>` : ''}
        </span>
      </div>
    </article>
  `;
}

function renderCompactCardRow(typeDef, card, cardIndex, showPrivate, allClues) {
  const statusHtml =
    typeDef.key === 'clue' ? renderClueStatusIndicator(card.status) : renderMaturityIndicator(card.maturity);
  const topIdentity = getCardTopIdentity(typeDef.key, card);
  const { meta, rightText, hasPrivate } = getCardFooterMeta(typeDef.key, card, cardIndex, allClues);

  return `
    <div
      class="roster-row"
      data-deck="${escapeHtml(typeDef.key)}"
      tabindex="0"
      role="button"
      data-open-type="${escapeHtml(typeDef.key)}"
      data-open-id="${escapeHtml(card.id)}"
      aria-label="打开卡片 ${escapeHtml(card.title || '(未命名)')}"
    >
      <div class="roster-col-id">
        <span class="roster-deck-dot" aria-hidden="true"></span>
        <span class="roster-identity" title="${escapeHtml(topIdentity)}">${escapeHtml(topIdentity)}</span>
      </div>
      <div class="roster-col-title">
        <span class="roster-title" title="${escapeHtml(card.title || '(未命名)')}">${escapeHtml(card.title || '(未命名)')}</span>
      </div>
      <div class="roster-col-meta" title="${escapeHtml(meta)}">${escapeHtml(meta || '—')}</div>
      <div class="roster-col-status">${statusHtml}</div>
      <div class="roster-col-flags">
        ${hasPrivate && showPrivate ? `<span class="roster-lock-icon" title="含私有笔记">${ICONS.lock}</span>` : ''}
        ${rightText ? `<span class="tabular-nums">${escapeHtml(rightText)}</span>` : ''}
      </div>
    </div>
  `;
}

function renderCardsAreaHtml(activeType, rawList, state, cardIndex) {
  const filtered = rawList.filter((card) =>
    cardMatchesFilters(card, activeType.key, state.filters, cardIndex)
  );
  if (filtered.length === 0) {
    const hasFilters = Boolean(
      state.filters.query || state.filters.maturity || state.filters.realm || state.filters.campId
    );
    return renderEmptyState({
      isRealMode: !state.demoMode && rawList.length === 0 && !hasFilters,
      typeName: activeType.name,
      typeKey: activeType.key
    });
  }
  const allClues = state.cards.clue || [];
  if (state.galleryDensity === 'compact') {
    return `
      <div class="card-roster">
        <div class="roster-head">
          <span>定位 / 标识</span>
          <span>名称</span>
          <span>归属 / 概要</span>
          <span>状态</span>
          <span class="roster-head-right">关联</span>
        </div>
        ${filtered.map((card) => renderCompactCardRow(activeType, card, cardIndex, state.showPrivate, allClues)).join('')}
      </div>
    `;
  }
  return `
    <div class="card-grid">
      ${filtered.map((card) => renderSingleCard(activeType, card, cardIndex, state.showPrivate, allClues)).join('')}
    </div>
  `;
}

function bindCardsAreaEvents(slotEl, activeType, actions) {
  slotEl.querySelectorAll('[data-open-id]').forEach((cardEl) => {
    const open = () => actions.openCard(cardEl.dataset.openType, cardEl.dataset.openId);
    cardEl.addEventListener('click', open);
    cardEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  });
  slotEl.querySelectorAll('[data-action="create-card"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.createCard(activeType.key));
  });
  slotEl.querySelectorAll('[data-action="enter-demo"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.enterDemo());
  });
  slotEl.querySelectorAll('[data-action="clear-filters"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.clearFilters());
  });
}

export function renderGalleryView(container, state, actions) {
  const cardIndex = buildCardIndex(state.cards);
  const activeType = getCardType(state.activeDeck) || getCardType('char');
  const rawList = state.cards[activeType.key] || [];
  const hasFilters = Boolean(
    state.filters.query || state.filters.maturity || state.filters.realm || state.filters.campId
  );

  const realms = new Set(state.dictionary.realms || []);
  for (const l of state.cards.loc || []) if (l.realm) realms.add(l.realm);
  for (const c of state.cards.camp || []) (c.activeRealms || []).forEach((r) => realms.add(r));
  for (const b of state.cards.beat || []) if (b.worldTrack) realms.add(b.worldTrack);

  const showToolbar = rawList.length > 0 || hasFilters;
  const density = state.galleryDensity === 'compact' ? 'compact' : 'comfortable';
  const activeSecondaryCount =
    (state.filters.maturity ? 1 : 0) +
    (state.filters.realm ? 1 : 0) +
    (state.filters.campId ? 1 : 0) +
    (density === 'compact' ? 1 : 0) +
    (activeType.key === 'char' && !state.showPrivate ? 1 : 0);

  const toolbarHtml = showToolbar
    ? `
      <div class="toolbar-row gallery-toolbar">
        <div class="toolbar-primary">
          <label class="search-field">
            ${ICONS.search}
            <input
              id="gallery-filter-query"
              type="search"
              autocomplete="off"
              aria-label="搜索卡片"
              placeholder="搜索卡名、身份、钩子、信息差或私有笔记…"
              value="${escapeHtml(state.filters.query)}"
            />
          </label>
          <button
            type="button"
            id="gallery-mobile-filter-toggle"
            class="btn btn-sm mobile-filter-toggle-btn${state.mobileFilterDrawerOpen || activeSecondaryCount > 0 ? ' is-active' : ''}"
            aria-expanded="${state.mobileFilterDrawerOpen ? 'true' : 'false'}"
            aria-controls="gallery-secondary-filters"
          >
            ${ICONS.filter}
            <span>筛选${activeSecondaryCount > 0 ? ` (${activeSecondaryCount})` : ''}</span>
          </button>
        </div>
        <div id="gallery-secondary-filters" class="toolbar-secondary${state.mobileFilterDrawerOpen ? ' is-open' : ''}">
          <select id="gallery-filter-maturity" class="filter-select" aria-label="按成熟度筛选">
            <option value="">成熟度</option>
            ${[...MATURITY_OPTIONS, ...CLUE_STATUS_OPTIONS]
              .map(
                (m) =>
                  `<option value="${escapeHtml(m)}" ${state.filters.maturity === m ? 'selected' : ''}>${escapeHtml(
                    stripEmojiLabel(m)
                  )}</option>`
              )
              .join('')}
          </select>
          <select id="gallery-filter-realm" class="filter-select" aria-label="按世界或界域筛选">
            <option value="">世界线 / 界域</option>
            ${Array.from(realms)
              .map(
                (r) =>
                  `<option value="${escapeHtml(r)}" ${state.filters.realm === r ? 'selected' : ''}>${escapeHtml(r)}</option>`
              )
              .join('')}
          </select>
          <select id="gallery-filter-camp" class="filter-select" aria-label="按阵营筛选">
            <option value="">阵营</option>
            ${(state.cards.camp || [])
              .map(
                (c) =>
                  `<option value="${escapeHtml(c.id)}" ${state.filters.campId === c.id ? 'selected' : ''}>${escapeHtml(
                    c.title
                  )}</option>`
              )
              .join('')}
          </select>
          ${
            activeType.key === 'char'
              ? `<button type="button" class="switch-btn" id="gallery-private-switch" role="switch" aria-checked="${
                  state.showPrivate ? 'true' : 'false'
                }">
                  <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
                  <span>显示私有笔记</span>
                </button>`
              : ''
          }
          <div class="segmented-control gallery-density-switch" role="group" aria-label="列表显示密度">
            <button type="button" class="segmented-btn" data-gallery-density="comfortable" aria-pressed="${
              density === 'comfortable' ? 'true' : 'false'
            }">宽松卡片</button>
            <button type="button" class="segmented-btn" data-gallery-density="compact" aria-pressed="${
              density === 'compact' ? 'true' : 'false'
            }">紧凑名录</button>
          </div>
          ${
            hasFilters
              ? `<button type="button" class="text-link-btn is-sm" id="gallery-clear-btn">清空</button>`
              : ''
          }
          <button type="button" class="btn btn-sm btn-primary mobile-drawer-done-btn" id="gallery-mobile-drawer-done">完成</button>
        </div>
      </div>
    `
    : '';

  container.innerHTML = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">${escapeHtml(activeType.name)}</h1>
          ${rawList.length > 0 ? `<span class="page-count">${rawList.length} 张</span>` : ''}
          ${state.demoMode ? '<span class="pill-tag">示例数据</span>' : ''}
          ${
            state.demoMode
              ? '<button type="button" class="text-link-btn is-sm" id="btn-inline-exit-demo">切回纯净空库</button>'
              : ''
          }
        </div>
        <p class="page-desc">${escapeHtml(activeType.description)}</p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-primary" id="gallery-new-card">
          ${ICONS.plus}
          <span>新建卡片</span>
        </button>
      </div>
    </header>
    ${toolbarHtml}
    <div id="gallery-cards-slot">
      ${renderCardsAreaHtml(activeType, rawList, state, cardIndex)}
    </div>
  `;

  document.getElementById('gallery-new-card')?.addEventListener('click', () => {
    actions.createCard(activeType.key);
  });
  document.getElementById('btn-inline-exit-demo')?.addEventListener('click', () => {
    actions.exitDemo();
  });

  const slotEl = document.getElementById('gallery-cards-slot');
  if (slotEl) {
    bindCardsAreaEvents(slotEl, activeType, actions);
  }

  document.getElementById('gallery-filter-query')?.addEventListener('input', (e) => {
    actions.setFilter('query', e.target.value.trim(), false);
    if (slotEl) {
      slotEl.innerHTML = renderCardsAreaHtml(activeType, rawList, state, cardIndex);
      bindCardsAreaEvents(slotEl, activeType, actions);
    }
  });
  document.getElementById('gallery-filter-maturity')?.addEventListener('change', (e) => {
    actions.setFilter('maturity', e.target.value, true);
  });
  document.getElementById('gallery-filter-realm')?.addEventListener('change', (e) => {
    actions.setFilter('realm', e.target.value, true);
  });
  document.getElementById('gallery-filter-camp')?.addEventListener('change', (e) => {
    actions.setFilter('campId', e.target.value, true);
  });
  document.getElementById('gallery-private-switch')?.addEventListener('click', () => {
    actions.togglePrivate();
  });
  document.getElementById('gallery-clear-btn')?.addEventListener('click', () => {
    actions.clearFilters();
  });
  document.getElementById('gallery-mobile-filter-toggle')?.addEventListener('click', () => {
    actions.toggleMobileFilterDrawer();
  });
  document.getElementById('gallery-mobile-drawer-done')?.addEventListener('click', () => {
    actions.toggleMobileFilterDrawer(false);
  });
  container.querySelectorAll('[data-gallery-density]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.setGalleryDensity(btn.dataset.galleryDensity);
    });
  });
}
