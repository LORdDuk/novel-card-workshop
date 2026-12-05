/**
 * 移动端 / 快捷键「闪念速记」底部抽屉 / 轻量化弹窗组件
 */

import {
  QUICK_CAPTURE_META,
  QUICK_CAPTURE_ORDER,
  buildQuickCaptureCard,
  resolveDefaultQuickType
} from '../core/quick-capture.js';
import { checkTabooWords, getCardType } from '../core/schema.js';
import { escapeHtml } from '../utils/dom.js';

const LAST_QUICK_TYPE_KEY = 'ha_workshop_quick_type_v1';

function loadLastQuickType() {
  try {
    return localStorage.getItem(LAST_QUICK_TYPE_KEY) || '';
  } catch {
    return '';
  }
}

function saveLastQuickType(typeKey) {
  try {
    localStorage.setItem(LAST_QUICK_TYPE_KEY, String(typeKey || ''));
  } catch {
    // ignore storage errors
  }
}

export function isQuickCaptureModalOpen() {
  return Boolean(document.getElementById('qc-backdrop'));
}

export function openQuickCaptureModal({
  projectTitle = '当前书目',
  activeView = 'overview',
  activeDeck = 'char',
  cards = {},
  dictionary = {},
  isOffline = false,
  onSaveCard,
  onClosed
} = {}) {
  document.getElementById('qc-backdrop')?.remove();

  const lastFocused = document.activeElement;
  let currentType = resolveDefaultQuickType({
    activeView,
    activeDeck,
    lastType: loadLastQuickType()
  });

  const wrap = document.createElement('div');
  wrap.id = 'qc-backdrop';
  wrap.className = 'qc-backdrop';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-labelledby', 'qc-title-heading');

  const meta0 = QUICK_CAPTURE_META[currentType];
  const pillsHtml = QUICK_CAPTURE_ORDER.map((key) => {
    const tDef = getCardType(key);
    const meta = QUICK_CAPTURE_META[key];
    const selected = key === currentType;
    return `
      <button
        type="button"
        class="qc-type-pill"
        data-qc-type="${escapeHtml(key)}"
        aria-pressed="${selected ? 'true' : 'false'}"
        title="${escapeHtml(meta.label)}"
      >
        <span>${escapeHtml(tDef?.name || key)}</span>
      </button>
    `;
  }).join('');

  wrap.innerHTML = `
    <div class="qc-sheet">
      <div class="qc-drag-handle" aria-hidden="true"></div>
      <div class="qc-head">
        <div class="qc-head-titles">
          <h2 id="qc-title-heading" class="qc-heading">闪念速记</h2>
          <span class="pill-tag">${escapeHtml(projectTitle)}</span>
          ${isOffline ? '<span class="pill-tag is-warn">离线暂存</span>' : ''}
        </div>
        <button type="button" class="btn btn-icon btn-ghost" id="qc-close" aria-label="关闭速记框">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>

      <div class="qc-type-strip" role="group" aria-label="选择卡片分类">
        ${pillsHtml}
      </div>

      <form id="qc-form" class="qc-form">
        <div class="form-field">
          <label class="form-label" for="qc-title">卡片名称 / 一句话标题</label>
          <input
            type="text"
            id="qc-title"
            class="input-control"
            autocomplete="off"
            placeholder="${escapeHtml(meta0.titlePlaceholder)}"
          />
        </div>
        <div class="form-field">
          <label class="form-label" for="qc-note" id="qc-note-label">${escapeHtml(meta0.noteLabel)}</label>
          <textarea
            id="qc-note"
            class="input-control qc-textarea"
            rows="3"
            placeholder="${escapeHtml(meta0.notePlaceholder)}"
          ></textarea>
        </div>
        <div id="qc-error" class="form-error hidden" aria-live="polite"></div>
        <div id="qc-taboo-hint" class="qc-taboo-hint hidden" aria-live="polite"></div>
        <div id="qc-meta-hint" class="qc-meta-hint">${escapeHtml(meta0.hint)}</div>

        <div class="qc-foot">
          <button type="button" class="btn btn-ghost" id="qc-cancel">取消</button>
          <div class="qc-foot-actions">
            <button type="button" class="btn" id="qc-save-next">保存并继续记</button>
            <button type="submit" class="btn btn-primary" id="qc-save-close">保存卡片</button>
          </div>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(wrap);

  const titleInput = document.getElementById('qc-title');
  const noteInput = document.getElementById('qc-note');
  const noteLabelEl = document.getElementById('qc-note-label');
  const hintEl = document.getElementById('qc-meta-hint');
  const errEl = document.getElementById('qc-error');
  const tabooEl = document.getElementById('qc-taboo-hint');

  const updateTypeUI = () => {
    const meta = QUICK_CAPTURE_META[currentType];
    wrap.querySelectorAll('[data-qc-type]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.qcType === currentType ? 'true' : 'false');
    });
    if (titleInput) titleInput.placeholder = meta.titlePlaceholder;
    if (noteLabelEl) noteLabelEl.textContent = meta.noteLabel;
    if (noteInput) noteInput.placeholder = meta.notePlaceholder;
    if (hintEl) hintEl.textContent = meta.hint;
  };

  const updateTabooNotice = () => {
    if (!tabooEl) return;
    const text = `${titleInput?.value || ''}\n${noteInput?.value || ''}`;
    const hits = checkTabooWords(text, dictionary?.tabooWords || []);
    if (hits.length === 0) {
      tabooEl.classList.add('hidden');
      tabooEl.textContent = '';
      return;
    }
    tabooEl.textContent = `避讳词提醒：命中「${hits.map((h) => h.word).join('、')}」（不影响速记保存，后续可改写）`;
    tabooEl.classList.remove('hidden');
  };

  const close = () => {
    document.removeEventListener('keydown', onKeyDown);
    wrap.remove();
    onClosed?.();
    if (lastFocused && typeof lastFocused.focus === 'function' && document.contains(lastFocused)) {
      lastFocused.focus();
    }
  };

  const submitCapture = (keepOpen) => {
    errEl?.classList.add('hidden');
    try {
      const built = buildQuickCaptureCard({
        typeKey: currentType,
        title: titleInput?.value || '',
        note: noteInput?.value || '',
        existingCards: cards
      });
      saveLastQuickType(built.typeKey);
      onSaveCard?.(built.typeKey, built.card, { keepOpen });
      if (keepOpen) {
        if (titleInput) titleInput.value = '';
        if (noteInput) noteInput.value = '';
        updateTabooNotice();
        titleInput?.focus();
      } else {
        close();
      }
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || '请填写卡片标题';
        errEl.classList.remove('hidden');
      }
      titleInput?.focus();
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      submitCapture(false);
    }
  };
  document.addEventListener('keydown', onKeyDown);

  wrap.addEventListener('click', (e) => {
    if (e.target === wrap) close();
  });
  document.getElementById('qc-close')?.addEventListener('click', close);
  document.getElementById('qc-cancel')?.addEventListener('click', close);

  wrap.querySelectorAll('[data-qc-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.qcType;
      if (!next || next === currentType) return;
      currentType = next;
      saveLastQuickType(currentType);
      updateTypeUI();
      titleInput?.focus();
    });
  });

  titleInput?.addEventListener('input', () => {
    errEl?.classList.add('hidden');
    updateTabooNotice();
  });
  noteInput?.addEventListener('input', updateTabooNotice);

  document.getElementById('qc-save-next')?.addEventListener('click', () => submitCapture(true));
  document.getElementById('qc-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitCapture(false);
  });

  titleInput?.focus();
}
