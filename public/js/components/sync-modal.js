import { stripBookTitleMarks } from '../core/projects.js';
import { REFERENCE_TABOO_PRESET } from '../core/schema.js';
import { formatSyncInterval } from '../core/sync-prefs.js';
import { escapeHtml } from '../utils/dom.js';
import { mediaUrl } from '../utils/media.js';

let activeKeyHandler = null;
let lastFocusedBeforeModal = null;

export function closeModal() {
  const backdrop = document.getElementById('modal-backdrop');
  const panel = backdrop?.querySelector('.modal-panel');
  const subbar = document.getElementById('modal-subbar');
  panel?.classList.remove('is-settings-modal');
  if (subbar) {
    subbar.innerHTML = '';
    subbar.classList.add('hidden');
  }
  backdrop.classList.add('hidden');
  if (activeKeyHandler) {
    document.removeEventListener('keydown', activeKeyHandler);
    activeKeyHandler = null;
  }
  if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
    lastFocusedBeforeModal.focus();
  }
  lastFocusedBeforeModal = null;
}

export function setupModalShell(titleText, options = {}) {
  lastFocusedBeforeModal = document.activeElement;
  const backdrop = document.getElementById('modal-backdrop');
  const panel = backdrop?.querySelector('.modal-panel');
  const titleEl = document.getElementById('modal-title');
  const subbarEl = document.getElementById('modal-subbar');
  const bodyEl = document.getElementById('modal-body');
  const footEl = document.getElementById('modal-foot');

  panel?.classList.toggle('is-settings-modal', Boolean(options?.isSettings));
  titleEl.textContent = titleText;
  if (subbarEl) {
    subbarEl.innerHTML = '';
    subbarEl.classList.add('hidden');
  }
  backdrop.classList.remove('hidden');
  document.getElementById('modal-close').onclick = closeModal;
  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeModal();
  };

  if (activeKeyHandler) document.removeEventListener('keydown', activeKeyHandler);
  activeKeyHandler = (e) => {
    if (e.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', activeKeyHandler);

  return { subbarEl, bodyEl, footEl, closeModal };
}

function formatSyncTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return String(iso);
  }
}

export function openSyncModal({
  demoMode,
  liveNotionMode,
  isLocalProject = false,
  projectTitle = '',
  cloudWorkspace = false,
  workspaceStorage = 'none',
  cloudSyncStatus = 'idle',
  cloudRevision = 0,
  cloudUpdatedAt = null,
  cloudNextSyncAt = null,
  cloudSyncError = '',
  autoSync = null,
  onSaveCloudNow = null,
  onPullCloud = null,
  onForcePushCloud = null,
  patch,
  onSyncRemoteOrPatch,
  onDownloadPatch,
  onExportProject = null,
  onOpenNotionConfig = null,
  onOpenAutoSyncSettings = null,
  onCopySummary,
  onDiscardDraft
}) {
  const { bodyEl, footEl } = setupModalShell('变更 Diff 与同步审阅');
  const { created, updated, deleted, totalChanges } = patch.operations;

  const isLocalFile = workspaceStorage === 'local-file';
  const isImmediate = Number(autoSync?.intervalSeconds) === 0;
  const storageLabel =
    workspaceStorage === 'cloudflare-d1'
      ? 'Cloudflare D1 云端工作区'
      : workspaceStorage === 'cloudflare-kv'
        ? 'Cloudflare KV 云端工作区'
        : '本地文件持久化工作区';
  const syncStatusMap = {
    syncing: { label: isLocalFile ? '保存中…' : '同步中…', tone: 'syncing' },
    pending: {
      label: autoSync?.enabled === false ? (isLocalFile ? '有未保存改动（手动）' : '有未同步改动（手动）') : isLocalFile ? '待自动保存' : '待自动同步',
      tone: 'pending'
    },
    synced: { label: isLocalFile ? '已保存' : '已同步', tone: 'synced' },
    conflict: { label: '发现云端版本冲突', tone: 'conflict' },
    error: { label: '同步待重试', tone: 'error' },
    idle: { label: '就绪', tone: 'muted' }
  };
  const statusInfo = syncStatusMap[cloudSyncStatus] || syncStatusMap.idle;
  const autoSyncDesc =
    autoSync && autoSync.enabled === false
      ? isLocalFile
        ? '自动保存：已关闭（手动保存）'
        : '自动同步：已关闭（手动同步）'
      : isImmediate
        ? isLocalFile
          ? '自动保存：修改后立即写入本地文件'
          : '自动同步：已开启（修改后立即同步）'
        : isLocalFile
          ? `自动保存：每 ${formatSyncInterval(autoSync?.intervalSeconds || 30)}`
          : `自动同步：已开启（每 ${formatSyncInterval(autoSync?.intervalSeconds || 30)}）`;
  const nextSyncText =
    cloudSyncStatus === 'pending' && autoSync?.enabled !== false && !isImmediate && cloudNextSyncAt
      ? ` · 下次预计 ${formatSyncTime(cloudNextSyncAt)}`
      : '';

  const cloudCardHtml =
    cloudWorkspace && !demoMode
      ? `
        <section class="cloud-sync-card${cloudSyncStatus === 'conflict' ? ' is-conflict' : ''}" aria-label="云端存储状态">
          <div class="cloud-sync-head">
            <div class="cloud-sync-title-wrap">
              <strong class="cloud-sync-title">${escapeHtml(storageLabel)}</strong>
              <span class="pill-tag cloud-sync-pill is-${escapeHtml(statusInfo.tone)}">${escapeHtml(statusInfo.label)}</span>
            </div>
            <div class="cloud-sync-meta tabular-nums">
              ${cloudRevision > 0 ? `修订 #${cloudRevision}` : '尚未上传初始版本'}
              ${cloudUpdatedAt ? ` · ${escapeHtml(formatSyncTime(cloudUpdatedAt))}` : ''}
            </div>
          </div>
          <div class="cloud-sync-meta tabular-nums">
            ${escapeHtml(autoSyncDesc)}${escapeHtml(nextSyncText)}
          </div>
          ${
            cloudSyncStatus === 'conflict'
              ? `<div class="inline-alert">${escapeHtml(cloudSyncError || '云端在其它设备已有更新版本，请选择以哪一端为准：')}</div>`
              : cloudSyncStatus === 'error' && cloudSyncError
                ? `<div class="inline-alert">${escapeHtml(cloudSyncError)}</div>`
                : ''
          }
          <div class="cloud-sync-actions">
            ${
              cloudSyncStatus === 'conflict'
                ? `
                  <button type="button" class="btn btn-sm btn-primary" id="btn-cloud-force-push">以本机覆盖云端</button>
                  <button type="button" class="btn btn-sm btn-danger" id="btn-cloud-pull">放弃本地并拉取云端</button>
                `
                : `
                  <button type="button" class="btn btn-sm btn-primary" id="btn-cloud-push">立即同步到云端</button>
                  <button type="button" class="btn btn-sm" id="btn-cloud-pull">从云端拉取最新</button>
                `
            }
            ${
              typeof onOpenAutoSyncSettings === 'function'
                ? '<button type="button" class="btn btn-sm btn-ghost" id="btn-open-autosync-from-sync">自动同步设置…</button>'
                : ''
            }
          </div>
        </section>
      `
      : '';

  const statusHtml = demoMode
    ? `<div class="inline-alert"><strong>示例沙盒模式：</strong>此处仅预览内存中的变更清单，不会覆盖或写入真实项目与 <span translate="no">Notion</span>。</div>`
    : isLocalProject
      ? `<div class="page-desc" style="font-size:13px;">当前为独立书目（${escapeHtml(
          projectTitle || '未命名书目'
        )}）—— ${
          cloudWorkspace
            ? '改动已开启自动保存并同步至云端工作区，不会推送到主项目的 <span translate="no">Notion</span> 数据库；也可导出整本 JSON 备份或下载补丁。'
            : '改动已自动保存在浏览器本地，不会推送到主项目的 <span translate="no">Notion</span> 数据库；可导出整本 JSON 备份或下载补丁。'
        }</div>`
      : `<div class="page-desc" style="font-size:13px;">${
          liveNotionMode
            ? '已连接 Notion API —— 确认后将增量创建、更新或归档到 Notion 7 个数据库（多项目与外观同时受云端持久化保护）。'
            : cloudWorkspace
              ? '已连接云端工作区 —— 卡片、多书目、词典与外观改动会自动同步到持久化存储；下方显示自上次同步以来的差分预览。'
              : '当前为本地快照模式 —— 可保存或下载 sync-patch.json 补丁供离线审阅。'
        }</div>`;

  let diffHtml = '';
  if (totalChanges === 0) {
    diffHtml = `
      <div style="padding:20px 0;color:var(--ink-muted);font-size:14px;">
        暂无未同步变更，本地卡片与当前基线完全一致。
      </div>
    `;
  } else {
    const rows = [];
    for (const c of created) {
      rows.push(`
        <div class="diff-row">
          <div class="diff-row-head">
            <span class="diff-op">+</span>
            <span>[${escapeHtml(c.typeName)}] ${escapeHtml(c.title)}</span>
            <span class="hairline-right-tag" style="margin-left:auto;">新增</span>
          </div>
        </div>
      `);
    }
    for (const u of updated) {
      rows.push(`
        <div class="diff-row">
          <div class="diff-row-head">
            <span class="diff-op">~</span>
            <span>[${escapeHtml(u.typeName)}] ${escapeHtml(u.title)}</span>
            <span class="hairline-right-tag" style="margin-left:auto;">修改</span>
          </div>
          ${u.changes
            .map(
              (ch) => `
            <div class="diff-change">
              ${escapeHtml(ch.label)}：
              <span style="text-decoration:line-through;">${escapeHtml(JSON.stringify(ch.from))}</span>
              →
              <strong style="color:var(--ink);font-weight:500;">${escapeHtml(JSON.stringify(ch.to))}</strong>
            </div>
          `
            )
            .join('')}
        </div>
      `);
    }
    for (const d of deleted) {
      rows.push(`
        <div class="diff-row">
          <div class="diff-row-head">
            <span class="diff-op">-</span>
            <span>[${escapeHtml(d.typeName)}] ${escapeHtml(d.title)}</span>
            <span class="hairline-right-tag" style="margin-left:auto;">移除</span>
          </div>
        </div>
      `);
    }
    diffHtml = `<div class="diff-list">${rows.join('')}</div>`;
  }

  bodyEl.innerHTML = `
    ${cloudCardHtml}
    ${statusHtml}
    ${diffHtml}
    <div id="sync-discard-confirm" class="inline-alert hidden">
      <span>确定放弃本地未同步的改动并恢复到当前基线吗？</span>
      <span style="display:inline-flex;gap:8px;margin-left:10px;">
        <button type="button" class="btn btn-sm btn-primary" id="btn-confirm-discard">确认放弃</button>
        <button type="button" class="btn btn-sm" id="btn-cancel-discard">保留</button>
      </span>
    </div>
  `;

  footEl.innerHTML = `
    <div style="display:flex;gap:8px;">
      ${totalChanges > 0 ? '<button type="button" class="btn btn-sm btn-danger" id="btn-discard-draft">丢弃改动</button>' : ''}
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;">
      ${!demoMode && !isLocalProject && !liveNotionMode && typeof onOpenNotionConfig === 'function' ? '<button type="button" class="btn btn-sm" id="btn-open-notion-from-sync">手动连接 Notion…</button>' : ''}
      ${!demoMode && typeof onExportProject === 'function' ? '<button type="button" class="btn btn-sm" id="btn-export-local-book">导出整本 JSON 备份</button>' : ''}
      ${totalChanges > 0 ? '<button type="button" class="btn btn-sm" id="btn-copy-summary">复制摘要</button>' : ''}
      ${totalChanges > 0 ? '<button type="button" class="btn btn-sm" id="btn-download-patch">下载补丁</button>' : ''}
      ${
        !demoMode && !isLocalProject && totalChanges > 0 && (liveNotionMode || !cloudWorkspace)
          ? `<button type="button" class="btn btn-sm btn-primary" id="btn-confirm-sync">${
              liveNotionMode ? '推送到 Notion' : '保存 sync-patch.json'
            }</button>`
          : ''
      }
      <button type="button" class="btn btn-sm" id="btn-close-sync">关闭</button>
    </div>
  `;

  document.getElementById('btn-close-sync').onclick = closeModal;
  document.getElementById('btn-close-sync').focus();
  document.getElementById('btn-open-notion-from-sync')?.addEventListener('click', () => {
    closeModal();
    onOpenNotionConfig?.();
  });
  document.getElementById('btn-open-autosync-from-sync')?.addEventListener('click', () => {
    closeModal();
    onOpenAutoSyncSettings?.();
  });
  document.getElementById('btn-export-local-book')?.addEventListener('click', () => onExportProject?.());
  document.getElementById('btn-download-patch')?.addEventListener('click', () => onDownloadPatch(patch));
  document.getElementById('btn-copy-summary')?.addEventListener('click', () => onCopySummary(patch));

  const bindCloudBtn = (btnId, handler, busyText) => {
    document.getElementById(btnId)?.addEventListener('click', async (e) => {
      if (typeof handler !== 'function') return;
      const btn = e.currentTarget;
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = busyText;
      try {
        const ok = await handler();
        if (ok) {
          closeModal();
          return;
        }
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    });
  };
  bindCloudBtn('btn-cloud-push', onSaveCloudNow, '同步中…');
  bindCloudBtn('btn-cloud-force-push', onForcePushCloud, '覆盖中…');
  bindCloudBtn('btn-cloud-pull', onPullCloud, '拉取中…');

  document.getElementById('btn-discard-draft')?.addEventListener('click', () => {
    document.getElementById('sync-discard-confirm')?.classList.remove('hidden');
  });
  document.getElementById('btn-cancel-discard')?.addEventListener('click', () => {
    document.getElementById('sync-discard-confirm')?.classList.add('hidden');
  });
  document.getElementById('btn-confirm-discard')?.addEventListener('click', () => {
    onDiscardDraft();
    closeModal();
  });

  document.getElementById('btn-confirm-sync')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = '同步中…';
    const ok = await onSyncRemoteOrPatch(patch);
    if (ok) closeModal();
    else {
      btn.disabled = false;
      btn.textContent = liveNotionMode ? '推送到 Notion' : '保存 sync-patch.json';
    }
  });
}

export function mountDictionaryPanel({
  bodyEl,
  footEl,
  closeModal: closeFn = closeModal,
  projectTitle,
  dictionary,
  onSaveDictionary,
  isActive = () => true
}) {
  const toLines = (arr) => (Array.isArray(arr) ? arr.join('\n') : '');

  bodyEl.innerHTML = `
    <p class="page-desc" style="font-size:13px;">
      自由维护属于新作的书名与案头印章、界域、卷次、世界线，以及创作时不想误用的避用词清单（每行一条，留空即不启用）。
    </p>
    <div class="form-field">
      <label for="dict-project-title">工作台书名（项目展示时自动加书名号，书架印章取首字）</label>
      <input
        id="dict-project-title"
        type="text"
        class="input-control"
        autocomplete="off"
        placeholder="例如：星海孤舟…"
        value="${escapeHtml(stripBookTitleMarks(projectTitle || ''))}"
      />
    </div>
    <div class="form-field">
      <label for="dict-realms">世界 / 界域选项（每行一个）</label>
      <textarea id="dict-realms" class="textarea-control" placeholder="例如：&#10;表世界&#10;里世界…">${escapeHtml(toLines(dictionary.realms))}</textarea>
    </div>
    <div class="form-field">
      <label for="dict-volumes">卷次列表（每行一个）</label>
      <textarea id="dict-volumes" class="textarea-control" placeholder="例如：&#10;第一卷&#10;第二卷…">${escapeHtml(toLines(dictionary.volumes))}</textarea>
    </div>
    <div class="form-field">
      <label for="dict-tracks">世界线标签（每行一个）</label>
      <textarea id="dict-tracks" class="textarea-control" placeholder="例如：&#10;主线&#10;回忆线…">${escapeHtml(toLines(dictionary.worldTracks))}</textarea>
    </div>
    <div class="form-field">
      <label for="dict-taboo">
        <span>避用词提醒清单（每行一个）</span>
        <button type="button" class="text-link-btn is-sm" id="btn-load-preset-taboo">填入参考“去数值套词”</button>
      </label>
      <textarea id="dict-taboo" class="textarea-control" placeholder="留空则不做词表检查…">${escapeHtml(toLines(dictionary.tabooWords))}</textarea>
    </div>
  `;

  footEl.innerHTML = `
    <div></div>
    <div style="display:flex;gap:8px;">
      <button type="button" class="btn btn-sm" id="btn-cancel-dict">取消</button>
      <button type="button" class="btn btn-sm btn-primary" id="btn-save-dict">保存设置</button>
    </div>
  `;

  document.getElementById('dict-project-title')?.focus();

  document.getElementById('btn-load-preset-taboo').onclick = () => {
    const el = document.getElementById('dict-taboo');
    const existing = el.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const merged = Array.from(new Set([...existing, ...REFERENCE_TABOO_PRESET]));
    el.value = merged.join('\n');
  };

  const parseLines = (id) =>
    Array.from(
      new Set(
        (document.getElementById(id)?.value || '')
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );

  document.getElementById('btn-cancel-dict').onclick = closeFn;
  document.getElementById('btn-save-dict').onclick = () => {
    if (typeof isActive === 'function' && !isActive()) return;
    const nextTitle = (document.getElementById('dict-project-title')?.value || '').trim();
    onSaveDictionary(
      {
        realms: parseLines('dict-realms'),
        volumes: parseLines('dict-volumes'),
        worldTracks: parseLines('dict-tracks'),
        tabooWords: parseLines('dict-taboo')
      },
      nextTitle
    );
    closeFn();
  };
}

export function openDictionaryModal(options) {
  const { bodyEl, footEl, closeModal: closeFn } = setupModalShell('词典与规则');
  mountDictionaryPanel({ ...options, bodyEl, footEl, closeModal: closeFn });
}

export function openProjectModal({ mode = 'create', project = null, mediaEnabled = false, demoMode = false, onUploadCover, onSubmit }) {
  const isEdit = mode === 'edit' && Boolean(project);
  const { bodyEl, footEl } = setupModalShell(isEdit ? '编辑项目信息' : '新建小说项目');
  let draftCoverMediaId = String(project?.coverMediaId || '').trim();

  bodyEl.innerHTML = `
    <p class="page-desc" style="font-size:13px;">
      ${
        isEdit
          ? '调整这本书的案头名称、书籍封面、印章或一句话题材备注（不会影响已写好的卡片数据）。'
          : '新项目将从 0 张卡片的纯净空库开始，人物、势力、节拍与词典均与其他书目完全隔离。'
      }
    </p>
    <form id="proj-modal-form" class="form-stack">
      <div class="form-field">
        <label for="proj-input-title">书名 / 项目名称（自动带《》）</label>
        <div class="book-title-input-wrap">
          <span class="book-title-mark" aria-hidden="true">《</span>
          <input
            id="proj-input-title"
            type="text"
            class="book-title-input"
            autocomplete="off"
            placeholder="例如：沧海拾遗…"
            value="${escapeHtml(stripBookTitleMarks(project?.title || ''))}"
            required
          />
          <span class="book-title-mark" aria-hidden="true">》</span>
        </div>
      </div>
      <div class="form-field">
        <span class="field-head">书籍封面（选填）</span>
        <div class="cover-upload-row">
          <div class="cover-upload-preview" id="proj-cover-preview">
            ${
              draftCoverMediaId
                ? `<img src="${escapeHtml(mediaUrl(draftCoverMediaId))}" alt="书籍封面预览" />`
                : '<span>暂无封面</span>'
            }
          </div>
          <div class="cover-upload-controls">
            <input type="file" id="proj-cover-file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" />
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button
                type="button"
                class="btn btn-sm"
                id="btn-proj-upload-cover"
                ${!mediaEnabled || demoMode ? 'disabled' : ''}
              >${draftCoverMediaId ? '更换封面' : '上传封面'}</button>
              <button
                type="button"
                class="btn btn-sm btn-ghost ${draftCoverMediaId ? '' : 'hidden'}"
                id="btn-proj-remove-cover"
              >移除</button>
            </div>
            <span class="field-hint">${
              demoMode
                ? '演示沙盒下不支持上传封面'
                : mediaEnabled
                  ? '自动转为高清 WebP 存入私有 R2 存储，支持 PNG/JPG/WebP。'
                  : '当前环境未挂载媒体存储，保留默认文字印章。'
            }</span>
          </div>
        </div>
      </div>
      <div class="form-field">
        <label for="proj-input-seal">案头印章单字（选填）</label>
        <input
          id="proj-input-seal"
          type="text"
          class="input-control"
          maxlength="2"
          autocomplete="off"
          placeholder="留空则自动取书名首字…"
          value="${escapeHtml(project?.seal || '')}"
        />
      </div>
      <div class="form-field">
        <label for="proj-input-subtitle">题材 / 一句话备注（选填）</label>
        <input
          id="proj-input-subtitle"
          type="text"
          class="input-control"
          autocomplete="off"
          placeholder="如：古风悬疑 · 双线群像…"
          value="${escapeHtml(project?.subtitle || '')}"
        />
      </div>
      <div id="proj-form-error" class="inline-alert hidden" aria-live="polite"></div>
    </form>
  `;

  footEl.innerHTML = `
    <div></div>
    <div style="display:flex;gap:8px;">
      <button type="button" class="btn btn-sm" id="btn-cancel-proj">取消</button>
      <button type="submit" form="proj-modal-form" class="btn btn-sm btn-primary" id="btn-save-proj">
        ${isEdit ? '保存修改' : '创建并进入'}
      </button>
    </div>
  `;

  const titleInput = document.getElementById('proj-input-title');
  const sealInput = document.getElementById('proj-input-seal');
  const subtitleInput = document.getElementById('proj-input-subtitle');
  const errEl = document.getElementById('proj-form-error');
  const coverInputEl = document.getElementById('proj-cover-file');
  const uploadCoverBtn = document.getElementById('btn-proj-upload-cover');
  const removeCoverBtn = document.getElementById('btn-proj-remove-cover');
  const previewEl = document.getElementById('proj-cover-preview');

  const syncCoverPreview = () => {
    if (previewEl) {
      previewEl.innerHTML = draftCoverMediaId
        ? `<img src="${escapeHtml(mediaUrl(draftCoverMediaId))}" alt="书籍封面预览" />`
        : '<span>暂无封面</span>';
    }
    if (uploadCoverBtn) uploadCoverBtn.textContent = draftCoverMediaId ? '更换封面' : '上传封面';
    if (removeCoverBtn) removeCoverBtn.classList.toggle('hidden', !draftCoverMediaId);
  };

  uploadCoverBtn?.addEventListener('click', () => {
    coverInputEl?.click();
  });

  coverInputEl?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !onUploadCover) return;
    uploadCoverBtn.disabled = true;
    uploadCoverBtn.textContent = '压缩上传中…';
    if (errEl) errEl.classList.add('hidden');
    try {
      const media = await onUploadCover(file);
      draftCoverMediaId = media.id;
      syncCoverPreview();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || '封面上传失败';
        errEl.classList.remove('hidden');
      }
    } finally {
      uploadCoverBtn.disabled = !mediaEnabled || demoMode;
      syncCoverPreview();
      coverInputEl.value = '';
    }
  });

  removeCoverBtn?.addEventListener('click', () => {
    draftCoverMediaId = '';
    syncCoverPreview();
  });

  titleInput?.focus();
  document.getElementById('btn-cancel-proj').onclick = closeModal;

  document.getElementById('proj-modal-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const coreTitle = stripBookTitleMarks(titleInput?.value || '');
    const seal = (sealInput?.value || '').trim().slice(0, 2);
    const subtitle = (subtitleInput?.value || '').trim();

    if (!coreTitle) {
      if (errEl) {
        errEl.textContent = '请输入书名或项目名称';
        errEl.classList.remove('hidden');
      }
      titleInput?.focus();
      return;
    }

    onSubmit?.({ title: coreTitle, seal, subtitle, coverMediaId: draftCoverMediaId });
    closeModal();
  });
}

export function openExportProjectModal({
  project,
  totalCards = 0,
  mediaCount = 0,
  mediaEnabled = false,
  demoMode = false,
  onConfirmExport
}) {
  const { bodyEl, footEl } = setupModalShell('导出整本备份');
  const canEmbedImages = mediaEnabled && mediaCount > 0 && !demoMode;

  bodyEl.innerHTML = `
    <div class="sync-intro">
      将导出书目「<strong>${escapeHtml(project?.title || '未命名项目')}</strong>」的完整卡片、界域词典与卷章大纲（当前共 <strong>${totalCards}</strong> 张卡片${mediaCount > 0 ? `，引用 <strong>${mediaCount}</strong> 张图片` : ''}）。
    </div>
    <label class="export-option-box${canEmbedImages ? '' : ' is-disabled'}" for="export-include-media">
      <input
        type="checkbox"
        id="export-include-media"
        ${canEmbedImages ? 'checked' : ''}
        ${canEmbedImages ? '' : 'disabled'}
      />
      <span>
        <strong>附带本书图片（完整迁移包 v3）</strong>
        <span class="export-option-hint">
          ${
            canEmbedImages
              ? '推荐勾选：将本书封面、人物立绘与图库打包内嵌进备份 JSON，跨设备恢复或删原书后图片也不会失效。'
              : mediaCount === 0
                ? '本书当前未引用任何图片，将直接导出轻量级 JSON 备份。'
                : '当前环境未启用云端/本地图片库，将仅导出卡片、词典与大纲结构。'
          }
        </span>
      </span>
    </label>
  `;

  footEl.innerHTML = `
    <div class="modal-foot-right">
      <button type="button" class="btn btn-sm" id="btn-cancel-export-proj">取消</button>
      <button type="button" class="btn btn-sm btn-primary" id="btn-confirm-export-project">导出备份文件</button>
    </div>
  `;

  document.getElementById('btn-cancel-export-proj').onclick = closeModal;
  const confirmBtn = document.getElementById('btn-confirm-export-project');
  confirmBtn.onclick = async () => {
    const includeMedia = Boolean(document.getElementById('export-include-media')?.checked);
    confirmBtn.disabled = true;
    confirmBtn.textContent = includeMedia ? '正在打包图片…' : '正在导出…';
    try {
      await onConfirmExport?.({ includeMedia });
      closeModal();
    } catch {
      confirmBtn.disabled = false;
      confirmBtn.textContent = '重试导出';
    }
  };
}
