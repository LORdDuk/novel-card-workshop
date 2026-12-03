import { CLUE_STATUS_OPTIONS } from '../core/schema.js';
import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  renderClueStatusIndicator,
  renderEmptyState,
  renderRelationLinks
} from '../utils/dom.js';

export function renderRadarView(container, state, actions) {
  const cardIndex = buildCardIndex(state.cards);
  const allClues = state.cards.clue || [];

  const unclosedPlotCount = allClues.filter(
    (c) =>
      c.clueType === '剧情伏笔' &&
      (!c.payoffBeatIds || c.payoffBeatIds.length === 0) &&
      c.status !== '已废弃归档'
  ).length;

  const headerHtml = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">伏笔雷达</h1>
          ${allClues.length > 0 ? `<span class="page-count">${allClues.length} 项</span>` : ''}
          ${state.demoMode ? '<span class="pill-tag">示例数据</span>' : ''}
        </div>
        <p class="page-desc">
          按闭环状态汇总全书伏笔、信息差秘密与待拍板依赖；当前共有 ${unclosedPlotCount} 项剧情伏笔尚未绑定回收节拍。
        </p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-primary" data-action="create-clue">
          ${ICONS.plus}
          <span>新建伏笔与待定</span>
        </button>
      </div>
    </header>
  `;

  if (allClues.length === 0) {
    container.innerHTML = `${headerHtml}${renderEmptyState({
      isRealMode: !state.demoMode,
      typeName: '伏笔与待定',
      typeKey: 'clue'
    })}`;
    bindRadarEvents(container, actions);
    return;
  }

  const groupsHtml = CLUE_STATUS_OPTIONS.map((status) => {
    const items = allClues.filter((c) => (c.status || '待拍板') === status);
    if (items.length === 0) return '';

    const rowsHtml = items
      .map((clue) => {
        const missingPayoff =
          clue.clueType === '剧情伏笔' &&
          (!clue.payoffBeatIds || clue.payoffBeatIds.length === 0) &&
          status !== '已废弃归档';
        const plantedHtml = renderRelationLinks(cardIndex, clue.plantedBeatIds, 'beat', '埋 · ');
        const payoffHtml = renderRelationLinks(cardIndex, clue.payoffBeatIds, 'beat', '收 · ');
        const charsHtml = renderRelationLinks(cardIndex, clue.charIds, 'char');

        return `
          <li class="radar-row">
            <div class="radar-row-main">
              <div class="radar-row-head">
                <button type="button" class="radar-row-title" data-open-type="clue" data-open-id="${escapeHtml(clue.id)}">
                  ${escapeHtml(clue.title)}
                </button>
                <span class="hairline-right-tag">${escapeHtml(clue.clueType || '伏笔')}</span>
                ${clue.priority ? `<span class="pill-tag${String(clue.priority).startsWith('P0') ? ' is-accent' : ''}">${escapeHtml(clue.priority)}</span>` : ''}
              </div>
              ${
                clue.surfaceVsTruth
                  ? `<p class="page-desc" style="font-size:13.5px;">${escapeHtml(clue.surfaceVsTruth)}</p>`
                  : ''
              }
              ${
                plantedHtml || payoffHtml || charsHtml
                  ? `<div class="inline-links">${plantedHtml}${payoffHtml}${charsHtml}</div>`
                  : ''
              }
            </div>
            <div class="radar-row-side">
              ${missingPayoff ? '<span class="warn-text">未绑定回收节拍</span>' : ''}
              <button type="button" class="btn btn-sm" data-open-type="clue" data-open-id="${escapeHtml(clue.id)}">查看详情</button>
            </div>
          </li>
        `;
      })
      .join('');

    return `
      <section class="radar-group">
        <div class="radar-group-head">
          <span>${renderClueStatusIndicator(status)}</span>
          <span class="tabular-nums" style="color:var(--ink-subtle);">${items.length} 项</span>
        </div>
        <ul class="radar-list">${rowsHtml}</ul>
      </section>
    `;
  })
    .filter(Boolean)
    .join('');

  container.innerHTML = `${headerHtml}<div class="radar-groups">${groupsHtml}</div>`;
  bindRadarEvents(container, actions);
}

function bindRadarEvents(container, actions) {
  container.querySelectorAll('[data-open-id]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openCard(btn.dataset.openType, btn.dataset.openId));
  });
  container.querySelectorAll('[data-action="create-clue"], [data-action="create-card"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.createCard('clue'));
  });
  container.querySelectorAll('[data-action="enter-demo"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.enterDemo());
  });
}
