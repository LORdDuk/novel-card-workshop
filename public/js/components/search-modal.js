/**
 * 跨 7 类设定卡库全局搜索浮层（Ctrl+K / Cmd+K）
 */

import { searchAllCards } from '../core/store.js';
import {
  ICONS,
  escapeHtml,
  renderClueStatusIndicator,
  renderMaturityIndicator
} from '../utils/dom.js';

function highlightSnippetHtml(text, query) {
  const safeText = String(text || '');
  const q = String(query || '').trim();
  if (!q) return escapeHtml(safeText);
  const lower = safeText.toLowerCase();
  const idx = lower.indexOf(q.toLowerCase());
  if (idx === -1) return escapeHtml(safeText);
  const before = safeText.slice(0, idx);
  const match = safeText.slice(idx, idx + q.length);
  const after = safeText.slice(idx + q.length);
  return `${escapeHtml(before)}<mark>${escapeHtml(match)}</mark>${escapeHtml(after)}`;
}

export function openGlobalSearchModal({ cards, showPrivate = true, onSelectCard }) {
  const existing = document.getElementById('gsearch-backdrop');
  existing?.remove();

  const lastFocused = document.activeElement;
  const wrap = document.createElement('div');
  wrap.id = 'gsearch-backdrop';
  wrap.className = 'gsearch-backdrop';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-label', '全库搜索卡片');

  wrap.innerHTML = `
    <div class="gsearch-box">
      <div class="gsearch-input-row">
        ${ICONS.search}
        <input
          type="search"
          id="gsearch-input"
          class="gsearch-input"
          autocomplete="off"
          placeholder="跨 7 类卡片库检索名称、代号、动机、规则或正文笔记…"
          aria-label="输入关键词搜索全库"
        />
        <button type="button" class="btn btn-sm btn-ghost" id="gsearch-close">Esc 关闭</button>
      </div>
      <div class="gsearch-results" id="gsearch-results" role="listbox"></div>
      <div class="gsearch-foot">
        <span><kbd>↑</kbd> <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 打开卡片 · <kbd>Esc</kbd> 关闭</span>
        <span id="gsearch-count" class="tabular-nums"></span>
      </div>
    </div>
  `;

  document.body.appendChild(wrap);
  const inputEl = document.getElementById('gsearch-input');
  const resultsEl = document.getElementById('gsearch-results');
  const countEl = document.getElementById('gsearch-count');
  const closeBtn = document.getElementById('gsearch-close');

  let currentHits = [];
  let selectedIdx = 0;

  const close = () => {
    document.removeEventListener('keydown', onGlobalKey);
    wrap.remove();
    if (lastFocused && typeof lastFocused.focus === 'function') {
      lastFocused.focus();
    }
  };

  const renderList = () => {
    const q = inputEl?.value || '';
    currentHits = searchAllCards(cards, q, { showPrivate, limit: 36 });
    if (selectedIdx >= currentHits.length) selectedIdx = Math.max(0, currentHits.length - 1);
    if (countEl) {
      countEl.textContent = q.trim() ? `命中 ${currentHits.length} 张` : `共列出 ${currentHits.length} 张最近卡片`;
    }

    if (currentHits.length === 0) {
      resultsEl.innerHTML = `<div class="gsearch-empty">未找到与「${escapeHtml(q.trim())}」匹配的卡片。</div>`;
      return;
    }

    resultsEl.innerHTML = currentHits
      .map((hit, idx) => {
        const statusHtml =
          hit.typeKey === 'clue'
            ? renderClueStatusIndicator(hit.card.status)
            : renderMaturityIndicator(hit.card.maturity);
        return `
          <button
            type="button"
            class="gsearch-item${idx === selectedIdx ? ' is-selected' : ''}"
            role="option"
            aria-selected="${idx === selectedIdx ? 'true' : 'false'}"
            data-hit-idx="${idx}"
          >
            <div class="gsearch-item-main">
              <div class="gsearch-item-top">
                <span class="pill-tag">${escapeHtml(hit.typeName)}</span>
                <strong class="gsearch-item-title">${highlightSnippetHtml(hit.title, q)}</strong>
              </div>
              ${hit.snippet ? `<div class="gsearch-item-snippet">${highlightSnippetHtml(hit.snippet, q)}</div>` : ''}
            </div>
            <div class="gsearch-item-side">
              ${statusHtml}
            </div>
          </button>
        `;
      })
      .join('');

    resultsEl.querySelectorAll('[data-hit-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hit = currentHits[Number(btn.dataset.hitIdx)];
        if (!hit) return;
        close();
        onSelectCard?.(hit.typeKey, hit.id);
      });
    });

    resultsEl.querySelector('.gsearch-item.is-selected')?.scrollIntoView?.({ block: 'nearest' });
  };

  const onGlobalKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === 'ArrowDown') {
      if (currentHits.length === 0) return;
      e.preventDefault();
      selectedIdx = (selectedIdx + 1) % currentHits.length;
      renderList();
      return;
    }
    if (e.key === 'ArrowUp') {
      if (currentHits.length === 0) return;
      e.preventDefault();
      selectedIdx = (selectedIdx - 1 + currentHits.length) % currentHits.length;
      renderList();
      return;
    }
    if (e.key === 'Enter' && currentHits.length > 0 && document.activeElement === inputEl) {
      e.preventDefault();
      const chosen = currentHits[selectedIdx] || currentHits[0];
      if (chosen) {
        close();
        onSelectCard?.(chosen.typeKey, chosen.id);
      }
    }
  };

  document.addEventListener('keydown', onGlobalKey);
  inputEl?.addEventListener('input', () => {
    selectedIdx = 0;
    renderList();
  });
  closeBtn?.addEventListener('click', close);
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) close();
  });

  renderList();
  inputEl?.focus();
}
