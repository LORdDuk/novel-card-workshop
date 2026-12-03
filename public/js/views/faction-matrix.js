import { isDoubleAgent } from '../core/store.js';
import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  renderEmptyState,
  renderMaturityIndicator,
  renderRelationLinks
} from '../utils/dom.js';

export function renderFactionMatrixView(container, state, actions) {
  const cardIndex = buildCardIndex(state.cards);
  const camps = state.cards.camp || [];
  const facs = state.cards.fac || [];
  const chars = state.cards.char || [];
  const doubleAgents = chars.filter(isDoubleAgent);

  const headerHtml = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">势力 × 阵营矩阵</h1>
          ${camps.length > 0 ? `<span class="page-count">${camps.length} 个阵营</span>` : ''}
          ${state.demoMode ? '<span class="pill-tag">示例数据</span>' : ''}
        </div>
        <p class="page-desc">
          将“抽象阵营立场”与“具体组织势力”解耦，同框核对人物的公开站队、暗面实际归属及倒戈触发条件（当前识别 ${doubleAgents.length} 位双面角色）。
        </p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn" data-action="create-camp">
          ${ICONS.plus}
          <span>新建阵营</span>
        </button>
        <button type="button" class="btn btn-primary" data-action="create-fac">
          ${ICONS.plus}
          <span>新建势力</span>
        </button>
      </div>
    </header>
  `;

  if (camps.length === 0) {
    container.innerHTML = `${headerHtml}${renderEmptyState({
      isRealMode: !state.demoMode,
      typeName: '阵营',
      typeKey: 'camp'
    })}`;
    bindMatrixEvents(container, actions);
    return;
  }

  const rowsHtml = camps
    .map((camp) => {
      const campFacs = facs.filter((f) => f.campId === camp.id);
      const surfaceChars = chars.filter((ch) => ch.surfaceCampId === camp.id);
      const hiddenInfiltrators = chars.filter(
        (ch) => ch.actualCampId === camp.id && ch.surfaceCampId !== camp.id
      );

      return `
        <section class="camp-ledger">
          <div class="camp-ledger-head">
            <div style="display:flex;flex-direction:column;gap:4px;min-width:0;">
              <div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px;">
                <button type="button" class="ledger-item-name" style="font-family:var(--font-serif);font-size:18px;font-weight:600;" data-open-type="camp" data-open-id="${escapeHtml(camp.id)}">
                  ${escapeHtml(camp.title)}
                </button>
                ${renderMaturityIndicator(camp.maturity)}
                ${(camp.activeRealms || []).map((r) => `<span class="pill-tag">${escapeHtml(r)}</span>`).join('')}
              </div>
              <div class="page-desc" style="font-size:13px;">${escapeHtml(camp.stanceGoal || '暂未填写核心诉求')}</div>
            </div>
            <button type="button" class="btn btn-sm" data-open-type="camp" data-open-id="${escapeHtml(camp.id)}">查看详情</button>
          </div>

          <div class="camp-ledger-grid">
            <div class="ledger-col">
              <h2 class="ledger-col-title">信息掌握与冲突</h2>
              <div class="ledger-item">
                <span class="beat-field-label">掌握概览</span>
                <span class="beat-field-text">${escapeHtml(camp.knowledgeOverview || '暂未记录')}</span>
              </div>
              <div class="ledger-item">
                <span class="beat-field-label">核心冲突方向</span>
                <span class="beat-field-text">${escapeHtml(camp.conflictDirection || '暂未记录')}</span>
              </div>
            </div>

            <div class="ledger-col">
              <h2 class="ledger-col-title">下属组织势力（${campFacs.length}）</h2>
              ${
                campFacs.length === 0
                  ? `<div class="page-desc" style="font-size:13px;">暂无归属此阵营的势力</div>`
                  : campFacs
                      .map(
                        (f) => `
                      <div class="ledger-item">
                        <div class="ledger-item-row">
                          <button type="button" class="ledger-item-name" data-open-type="fac" data-open-id="${escapeHtml(f.id)}">${escapeHtml(f.title)}</button>
                          <span class="stance-flag">${escapeHtml(f.tier || f.facType || '势力')}</span>
                        </div>
                        ${f.hiddenAgenda ? `<div class="beat-field-text" style="font-size:12.5px;color:var(--ink-muted);">暗面：${escapeHtml(f.hiddenAgenda)}</div>` : ''}
                        <div class="inline-links">${renderRelationLinks(cardIndex, f.baseLocIds, 'loc')}</div>
                      </div>
                    `
                      )
                      .join('')
              }
            </div>

            <div class="ledger-col">
              <h2 class="ledger-col-title">表面站队与暗面潜入（${surfaceChars.length + hiddenInfiltrators.length}）</h2>
              ${
                surfaceChars.length === 0 && hiddenInfiltrators.length === 0
                  ? `<div class="page-desc" style="font-size:13px;">暂无关联角色</div>`
                  : [
                      ...surfaceChars.map((ch) => {
                        const dbl = isDoubleAgent(ch);
                        const actualCamp = ch.actualCampId ? cardIndex.get(ch.actualCampId) : null;
                        return `
                          <div class="ledger-item">
                            <div class="ledger-item-row">
                              <button type="button" class="ledger-item-name" data-open-type="char" data-open-id="${escapeHtml(ch.id)}">${escapeHtml(ch.title)}</button>
                              <span class="stance-flag${dbl ? ' is-double' : ''}">
                                ${dbl ? `实际 · ${escapeHtml(actualCamp?.title || '未定')}` : '立场一致'}
                              </span>
                            </div>
                            ${dbl && ch.shiftTrigger ? `<div class="beat-field-text" style="font-size:12.5px;color:var(--ink-muted);">倒戈条件：${escapeHtml(ch.shiftTrigger)}</div>` : ''}
                          </div>
                        `;
                      }),
                      ...hiddenInfiltrators.map((ch) => {
                        const surfCamp = ch.surfaceCampId ? cardIndex.get(ch.surfaceCampId) : null;
                        return `
                          <div class="ledger-item">
                            <div class="ledger-item-row">
                              <button type="button" class="ledger-item-name" data-open-type="char" data-open-id="${escapeHtml(ch.id)}">${escapeHtml(ch.title)}</button>
                              <span class="stance-flag is-double">暗桩（表面 · ${escapeHtml(surfCamp?.title || '未定')}）</span>
                            </div>
                            <div class="beat-field-text" style="font-size:12.5px;color:var(--ink-muted);">实际效忠本阵营</div>
                          </div>
                        `;
                      })
                    ].join('')
              }
            </div>
          </div>
        </section>
      `;
    })
    .join('');

  container.innerHTML = `${headerHtml}<div class="matrix-stack">${rowsHtml}</div>`;
  bindMatrixEvents(container, actions);
}

function bindMatrixEvents(container, actions) {
  container.querySelectorAll('[data-open-id]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openCard(btn.dataset.openType, btn.dataset.openId));
  });
  container.querySelectorAll('[data-action="create-camp"], [data-action="create-card"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.createCard('camp'));
  });
  container.querySelectorAll('[data-action="create-fac"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.createCard('fac'));
  });
  container.querySelectorAll('[data-action="enter-demo"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.enterDemo());
  });
}
