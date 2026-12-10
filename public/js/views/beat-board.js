import { findChapterByBeatId } from '../core/outline.js';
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

function getBeatSpineState(beat) {
  const raw = String(beat?.draftStatus || '').trim();
  if (raw === '本地已成稿' || raw === '已成稿') {
    return { key: 'done', label: raw };
  }
  if (raw === '本地草稿中' || raw === '细纲就绪' || raw === '草稿中') {
    return { key: 'draft', label: raw };
  }
  return { key: 'outline', label: raw || '仅大纲节拍' };
}

function renderBeatRow(beat, index, total, cardIndex, clues, draggable, traceClueId = null, outline = null) {
  const { planted, payoff } = getBeatClues(clues, beat.id);
  const charsHtml = renderRelationLinks(cardIndex, beat.charIds, 'char');
  const locsHtml = renderRelationLinks(cardIndex, beat.locIds, 'loc');
  const spineState = getBeatSpineState(beat);
  const linkedChapter = outline ? findChapterByBeatId(outline, beat.id) : null;
  const hasTraceMatch = Boolean(
    traceClueId &&
      (planted.some((c) => c.id === traceClueId) || payoff.some((c) => c.id === traceClueId))
  );
  const traceItemClass = traceClueId
    ? hasTraceMatch
      ? ' is-clue-highlighted'
      : ' is-clue-dimmed'
    : '';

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
    <div class="beat-timeline-item${traceItemClass}">
      <div class="beat-spine-rail" aria-hidden="true">
        <span class="beat-spine-node is-${spineState.key}" title="正文进度：${escapeHtml(spineState.label)}"></span>
        <span class="beat-spine-line"></span>
      </div>
      <article
        class="beat-row${draggable ? ' is-draggable' : ''}${traceItemClass}"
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
            ${
              linkedChapter?.chapter
                ? `<button type="button" class="inline-link beat-chapter-pill" data-open-plot-chapter="${escapeHtml(linkedChapter.chapter.id)}" title="跳至「卷章剧情台」对应章节">📖 ${escapeHtml(linkedChapter.volume.title)} · 第${escapeHtml(linkedChapter.chapter.number)}章</button>`
                : ''
            }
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
                ${planted
                  .map(
                    (c) =>
                      `<button type="button" class="inline-link clue-tag is-plant${traceClueId === c.id ? ' is-tracing' : ''}" data-clue-trace="${escapeHtml(c.id)}" title="点击跨章追踪「${escapeHtml(c.title)}」埋设与回收节点">埋 · ${escapeHtml(c.title)}</button>`
                  )
                  .join('')}
                ${payoff
                  .map(
                    (c) =>
                      `<button type="button" class="inline-link clue-tag is-payoff${traceClueId === c.id ? ' is-tracing' : ''}" data-clue-trace="${escapeHtml(c.id)}" title="点击跨章追踪「${escapeHtml(c.title)}」埋设与回收节点">收 · ${escapeHtml(c.title)}</button>`
                  )
                  .join('')}
                ${locsHtml}
                ${charsHtml}
              </div>
            `
            : ''
        }
      </article>
    </div>
  `;
}

export function renderBeatBoardView(container, state, actions) {
  const cardIndex = buildCardIndex(state.cards);
  const allBeats = [...(state.cards.beat || [])];
  const clues = state.cards.clue || [];
  const trackMode = state.beatTrackMode || 'narrative';
  const rawTraceId = state.beatTraceClueId || null;
  const tracedClue = rawTraceId ? clues.find((c) => c.id === rawTraceId) || null : null;
  const traceClueId = tracedClue ? tracedClue.id : null;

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
          <div class="beat-list is-spine-timeline">
            ${items.map((b, idx) => renderBeatRow(b, idx, items.length, cardIndex, clues, true, traceClueId, state.outline)).join('')}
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
            <div class="beat-list is-spine-timeline">
              ${ordered.map((b, idx) => renderBeatRow(b, idx, ordered.length, cardIndex, clues, false, traceClueId, state.outline)).join('')}
            </div>
          </section>
        `;
      })
      .join('');
  }

  const legendHtml = `
    <div class="beat-spine-legend">
      <span class="spine-legend-item"><i class="beat-spine-node is-done" aria-hidden="true"></i>已成稿</span>
      <span class="spine-legend-item"><i class="beat-spine-node is-draft" aria-hidden="true"></i>草稿 / 细纲</span>
      <span class="spine-legend-item"><i class="beat-spine-node is-outline" aria-hidden="true"></i>仅大纲</span>
      <span class="spine-legend-tip">· 点击「埋 / 收」胶囊可跨章高亮伏笔因果</span>
    </div>
  `;

  const traceBannerHtml = tracedClue
    ? `
      <div class="beat-trace-banner" role="status">
        <span>正在追踪伏笔：<strong>${escapeHtml(tracedClue.title || '(未命名伏笔)')}</strong>（朱砂为埋设，松绿为收束）</span>
        <div class="beat-trace-actions">
          <button type="button" class="btn btn-sm" data-open-type="clue" data-open-id="${escapeHtml(tracedClue.id)}">打开伏笔卡</button>
          <button type="button" class="btn btn-sm btn-ghost" data-clue-trace="">取消追踪</button>
        </div>
      </div>
    `
    : '';

  container.innerHTML = `${headerHtml}${legendHtml}${traceBannerHtml}<div class="lane-stack">${lanesHtml}</div>`;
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
  container.querySelectorAll('[data-open-plot-chapter]').forEach((btn) => {
    btn.addEventListener('click', () => actions.openPlotChapter?.(btn.dataset.openPlotChapter));
  });
  container.querySelectorAll('[data-clue-trace]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.setBeatTraceClue?.(btn.dataset.clueTrace || null);
    });
  });
  container.querySelectorAll('[data-action="create-beat"], [data-action="create-card"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.createCard('beat'));
  });
  container.querySelectorAll('[data-action="enter-demo"]').forEach((btn) => {
    btn.addEventListener('click', () => actions.enterDemo());
  });
}
