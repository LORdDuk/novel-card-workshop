import { DEFAULT_PROJECT_ID, deriveSealChar } from '../core/projects.js';
import { ICONS, escapeHtml } from '../utils/dom.js';
import { mediaUrl } from '../utils/media.js';

function formatShortTime(isoStr) {
  if (!isoStr) return '尚未编辑';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '尚未编辑';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function renderProjectsHubView(container, state, actions) {
  const projects = Array.isArray(state.projects) ? state.projects : [];
  const activeProjectTitle = state.demoMode
    ? '《潮汐纪事》（示例沙盒）'
    : actions.getProjectTitle?.() || projects.find((p) => p.id === state.activeProjectId)?.title || '《未命名新作》';

  const cardsHtml = projects
    .map((proj) => {
      const isActive = !state.demoMode && state.activeProjectId === proj.id;
      const isPrimary = proj.id === DEFAULT_PROJECT_ID || proj.source === 'primary';
      const sealChar = deriveSealChar(proj.title, proj.seal);
      const stats = actions.getProjectStats
        ? actions.getProjectStats(proj)
        : { totalCards: 0, charCount: 0, facCount: 0, beatCount: 0, openClueCount: 0 };
      const canDelete = !isPrimary && projects.length > 1;

      return `
        <article class="project-card${isActive ? ' is-active' : ''}" data-project-card="${escapeHtml(proj.id)}">
          <div class="project-card-head">
            <button
              type="button"
              class="project-card-switch-area"
              data-switch-project="${escapeHtml(proj.id)}"
              aria-label="${escapeHtml(isActive ? `进入「${proj.title}」总览` : `切换至「${proj.title}」`)}"
            >
              <span class="project-card-brand">
                ${
                  proj.coverMediaId
                    ? `<img class="project-cover-thumb" src="${escapeHtml(mediaUrl(proj.coverMediaId))}" alt="${escapeHtml(proj.title)} 封面" loading="lazy" decoding="async" />`
                    : `<span class="project-seal${isActive ? ' is-active' : ''}" aria-hidden="true">${escapeHtml(sealChar)}</span>`
                }
                <span class="project-card-titles">
                  <span class="project-card-title-row">
                    <strong class="project-card-title" title="${escapeHtml(proj.title)}">${escapeHtml(proj.title)}</strong>
                    ${isActive ? '<span class="pill-tag is-accent">当前打开</span>' : ''}
                    <span class="pill-tag">${isPrimary ? '主项目' : state.cloudWorkspace ? '云端书目' : '独立本地'}</span>
                  </span>
                  <span class="project-card-sub" title="${escapeHtml(proj.subtitle || (isPrimary ? '主项目' : state.cloudWorkspace ? '独立云端书目' : '独立本地书目'))}">${escapeHtml(proj.subtitle || (isPrimary ? '主项目' : state.cloudWorkspace ? '独立云端书目' : '独立本地书目'))}</span>
                </span>
              </span>
            </button>
          </div>

          <div class="project-card-stats tabular-nums">
            <span>共 <strong>${stats.totalCards}</strong> 张卡片</span>
            <span>角色 ${stats.charCount}</span>
            <span>势力 ${stats.facCount}</span>
            <span>节拍 ${stats.beatCount}</span>
            <span>待闭环伏笔 ${stats.openClueCount}</span>
          </div>

          <div class="project-card-meta tabular-nums">
            最近更新：${escapeHtml(formatShortTime(proj.updatedAt))}
          </div>

          <div class="project-card-foot">
            <button
              type="button"
              class="btn btn-sm ${isActive ? 'btn-outline-strong' : 'btn-primary'}"
              data-switch-project="${escapeHtml(proj.id)}"
            >
              ${isActive ? '进入总览' : '切换至此项目'}
            </button>
            <div class="project-card-actions">
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                data-edit-project="${escapeHtml(proj.id)}"
              >编辑</button>
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                data-export-project="${escapeHtml(proj.id)}"
              >导出</button>
              ${
                canDelete
                  ? `<button type="button" class="btn btn-sm btn-ghost btn-danger-text" data-ask-delete-project="${escapeHtml(
                      proj.id
                    )}">删除</button>`
                  : ''
              }
            </div>
          </div>

          ${
            canDelete
              ? `
                <div class="project-delete-confirm hidden" data-delete-confirm="${escapeHtml(proj.id)}">
                  <span>确定永久删除「${escapeHtml(proj.title)}」及旗下全部卡片？</span>
                  <div class="project-delete-confirm-btns">
                    <button type="button" class="btn btn-sm btn-danger" data-confirm-delete="${escapeHtml(proj.id)}">确认删除</button>
                    <button type="button" class="btn btn-sm" data-cancel-delete="${escapeHtml(proj.id)}">取消</button>
                  </div>
                </div>
              `
              : ''
          }
        </article>
      `;
    })
    .join('');

  container.innerHTML = `
    <header class="page-header">
      <div class="page-title-block">
        <div class="page-title-row">
          <h1 class="page-title">全部项目</h1>
          <span class="page-count tabular-nums">共 ${projects.length} 本书目</span>
          <span class="pill-tag is-accent">当前：${escapeHtml(activeProjectTitle)}</span>
        </div>
        <p class="page-desc">
          在此统一切换当前写作项目，或新建、导入与备份多部作品；每部作品拥有独立的卡片库、界域词典与避讳词表，互不串库。
        </p>
      </div>
      <div class="header-actions">
        <input type="file" id="hub-import-file" accept="application/json,.json" class="hidden" />
        <button type="button" class="btn btn-sm" id="hub-import-btn">导入项目 JSON</button>
        <button type="button" class="btn btn-primary" id="hub-create-project">
          ${ICONS.plus}<span>新建项目</span>
        </button>
      </div>
    </header>

    <section class="projects-grid" aria-label="书目列表">
      ${cardsHtml}
    </section>

    <section class="projects-demo-strip" aria-label="示例沙盒">
      <div class="projects-demo-left">
        <div class="project-seal" aria-hidden="true">潮</div>
        <div class="project-card-titles">
          <div class="project-card-title-row">
            <strong class="projects-demo-title">《潮汐纪事》示例沙盒</strong>
            ${state.demoMode ? '<span class="pill-tag is-accent">正在预览</span>' : '<span class="pill-tag">只读体验</span>'}
          </div>
          <p class="project-card-sub">内置 28 张完整演示卡片，仅在内存中预览，绝不污染上述任何真实书目。</p>
        </div>
      </div>
      <div class="projects-demo-actions">
        <button type="button" class="btn btn-sm${state.demoMode ? ' btn-outline-strong' : ''}" id="hub-toggle-demo">
          ${state.demoMode ? '退出演示沙盒' : '进入示例沙盒'}
        </button>
      </div>
    </section>
  `;

  document.getElementById('hub-create-project')?.addEventListener('click', () => {
    actions.openCreateProjectModal?.();
  });

  const fileInput = document.getElementById('hub-import-file');
  document.getElementById('hub-import-btn')?.addEventListener('click', () => {
    fileInput?.click();
  });
  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await actions.importProjectFile?.(file);
    fileInput.value = '';
  });

  document.getElementById('hub-toggle-demo')?.addEventListener('click', () => {
    if (state.demoMode) actions.exitDemo();
    else actions.enterDemo();
  });

  container.querySelectorAll('[data-switch-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.switchProject?.(btn.dataset.switchProject, 'overview');
    });
  });

  container.querySelectorAll('[data-edit-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.openEditProjectModal?.(btn.dataset.editProject);
    });
  });

  container.querySelectorAll('[data-export-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.exportProjectById?.(btn.dataset.exportProject);
    });
  });

  container.querySelectorAll('[data-ask-delete-project]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.askDeleteProject;
      container
        .querySelector(`[data-delete-confirm="${CSS.escape(id)}"]`)
        ?.classList.remove('hidden');
    });
  });

  container.querySelectorAll('[data-cancel-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.cancelDelete;
      container
        .querySelector(`[data-delete-confirm="${CSS.escape(id)}"]`)
        ?.classList.add('hidden');
    });
  });

  container.querySelectorAll('[data-confirm-delete]').forEach((btn) => {
    btn.addEventListener('click', () => {
      actions.deleteProjectById?.(btn.dataset.confirmDelete);
    });
  });
}
