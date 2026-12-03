import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  renderEmptyState,
  renderMaturityIndicator,
  renderRelationLinks
} from '../utils/dom.js';

function getBeatClues(clues = [], beatId) {
  const planted = [];
  const payoff = [];
  for (const clue of clues) {
    if (Array.isArray(clue.plantedBeatIds) && clue.plantedBeatIds.includes(beatId)) planted.push(clue);
    if (Array.isArray(clue.payoffBeatIds) && clue.payoffBeatIds.includes(beatId)) payoff.push(clue);
  }
  return { planted, payoff };
}

function renderBeatRow(beat, index, total, cardIndex, clues, draggable) {
  const { planted, payoff } = getBeatClues(clues, beat.id);
  const charsHtml = renderRelationLinks(cardIndex, beat.charIds, 'char');
  const locsHtml = renderRelationLinks(cardIndex, beat.locIds, 'loc');

  const controlsHtml = draggable
    ? `
      <div class="beat-controls">
        <button
          type="button"
          class="btn btn-icon btn-sm"
          ${index === 0 ? 'disabled' : ''}
          data-move-beat="${escapeHtml(beat.id)}"
          data-move-dir="-1"
          aria-label="将「${escapeHtml(beat.title || '节拍')}」上移"
        >${ICONS.up}</button>
        <button
          type="button"
          class="btn btn-icon btn-sm"
          ${index === total - 1 ? 'disabled' : ''}
          data-move-beat="${escapeHtml(beat.id)}"
          data-move-dir="1"
          aria-label="将「${escapeHtml(beat.title || '节拍')}」下移"
        >${ICONS.down}</button>
      </div>
    `
    : '';

  return `
    <article
      class="beat-row${draggable ? ' is-draggable' : ''}"
      draggable="${draggable ? 'true' : 'false'}"
      data-beat-id="${escapeHtml(beat.id)}"
    >
      <div class="beat-head">
        <div class="beat-id-group">
          <span class="beat-order">#${escapeHtml(beat.order ?? '-')}</span>
          <button type="button" class="beat-title-btn" data-open-type="beat" data-open-id="${escapeHtml(beat.id)}">
            ${escapeHtml(beat.title || '(未命名节拍)')}
          </button>
          ${renderMaturityIndicator(beat.maturity)}
        </div>
        ${controlsHtml}
      </div>

      <div class="beat-meta">
        <span>世界时间：${escapeHtml(beat.inWorldTime || '未定')}</span>
        ${beat.worldTrack ? `<span>世界线：${escapeHtml(beat.worldTrack)}</span>` : ''}
        ${beat.draftStatus ? `<span>正文状态：${escapeHtml(beat.draftStatus)}</span>` : ''}
        ${beat.localFileRef ? `<span>本地稿：${escapeHtml(beat.localFileRef)}</span>` : ''}
      </div>

      ${
        beat.goalConflictOutcome || beat.hookAndExpectation || beat.infoGapShift
          ? `
            <div class="beat-body">
              ${
                beat.goalConflictOutcome
                  ? `<div class="beat-field"><span class="beat-field-label">目标 → 冲突 → 结果</span><span class="beat-field-text">${escapeHtml(beat.goalConflictOutcome)}</span></div>`
                  : ''
              }
              ${
                beat.hookAndExpectation
                  ? `<div class="beat-field"><span class="beat-field-label">期待感与章末钩子</span><span class="beat-field-text">${escapeHtml(beat.hookAndExpectation)}</span></div>`
                  : ''
              }
              ${
                beat.infoGapShift
                  ? `<div class="beat-field"><span class="beat-field-label">信息差变化</span><span class="beat-field-text">${escapeHtml(beat.infoGapShift)}</span></div>`
                  : ''
              }
            </div>
          `
          : ''
      }

      ${
        planted.length > 0 || payoff.length > 0 || locsHtml || charsHtml
          ? `
            <div class="inline-links">
              ${planted.map((c) => `<button type="button" class="inline-link" data-open-type="clue" data-open-id="${escapeHtml(c.id)}">埋 · ${escapeHtml(c.title)}</button>`).join('')}
              ${payoff.map((c) => `<button type="button" class="inline-link" data-open-type="clue" data-open-id="${escapeHtml(c.id)}">收 · ${escapeHtml(c.title)}</button>`).join('')}
              ${locsHtml}
              ${charsHtml}
            </div>
          `
          : ''
      }
    </article>
  `;
}

export function renderBeatBoardView(container, state, actions) {
  const cardIndex = buildCardIndex(state.cards);
  const allBeats = [...(state.cards.beat || [])];
  const clues = state.cards.clue || [];
  const trackMode = state.beatTrackMode || 'narrative';

  const headerHtml = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">双轨排章板</h1>
          ${allBeats.length > 0 ? `<span class="page-count">${allBeats.length} 拍</span>` : ''}
          ${state.demoMode ? '<span class="pill-tag">示例数据</span>' : ''}
        </div>
        <p class="page-desc">
          将读者看到的“叙事拍序”与角色身处的“世界内时间锚点”分离排列，支持拖拽或上下移动重构顺序而不弄混编年因果。
        </p>
      </div>
      <div class="header-actions">
        <div class="segmented-control" role="tablist" aria-label="双轨视角切换">
          <button type="button" class="segmented-btn" role="tab" aria-selected="${trackMode === 'narrative' ? 'true' : 'false'}" data-track-mode="narrative">叙事拍序</button>
          <button type="button" class="segmented-btn" role="tab" aria-selected="${trackMode === 'world' ? 'true' : 'false'}" data-track-mode="world">世界内时间线</button>
        </div>
        <button type="button" class="btn btn-primary" data-action="create-beat">
          ${ICONS.plus}
          <span>新建节拍卡</span>
        </button>
      </div>
    </header>
  `;

  if (allBeats.length === 0) {
    container.innerHTML = `${headerHtml}${renderEmptyState({
      isRealMode: !state.demoMode,
      typeName: '节拍',
      typeKey: 'beat'
    })}`;
    bindCommonEvents(container, actions);
    return;
  }

  let lanesHtml = '';
  if (trackMode === 'narrative') {
    const sorted = [...allBeats].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    const volumes = new Map();
    for (const b of sorted) {
      const vol = b.volume || '未分卷';
      if (!volumes.has(vol)) volumes.set(vol, []);
      volumes.get(vol).push(b);
    }
    lanesHtml = Array.from(volumes.entries())
      .map(
        ([vol, items]) => `
        <section class="lane-group">
          <div class="lane-head">
            <h2 class="lane-title">${escapeHtml(vol)}</h2>
            <span class="page-count">${items.length} 张</span>
          </div>
          <div class="beat-list">
            ${items.map((b, idx) => renderBeatRow(b, idx, items.length, cardIndex, clues, true)).join('')}
          </div>
        </section>
      `
      )
      .join('');
  } else {
    const tracks = new Map();
    for (const b of allBeats) {
      const track = b.worldTrack || '未标世界线';
      if (!tracks.has(track)) tracks.set(track, []);
      tracks.get(track).push(b);
    }
    lanesHtml = Array.from(tracks.entries())
      .map(([track, items]) => {
        const ordered = [...items].sort((a, b) =>
          String(a.inWorldTime || '').localeCompare(String(b.inWorldTime || ''), 'zh-CN')
        );
        return `
          <section class="lane-group">
            <div class="lane-head">
              <h2 class="lane-title">世界线 · ${escapeHtml(track)}</h2>
              <span class="page-count">${ordered.length} 个时间锚点</span>
            </div>
            <div class="beat-list">
              ${ordered.map((b, idx) => renderBeatRow(b, idx, ordered.length, cardIndex, clues, false)).join('')}
            </div>
          </section>
        `;
      })
      .join('');
  }

  container.innerHTML = `${headerHtml}<div class="lane-stack">${lanesHtml}</div>`;
  bindCommonEvents(container, actions);

  if (trackMode === 'narrative') {
    let draggedId = null;
    container.querySelectorAll('.beat-row[draggable="true"]').forEach((el) => {
      el.addEventListener('dragstart', (e) => {
        draggedId = el.dataset.beatId;
        el.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', draggedId);
        }
      });
      el.addEventListener('dragend', () => {
        el.classList.remove('dragging');
        container.querySelectorAll('.drag-over').forEach((node) => node.classList.remove('drag-over'));
      });
      el.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (draggedId && draggedId !== el.dataset.beatId) {
          el.classList.add('drag-over');
        }
      });
      el.addEventListener('dragleave', () => {
        el.classList.remove('drag-over');
      });
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        el.classList.remove('drag-over');
        const targetId = el.dataset.beatId;
        if (draggedId && targetId && draggedId !== targetId) {
          actions.reorderBeat(draggedId, targetId);
        }
      });
    });
  }
}

function bindCommonEvents(container, actions) {
  container.querySelectorAll('[data-track-mode]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setBeatTrackMode(btn.dataset.trackMode));
  });
  container.querySelectorAll('[data-move-beat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.moveBeatStep(btn.dataset.moveBeat, Number(btn.dataset.moveDir));
    });
  });
  container.querySelectorAll('[data-open-id]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openCard(btn.dataset.openType, btn.dataset.openId));
  });
  container.querySelectorAll('[data-action="create-beat"], [data-action="create-card"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.createCard('beat'));
  });
  container.querySelectorAll('[data-action="enter-demo"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.enterDemo());
  });
}
