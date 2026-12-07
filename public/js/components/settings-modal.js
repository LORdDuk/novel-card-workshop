import {
  AUTO_SYNC_PRESETS,
  DEFAULT_AUTO_SYNC_PREFS,
  IMMEDIATE_SYNC_SECONDS,
  formatSyncInterval,
  getDefaultAutoSyncPrefs,
  normalizeAutoSyncPrefs,
  parseCustomSyncInterval,
  splitIntervalToUnit
} from '../core/sync-prefs.js';
import { escapeHtml } from '../utils/dom.js';
import { mountAccountPanel } from './account-modal.js';
import { mountAppearancePanel } from './appearance-modal.js';
import { closeModal, mountDictionaryPanel, setupModalShell } from './sync-modal.js';
import { mountUpdatePanel } from './update-modal.js';

export const SETTINGS_TABS = [
  { id: 'dictionary', label: '词典与规则' },
  { id: 'appearance', label: '外观与字体' },
  { id: 'account', label: '账户与集成' },
  { id: 'autosync', label: '自动同步' },
  { id: 'update', label: '版本与更新' }
];

let cachedMediaStats = null;

export function invalidateMediaStatsCache() {
  cachedMediaStats = null;
}

export function formatMediaBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatMediaStatsLine(stats, mediaEnabled = false) {
  if (!mediaEnabled) return '';
  if (!stats) return '媒体存储：统计用量中…';
  if (stats.enabled === false) return '';
  if (stats.count === null || stats.totalBytes === null) {
    return stats.storage === 'cloudflare-kv'
      ? '媒体图库（KV 兜底模式）：绑定 D1 后可查看已用空间统计'
      : '';
  }
  const used = formatMediaBytes(stats.totalBytes);
  if (stats.quotaBytes) {
    return `媒体图库（R2）：已用 ${used} / ${formatMediaBytes(stats.quotaBytes)} 免费额度（共 ${stats.count} 张）`;
  }
  return `本地媒体目录：已用 ${used}（共 ${stats.count} 张）`;
}

function formatClockTime(tsOrIso) {
  if (!tsOrIso) return '';
  try {
    return new Date(tsOrIso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return String(tsOrIso);
  }
}

function getStorageLabel(workspaceStorage, cloudWorkspace) {
  if (!cloudWorkspace) return '仅本机浏览器缓存（未挂载云端工作区）';
  if (workspaceStorage === 'cloudflare-d1') return 'Cloudflare D1 云端工作区';
  if (workspaceStorage === 'cloudflare-kv') return 'Cloudflare KV 云端工作区';
  return '本地服务端持久化工作区';
}

export function mountAutoSyncPanel({
  bodyEl,
  footEl,
  closeModal: closeFn = closeModal,
  isActive = () => true,
  autoSync = DEFAULT_AUTO_SYNC_PREFS,
  cloudWorkspace = false,
  workspaceStorage = 'none',
  demoMode = false,
  cloudSyncStatus = 'idle',
  cloudRevision = 0,
  cloudUpdatedAt = null,
  cloudNextSyncAt = null,
  mediaEnabled = false,
  apiFetch = null,
  onChangeAutoSync,
  onSyncNow,
  showToast
}) {
  let prefs = normalizeAutoSyncPrefs(autoSync, getDefaultAutoSyncPrefs(workspaceStorage));
  let customError = '';
  let syncingNow = false;
  let mediaStatsRequested = false;
  const isLocalFile = Boolean(cloudWorkspace && workspaceStorage === 'local-file');
  const actionNoun = isLocalFile ? '保存' : '同步';
  const targetPlace = isLocalFile ? '本地文件' : '云端工作区';
  const defaultPrefs = getDefaultAutoSyncPrefs(workspaceStorage);

  const updateAndPersist = (next, toastMsg = '') => {
    prefs = normalizeAutoSyncPrefs(next, defaultPrefs);
    customError = '';
    onChangeAutoSync?.(prefs);
    if (toastMsg) showToast?.(toastMsg);
    render();
  };

  const render = () => {
    if (typeof isActive === 'function' && !isActive()) return;
    const prevScroll = bodyEl.scrollTop;
    const split = splitIntervalToUnit(prefs.intervalSeconds);
    const isImmediate = prefs.intervalSeconds === IMMEDIATE_SYNC_SECONDS;
    const matchesPreset = AUTO_SYNC_PRESETS.some((p) => p.seconds === prefs.intervalSeconds);
    const storageText = getStorageLabel(workspaceStorage, cloudWorkspace);

    const statusSummary = !cloudWorkspace
      ? '当前处于浏览器本地缓存模式，设置仍会保存；接入 Cloudflare D1 / KV 或运行本地 server.mjs 后按此策略同步。'
      : demoMode
        ? '当前为演示沙盒预览，已保存的自动同步偏好会在退出沙盒切回真实书目后立即生效。'
        : cloudSyncStatus === 'conflict'
          ? '存在云端版本冲突，请先打开「同步」解决冲突后再自动同步。'
          : cloudSyncStatus === 'pending' && prefs.enabled && isImmediate
            ? `有未${actionNoun}改动 · 即将自动写入${targetPlace}`
            : cloudSyncStatus === 'pending' && prefs.enabled && cloudNextSyncAt
              ? `有未${actionNoun}改动 · 预计于 ${formatClockTime(cloudNextSyncAt)} 自动${actionNoun}`
              : cloudSyncStatus === 'pending' && !prefs.enabled
                ? `当前有未${actionNoun}改动（需前往左下角「同步」手动触发）`
                : cloudRevision > 0
                  ? `最近已${actionNoun}至修订 #${cloudRevision}${cloudUpdatedAt ? ` · ${formatClockTime(cloudUpdatedAt)}` : ''}`
                  : isLocalFile
                    ? '本地服务已就绪，编辑卡片或改动设置后将自动保存至硬盘文件。'
                    : '工作区已就绪，编辑卡片或切换书目后自动按策略同步。';

    const presetButtonsHtml = AUTO_SYNC_PRESETS.map(
      (p) => `
        <button
          type="button"
          class="sync-preset-btn${p.seconds === IMMEDIATE_SYNC_SECONDS ? ' is-immediate' : ''}"
          data-sync-preset="${p.seconds}"
          aria-pressed="${prefs.intervalSeconds === p.seconds ? 'true' : 'false'}"
        >${escapeHtml(p.label)}</button>
      `
    ).join('');

    const mediaLine = formatMediaStatsLine(cachedMediaStats, mediaEnabled);

    bodyEl.innerHTML = `
      <div class="autosync-status-card">
        <div class="autosync-status-head">
          <div class="autosync-status-main">
            <div class="autosync-status-title">${escapeHtml(storageText)}</div>
            <div class="autosync-status-sub tabular-nums">${escapeHtml(statusSummary)}</div>
            ${
              mediaEnabled
                ? `<div id="autosync-media-stats" class="autosync-status-sub tabular-nums" style="margin-top:4px;">${escapeHtml(
                    mediaLine
                  )}</div>`
                : ''
            }
          </div>
          ${
            cloudWorkspace && !demoMode
              ? `<button type="button" class="btn btn-sm" id="btn-autosync-now" ${syncingNow ? 'disabled' : ''}>${
                  syncingNow ? `${actionNoun}中…` : `立即${actionNoun}一次`
                }</button>`
              : ''
          }
        </div>
      </div>

      <div class="autosync-switch-row">
        <div class="autosync-switch-text">
          <label class="autosync-switch-label" for="autosync-enabled-toggle">${isLocalFile ? '开启本地自动保存' : '开启云端自动同步'}</label>
          <div class="autosync-switch-desc">
            ${
              prefs.enabled
                ? isImmediate
                  ? `已开启：每次保存卡片或改动设置后将<strong>立即写入</strong>${targetPlace}。`
                  : `已开启：有改动时将在 <strong>${escapeHtml(formatSyncInterval(prefs.intervalSeconds))}</strong> 后自动汇总上传${targetPlace}${
                      matchesPreset ? '' : '（自定义间隔）'
                    }。`
                : `已关闭：卡片编辑仍会即时保存到本机浏览器缓存，需在需要时点左下角「同步」手动写入${targetPlace}。`
            }
          </div>
        </div>
        <label class="switch-control" aria-label="开启或关闭自动同步">
          <input type="checkbox" id="autosync-enabled-toggle" role="switch" ${prefs.enabled ? 'checked' : ''} />
          <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
        </label>
      </div>

      <section class="autosync-section${prefs.enabled ? '' : ' is-dimmed'}">
        <div class="field-head">
          <span>常用${actionNoun}频率预设</span>
          <span class="pill-tag tabular-nums">${escapeHtml(
            isImmediate
              ? prefs.enabled
                ? '当前：修改后立即保存'
                : '已暂定：修改后立即保存'
              : prefs.enabled
                ? `当前：每 ${formatSyncInterval(prefs.intervalSeconds)}`
                : `已暂定：${formatSyncInterval(prefs.intervalSeconds)}`
          )}</span>
        </div>
        <div class="sync-preset-grid" role="group" aria-label="自动同步时间预设">
          ${presetButtonsHtml}
        </div>
        ${
          prefs.enabled
            ? ''
            : '<div class="field-hint">当前已关闭自动同步，但你仍可提前设定频率预设或自定义时长，重新开启后立即生效。</div>'
        }
      </section>

      <section class="autosync-section${prefs.enabled ? '' : ' is-dimmed'}">
        <label class="field-head" for="autosync-custom-value">手动调整自动${actionNoun}时间（5 秒 – 24 小时）</label>
        <form id="autosync-custom-form" class="autosync-custom-row" novalidate>
          <input
            id="autosync-custom-value"
            type="number"
            min="1"
            step="1"
            class="input-control is-mono-sm autosync-custom-input"
            value="${escapeHtml(String(split.value))}"
            aria-label="自定义时间数值"
          />
          <select id="autosync-custom-unit" class="select-control autosync-custom-unit" aria-label="时间单位">
            <option value="s" ${split.unit === 's' ? 'selected' : ''}>秒</option>
            <option value="m" ${split.unit === 'm' ? 'selected' : ''}>分钟</option>
            <option value="h" ${split.unit === 'h' ? 'selected' : ''}>小时</option>
          </select>
          <button type="submit" class="btn btn-sm btn-primary" id="btn-autosync-apply-custom">应用间隔</button>
        </form>
        <div id="autosync-custom-error" class="inline-alert${customError ? '' : ' hidden'}" aria-live="polite">${escapeHtml(
          customError
        )}</div>
        <div class="field-hint">提示：每次编辑都会优先即时写入浏览器本地防丢，不会因为拉长同步间隔而丢失刚写的内容。</div>
      </section>
    `;

    footEl.innerHTML = `
      <div>
        <button type="button" class="btn btn-sm" id="btn-autosync-reset">${
          defaultPrefs.intervalSeconds === IMMEDIATE_SYNC_SECONDS
            ? '恢复默认（开启 · 修改后立即保存）'
            : `恢复默认（开启 · ${escapeHtml(formatSyncInterval(defaultPrefs.intervalSeconds))}）`
        }</button>
      </div>
      <div>
        <button type="button" class="btn btn-sm btn-primary" id="btn-autosync-done">完成</button>
      </div>
    `;

    bodyEl.scrollTop = prevScroll;
    bindEvents();
  };

  const bindEvents = () => {
    document.getElementById('autosync-enabled-toggle')?.addEventListener('change', (e) => {
      const enabled = Boolean(e.target.checked);
      const isImm = prefs.intervalSeconds === IMMEDIATE_SYNC_SECONDS;
      updateAndPersist(
        { ...prefs, enabled },
        enabled
          ? isImm
            ? `已开启${actionNoun}（修改后立即写入）`
            : `已开启自动${actionNoun}（每 ${formatSyncInterval(prefs.intervalSeconds)}）`
          : `已关闭自动${actionNoun}，请按需点左下角「同步」手动上传`
      );
    });

    bodyEl.querySelectorAll('[data-sync-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seconds = Number(btn.dataset.syncPreset);
        if (!Number.isFinite(seconds)) return;
        const isImm = seconds === IMMEDIATE_SYNC_SECONDS;
        updateAndPersist(
          { ...prefs, intervalSeconds: seconds },
          isImm
            ? prefs.enabled
              ? `已设为修改后立即${actionNoun}`
              : `已预设为修改后立即${actionNoun}（开启后生效）`
            : prefs.enabled
              ? `自动${actionNoun}间隔已设为每 ${formatSyncInterval(seconds)}`
              : `已预设为每 ${formatSyncInterval(seconds)}（开启后生效）`
        );
      });
    });

    document.getElementById('autosync-custom-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = document.getElementById('autosync-custom-value')?.value;
      const unit = document.getElementById('autosync-custom-unit')?.value || 's';
      const res = parseCustomSyncInterval(val, unit);
      if (!res.ok) {
        customError = res.error;
        const errEl = document.getElementById('autosync-custom-error');
        if (errEl) {
          errEl.textContent = customError;
          errEl.classList.remove('hidden');
        }
        return;
      }
      updateAndPersist(
        { ...prefs, intervalSeconds: res.seconds },
        prefs.enabled
          ? `自动${actionNoun}间隔已设为每 ${formatSyncInterval(res.seconds)}`
          : `已自定义为每 ${formatSyncInterval(res.seconds)}（开启后生效）`
      );
    });

    document.getElementById('btn-autosync-now')?.addEventListener('click', async () => {
      if (!onSyncNow || syncingNow) return;
      syncingNow = true;
      render();
      try {
        await onSyncNow();
      } finally {
        syncingNow = false;
        render();
      }
    });

    document.getElementById('btn-autosync-reset')?.addEventListener('click', () => {
      updateAndPersist(
        { ...defaultPrefs },
        defaultPrefs.intervalSeconds === IMMEDIATE_SYNC_SECONDS
          ? '已恢复默认策略（开启 · 修改后立即保存）'
          : `已恢复默认自动同步策略（开启 · 每 ${formatSyncInterval(defaultPrefs.intervalSeconds)}）`
      );
    });

    document.getElementById('btn-autosync-done')?.addEventListener('click', closeFn);
  };

  render();

  if (mediaEnabled && typeof apiFetch === 'function' && !mediaStatsRequested) {
    mediaStatsRequested = true;
    apiFetch('./api/media/stats', { method: 'GET' })
      .then((res) => {
        if (!res?.ok || !res?.data) return;
        cachedMediaStats = res.data;
        if (typeof isActive === 'function' && !isActive()) return;
        const statsEl = document.getElementById('autosync-media-stats');
        if (statsEl) {
          statsEl.textContent = formatMediaStatsLine(cachedMediaStats, mediaEnabled);
        }
      })
      .catch(() => {
        // ignore background stats probe failures
      });
  }
}

export function openSettingsModal({
  initialTab = 'dictionary',
  accountInitialTab = 'notion',
  getDictionaryProps,
  getAppearanceProps,
  getAccountProps,
  getAutoSyncProps,
  getUpdateProps,
  onTabChanged
}) {
  const { subbarEl, bodyEl, footEl, closeModal: closeFn } = setupModalShell('设置', { isSettings: true });
  const validTabIds = new Set(SETTINGS_TABS.map((t) => t.id));
  let activeTab = validTabIds.has(initialTab) ? initialTab : 'dictionary';
  let mountSeq = 0;

  const renderTabBar = () => {
    if (!subbarEl) return;
    subbarEl.classList.remove('hidden');
    subbarEl.innerHTML = `
      <div class="settings-tabs" role="tablist" aria-label="设置分类">
        ${SETTINGS_TABS.map(
          (tab) => `
          <button
            type="button"
            class="settings-tab-btn"
            role="tab"
            aria-selected="${activeTab === tab.id ? 'true' : 'false'}"
            data-settings-tab="${escapeHtml(tab.id)}"
          >${escapeHtml(tab.label)}</button>
        `
        ).join('')}
      </div>
    `;

    subbarEl.querySelectorAll('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.settingsTab;
        if (!nextTab || !validTabIds.has(nextTab) || nextTab === activeTab) return;
        activeTab = nextTab;
        onTabChanged?.(activeTab);
        mountActiveTab();
      });
    });
  };

  const mountActiveTab = () => {
    mountSeq += 1;
    const currentSeq = mountSeq;
    const isActive = () =>
      currentSeq === mountSeq && !document.getElementById('modal-backdrop')?.classList.contains('hidden');

    renderTabBar();
    bodyEl.scrollTop = 0;

    if (activeTab === 'dictionary') {
      const props = getDictionaryProps?.() || {};
      mountDictionaryPanel({ ...props, bodyEl, footEl, closeModal: closeFn, isActive });
    } else if (activeTab === 'appearance') {
      const props = getAppearanceProps?.() || {};
      mountAppearancePanel({ ...props, bodyEl, footEl, closeModal: closeFn });
    } else if (activeTab === 'account') {
      const props = getAccountProps?.() || {};
      mountAccountPanel({
        ...props,
        initialTab: accountInitialTab,
        bodyEl,
        footEl,
        closeModal: closeFn,
        isActive
      });
    } else if (activeTab === 'autosync') {
      const props = getAutoSyncProps?.() || {};
      mountAutoSyncPanel({ ...props, bodyEl, footEl, closeModal: closeFn, isActive });
    } else if (activeTab === 'update') {
      const props = getUpdateProps?.() || {};
      mountUpdatePanel({ ...props, bodyEl, footEl, closeModal: closeFn, isActive });
    }
  };

  onTabChanged?.(activeTab);
  mountActiveTab();
}
