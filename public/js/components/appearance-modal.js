import {
  BACKGROUND_PRESETS,
  DEFAULT_APPEARANCE,
  FONT_PRESETS,
  FONT_SIZE_PRESETS,
  THEME_PRESETS,
  ensureFontStylesheet,
  normalizeAppearance
} from '../core/appearance.js';
import { escapeHtml } from '../utils/dom.js';
import { closeModal, setupModalShell } from './sync-modal.js';

export function mountAppearancePanel({
  bodyEl,
  footEl,
  closeModal: closeFn = closeModal,
  demoMode = false,
  projectId = null,
  projectTitle = '',
  globalAppearance,
  projectOverride = null,
  onChangeGlobal,
  onChangeProject,
  onClearProjectOverride,
  onResetGlobal
}) {

  let currentGlobal = normalizeAppearance(globalAppearance);
  let currentOverride = projectOverride ? normalizeAppearance(projectOverride) : null;
  const canCustomizeBook = Boolean(!demoMode && projectId);
  let editScope = canCustomizeBook && currentOverride ? 'project' : 'global';

  const getEditingConfig = () => (editScope === 'project' ? currentOverride || currentGlobal : currentGlobal);

  const renderModalContent = () => {
    const prevScroll = bodyEl.scrollTop;
    const cfg = getEditingConfig();
    ensureFontStylesheet(cfg.font);

    const lightThemes = THEME_PRESETS.filter((t) => t.group === 'light');
    const darkThemes = THEME_PRESETS.filter((t) => t.group === 'dark');

    const scopeBarHtml = canCustomizeBook
      ? `
        <div class="appearance-scope-bar">
          <div class="segmented" role="tablist" aria-label="外观应用范围">
            <button
              type="button"
              class="segmented-btn"
              role="tab"
              aria-selected="${editScope === 'global' ? 'true' : 'false'}"
              data-apr-scope="global"
            >全局通用</button>
            <button
              type="button"
              class="segmented-btn"
              role="tab"
              aria-selected="${editScope === 'project' ? 'true' : 'false'}"
              data-apr-scope="project"
            >仅当前书目（${escapeHtml(projectTitle || '本书')}）</button>
          </div>
          <span class="appearance-scope-hint">
            ${
              editScope === 'project'
                ? '切走此书后自动切回默认外观，互不干扰'
                : '作为所有未单独换肤书目的默认外观'
            }
          </span>
        </div>
        ${
          editScope === 'global' && currentOverride
            ? `
              <div class="appearance-override-note">
                <span>${escapeHtml(projectTitle)} 当前启用了独立外观，不会自动随全局变化。</span>
                <button type="button" class="text-link-btn is-sm" id="apr-clear-override-inline">恢复跟随全局</button>
              </div>
            `
            : ''
        }
      `
      : `
        <p class="page-desc" style="font-size:13px;">
          示例沙盒模式下调整将保存为你的全局外观偏好，随时切换真实书目均可沿用。
        </p>
      `;

    const renderSwatchGroup = (list) =>
      list
        .map(
          (t) => `
          <button
            type="button"
            class="theme-swatch"
            data-apr-theme="${escapeHtml(t.id)}"
            aria-pressed="${cfg.theme === t.id ? 'true' : 'false'}"
          >
            <span class="theme-chip" style="background:${t.bg};border-color:color-mix(in srgb, ${t.ink} 22%, transparent);">
              <span class="theme-chip-card" style="background:${t.surface};"></span>
              <span class="theme-chip-dot" style="background:${t.accent};"></span>
            </span>
            <span class="theme-swatch-text">
              <strong>${escapeHtml(t.name)}</strong>
              <span>${escapeHtml(t.vibe)}</span>
            </span>
          </button>
        `
        )
        .join('');

    const bgButtonsHtml = BACKGROUND_PRESETS.map(
      (b) => `
        <button
          type="button"
          class="bg-pattern-btn"
          data-apr-bg="${escapeHtml(b.id)}"
          aria-pressed="${cfg.bgPattern === b.id ? 'true' : 'false'}"
          title="${escapeHtml(b.desc)}"
        >
          <span class="bg-pattern-sample" data-preview-pattern="${escapeHtml(b.id)}"></span>
          <span class="bg-pattern-name">${escapeHtml(b.name)}</span>
        </button>
      `
    ).join('');

    const fontButtonsHtml = FONT_PRESETS.map(
      (f) => `
        <button
          type="button"
          class="font-preset-btn"
          data-apr-font="${escapeHtml(f.id)}"
          aria-pressed="${cfg.font === f.id ? 'true' : 'false'}"
        >
          <div class="font-preset-head">
            <strong>${escapeHtml(f.name)}</strong>
            <span class="pill-tag">${escapeHtml(f.tag)}</span>
          </div>
          <div class="font-preset-sample" style="font-family:${escapeHtml(f.previewFamily)};">${escapeHtml(f.sample)}</div>
          <div class="font-preset-desc">${escapeHtml(f.desc)}</div>
        </button>
      `
    ).join('');

    const sizeButtonsHtml = FONT_SIZE_PRESETS.map(
      (s) => `
        <button
          type="button"
          class="segmented-btn"
          role="radio"
          aria-checked="${cfg.fontSize === s.id ? 'true' : 'false'}"
          data-apr-size="${escapeHtml(s.id)}"
        >${escapeHtml(s.name)} ${escapeHtml(s.px)}</button>
      `
    ).join('');

    bodyEl.innerHTML = `
      ${scopeBarHtml}

      <div
        class="appearance-preview-card"
        data-theme="${escapeHtml(cfg.theme)}"
        data-bg-pattern="${escapeHtml(cfg.bgPattern)}"
        data-font="${escapeHtml(cfg.font)}"
        data-font-size="${escapeHtml(cfg.fontSize)}"
      >
        <div class="appearance-preview-inner">
          <div class="appearance-preview-meta">实时效果预览 · ${escapeHtml(
            THEME_PRESETS.find((t) => t.id === cfg.theme)?.name || ''
          )}</div>
          <div class="appearance-preview-title">周沉 · 三号塔守灯队长</div>
          <p class="appearance-preview-prose">雾夜钟停，铜铃声落处，旧历残页上的字迹正在显影。0123</p>
        </div>
      </div>

      <section class="appearance-section">
        <div class="appearance-subhead">配色主题</div>
        <div class="appearance-sublabel">浅色系 · 5 款</div>
        <div class="theme-swatch-grid">${renderSwatchGroup(lightThemes)}</div>
        <div class="appearance-sublabel" style="margin-top:10px;">深色系 · 4 款</div>
        <div class="theme-swatch-grid">${renderSwatchGroup(darkThemes)}</div>
      </section>

      <section class="appearance-section">
        <div class="appearance-subhead">画布背景质感</div>
        <div class="bg-pattern-grid">${bgButtonsHtml}</div>
      </section>

      <section class="appearance-section">
        <div class="appearance-subhead">文学与写作字体</div>
        <div class="font-preset-grid">${fontButtonsHtml}</div>
      </section>

      <section class="appearance-section">
        <div class="appearance-subhead">阅读字号</div>
        <div class="segmented" role="radiogroup" aria-label="阅读字号">${sizeButtonsHtml}</div>
      </section>
    `;

    footEl.innerHTML = `
      <div>
        ${
          editScope === 'project'
            ? '<button type="button" class="btn btn-sm" id="apr-reset-btn">取消独立皮肤（跟随全局）</button>'
            : '<button type="button" class="btn btn-sm" id="apr-reset-btn">恢复默认外观</button>'
        }
      </div>
      <div>
        <button type="button" class="btn btn-sm btn-primary" id="apr-done-btn">完成</button>
      </div>
    `;

    bodyEl.scrollTop = prevScroll;
    bindEvents();
  };

  const applyPatch = (patch) => {
    if (editScope === 'project') {
      currentOverride = normalizeAppearance({ ...(currentOverride || currentGlobal), ...patch });
      onChangeProject?.(currentOverride);
    } else {
      currentGlobal = normalizeAppearance({ ...currentGlobal, ...patch });
      onChangeGlobal?.(currentGlobal);
    }
    renderModalContent();
  };

  const bindEvents = () => {
    bodyEl.querySelectorAll('[data-apr-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextScope = btn.dataset.aprScope;
        if (nextScope === editScope) return;
        editScope = nextScope;
        if (editScope === 'project' && !currentOverride) {
          currentOverride = { ...currentGlobal };
          onChangeProject?.(currentOverride);
        }
        renderModalContent();
      });
    });

    document.getElementById('apr-clear-override-inline')?.addEventListener('click', () => {
      currentOverride = null;
      onClearProjectOverride?.();
      renderModalContent();
    });

    bodyEl.querySelectorAll('[data-apr-theme]').forEach((btn) => {
      btn.addEventListener('click', () => applyPatch({ theme: btn.dataset.aprTheme }));
    });

    bodyEl.querySelectorAll('[data-apr-bg]').forEach((btn) => {
      btn.addEventListener('click', () => applyPatch({ bgPattern: btn.dataset.aprBg }));
    });

    bodyEl.querySelectorAll('[data-apr-font]').forEach((btn) => {
      btn.addEventListener('click', () => applyPatch({ font: btn.dataset.aprFont }));
    });

    bodyEl.querySelectorAll('[data-apr-size]').forEach((btn) => {
      btn.addEventListener('click', () => applyPatch({ fontSize: btn.dataset.aprSize }));
    });

    document.getElementById('apr-reset-btn')?.addEventListener('click', () => {
      if (editScope === 'project') {
        currentOverride = null;
        editScope = 'global';
        onClearProjectOverride?.();
      } else {
        currentGlobal = { ...DEFAULT_APPEARANCE };
        onResetGlobal?.();
      }
      renderModalContent();
    });

    document.getElementById('apr-done-btn')?.addEventListener('click', closeFn);
  };

  renderModalContent();
}

export function openAppearanceModal(options) {
  const { bodyEl, footEl, closeModal: closeFn } = setupModalShell('外观与字体');
  mountAppearancePanel({ ...options, bodyEl, footEl, closeModal: closeFn });
}
