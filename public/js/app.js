import {
  CARD_TYPES,
  createEmptySnapshot,
  getCardType
} from './core/schema.js';
import {
  createEmptyOutline,
  findOutlineNode,
  getOutlineStats,
  pruneOutlineCardRefs,
  pullBeatIntoChapter,
  restoreOutlineCardRefs,
  seedOutlineFromBeats,
  syncChapterToBeat,
  updateOutlineNode
} from './core/outline.js';
import { createDebouncedProjectSaver } from './core/outline-persist.js';
import {
  buildSyncPatch,
  cloneCardsMap,
  cloneValue,
  computeDiff,
  deleteCardWithCascade,
  findReverseReferences,
  generateLocalCardId,
  reorderBeats,
  restoreDeletedCardWithRefs
} from './core/store.js';
import {
  DEFAULT_PROJECT_ID,
  buildProjectExportBundle,
  clearAllWorkshopLocalStorage,
  clearProjectOverlay,
  collectProjectMediaRefs,
  createProject,
  deleteProject,
  exportFullWorkspace,
  formatBookTitle,
  getActiveProjectId,
  getProjectStats,
  hasMeaningfulLocalWorkspace,
  hydrateFullWorkspace,
  importProjectFromBundle,
  initProjectRegistry,
  loadCloudSyncMeta,
  loadProjectData,
  loadProjects,
  markLocalWorkspaceDirty,
  parseProjectExportBundle,
  rewriteProjectMediaIds,
  saveCloudSyncMeta,
  saveProjectData,
  setActiveProjectId,
  updateProjectMeta
} from './core/projects.js';
import {
  DEFAULT_APPEARANCE,
  applyAppearanceToDocument,
  clearProjectAppearance,
  ensureBaseFontsStylesheet,
  getThemePreset,
  resolveEffectiveAppearance,
  saveGlobalAppearance,
  saveProjectAppearance
} from './core/appearance.js';
import {
  DEFAULT_AUTO_SYNC_PREFS,
  IMMEDIATE_DEBOUNCE_MS,
  IMMEDIATE_SYNC_SECONDS,
  formatSyncInterval,
  formatSyncIntervalShort,
  loadAutoSyncPrefs,
  saveAutoSyncPrefs
} from './core/sync-prefs.js';
import { createDemoSnapshot } from './demo-data.js';
import { escapeHtml } from './utils/dom.js';
import { renderGalleryView } from './views/gallery.js';
import { renderOverviewView } from './views/overview.js';
import { renderProjectsHubView } from './views/projects-hub.js';
import { renderBeatBoardView } from './views/beat-board.js';
import { renderFactionMatrixView } from './views/faction-matrix.js';
import { renderPlotStudioView } from './views/plot-studio.js';
import { renderRelationGraphView } from './views/relation-graph.js';
import { renderRadarView } from './views/radar.js';
import { renderCardDetailView } from './views/card-detail.js';
import { createPwaInstallController, registerWorkshopServiceWorker } from './core/pwa.js';
import { invalidateMediaStatsCache, openSettingsModal } from './components/settings-modal.js';
import { isQuickCaptureModalOpen, openQuickCaptureModal } from './components/quick-capture-modal.js';
import { openGlobalSearchModal } from './components/search-modal.js';
import { openExportProjectModal, openProjectModal, openSyncModal } from './components/sync-modal.js';
import {
  loadCachedUpdateState,
  primeUpdateStatusCache,
  saveCachedUpdateState
} from './components/update-modal.js';
import { deleteMediaFile, openImageLightbox, uploadMediaFile } from './utils/media.js';

const SIDEBAR_DECK_ORDER = ['char', 'camp', 'fac', 'loc', 'rule', 'beat', 'clue'];

async function uploadMediaWithNotice(params) {
  const media = await uploadMediaFile(params);
  invalidateMediaStatsCache();
  if (media?.largeWarning) {
    const sizeMb = (Number(media.size) / (1024 * 1024)).toFixed(1);
    showToast(`图片已上传（${sizeMb} MB）；文件偏大，若需节省云端免费额度可适度压缩`);
  }
  return media;
}

function apiUrl(relPath) {
  return new URL(relPath, window.location.href).toString();
}

async function apiFetch(relPath, options = {}) {
  try {
    const res = await fetch(apiUrl(relPath), {
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, networkError: false, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      networkError: true,
      data: { error: err?.message || '网络连接失败，当前处于离线状态' }
    };
  }
}

function showToast(message, optionsOrIsError = false) {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const opts =
    typeof optionsOrIsError === 'boolean'
      ? { isError: optionsOrIsError }
      : optionsOrIsError && typeof optionsOrIsError === 'object'
        ? optionsOrIsError
        : {};
  const el = document.createElement('div');
  el.className = `toast${opts.isError ? ' error' : ''}`;
  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  el.appendChild(textSpan);

  let timerId = null;
  const dismiss = () => {
    if (timerId) clearTimeout(timerId);
    el.remove();
  };

  if (opts.actionLabel && typeof opts.onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = opts.actionLabel;
    btn.addEventListener('click', () => {
      dismiss();
      opts.onAction();
    });
    el.appendChild(btn);
  }

  stack.appendChild(el);
  const duration = Number(opts.durationMs) || (opts.actionLabel ? 8000 : 3200);
  timerId = setTimeout(dismiss, duration);
}

const MAX_UNDO_HISTORY = 30;
let undoSeq = 0;

function nextUndoId() {
  undoSeq += 1;
  return `undo_${undoSeq}`;
}

function createDefaultPlotUi() {
  return {
    selectedKind: 'overview',
    selectedPartId: '',
    selectedVolumeId: '',
    selectedChapterId: '',
    activeSceneId: '',
    peekCard: null,
    treeFilter: '',
    poolDeck: 'all',
    poolQuery: '',
    poolOnlyUnslotted: false,
    showWrap: false,
    focusMode: false,
    scenePickerId: null,
    leftDrawerOpen: false,
    rightDrawerOpen: false,
    inlineAdd: null,
    editingNode: null
  };
}

let saveSealFlashTimer = null;

function triggerSaveSealFlash() {
  if (appState.demoMode || appState.storageBlocked || appState.localPersistFailed) return;
  const el = document.getElementById('save-seal-flash');
  if (!el) return;
  el.classList.add('is-visible');
  if (saveSealFlashTimer) clearTimeout(saveSealFlashTimer);
  saveSealFlashTimer = setTimeout(() => {
    saveSealFlashTimer = null;
    document.getElementById('save-seal-flash')?.classList.remove('is-visible');
  }, 1800);
}

function syncPlotFocusModeAttr() {
  const activeFocus =
    !appState.selectedCard &&
    appState.activeView === 'plot' &&
    appState.plotUi?.selectedKind === 'chapter' &&
    Boolean(appState.plotUi?.focusMode);
  if (activeFocus) {
    document.documentElement.dataset.plotFocus = 'true';
  } else {
    delete document.documentElement.dataset.plotFocus;
  }
}

const outlineSaver = createDebouncedProjectSaver({
  delayMs: 360,
  onPendingChange: (pending) => {
    if (appState.isTypingOutline !== pending) {
      appState.isTypingOutline = pending;
      renderSidebar();
    }
  },
  onFlush: (projectId, snapshot) => {
    if (appState.demoMode || appState.storageBlocked) return;
    if (projectId === appState.activeProjectId) {
      appState.outline = snapshot;
      persistRealDraftIfNeeded({ silentOnOk: true });
      return;
    }
    const targetProj = (appState.projects || []).find((p) => p.id === projectId);
    if (!targetProj) return;
    const fallback = targetProj.source === 'primary' ? appState.baseSnapshot : null;
    const existing = loadProjectData(targetProj, fallback);
    const res = saveProjectData(projectId, existing.cards, existing.dictionary, undefined, snapshot);
    if (res && res.ok === false) {
      appState.localPersistFailed = true;
      appState.localPersistQuota = Boolean(res.quotaExceeded);
      appState.localPersistError = res.error || '浏览器本地存储空间不足，部分修改未能落盘';
      renderStorageAlertBanner();
      renderSidebar();
      showToast(appState.localPersistError, true);
    } else {
      appState.localPersistFailed = false;
      appState.localPersistQuota = false;
      appState.localPersistError = '';
      const refreshed = loadProjects();
      if (refreshed.length > 0) appState.projects = refreshed;
      renderStorageAlertBanner();
    }
    scheduleCloudWorkspaceSave();
  }
});

const appState = {
  liveNotionMode: false,
  offlineBoot: false,
  authRequired: false,
  canPersist: false,
  cloudWorkspace: false,
  workspaceStorage: 'none',
  mediaEnabled: false,
  mediaStorage: 'none',
  cloudSyncStatus: 'idle',
  cloudRevision: 0,
  cloudUpdatedAt: null,
  cloudNextSyncAt: null,
  cloudSyncError: '',
  cloudConflictWorkspace: null,
  cloudLastSyncedProjectMap: {},
  localPersistFailed: false,
  localPersistQuota: false,
  localPersistError: '',
  storageBlocked: false,
  storageBlockedMessage: '',
  isTypingOutline: false,
  autoSync: { ...DEFAULT_AUTO_SYNC_PREFS },
  appVersion: null,
  updateAvailable: false,
  lastSettingsTab: 'dictionary',
  passwordSource: 'none',
  notionSource: 'none',
  demoMode: false,
  activeView: 'overview',
  lastStructureView: 'beats',
  activeDeck: 'char',
  selectedCard: null,
  beatTrackMode: 'narrative',
  beatTraceClueId: null,
  galleryDensity: 'comfortable',
  mobileFilterDrawerOpen: false,
  recentCards: [],
  showPrivate: true,
  appearance: { ...DEFAULT_APPEARANCE },
  projects: [],
  activeProjectId: DEFAULT_PROJECT_ID,
  sidebarSections: {
    decks: false,
    plot: false,
    views: false
  },
  pendingMultiTabConflict: false,
  undoStack: [],
  baseSnapshot: createEmptySnapshot(),
  cards: createEmptySnapshot().cards,
  dictionary: createEmptySnapshot().dictionary,
  outline: createEmptyOutline(),
  plotUi: createDefaultPlotUi(),
  demoBaseSnapshot: null,
  filters: {
    query: '',
    maturity: '',
    realm: '',
    campId: ''
  },
  graphRuntime: null
};

const SIDEBAR_SECTIONS_STORAGE_KEY = 'ha_workshop_sidebar_sections_v1';
const GALLERY_DENSITY_STORAGE_KEY = 'ha_workshop_gallery_density_v1';
const RECENT_CARDS_STORAGE_KEY = 'ha_workshop_recent_cards_v1';
const MAX_RECENT_CARDS = 8;

function loadGalleryDensityPref() {
  try {
    return localStorage.getItem(GALLERY_DENSITY_STORAGE_KEY) === 'compact' ? 'compact' : 'comfortable';
  } catch {
    return 'comfortable';
  }
}

function saveGalleryDensityPref(density) {
  try {
    localStorage.setItem(GALLERY_DENSITY_STORAGE_KEY, density === 'compact' ? 'compact' : 'comfortable');
  } catch {
    // ignore storage errors
  }
}

function loadRecentCards(projectId) {
  if (!projectId) return [];
  try {
    const raw = localStorage.getItem(RECENT_CARDS_STORAGE_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw);
    const list = Array.isArray(map?.[projectId]) ? map[projectId] : [];
    return list
      .filter((item) => item && typeof item.typeKey === 'string' && typeof item.id === 'string')
      .slice(0, MAX_RECENT_CARDS);
  } catch {
    return [];
  }
}

function saveRecentCards(projectId, list) {
  if (!projectId) return;
  try {
    const raw = localStorage.getItem(RECENT_CARDS_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) || {} : {};
    map[projectId] = Array.isArray(list) ? list.slice(0, MAX_RECENT_CARDS) : [];
    localStorage.setItem(RECENT_CARDS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function recordRecentCard(typeKey, cardId) {
  if (!typeKey || !cardId) return;
  const nextEntry = {
    typeKey,
    id: cardId,
    touchedAt: new Date().toISOString()
  };
  const filtered = (appState.recentCards || []).filter(
    (item) => !(item.typeKey === typeKey && item.id === cardId)
  );
  appState.recentCards = [nextEntry, ...filtered].slice(0, MAX_RECENT_CARDS);
  if (!appState.demoMode && appState.activeProjectId) {
    saveRecentCards(appState.activeProjectId, appState.recentCards);
  }
}

appState.galleryDensity = loadGalleryDensityPref();

function loadSidebarSectionsPrefs() {
  try {
    const raw = localStorage.getItem(SIDEBAR_SECTIONS_STORAGE_KEY);
    if (!raw) return { decks: false, plot: false, views: false };
    const parsed = JSON.parse(raw);
    return {
      decks: Boolean(parsed?.decks),
      plot: Boolean(parsed?.plot),
      views: Boolean(parsed?.views)
    };
  } catch {
    return { decks: false, plot: false, views: false };
  }
}

function saveSidebarSectionsPrefs(sections) {
  try {
    localStorage.setItem(
      SIDEBAR_SECTIONS_STORAGE_KEY,
      JSON.stringify({
        decks: Boolean(sections?.decks),
        plot: Boolean(sections?.plot),
        views: Boolean(sections?.views)
      })
    );
  } catch {
    // ignore storage errors
  }
}

function setExclusiveSidebarSection(openKey = null) {
  appState.sidebarSections.decks = openKey === 'decks';
  appState.sidebarSections.plot = openKey === 'plot';
  appState.sidebarSections.views = openKey === 'views';
  saveSidebarSectionsPrefs(appState.sidebarSections);
}

function syncSectionForView(viewKey) {
  if (viewKey === 'gallery') {
    setExclusiveSidebarSection('decks');
  } else if (viewKey === 'plot') {
    setExclusiveSidebarSection('plot');
  } else if (['beats', 'matrix', 'graph', 'radar'].includes(viewKey)) {
    appState.lastStructureView = viewKey;
    setExclusiveSidebarSection('views');
  } else {
    setExclusiveSidebarSection(null);
  }
}

let cloudSaveTimer = null;
let cloudSaveInFlight = false;
let cloudSaveQueued = false;

const pwaController = createPwaInstallController();

function applyServerCapabilities(data) {
  if (!data || typeof data !== 'object') return;
  appState.authRequired = Boolean(data.authRequired);
  appState.canPersist = Boolean(data.canPersist);
  appState.cloudWorkspace = Boolean(data.cloudWorkspace);
  appState.workspaceStorage = data.workspaceStorage || 'none';
  appState.mediaEnabled = Boolean(data.mediaEnabled);
  appState.mediaStorage = data.mediaStorage || 'none';
  appState.passwordSource = data.passwordSource || appState.passwordSource;
  appState.notionSource = data.notionSource || appState.notionSource;
  appState.liveNotionMode = data.mode === 'notion-live';
  if (data.appVersion) appState.appVersion = data.appVersion;
}

function renderUpdateIndicatorDot() {
  const dotEl = document.getElementById('settings-update-dot');
  if (!dotEl) return;
  dotEl.classList.toggle('hidden', !appState.updateAvailable);
}

async function checkForUpdatesInBackground() {
  try {
    const cached = loadCachedUpdateState();
    if (cached && cached.currentVersion === appState.appVersion && cached.release?.ok) {
      appState.updateAvailable = Boolean(cached.release.hasUpdate);
      renderUpdateIndicatorDot();
    }

    const statusRes = await apiFetch('./api/update/status', { method: 'GET' });
    if (!statusRes.ok || !statusRes.data) return;

    const info = statusRes.data;
    primeUpdateStatusCache(info);
    const prefs = info.prefs || { autoCheckEnabled: true, checkIntervalHours: 24 };
    if (typeof cached?.autoCheckEnabled === 'boolean' && !cached.autoCheckEnabled) return;
    if (!prefs.autoCheckEnabled) return;

    const intervalHours = cached?.checkIntervalHours || prefs.checkIntervalHours || 24;
    const intervalMs = Math.max(1, Number(intervalHours)) * 3600 * 1000;
    const lastCheckedMs = cached?.checkedAt ? Date.parse(cached.checkedAt) : 0;
    const sameVer = !cached?.currentVersion || cached.currentVersion === info.currentVersion;
    if (sameVer && lastCheckedMs && Date.now() - lastCheckedMs < intervalMs) {
      return;
    }

    const checkRes = await apiFetch('./api/update/status?check=1', { method: 'GET' });
    if (!checkRes.ok || !checkRes.data?.release?.ok) return;
    const rel = checkRes.data.release;
    saveCachedUpdateState({
      ...loadCachedUpdateState(),
      autoCheckEnabled: prefs.autoCheckEnabled,
      checkIntervalHours: prefs.checkIntervalHours,
      currentVersion: checkRes.data.currentVersion,
      checkedAt: rel.checkedAt || new Date().toISOString(),
      release: rel
    });
    appState.updateAvailable = Boolean(rel.hasUpdate);
    renderUpdateIndicatorDot();
  } catch {
    // 后台静默检查异常不影响主流程
  }
}

function recordSyncedProjectMapFromPayload(workspacePayload) {
  const nextMap = {};
  const list = Array.isArray(workspacePayload?.projects) ? workspacePayload.projects : [];
  const pdata = workspacePayload?.projectData || {};
  for (const proj of list) {
    if (!proj?.id) continue;
    const entry = pdata[proj.id];
    nextMap[proj.id] = {
      cards: entry?.cards ? cloneCardsMap(entry.cards) : createEmptySnapshot(proj.title).cards,
      dictionary: entry?.dictionary ? cloneValue(entry.dictionary) : createEmptySnapshot().dictionary
    };
  }
  appState.cloudLastSyncedProjectMap = nextMap;
}

async function flushCloudWorkspaceSave({ force = false, keepalive = false, manualToast = false } = {}) {
  if (appState.demoMode || !appState.cloudWorkspace) return false;
  if (appState.storageBlocked) {
    if (manualToast) {
      showToast(appState.storageBlockedMessage || '服务端存储异常，已暂停同步以保护原数据', true);
    }
    return false;
  }
  outlineSaver.flush();
  if (cloudSaveTimer) {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
  }
  if (!force && appState.cloudSyncStatus === 'conflict') {
    return false;
  }
  if (cloudSaveInFlight) {
    cloudSaveQueued = true;
    return false;
  }

  cloudSaveInFlight = true;
  appState.cloudNextSyncAt = null;
  appState.cloudSyncStatus = 'syncing';
  appState.cloudSyncError = '';
  renderSidebar();

  try {
    const activeProj = getActiveProject();
    const memoryProjectData =
      activeProj && appState.activeProjectId
        ? {
            [appState.activeProjectId]: {
              cards: appState.cards,
              dictionary: appState.dictionary,
              outline: appState.outline
            }
          }
        : null;
    const workspace = exportFullWorkspace(undefined, {
      activeProjectId: appState.activeProjectId,
      baseSnapshot: appState.baseSnapshot,
      liveNotionMode: appState.liveNotionMode,
      memoryProjects: appState.projects,
      memoryProjectData
    });

    const res = await apiFetch('./api/workspace', {
      method: 'PUT',
      keepalive: Boolean(keepalive),
      body: JSON.stringify({
        workspace,
        expectedRevision: appState.cloudRevision,
        force: Boolean(force)
      })
    });

    if (res.ok && res.data) {
      const rev = Number(res.data.revision ?? res.data.workspace?.revision) || appState.cloudRevision + 1;
      const updAt = res.data.updatedAt || res.data.workspace?.updatedAt || new Date().toISOString();
      appState.cloudRevision = rev;
      appState.cloudUpdatedAt = updAt;
      appState.cloudNextSyncAt = null;
      appState.cloudSyncStatus = 'synced';
      appState.cloudSyncError = '';
      appState.cloudConflictWorkspace = null;
      appState.storageBlocked = false;
      appState.storageBlockedMessage = '';
      recordSyncedProjectMapFromPayload(res.data.workspace || workspace);
      saveCloudSyncMeta({ revision: rev, updatedAt: updAt, dirty: false });
      renderStorageAlertBanner();
      renderSidebar();
      triggerSaveSealFlash();
      const isLocalFile = appState.workspaceStorage === 'local-file';
      if (manualToast) {
        showToast(
          force
            ? `已以本机版本覆盖云端（修订 #${rev}）`
            : isLocalFile
              ? `已保存至本地文件（修订 #${rev}）`
              : `已同步至云端（修订 #${rev}）`
        );
      }
      return true;
    }

    if (res.status === 409) {
      appState.cloudNextSyncAt = null;
      appState.cloudSyncStatus = 'conflict';
      appState.cloudConflictWorkspace = res.data?.workspace || null;
      appState.cloudSyncError = res.data?.error || '云端在其它设备已有更新版本，请选择以哪一端为准';
      markLocalWorkspaceDirty(true);
      renderSidebar();
      showToast('云端存在更新版本，请点击左下角「同步」处理冲突', true);
      return false;
    }

    if (
      res.data?.code === 'WORKSPACE_CORRUPTED' ||
      res.data?.code === 'WORKSPACE_DECRYPT_FAILED' ||
      res.data?.corrupted
    ) {
      appState.cloudNextSyncAt = null;
      appState.cloudSyncStatus = 'error';
      appState.storageBlocked = true;
      appState.storageBlockedMessage =
        res.data?.error || '检测到工作区损坏或密钥不匹配，已暂停覆盖写入以保护原数据';
      appState.cloudSyncError = appState.storageBlockedMessage;
      markLocalWorkspaceDirty(true);
      renderStorageAlertBanner();
      renderSidebar();
      showToast(appState.storageBlockedMessage, true);
      return false;
    }

    appState.cloudSyncStatus = 'error';
    appState.cloudSyncError = res.data?.error || '云端保存失败，改动已暂存本地';
    markLocalWorkspaceDirty(true);
    if (appState.autoSync.enabled && !keepalive && !cloudSaveTimer) {
      const retryDelayMs = resolveAutoSyncDelayMs(true);
      appState.cloudNextSyncAt = Date.now() + retryDelayMs;
      cloudSaveTimer = setTimeout(() => {
        cloudSaveTimer = null;
        appState.cloudNextSyncAt = null;
        flushCloudWorkspaceSave();
      }, retryDelayMs);
    }
    renderSidebar();
    if (manualToast) showToast(appState.cloudSyncError, true);
    return false;
  } catch (err) {
    appState.cloudSyncStatus = 'error';
    appState.cloudSyncError = err?.message || '网络异常，改动已暂存本地';
    markLocalWorkspaceDirty(true);
    if (appState.autoSync.enabled && !keepalive && !cloudSaveTimer) {
      const retryDelayMs = resolveAutoSyncDelayMs(true);
      appState.cloudNextSyncAt = Date.now() + retryDelayMs;
      cloudSaveTimer = setTimeout(() => {
        cloudSaveTimer = null;
        appState.cloudNextSyncAt = null;
        flushCloudWorkspaceSave();
      }, retryDelayMs);
    }
    renderSidebar();
    if (manualToast) showToast(appState.cloudSyncError, true);
    return false;
  } finally {
    cloudSaveInFlight = false;
    if (cloudSaveQueued) {
      cloudSaveQueued = false;
      if (appState.cloudSyncStatus !== 'conflict' && !appState.storageBlocked && !keepalive) {
        setTimeout(() => flushCloudWorkspaceSave(), 0);
      }
    }
  }
}

function resolveAutoSyncDelayMs(forRetry = false) {
  const secs = Number(appState.autoSync.intervalSeconds);
  if (secs === IMMEDIATE_SYNC_SECONDS) {
    return forRetry ? 15000 : IMMEDIATE_DEBOUNCE_MS;
  }
  return Math.max(5000, (secs || DEFAULT_AUTO_SYNC_PREFS.intervalSeconds) * 1000);
}

function scheduleCloudWorkspaceSave({ immediate = false } = {}) {
  if (appState.demoMode) return;
  if (!appState.cloudWorkspace) {
    if (appState.offlineBoot && Number(loadCloudSyncMeta().revision || 0) > 0) {
      markLocalWorkspaceDirty(true);
    }
    return;
  }
  if (appState.storageBlocked) {
    markLocalWorkspaceDirty(true);
    renderSidebar();
    return;
  }
  markLocalWorkspaceDirty(true);
  if (appState.cloudSyncStatus === 'conflict') {
    renderSidebar();
    return;
  }

  if (immediate) {
    if (cloudSaveTimer) {
      clearTimeout(cloudSaveTimer);
      cloudSaveTimer = null;
    }
    appState.cloudNextSyncAt = null;
    flushCloudWorkspaceSave();
    return;
  }

  if (!appState.autoSync.enabled) {
    if (cloudSaveTimer) {
      clearTimeout(cloudSaveTimer);
      cloudSaveTimer = null;
    }
    appState.cloudNextSyncAt = null;
    appState.cloudSyncStatus = 'pending';
    appState.cloudSyncError = '';
    renderSidebar();
    return;
  }

  appState.cloudSyncStatus = 'pending';
  appState.cloudSyncError = '';
  const isImmediateMode = Number(appState.autoSync.intervalSeconds) === IMMEDIATE_SYNC_SECONDS;
  if (isImmediateMode && cloudSaveTimer) {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
  }
  if (!cloudSaveTimer) {
    const delayMs = resolveAutoSyncDelayMs(false);
    appState.cloudNextSyncAt = Date.now() + delayMs;
    cloudSaveTimer = setTimeout(() => {
      cloudSaveTimer = null;
      appState.cloudNextSyncAt = null;
      flushCloudWorkspaceSave();
    }, delayMs);
  }
  renderSidebar();
}

function applyAutoSyncPrefsChange(nextPrefs) {
  appState.autoSync = saveAutoSyncPrefs(nextPrefs);
  if (cloudSaveTimer) {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
  }
  appState.cloudNextSyncAt = null;

  if (!appState.demoMode && appState.cloudWorkspace && appState.cloudSyncStatus !== 'conflict') {
    const isDirty = loadCloudSyncMeta().dirty || appState.cloudSyncStatus === 'pending';
    if (isDirty) {
      if (appState.autoSync.enabled) {
        const delayMs = resolveAutoSyncDelayMs(false);
        appState.cloudSyncStatus = 'pending';
        appState.cloudNextSyncAt = Date.now() + delayMs;
        cloudSaveTimer = setTimeout(() => {
          cloudSaveTimer = null;
          appState.cloudNextSyncAt = null;
          flushCloudWorkspaceSave();
        }, delayMs);
      } else {
        appState.cloudSyncStatus = 'pending';
      }
    }
  }
  renderSidebar();
}

async function pullCloudWorkspaceFromServer({ silent = false } = {}) {
  if (!appState.cloudWorkspace) return false;
  const res = await apiFetch('./api/workspace', { method: 'GET' });
  if (!res.ok || !res.data?.exists || !res.data?.workspace) {
    if (!silent) {
      showToast(res.data?.error || '云端暂无可拉取的工作区记录', !res.ok);
    }
    return false;
  }

  const ws = res.data.workspace;
  hydrateFullWorkspace(ws);
  appState.projects = initProjectRegistry(appState.baseSnapshot);
  appState.activeProjectId = getActiveProjectId(appState.projects, ws.activeProjectId);
  appState.cloudRevision = Number(ws.revision) || 0;
  appState.cloudUpdatedAt = ws.updatedAt || null;
  appState.cloudSyncStatus = 'synced';
  appState.cloudSyncError = '';
  appState.cloudConflictWorkspace = null;
  recordSyncedProjectMapFromPayload(ws);

  const activeProj = getActiveProject();
  const fallback = activeProj?.source === 'primary' ? appState.baseSnapshot : null;
  const loaded = loadProjectData(activeProj, fallback);
  appState.cards = loaded.cards;
  appState.dictionary = loaded.dictionary;
  appState.outline = loaded.outline || createEmptyOutline();
  appState.plotUi = createDefaultPlotUi();
  appState.selectedCard = null;
  appState.graphRuntime = null;
  appState.beatTraceClueId = null;
  appState.mobileFilterDrawerOpen = false;
  appState.recentCards = loadRecentCards(appState.activeProjectId);

  syncBrowserUrl();
  applyActiveAppearance();
  renderWorkspace();
  if (!silent) {
    showToast(`已从云端拉取最新版本（修订 #${appState.cloudRevision}）`);
  }
  return true;
}

function getActiveProject() {
  return (appState.projects || []).find((p) => p.id === appState.activeProjectId) || appState.projects?.[0] || null;
}

function getActiveProjectTitle() {
  if (appState.demoMode) return '《潮汐纪事》';
  const proj = getActiveProject();
  const rawTitle = proj?.title || appState.baseSnapshot.projectName?.replace(/卡片工坊$/, '').trim() || '《未命名新作》';
  return formatBookTitle(rawTitle) || '《未命名新作》';
}

function persistRealDraftIfNeeded() {
  if (appState.demoMode) return { ok: true, skipped: true };
  const saveRes = saveProjectData(appState.activeProjectId, appState.cards, appState.dictionary, undefined, appState.outline);
  if (saveRes && saveRes.ok === false) {
    appState.localPersistFailed = true;
    appState.localPersistQuota = Boolean(saveRes.quotaExceeded);
    appState.localPersistError =
      saveRes.error || '浏览器本地存储空间已满，改动仅暂存在当前内存中；请尽快同步云端或导出备份';
    renderStorageAlertBanner();
    renderSidebar();
    showToast(appState.localPersistError, true);
    scheduleCloudWorkspaceSave();
    return saveRes;
  }
  if (appState.localPersistFailed) {
    appState.localPersistFailed = false;
    appState.localPersistQuota = false;
    appState.localPersistError = '';
    renderStorageAlertBanner();
  }
  const refreshed = loadProjects();
  if (refreshed.length > 0) {
    appState.projects = refreshed;
  }
  triggerSaveSealFlash();
  scheduleCloudWorkspaceSave();
  return { ok: true, quotaExceeded: false };
}

function scheduleQuietOutlinePersist() {
  if (appState.demoMode || !appState.activeProjectId) return;
  outlineSaver.schedule(appState.activeProjectId, cloneValue(appState.outline));
}

function syncBrowserUrl() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('demo');
    url.searchParams.delete('view');
    if (appState.demoMode) {
      url.searchParams.set('demo', '1');
      url.searchParams.delete('project');
    } else if (appState.activeProjectId && appState.activeProjectId !== DEFAULT_PROJECT_ID) {
      url.searchParams.set('project', appState.activeProjectId);
    } else {
      url.searchParams.delete('project');
    }
    window.history.replaceState(null, '', url.toString());
  } catch {
    // 忽略 URL 更新异常
  }
}

function applyActiveAppearance() {
  const scopeProjectId = appState.demoMode ? null : appState.activeProjectId;
  const res = resolveEffectiveAppearance(scopeProjectId);
  appState.appearance = applyAppearanceToDocument(res.effective);

  const labelEl = document.getElementById('settings-summary-label');
  if (labelEl) {
    const presetName = getThemePreset(appState.appearance.theme)?.name || '生宣朱砂';
    labelEl.textContent = !appState.demoMode && res.isProjectCustom ? `${presetName} · 独立` : presetName;
  }
  return res;
}

function getCurrentBaseline() {
  if (appState.demoMode) return appState.demoBaseSnapshot;
  const proj = getActiveProject();
  if (appState.cloudWorkspace && !appState.liveNotionMode) {
    const syncedEntry = appState.cloudLastSyncedProjectMap[proj?.id];
    return {
      ...createEmptySnapshot(proj?.title || '《未命名新作》'),
      cards: cloneCardsMap(syncedEntry?.cards || createEmptySnapshot().cards),
      dictionary: cloneValue(syncedEntry?.dictionary || createEmptySnapshot().dictionary)
    };
  }
  if (!proj || proj.id === DEFAULT_PROJECT_ID || proj.source === 'primary') {
    return appState.baseSnapshot;
  }
  return createEmptySnapshot(proj.title);
}

function syncQuickCaptureFabVisibility() {
  const fab = document.getElementById('btn-quick-capture-fab');
  if (!fab) return;
  const authVisible = !document.getElementById('auth-screen')?.classList.contains('hidden');
  const sidebarOpen = document.getElementById('app-sidebar')?.classList.contains('is-open');
  const modalOpen = !document.getElementById('modal-backdrop')?.classList.contains('hidden');
  const searchOpen = Boolean(document.getElementById('gsearch-backdrop'));
  const qcOpen = isQuickCaptureModalOpen();
  const cardEditing = Boolean(appState.selectedCard?.editing);
  const shouldHide = authVisible || sidebarOpen || modalOpen || searchOpen || qcOpen || cardEditing;
  fab.classList.toggle('hidden', shouldHide);
}

function setMobileMenuOpen(open) {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const menuBtn = document.getElementById('btn-mobile-menu');
  if (!sidebar || !backdrop || !menuBtn) return;
  sidebar.classList.toggle('is-open', open);
  backdrop.classList.toggle('hidden', !open);
  menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  syncQuickCaptureFabVisibility();
}

function switchProject(projectId, targetView = 'overview') {
  outlineSaver.flush();
  const target = (appState.projects || []).find((p) => p.id === projectId);
  if (!target) {
    showToast('未找到对应项目', true);
    return;
  }
  setMobileMenuOpen(false);
  appState.demoMode = false;
  appState.activeProjectId = target.id;
  setActiveProjectId(target.id);
  appState.selectedCard = null;
  appState.graphRuntime = null;
  appState.beatTraceClueId = null;
  appState.mobileFilterDrawerOpen = false;
  appState.filters = { query: '', maturity: '', realm: '', campId: '' };
  appState.activeView = targetView || 'overview';
  syncSectionForView(appState.activeView);

  const fallback = target.source === 'primary' ? appState.baseSnapshot : null;
  const loaded = loadProjectData(target, fallback);
  appState.cards = loaded.cards;
  appState.dictionary = loaded.dictionary;
  appState.outline = loaded.outline || createEmptyOutline();
  appState.plotUi = createDefaultPlotUi();
  appState.recentCards = loadRecentCards(target.id);

  syncBrowserUrl();
  applyActiveAppearance();
  showToast(`已切换至 ${target.title}`);
  renderWorkspace();
  scheduleCloudWorkspaceSave();
}

function openCreateProjectFlow() {
  setMobileMenuOpen(false);
  openProjectModal({
    mode: 'create',
    mediaEnabled: appState.mediaEnabled,
    demoMode: appState.demoMode,
    onUploadCover: (file) =>
      uploadMediaWithNotice({
        file,
        projectId: 'proj_new_draft',
        role: 'book-cover',
        maxEdge: 1200
      }),
    onSubmit: ({ title, seal, subtitle, coverMediaId }) => {
      try {
        const created = createProject({ title, seal, subtitle, coverMediaId });
        appState.projects = loadProjects();
        switchProject(created.id, 'overview');
        scheduleCloudWorkspaceSave();
        showToast(`已创建并进入新项目：${created.title}`);
      } catch (err) {
        showToast(err.message || '新建项目失败', true);
      }
    }
  });
}

function openEditProjectFlow(projectId) {
  const proj = (appState.projects || []).find((p) => p.id === projectId);
  if (!proj) return;
  const previousCoverId = proj.coverMediaId || '';
  openProjectModal({
    mode: 'edit',
    project: proj,
    mediaEnabled: appState.mediaEnabled,
    demoMode: appState.demoMode,
    onUploadCover: (file) =>
      uploadMediaWithNotice({
        file,
        projectId: proj.id,
        role: 'book-cover',
        maxEdge: 1200
      }),
    onSubmit: ({ title, seal, subtitle, coverMediaId }) => {
      try {
        updateProjectMeta(projectId, { title, seal, subtitle, coverMediaId });
        appState.projects = loadProjects();
        if (appState.mediaEnabled && !appState.demoMode && previousCoverId && previousCoverId !== coverMediaId) {
          apiFetch('./api/media/cleanup', {
            method: 'POST',
            body: JSON.stringify({ ids: [previousCoverId] })
          })
            .then(() => invalidateMediaStatsCache())
            .catch(() => {});
        }
        showToast('项目信息已保存');
        renderWorkspace();
        scheduleCloudWorkspaceSave();
      } catch (err) {
        showToast(err.message || '保存项目失败', true);
      }
    }
  });
}

function deleteProjectFlow(projectId) {
  try {
    if (outlineSaver.getPendingProjectId() === projectId) {
      outlineSaver.cancel();
    } else {
      outlineSaver.flush();
    }
    const nextProjects = deleteProject(projectId);
    appState.projects = nextProjects;
    if (appState.mediaEnabled && !appState.demoMode && !appState.cloudWorkspace) {
      apiFetch('./api/media/cleanup', {
        method: 'POST',
        body: JSON.stringify({ projectId })
      })
        .then(() => invalidateMediaStatsCache())
        .catch(() => {});
    }
    if (appState.activeProjectId === projectId) {
      const nextActive = nextProjects[0]?.id || DEFAULT_PROJECT_ID;
      switchProject(nextActive, 'projects');
    } else {
      renderWorkspace();
    }
    if (appState.cloudWorkspace) {
      scheduleCloudWorkspaceSave({ immediate: true });
    } else {
      scheduleCloudWorkspaceSave();
    }
    showToast('已删除项目');
  } catch (err) {
    showToast(err.message || '无法删除项目', true);
  }
}

function uint8ArrayToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBlob(b64, mimeType) {
  const binary = atob(String(b64 || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

function downloadJsonBundle(bundle, filename) {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function performProjectDownload(proj, cards, dictionary, outline, { includeMedia = false } = {}) {
  const mediaRefs = includeMedia ? collectProjectMediaRefs(proj, cards) : [];
  const mediaAssets = [];
  let missingCount = 0;

  if (includeMedia && mediaRefs.length > 0 && appState.mediaEnabled && !appState.demoMode) {
    for (const ref of mediaRefs) {
      try {
        const res = await fetch(new URL(`./api/media/${encodeURIComponent(ref.mediaId)}`, window.location.href).toString(), {
          credentials: 'same-origin'
        });
        if (!res.ok) {
          missingCount += 1;
          continue;
        }
        const buf = await res.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const mimeType = res.headers.get('content-type') || 'application/octet-stream';
        mediaAssets.push({
          id: ref.mediaId,
          role: ref.role,
          cardId: ref.cardId,
          caption: ref.caption,
          mimeType,
          dataBase64: uint8ArrayToBase64(bytes)
        });
      } catch {
        missingCount += 1;
      }
    }
  }

  const bundle = buildProjectExportBundle(proj, cards, dictionary, outline, mediaAssets);
  const safeName = proj.title.replace(/[\\/:*?"<>|]/g, '').trim() || 'project';
  downloadJsonBundle(bundle, `${safeName}-cards-${new Date().toISOString().slice(0, 10)}.json`);
  if (missingCount > 0) {
    showToast(`已导出「${proj.title}」（含 ${mediaAssets.length} 张图片，另有 ${missingCount} 张未能读取）`);
  } else if (mediaAssets.length > 0) {
    showToast(`已导出「${proj.title}」完整迁移包（含 ${mediaAssets.length} 张图片）`);
  } else {
    showToast(`已导出「${proj.title}」整本备份`);
  }
}

function exportProjectBackup(projectId) {
  outlineSaver.flush();
  const proj = (appState.projects || []).find((p) => p.id === projectId);
  if (!proj) return;
  let cards;
  let dictionary;
  let outline;
  if (!appState.demoMode && appState.activeProjectId === proj.id) {
    cards = appState.cards;
    dictionary = appState.dictionary;
    outline = appState.outline;
  } else {
    const fallback = proj.source === 'primary' ? appState.baseSnapshot : null;
    const loaded = loadProjectData(proj, fallback);
    cards = loaded.cards;
    dictionary = loaded.dictionary;
    outline = loaded.outline;
  }

  const totalCards = CARD_TYPES.reduce((sum, t) => sum + (cards[t.key]?.length || 0), 0);
  const mediaRefs = collectProjectMediaRefs(proj, cards);
  openExportProjectModal({
    project: proj,
    totalCards,
    mediaCount: mediaRefs.length,
    mediaEnabled: appState.mediaEnabled,
    demoMode: appState.demoMode,
    onConfirmExport: ({ includeMedia }) =>
      performProjectDownload(proj, cards, dictionary, outline, { includeMedia })
  });
}

async function importProjectFromFile(file) {
  try {
    const raw = await file.text();
    const parsed = parseProjectExportBundle(raw);
    const mediaIdMap = {};
    let uploadedMediaCount = 0;

    if (!appState.demoMode && appState.mediaEnabled && parsed.mediaRefs.length > 0) {
      const assetById = new Map(parsed.mediaAssets.map((m) => [m.id, m]));
      for (const ref of parsed.mediaRefs) {
        const embedded = assetById.get(ref.mediaId);
        try {
          let blob = null;
          let mimeType = '';
          if (embedded?.dataBase64) {
            mimeType = embedded.mimeType || 'image/webp';
            blob = base64ToBlob(embedded.dataBase64, mimeType);
          } else {
            const sameHostRes = await fetch(
              new URL(`./api/media/${encodeURIComponent(ref.mediaId)}`, window.location.href).toString(),
              { credentials: 'same-origin' }
            );
            if (sameHostRes.ok) {
              const buf = await sameHostRes.arrayBuffer();
              mimeType = sameHostRes.headers.get('content-type') || 'image/webp';
              blob = new Blob([buf], { type: mimeType });
            }
          }
          if (!blob || blob.size === 0) continue;
          const params = new URLSearchParams({
            projectId: 'proj_import_pending',
            cardId: String(ref.cardId || ''),
            role: String(ref.role || 'gallery'),
            caption: String(ref.caption || '').slice(0, 200)
          });
          const upRes = await fetch(new URL(`./api/media?${params.toString()}`, window.location.href).toString(), {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': mimeType || blob.type || 'image/webp' },
            body: blob
          });
          const upData = await upRes.json().catch(() => ({}));
          if (upRes.ok && upData?.media?.id) {
            mediaIdMap[ref.mediaId] = upData.media.id;
            uploadedMediaCount += 1;
          }
        } catch {
          // 单张图片还原失败不阻断书目文本导入
        }
      }
    }

    const res = importProjectFromBundle(parsed.bundle, undefined, {
      mediaIdMap: Object.keys(mediaIdMap).length > 0 ? mediaIdMap : null
    });
    appState.projects = loadProjects();
    switchProject(res.project.id, 'overview');
    if (uploadedMediaCount > 0) {
      invalidateMediaStatsCache();
      scheduleCloudWorkspaceSave({ immediate: true });
    } else {
      scheduleCloudWorkspaceSave();
    }
    showToast(
      uploadedMediaCount > 0
        ? `已导入「${res.project.title}」（共 ${res.totalCards} 张卡片，已独立还原 ${uploadedMediaCount} 张图片）`
        : `已导入「${res.project.title}」（共 ${res.totalCards} 张卡片）`
    );
  } catch (err) {
    showToast(err.message || '导入失败，请检查 JSON 文件格式', true);
  }
}

function syncSidebarSectionsUI({
  hasActiveDeck = false,
  hasActivePlot = false,
  hasActiveView = false,
  totalCards = 0,
  outlineStats = null
} = {}) {
  const configMap = {
    decks: {
      toggleId: 'toggle-sidebar-decks',
      panelId: 'sidebar-decks-panel',
      hasActive: hasActiveDeck
    },
    plot: {
      toggleId: 'toggle-sidebar-plot',
      panelId: 'sidebar-plot-panel',
      hasActive: hasActivePlot
    },
    views: {
      toggleId: 'toggle-sidebar-views',
      panelId: 'sidebar-views-panel',
      hasActive: hasActiveView
    }
  };

  for (const [key, cfg] of Object.entries(configMap)) {
    const isOpen = Boolean(appState.sidebarSections[key]);
    const toggleBtn = document.getElementById(cfg.toggleId);
    const panelEl = document.getElementById(cfg.panelId);
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      toggleBtn.classList.toggle('has-active', Boolean(cfg.hasActive));
    }
    if (panelEl) {
      panelEl.classList.toggle('is-open', isOpen);
      panelEl.inert = !isOpen;
    }
  }

  const decksSummaryEl = document.getElementById('sidebar-decks-summary');
  if (decksSummaryEl) {
    decksSummaryEl.textContent = totalCards > 0 ? `${totalCards} 张` : `${SIDEBAR_DECK_ORDER.length} 类`;
  }

  const plotSummaryEl = document.getElementById('sidebar-plot-summary');
  if (plotSummaryEl) {
    const stats = outlineStats || getOutlineStats(appState.outline);
    if (stats.partCount > 0 || stats.volumeCount > 0 || stats.chapterCount > 0) {
      plotSummaryEl.textContent = `${stats.partCount}部 · ${stats.volumeCount}卷 · ${stats.chapterCount}章`;
    } else {
      plotSummaryEl.textContent = '部 · 卷 · 章';
    }
  }
}

function renderSidebarPlotTree(outlineStats) {
  const container = document.getElementById('sidebar-plot-tree');
  if (!container) return;

  const plotUi = appState.plotUi || createDefaultPlotUi();
  const isPlotActive = !appState.selectedCard && appState.activeView === 'plot';
  const parts = Array.isArray(appState.outline?.parts) ? appState.outline.parts : [];

  const openScope = (kind, id = '', extra = {}) => {
    appState.selectedCard = null;
    appState.activeView = 'plot';
    setExclusiveSidebarSection('plot');
    appState.plotUi = {
      ...(appState.plotUi || createDefaultPlotUi()),
      selectedKind: kind,
      selectedPartId: kind === 'part' ? id : extra.partId || '',
      selectedVolumeId: kind === 'volume' ? id : extra.volumeId || '',
      selectedChapterId: kind === 'chapter' ? id : '',
      activeSceneId: extra.sceneId || '',
      peekCard: null,
      scenePickerId: null,
      leftDrawerOpen: false,
      rightDrawerOpen: false
    };
    setMobileMenuOpen(false);
    renderWorkspace();
    document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
  };

  const partsMarkup =
    parts.length === 0
      ? `
        <button type="button" class="splot-empty-btn" data-sidebar-plot-overview>
          <span>+ 开始划分部 / 卷 / 章</span>
        </button>
      `
      : parts
          .map((part) => {
            const isPartCurrent =
              isPlotActive && plotUi.selectedKind === 'part' && plotUi.selectedPartId === part.id;
            const volumes = Array.isArray(part.volumes) ? part.volumes : [];
            const volumesHtml = part.collapsed
              ? ''
              : `
                <div class="splot-children">
                  ${
                    volumes.length === 0
                      ? '<div class="splot-empty-note">暂无分卷</div>'
                      : volumes
                          .map((vol) => {
                            const isVolCurrent =
                              isPlotActive &&
                              plotUi.selectedKind === 'volume' &&
                              plotUi.selectedVolumeId === vol.id;
                            const chapters = Array.isArray(vol.chapters) ? vol.chapters : [];
                            const chapsHtml = vol.collapsed
                              ? ''
                              : `
                                <div class="splot-children">
                                  ${
                                    chapters.length === 0
                                      ? '<div class="splot-empty-note">暂无章节</div>'
                                      : chapters
                                          .map((ch) => {
                                            const isChapCurrent =
                                              isPlotActive &&
                                              plotUi.selectedKind === 'chapter' &&
                                              plotUi.selectedChapterId === ch.id;
                                            const slotCount = ch.cardSlots?.length || 0;
                                            return `
                                              <button
                                                type="button"
                                                class="splot-chap-btn"
                                                data-sidebar-select-chap="${escapeHtml(ch.id)}"
                                                ${isChapCurrent ? 'aria-current="page"' : ''}
                                                title="第${escapeHtml(ch.number)}章 · ${escapeHtml(ch.title)}"
                                              >
                                                <span class="plot-status-dot" data-ch-status="${escapeHtml(ch.status)}"></span>
                                                <span class="splot-level-tag is-chap">章</span>
                                                <span class="splot-label">第${escapeHtml(ch.number)}章 · ${escapeHtml(ch.title)}</span>
                                                ${slotCount > 0 ? `<span class="nav-count tabular-nums">${slotCount}卡</span>` : ''}
                                              </button>
                                            `;
                                          })
                                          .join('')
                                  }
                                </div>
                              `;
                            return `
                              <div class="splot-node">
                                <div class="splot-row is-vol">
                                  <button
                                    type="button"
                                    class="splot-caret-btn"
                                    data-sidebar-toggle-vol="${escapeHtml(vol.id)}"
                                    aria-label="${vol.collapsed ? '展开卷' : '折叠卷'}"
                                  >${vol.collapsed ? '▸' : '▾'}</button>
                                  <button
                                    type="button"
                                    class="splot-select-btn"
                                    data-sidebar-select-vol="${escapeHtml(part.id)}:${escapeHtml(vol.id)}"
                                    ${isVolCurrent ? 'aria-current="page"' : ''}
                                  >
                                    <span class="splot-level-tag is-vol">卷</span>
                                    <span class="splot-label">${escapeHtml(vol.title)}</span>
                                    <span class="nav-count tabular-nums">${chapters.length}</span>
                                  </button>
                                </div>
                                ${chapsHtml}
                              </div>
                            `;
                          })
                          .join('')
                  }
                </div>
              `;
            return `
              <div class="splot-node">
                <div class="splot-row is-part">
                  <button
                    type="button"
                    class="splot-caret-btn"
                    data-sidebar-toggle-part="${escapeHtml(part.id)}"
                    aria-label="${part.collapsed ? '展开部' : '折叠部'}"
                  >${part.collapsed ? '▸' : '▾'}</button>
                  <button
                    type="button"
                    class="splot-select-btn"
                    data-sidebar-select-part="${escapeHtml(part.id)}"
                    ${isPartCurrent ? 'aria-current="page"' : ''}
                  >
                    <span class="splot-level-tag is-part">部</span>
                    <span class="splot-label">${escapeHtml(part.title)}</span>
                    <span class="nav-count tabular-nums">${volumes.length}</span>
                  </button>
                </div>
                ${volumesHtml}
              </div>
            `;
          })
          .join('');

  container.innerHTML = `
    <div class="splot-tree-wrap">
      <button
        type="button"
        class="nav-item splot-overview-btn"
        data-sidebar-plot-overview
        ${isPlotActive && plotUi.selectedKind === 'overview' ? 'aria-current="page"' : ''}
      >
        <span>卷章总览</span>
        <span class="nav-count tabular-nums">${outlineStats.partCount}部·${outlineStats.volumeCount}卷·${outlineStats.chapterCount}章</span>
      </button>
      ${partsMarkup}
    </div>
  `;

  container.querySelectorAll('[data-sidebar-plot-overview]').forEach((btn) => {
    btn.addEventListener('click', () => openScope('overview'));
  });

  container.querySelectorAll('[data-sidebar-select-part]').forEach((btn) => {
    btn.addEventListener('click', () => openScope('part', btn.dataset.sidebarSelectPart));
  });

  container.querySelectorAll('[data-sidebar-select-vol]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [partId, volId] = String(btn.dataset.sidebarSelectVol || '').split(':');
      openScope('volume', volId, { partId });
    });
  });

  container.querySelectorAll('[data-sidebar-select-chap]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chapId = btn.dataset.sidebarSelectChap;
      const found = findOutlineNode(appState.outline, 'chapter', chapId);
      openScope('chapter', chapId, {
        partId: found?.part?.id || '',
        volumeId: found?.volume?.id || '',
        sceneId: found?.chapter?.scenes?.[0]?.id || ''
      });
    });
  });

  container.querySelectorAll('[data-sidebar-toggle-part]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const found = findOutlineNode(appState.outline, 'part', btn.dataset.sidebarTogglePart);
      if (!found?.part) return;
      appState.outline = updateOutlineNode(appState.outline, 'part', found.part.id, {
        collapsed: !found.part.collapsed
      }).nextOutline;
      persistRealDraftIfNeeded();
      renderSidebar();
      if (appState.activeView === 'plot') renderWorkspace();
    });
  });

  container.querySelectorAll('[data-sidebar-toggle-vol]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const found = findOutlineNode(appState.outline, 'volume', btn.dataset.sidebarToggleVol);
      if (!found?.volume) return;
      appState.outline = updateOutlineNode(appState.outline, 'volume', found.volume.id, {
        collapsed: !found.volume.collapsed
      }).nextOutline;
      persistRealDraftIfNeeded();
      renderSidebar();
      if (appState.activeView === 'plot') renderWorkspace();
    });
  });
}

function renderStorageAlertBanner() {
  const mainEl = document.getElementById('workspace-main');
  if (!mainEl) return;
  let bannerEl = document.getElementById('storage-alert-banner');

  const showBlocked = !appState.demoMode && appState.storageBlocked;
  const showQuota = !appState.demoMode && appState.localPersistFailed;
  if (!showBlocked && !showQuota) {
    bannerEl?.remove();
    return;
  }

  if (!bannerEl) {
    bannerEl = document.createElement('div');
    bannerEl.id = 'storage-alert-banner';
    mainEl.insertBefore(bannerEl, mainEl.firstChild);
  }

  const isCritical = showBlocked;
  bannerEl.className = `storage-alert-banner ${isCritical ? 'is-critical' : 'is-warn'}`;
  bannerEl.setAttribute('role', 'alert');

  const title = showBlocked
    ? '服务端工作区读取或解密失败 — 已暂停覆盖保存以保护原数据'
    : '本机浏览器存储空间已满 — 最新改动仅保存在当前内存中';
  const desc = showBlocked
    ? appState.storageBlockedMessage || '请核对服务端访问口令 / SESSION_SECRET 或检查存储文件，切勿强制覆盖。'
    : appState.localPersistError || '请先导出整本备份或立即同步到云端，避免关闭页面后丢失改动。';

  bannerEl.innerHTML = `
    <div class="storage-alert-copy">
      <strong>${escapeHtml(title)}</strong>
      <span>${escapeHtml(desc)}</span>
    </div>
    <div class="storage-alert-actions">
      ${
        showBlocked
          ? '<button type="button" class="btn btn-sm" id="btn-banner-retry-cloud">重新读取云端</button>'
          : appState.cloudWorkspace
            ? '<button type="button" class="btn btn-sm btn-primary" id="btn-banner-sync-cloud">立即同步云端</button>'
            : ''
      }
      <button type="button" class="btn btn-sm" id="btn-banner-export-mem">导出本书备份</button>
    </div>
  `;

  bannerEl.querySelector('#btn-banner-retry-cloud')?.addEventListener('click', () => {
    window.location.reload();
  });
  bannerEl.querySelector('#btn-banner-sync-cloud')?.addEventListener('click', () => {
    flushCloudWorkspaceSave({ manualToast: true });
  });
  bannerEl.querySelector('#btn-banner-export-mem')?.addEventListener('click', () => {
    const activeProj = getActiveProject();
    if (activeProj) exportProjectBackup(activeProj.id);
  });
}

function renderSidebar() {
  const brandHomeBtn = document.getElementById('btn-brand-home');
  const titleEl = document.getElementById('brand-title');
  const subtitleEl = document.getElementById('brand-subtitle');
  const mobileTitleEl = document.getElementById('mobile-title');
  const navProjectsBtn = document.getElementById('nav-projects');
  const projectsBadgeEl = document.getElementById('projects-count-badge');
  const modeLabelEl = document.getElementById('mode-label');
  const demoBtn = document.getElementById('btn-toggle-demo');
  const demoLabel = document.getElementById('demo-action-label');
  const diffBadge = document.getElementById('diff-badge');
  const logoutBtn = document.getElementById('btn-logout');

  const activeProj = getActiveProject();
  const isLocalProj = Boolean(activeProj && activeProj.source === 'local');
  const displayTitle = getActiveProjectTitle();
  if (titleEl) titleEl.textContent = '卡片工坊';
  if (subtitleEl) {
    subtitleEl.textContent = appState.demoMode ? `示例沙盒 · ${displayTitle}` : displayTitle;
    subtitleEl.title = subtitleEl.textContent;
  }
  if (brandHomeBtn) {
    brandHomeBtn.title = `卡片工坊 · 当前项目：${displayTitle}（点击返回总览）`;
  }
  if (mobileTitleEl) {
    mobileTitleEl.textContent = appState.demoMode ? `卡片工坊 · 沙盒` : `卡片工坊 · ${displayTitle}`;
    mobileTitleEl.title = mobileTitleEl.textContent;
  }
  if (projectsBadgeEl) {
    projectsBadgeEl.textContent = appState.demoMode ? '沙盒' : `${(appState.projects || []).length} 本`;
  }
  if (navProjectsBtn) {
    navProjectsBtn.title = `当前：${displayTitle} · 点击切换或管理全部项目`;
  }

  demoBtn.classList.toggle('hidden', !appState.demoMode);
  modeLabelEl.className = 'mode-caption';
  if (appState.demoMode) {
    demoBtn.classList.add('is-active');
    demoBtn.setAttribute('aria-pressed', 'true');
    demoLabel.textContent = '退出演示沙盒';
    modeLabelEl.classList.add('is-demo');
    modeLabelEl.title = '当前为内置虚构演示沙盒，所有修改仅保存在内存中';
    modeLabelEl.textContent = '演示沙盒 · 仅内存预览';
  } else {
    demoBtn.classList.remove('is-active');
    demoBtn.setAttribute('aria-pressed', 'false');
    demoLabel.textContent = '演示沙盒';
    if (appState.cloudWorkspace) {
      const isLocalFile = appState.workspaceStorage === 'local-file';
      const isImmediate = Number(appState.autoSync.intervalSeconds) === IMMEDIATE_SYNC_SECONDS;
      const actionVerb = isLocalFile ? '保存' : '同步';
      const prefix =
        appState.workspaceStorage === 'cloudflare-d1'
          ? 'Cloudflare D1 云端'
          : appState.workspaceStorage === 'cloudflare-kv'
            ? 'Cloudflare 云端'
            : '本地文件';
      const policyHint = !appState.autoSync.enabled
        ? `自动${actionVerb}：已关闭（手动${actionVerb}）`
        : isImmediate
          ? isLocalFile
            ? '自动保存：修改后立即写入本地'
            : '自动同步：修改后立即同步'
          : `自动${actionVerb}：每 ${formatSyncInterval(appState.autoSync.intervalSeconds)}`;
      modeLabelEl.classList.add('is-clickable');
      if (appState.storageBlocked) {
        modeLabelEl.classList.add('is-error');
        modeLabelEl.textContent = `${prefix}异常 · 已暂停自动同步`;
        modeLabelEl.title = appState.storageBlockedMessage || '读取或解密失败，已暂停自动写入以保护原数据';
      } else if (appState.cloudSyncStatus === 'syncing') {
        modeLabelEl.classList.add('is-syncing');
        modeLabelEl.textContent = `${prefix} · 同步中…`;
        modeLabelEl.title = `${policyHint} · 正在写入持久化存储`;
      } else if (appState.isTypingOutline) {
        modeLabelEl.classList.add('is-pending');
        modeLabelEl.textContent = `${prefix} · 编辑中…`;
        modeLabelEl.title = '正在防抖暂存本机与准备同步';
      } else if (appState.localPersistFailed) {
        modeLabelEl.classList.add(appState.cloudSyncStatus === 'synced' ? 'is-pending' : 'is-error');
        modeLabelEl.textContent =
          appState.cloudSyncStatus === 'synced'
            ? '本机已满 · 云端已同步'
            : '本机存储已满 · 仅存内存';
        modeLabelEl.title = appState.localPersistError || '浏览器 localStorage 写入失败，请导出或同步';
      } else if (appState.cloudSyncStatus === 'pending') {
        modeLabelEl.classList.add('is-pending');
        if (appState.autoSync.enabled) {
          modeLabelEl.textContent = isImmediate
            ? `${prefix} · 自动${actionVerb}中…`
            : `已存本机 · 待同步（${formatSyncIntervalShort(appState.autoSync.intervalSeconds)}）`;
          modeLabelEl.title = `${policyHint} · 点击可立即${actionVerb}或调整频率`;
        } else {
          modeLabelEl.textContent = `已存本机 · 待手动${actionVerb}`;
          modeLabelEl.title = `${policyHint} · 点击立即写入`;
        }
      } else if (appState.cloudSyncStatus === 'conflict') {
        modeLabelEl.classList.add('is-conflict');
        modeLabelEl.textContent = `${prefix}冲突 · 点同步处理`;
        modeLabelEl.title = '存在云端版本冲突，点击查看差异并决定保留版本';
      } else if (appState.cloudSyncStatus === 'error') {
        modeLabelEl.classList.add('is-error');
        modeLabelEl.textContent = `同步失败 · 已存本机`;
        modeLabelEl.title = appState.cloudSyncError || `${policyHint} · 上次写入失败，点击查看或手动重试`;
      } else {
        modeLabelEl.classList.add('is-synced');
        modeLabelEl.textContent =
          !isLocalProj && appState.liveNotionMode
            ? 'Notion 权威源 · 直连（云端兜底）'
            : isLocalFile
              ? '本地文件 · 已保存'
              : '已存本机并同步';
        modeLabelEl.title = `${policyHint} · 点击打开同步审阅`;
      }
    } else {
      if (appState.isTypingOutline) {
        modeLabelEl.classList.add('is-pending');
        modeLabelEl.textContent = '本机模式 · 编辑中…';
      } else if (appState.localPersistFailed) {
        modeLabelEl.classList.add('is-error');
        modeLabelEl.textContent = '本机存储已满 · 仅存内存';
      } else {
        modeLabelEl.title = '数据保存在本机浏览器缓存中，未绑定云端工作区';
        modeLabelEl.textContent = isLocalProj
          ? '独立本地书目 · 已存本机'
          : appState.liveNotionMode
            ? 'Notion 权威源 · 直连'
            : '本地库 · 已存本机';
      }
    }
  }

  applyActiveAppearance();

  logoutBtn.classList.toggle('hidden', !appState.authRequired);

  const diff = computeDiff(getCurrentBaseline(), appState.cards);
  diffBadge.textContent = String(diff.totalChanges);
  diffBadge.classList.toggle('hidden', diff.totalChanges === 0);

  const totalAcrossDecks = CARD_TYPES.reduce((sum, t) => sum + (appState.cards[t.key]?.length || 0), 0);
  const currentDeckHighlight = appState.selectedCard
    ? appState.selectedCard.typeKey
    : appState.activeView === 'gallery'
      ? appState.activeDeck
      : null;

  const decksContainer = document.getElementById('sidebar-decks');
  decksContainer.innerHTML = SIDEBAR_DECK_ORDER.map((key) => {
    const t = getCardType(key);
    if (!t) return '';
    const count = appState.cards[key]?.length || 0;
    const isCurrent = currentDeckHighlight === key;
    return `
      <button
        type="button"
        class="nav-item"
        data-nav-deck="${escapeHtml(key)}"
        ${isCurrent ? 'aria-current="page"' : ''}
      >
        <span>${escapeHtml(t.name)}</span>
        ${totalAcrossDecks > 0 ? `<span class="nav-count">${count}</span>` : ''}
      </button>
    `;
  }).join('');

  decksContainer.querySelectorAll('[data-nav-deck]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.selectedCard = null;
      appState.activeView = 'gallery';
      appState.activeDeck = btn.dataset.navDeck;
      setExclusiveSidebarSection('decks');
      setMobileMenuOpen(false);
      renderWorkspace();
    });
  });

  document.querySelectorAll('.sidebar .nav-item[data-view]').forEach((btn) => {
    const isCurrent = !appState.selectedCard && appState.activeView === btn.dataset.view;
    if (isCurrent) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  const outlineStats = getOutlineStats(appState.outline);
  renderSidebarPlotTree(outlineStats);

  const hasActiveDeck = Boolean(currentDeckHighlight);
  const hasActivePlot = !appState.selectedCard && appState.activeView === 'plot';
  const hasActiveView = !appState.selectedCard && ['beats', 'matrix', 'graph', 'radar'].includes(appState.activeView);
  syncSidebarSectionsUI({
    hasActiveDeck,
    hasActivePlot,
    hasActiveView,
    totalCards: totalAcrossDecks,
    outlineStats
  });
}

function buildNewBlankCard(typeKey) {
  const typeDef = getCardType(typeKey);
  const blank = {
    id: generateLocalCardId(typeKey, appState.cards[typeKey] || []),
    code: `${typeDef.prefix}-NEW`,
    body: '',
    _bodyLoaded: true
  };
  for (const f of typeDef.fields) {
    if (f.key === 'order') {
      const maxOrder = (appState.cards.beat || []).reduce((m, b) => Math.max(m, Number(b.order) || 0), 0);
      blank.order = maxOrder + 10;
    } else if ('defaultValue' in f) {
      blank[f.key] = f.defaultValue;
    } else {
      blank[f.key] = f.multiple ? [] : '';
    }
  }
  return blank;
}

function renderWorkspace() {
  renderStorageAlertBanner();
  renderSidebar();
  const container = document.getElementById('workspace-inner');
  try {

  const actions = {
    setDeck: (deckKey) => {
      appState.selectedCard = null;
      appState.activeView = 'gallery';
      appState.activeDeck = deckKey;
      appState.mobileFilterDrawerOpen = false;
      syncSectionForView('gallery');
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    },
    setView: (viewKey) => {
      appState.selectedCard = null;
      appState.activeView = viewKey;
      syncSectionForView(viewKey);
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    },
    openInGraph: (cardId, lens = null) => {
      appState.selectedCard = null;
      appState.activeView = 'graph';
      syncSectionForView('graph');
      if (!appState.graphRuntime) {
        appState.graphRuntime = {
          lens: 'power',
          focusId: null,
          egoId: null,
          panX: 0,
          panY: 0,
          scale: 1,
          _listenerAbort: null
        };
      }
      appState.graphRuntime.focusId = cardId || null;
      appState.graphRuntime.lens = lens || 'ego';
      if (appState.graphRuntime.lens === 'ego' && cardId) {
        appState.graphRuntime.egoId = cardId;
      }
      appState.graphRuntime.panX = 0;
      appState.graphRuntime.panY = 0;
      appState.graphRuntime.scale = 1;
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    },
    openSettings: () => openSettingsHub('dictionary'),
    openSync: () => openSyncDialog(),
    openSearch: () => openSearchModalDialog(),
    getReverseRefs: (typeKey, cardId) => findReverseReferences(appState.cards, typeKey, cardId),
    uploadMedia: (file, { cardId = '', role = 'gallery', maxEdge = 1600, caption = '' } = {}) =>
      uploadMediaWithNotice({
        file,
        projectId: appState.activeProjectId || DEFAULT_PROJECT_ID,
        cardId,
        role,
        maxEdge,
        caption
      }),
    deleteMedia: (mediaId) =>
      deleteMediaFile(mediaId).then((ok) => {
        if (ok) invalidateMediaStatsCache();
        return ok;
      }),
    openLightbox: (url, caption) => openImageLightbox(url, caption),
    getProjectTitle: () => getActiveProjectTitle(),
    getActiveProject: () => getActiveProject(),
    getBaseline: () => getCurrentBaseline(),
    switchProject: (projectId, targetView = 'overview') => switchProject(projectId, targetView),
    openCreateProjectModal: () => openCreateProjectFlow(),
    openEditProjectModal: (projectId) => openEditProjectFlow(projectId),
    deleteProjectById: (projectId) => deleteProjectFlow(projectId),
    exportProjectById: (projectId) => exportProjectBackup(projectId),
    importProjectFile: (file) => importProjectFromFile(file),
    getProjectStats: (proj) => {
      if (!appState.demoMode && appState.activeProjectId === proj.id) {
        return {
          totalCards: CARD_TYPES.reduce((sum, t) => sum + (appState.cards[t.key]?.length || 0), 0),
          charCount: appState.cards.char?.length || 0,
          facCount: appState.cards.fac?.length || 0,
          beatCount: appState.cards.beat?.length || 0,
          openClueCount: (appState.cards.clue || []).filter(
            (c) => c.status !== '已确认闭合' && c.status !== '已废弃归档'
          ).length
        };
      }
      const fallback = proj.source === 'primary' ? appState.baseSnapshot : null;
      return getProjectStats(proj, fallback);
    },
    setBeatTrackMode: (mode) => {
      appState.beatTrackMode = mode;
      renderWorkspace();
    },
    setBeatTraceClue: (clueId) => {
      const next = clueId ? String(clueId) : null;
      appState.beatTraceClueId = appState.beatTraceClueId === next ? null : next;
      renderWorkspace();
    },
    setGalleryDensity: (density) => {
      const next = density === 'compact' ? 'compact' : 'comfortable';
      if (appState.galleryDensity === next) return;
      appState.galleryDensity = next;
      saveGalleryDensityPref(next);
      renderWorkspace();
    },
    toggleMobileFilterDrawer: (force = null) => {
      appState.mobileFilterDrawerOpen =
        force === null ? !appState.mobileFilterDrawerOpen : Boolean(force);
      renderWorkspace();
    },
    setFilter: (key, val, rerender = true) => {
      appState.filters[key] = val;
      if (rerender) renderWorkspace();
    },
    clearFilters: () => {
      appState.filters = { query: '', maturity: '', realm: '', campId: '' };
      renderWorkspace();
    },
    togglePrivate: () => {
      appState.showPrivate = !appState.showPrivate;
      renderWorkspace();
    },
    enterDemo: () => toggleDemoMode(true),
    exitDemo: () => toggleDemoMode(false),
    openCard: (typeKey, id) => {
      const list = appState.cards[typeKey] || [];
      const found = list.find((c) => c.id === id);
      if (!found) {
        showToast('未找到对应卡片，可能已被移除', true);
        return;
      }
      recordRecentCard(typeKey, found.id);
      appState.selectedCard = {
        typeKey,
        id: found.id,
        isNew: false,
        editing: false,
        draft: found
      };
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    },
    createCard: (preferredTypeKey) => {
      const targetType = preferredTypeKey || appState.activeDeck || 'char';
      const blank = buildNewBlankCard(targetType);
      appState.activeDeck = targetType;
      appState.selectedCard = {
        typeKey: targetType,
        id: blank.id,
        isNew: true,
        editing: true,
        draft: blank
      };
      renderWorkspace();
      window.scrollTo({ top: 0 });
    },
    closeDetail: () => {
      appState.selectedCard = null;
      renderWorkspace();
    },
    setDetailEditing: (editing) => {
      if (!appState.selectedCard) return;
      appState.selectedCard.editing = editing;
      renderWorkspace();
    },
    loadBody: async (pageId) => {
      if (appState.demoMode || !appState.liveNotionMode) return null;
      const res = await apiFetch(`./api/cards/${encodeURIComponent(pageId)}`, { method: 'GET' });
      return res.ok ? res.data.body : null;
    },
    addDictOption: (dictKey, value) => {
      if (!appState.dictionary[dictKey]) appState.dictionary[dictKey] = [];
      if (!appState.dictionary[dictKey].includes(value)) {
        appState.dictionary[dictKey].push(value);
        persistRealDraftIfNeeded();
      }
    },
    saveCard: (typeKey, updatedCard, removedMediaIds = []) => {
      const list = appState.cards[typeKey] || [];
      updatedCard.updatedAt = new Date().toISOString();
      const idx = list.findIndex((c) => c.id === updatedCard.id);
      const undoId = nextUndoId();
      pushUndoEntry({
        id: undoId,
        kind: 'save-card',
        label: idx === -1 ? `新建卡片「${updatedCard.title}」` : `编辑卡片「${updatedCard.title}」`,
        projectId: appState.activeProjectId,
        demoMode: appState.demoMode,
        typeKey,
        cardId: updatedCard.id,
        prevCard: idx === -1 ? null : cloneValue(list[idx]),
        prevIndex: idx
      });
      if (idx === -1) {
        list.push(updatedCard);
      } else {
        list[idx] = updatedCard;
      }
      appState.cards[typeKey] = list;
      appState.graphRuntime?.positions?.clear?.();
      recordRecentCard(typeKey, updatedCard.id);
      const saveRes = persistRealDraftIfNeeded();
      if (!saveRes || saveRes.ok !== false) {
        showToast(idx === -1 ? `已创建卡片：${updatedCard.title}` : `已保存卡片：${updatedCard.title}`);
      }
      if (appState.mediaEnabled && !appState.demoMode && Array.isArray(removedMediaIds) && removedMediaIds.length > 0) {
        apiFetch('./api/media/cleanup', {
          method: 'POST',
          body: JSON.stringify({ ids: removedMediaIds })
        })
          .then(() => invalidateMediaStatsCache())
          .catch(() => {});
      }
      appState.selectedCard = {
        typeKey,
        id: updatedCard.id,
        isNew: false,
        editing: false,
        draft: updatedCard
      };
      renderWorkspace();
    },
    deleteCard: (typeKey, cardId) => {
      const { nextCards, removedCard, removedIndex, clearedRefs } = deleteCardWithCascade(appState.cards, typeKey, cardId);
      const outlinePrune = pruneOutlineCardRefs(appState.outline, typeKey, cardId);
      const undoId = nextUndoId();
      if (removedCard) {
        pushUndoEntry({
          id: undoId,
          kind: 'delete-card',
          label: `删除卡片「${removedCard.title || '卡片'}」`,
          projectId: appState.activeProjectId,
          demoMode: appState.demoMode,
          typeKey,
          card: cloneValue(removedCard),
          index: removedIndex,
          clearedRefs: cloneValue(clearedRefs),
          outlineRemovedEntries: cloneValue(outlinePrune.removedEntries)
        });
      }
      appState.cards = nextCards;
      appState.outline = outlinePrune.nextOutline;
      if (appState.plotUi?.peekCard?.cardId === cardId) appState.plotUi.peekCard = null;
      appState.graphRuntime?.positions?.delete?.(cardId);
      if (appState.graphRuntime?.focusId === cardId) appState.graphRuntime.focusId = null;
      if (appState.graphRuntime?.egoId === cardId) appState.graphRuntime.egoId = null;
      const saveRes = persistRealDraftIfNeeded();
      appState.selectedCard = null;
      const title = removedCard?.title || '卡片';
      const refParts = [];
      if (clearedRefs.length > 0) refParts.push(`${clearedRefs.length} 处卡片关联`);
      if (outlinePrune.removedCount > 0) refParts.push(`${outlinePrune.removedCount} 处卷章引用`);
      const refHint = refParts.length > 0 ? `（已解除 ${refParts.join('、')}）` : '';
      if (!saveRes || saveRes.ok !== false) {
        showToast(`已移除「${title}」${refHint}`, {
          actionLabel: '撤销',
          durationMs: 8000,
          onAction: () => performUndo(undoId)
        });
      }
      renderWorkspace();
    },
    rerenderCurrentView: () => {
      renderWorkspace();
    },
    openPlotChapter: (chapterId) => {
      const found = findOutlineNode(appState.outline, 'chapter', chapterId);
      let working = appState.outline;
      if (found?.part?.collapsed) {
        working = updateOutlineNode(working, 'part', found.part.id, { collapsed: false }).nextOutline;
      }
      if (found?.volume?.collapsed) {
        working = updateOutlineNode(working, 'volume', found.volume.id, { collapsed: false }).nextOutline;
      }
      appState.outline = working;
      appState.selectedCard = null;
      appState.activeView = 'plot';
      setExclusiveSidebarSection('plot');
      appState.plotUi = {
        ...createDefaultPlotUi(),
        selectedKind: found?.chapter ? 'chapter' : 'overview',
        selectedPartId: found?.part?.id || '',
        selectedVolumeId: found?.volume?.id || '',
        selectedChapterId: found?.chapter?.id || '',
        activeSceneId: found?.chapter?.scenes?.[0]?.id || ''
      };
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
    },
    openPlotScope: (kind = 'overview', id = '') => {
      let working = appState.outline;
      let partId = '';
      let volumeId = '';
      let chapterId = '';
      let sceneId = '';

      if (kind === 'part' && id) {
        const found = findOutlineNode(working, 'part', id);
        if (found?.part) partId = found.part.id;
      } else if (kind === 'volume' && id) {
        const found = findOutlineNode(working, 'volume', id);
        if (found?.volume) {
          partId = found.part.id;
          volumeId = found.volume.id;
          if (found.part.collapsed) {
            working = updateOutlineNode(working, 'part', found.part.id, { collapsed: false }).nextOutline;
          }
        }
      } else if (kind === 'chapter' && id) {
        const found = findOutlineNode(working, 'chapter', id);
        if (found?.chapter) {
          partId = found.part.id;
          volumeId = found.volume.id;
          chapterId = found.chapter.id;
          sceneId = found.chapter.scenes?.[0]?.id || '';
          if (found.part.collapsed) {
            working = updateOutlineNode(working, 'part', found.part.id, { collapsed: false }).nextOutline;
          }
          if (found.volume.collapsed) {
            working = updateOutlineNode(working, 'volume', found.volume.id, { collapsed: false }).nextOutline;
          }
        }
      }

      appState.outline = working;
      appState.selectedCard = null;
      appState.activeView = 'plot';
      setExclusiveSidebarSection('plot');
      appState.plotUi = {
        ...(appState.plotUi || createDefaultPlotUi()),
        selectedKind: chapterId ? 'chapter' : volumeId ? 'volume' : partId ? 'part' : 'overview',
        selectedPartId: partId,
        selectedVolumeId: volumeId,
        selectedChapterId: chapterId,
        activeSceneId: sceneId,
        peekCard: null,
        scenePickerId: null,
        leftDrawerOpen: false,
        rightDrawerOpen: false
      };
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
    },
    saveOutlineQuiet: () => {
      scheduleQuietOutlinePersist();
    },
    updateOutline: (nextOutline, opts = {}) => {
      if (opts.undoLabel) pushUndoSnapshot(opts.undoLabel);
      appState.outline = nextOutline;
      persistRealDraftIfNeeded();
      if (opts.toast) {
        if (opts.allowUndoToast) {
          showToast(opts.toast, {
            actionLabel: '撤销',
            durationMs: 8000,
            onAction: () => performUndo()
          });
        } else {
          showToast(opts.toast);
        }
      }
      renderWorkspace();
    },
    seedOutlineFromCurrentBeats: () => {
      pushUndoSnapshot('从节拍生成卷章目录');
      const seeded = seedOutlineFromBeats(appState.cards, appState.dictionary);
      appState.outline = seeded;
      setExclusiveSidebarSection('plot');
      appState.plotUi = createDefaultPlotUi();
      persistRealDraftIfNeeded();
      const chCount = seeded.parts.reduce(
        (sum, p) => sum + p.volumes.reduce((vs, v) => vs + v.chapters.length, 0),
        0
      );
      showToast(`已按分卷与节拍生成「${chCount}」章初始目录`, {
        actionLabel: '撤销',
        durationMs: 8000,
        onAction: () => performUndo()
      });
      renderWorkspace();
    },
    syncChapterWithBeat: (chapterId, volumeTitle) => {
      const found = findOutlineNode(appState.outline, 'chapter', chapterId);
      if (!found?.chapter) return;
      pushUndoSnapshot('同步章节到排章板');
      const syncRes = syncChapterToBeat(found.chapter, volumeTitle, appState.cards, appState.dictionary);
      appState.cards = syncRes.nextCards;
      appState.dictionary = syncRes.nextDictionary;
      const linked = updateOutlineNode(appState.outline, 'chapter', chapterId, {
        linkedBeatId: syncRes.beatId
      });
      appState.outline = linked.nextOutline;
      persistRealDraftIfNeeded();
      showToast(syncRes.created ? '已在排章板新建对应节拍卡并绑定' : '已将本章卡槽与剧情同步至关联节拍卡');
      renderWorkspace();
    },
    pullBeatForChapter: (chapterId) => {
      const found = findOutlineNode(appState.outline, 'chapter', chapterId);
      if (!found?.chapter?.linkedBeatId) return;
      const beat = (appState.cards.beat || []).find((b) => b.id === found.chapter.linkedBeatId);
      if (!beat) {
        showToast('未找到关联的节拍卡，可能已被删除', true);
        return;
      }
      pushUndoSnapshot('从节拍卡拉取设定');
      const updatedChapter = pullBeatIntoChapter(found.chapter, beat, appState.cards.clue || []);
      const cloned = cloneValue(appState.outline);
      cloned.parts[found.partIndex].volumes[found.volumeIndex].chapters[found.chapterIndex] = updatedChapter;
      appState.outline = cloned;
      persistRealDraftIfNeeded();
      showToast('已从关联节拍卡同步最新剧情与人物/地点/伏笔卡槽');
      renderWorkspace();
    },
    reorderBeat: (sourceId, targetId) => {
      const { beats, changedOrders } = reorderBeats(appState.cards.beat, sourceId, targetId);
      if (changedOrders.length === 0) return;
      appState.cards.beat = beats;
      persistRealDraftIfNeeded();
      showToast(`已调整拍序（更新 ${changedOrders.length} 张节拍卡）`);
      renderWorkspace();
    },
    moveBeatStep: (beatId, direction) => {
      const sorted = [...(appState.cards.beat || [])].sort(
        (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
      );
      const idx = sorted.findIndex((b) => b.id === beatId);
      const nextIdx = idx + direction;
      if (idx === -1 || nextIdx < 0 || nextIdx >= sorted.length) return;
      const targetId = sorted[nextIdx].id;
      actions.reorderBeat(beatId, targetId);
    }
  };

  if (appState.selectedCard) {
    renderCardDetailView(container, appState, actions);
    return;
  }

  switch (appState.activeView) {
    case 'projects':
      renderProjectsHubView(container, appState, actions);
      break;
    case 'overview':
      renderOverviewView(container, appState, actions);
      break;
    case 'plot':
      renderPlotStudioView(container, appState, actions);
      break;
    case 'beats':
      renderBeatBoardView(container, appState, actions);
      break;
    case 'matrix':
      renderFactionMatrixView(container, appState, actions);
      break;
    case 'graph':
      renderRelationGraphView(container, appState, actions);
      break;
    case 'radar':
      renderRadarView(container, appState, actions);
      break;
    case 'gallery':
    default:
      renderGalleryView(container, appState, actions);
      break;
  }
  } finally {
    syncPlotFocusModeAttr();
    syncQuickCaptureFabVisibility();
  }
}

function toggleDemoMode(forceState = null) {
  outlineSaver.flush();
  const next = forceState === null ? !appState.demoMode : Boolean(forceState);
  if (next === appState.demoMode) return;

  appState.demoMode = next;
  appState.selectedCard = null;
  appState.graphRuntime = null;
  appState.beatTraceClueId = null;
  appState.mobileFilterDrawerOpen = false;
  appState.filters = { query: '', maturity: '', realm: '', campId: '' };

  if (next) {
    const demo = createDemoSnapshot();
    appState.demoBaseSnapshot = demo;
    appState.cards = cloneCardsMap(demo.cards);
    appState.dictionary = cloneValue(demo.dictionary);
    appState.outline = cloneValue(demo.outline || createEmptyOutline());
    appState.plotUi = createDefaultPlotUi();
    appState.recentCards = [];
    if (appState.activeView === 'projects') appState.activeView = 'overview';
    syncBrowserUrl();
    applyActiveAppearance();
    showToast('已载入示例沙盒（仅在内存中预览，不写入真实项目）');
  } else {
    const proj = getActiveProject();
    const fallback = proj?.source === 'primary' ? appState.baseSnapshot : null;
    const loaded = loadProjectData(proj, fallback);
    appState.cards = loaded.cards;
    appState.dictionary = loaded.dictionary;
    appState.outline = loaded.outline || createEmptyOutline();
    appState.plotUi = createDefaultPlotUi();
    appState.recentCards = loadRecentCards(proj?.id || appState.activeProjectId);
    syncBrowserUrl();
    applyActiveAppearance();
    showToast(`已切回项目：${getActiveProjectTitle()}`);
  }
  renderWorkspace();
}

async function loadRealSnapshot(forceRefresh = false, { silentOnNetworkError = false } = {}) {
  const res = await apiFetch(`./api/snapshot${forceRefresh ? '?refresh=1' : ''}`, { method: 'GET' });
  if (!res.ok) {
    if (!(res.networkError && silentOnNetworkError)) {
      showToast(res.data?.error || '加载快照失败', true);
    }
    appState.baseSnapshot = appState.baseSnapshot || createEmptySnapshot();
    return;
  }
  appState.baseSnapshot = res.data;
  appState.liveNotionMode = res.data.mode === 'notion-live';
}

function openSettingsHub(initialTab = appState.lastSettingsTab || 'dictionary', accountInitialTab = 'notion') {
  openSettingsModal({
    initialTab,
    accountInitialTab,
    onTabChanged: (tab) => {
      appState.lastSettingsTab = tab;
    },
    getDictionaryProps: () => ({
      projectTitle: appState.demoMode ? '' : getActiveProjectTitle(),
      dictionary: appState.dictionary,
      onSaveDictionary: (nextDict, nextTitle) => {
        appState.dictionary = nextDict;
        if (!appState.demoMode && typeof nextTitle === 'string' && nextTitle.trim()) {
          try {
            updateProjectMeta(appState.activeProjectId, { title: nextTitle.trim() });
            appState.projects = loadProjects();
          } catch {
            // ignore
          }
        }
        persistRealDraftIfNeeded();
        showToast('词典与规则已保存');
        renderWorkspace();
      }
    }),
    getAppearanceProps: () => {
      const activeProj = getActiveProject();
      const res = resolveEffectiveAppearance(appState.demoMode ? null : activeProj?.id);
      return {
        demoMode: appState.demoMode,
        projectId: activeProj?.id || null,
        projectTitle: getActiveProjectTitle(),
        globalAppearance: res.global,
        projectOverride: res.override,
        onChangeGlobal: (nextGlobal) => {
          saveGlobalAppearance(nextGlobal);
          applyActiveAppearance();
          scheduleCloudWorkspaceSave();
        },
        onChangeProject: (nextProj) => {
          if (!activeProj?.id) return;
          saveProjectAppearance(activeProj.id, nextProj);
          applyActiveAppearance();
          scheduleCloudWorkspaceSave();
        },
        onClearProjectOverride: () => {
          if (!activeProj?.id) return;
          clearProjectAppearance(activeProj.id);
          applyActiveAppearance();
          scheduleCloudWorkspaceSave();
          showToast('已取消本书独立皮肤，恢复跟随全局');
        },
        onResetGlobal: () => {
          saveGlobalAppearance(DEFAULT_APPEARANCE);
          applyActiveAppearance();
          scheduleCloudWorkspaceSave();
          showToast('已恢复默认纸墨外观');
        }
      };
    },
    getAccountProps: () => ({
      authRequired: appState.authRequired,
      canPersist: appState.canPersist,
      passwordSource: appState.passwordSource,
      notionSource: appState.notionSource,
      projects: appState.projects || [],
      activeProjectId: appState.activeProjectId,
      demoMode: appState.demoMode,
      cloudWorkspace: appState.cloudWorkspace,
      workspaceStorage: appState.workspaceStorage,
      apiFetch,
      showToast,
      onPasswordUpdated: () => {
        appState.authRequired = true;
        appState.passwordSource = 'runtime';
        renderSidebar();
      },
      onNotionUpdated: async () => {
        const me = await apiFetch('./api/auth/me', { method: 'GET' });
        if (me.ok && me.data) {
          applyServerCapabilities(me.data);
        }

        const prevCount = CARD_TYPES.reduce((sum, t) => sum + (appState.cards[t.key]?.length || 0), 0);
        await loadRealSnapshot(true);

        if (!appState.demoMode) {
          const activeProj = getActiveProject();
          if (activeProj && activeProj.source === 'primary') {
            const snapshotCount = CARD_TYPES.reduce(
              (sum, t) => sum + (appState.baseSnapshot.cards?.[t.key]?.length || 0),
              0
            );
            if (appState.liveNotionMode && prevCount === 0 && snapshotCount > 0) {
              appState.cards = cloneCardsMap(appState.baseSnapshot.cards);
              appState.dictionary = cloneValue(appState.baseSnapshot.dictionary);
              clearProjectOverlay(activeProj.id);
              scheduleCloudWorkspaceSave({ immediate: true });
            }
          }
        }
        renderWorkspace();
      }
    }),
    getAutoSyncProps: () => ({
      autoSync: appState.autoSync,
      cloudWorkspace: appState.cloudWorkspace,
      workspaceStorage: appState.workspaceStorage,
      demoMode: appState.demoMode,
      cloudSyncStatus: appState.cloudSyncStatus,
      cloudRevision: appState.cloudRevision,
      cloudUpdatedAt: appState.cloudUpdatedAt,
      cloudNextSyncAt: appState.cloudNextSyncAt,
      mediaEnabled: appState.mediaEnabled,
      apiFetch,
      showToast,
      onChangeAutoSync: (nextPrefs) => applyAutoSyncPrefsChange(nextPrefs),
      onSyncNow: () => flushCloudWorkspaceSave({ manualToast: true })
    }),
    getUpdateProps: () => ({
      demoMode: appState.demoMode,
      apiFetch,
      showToast,
      initialAppVersion: appState.appVersion || '',
      initialWorkspaceStorage: appState.workspaceStorage || 'none',
      initialCanPersist: Boolean(appState.canPersist),
      pwaController,
      onBeforeLocalUpdate: async () => {
        if (!appState.demoMode && appState.cloudSyncStatus === 'conflict') {
          return {
            ok: false,
            error: '当前存在未解决的同步冲突，请先打开「同步」处理后再更新重启'
          };
        }
        if (!appState.demoMode && appState.cloudWorkspace && (cloudSaveTimer || loadCloudSyncMeta().dirty)) {
          const flushed = await flushCloudWorkspaceSave({ manualToast: false });
          if (!flushed) {
            return {
              ok: false,
              error: '更新前自动保存未完成，请先手动保存改动后再试'
            };
          }
        }
        return { ok: true };
      },
      onUpdateBadgeChange: (hasUpdate) => {
        appState.updateAvailable = Boolean(hasUpdate);
        renderUpdateIndicatorDot();
      }
    })
  });
}

function openSyncDialog() {
  const activeProj = getActiveProject();
  const isLocalProj = Boolean(activeProj && activeProj.source === 'local');
  const patch = buildSyncPatch(getCurrentBaseline(), appState.cards, appState.dictionary);
  openSyncModal({
    demoMode: appState.demoMode,
    liveNotionMode: appState.liveNotionMode,
    isLocalProject: isLocalProj,
    projectTitle: getActiveProjectTitle(),
    cloudWorkspace: appState.cloudWorkspace,
    workspaceStorage: appState.workspaceStorage,
    cloudSyncStatus: appState.cloudSyncStatus,
    cloudRevision: appState.cloudRevision,
    cloudUpdatedAt: appState.cloudUpdatedAt,
    cloudNextSyncAt: appState.cloudNextSyncAt,
    cloudSyncError: appState.cloudSyncError,
    autoSync: appState.autoSync,
    onSaveCloudNow: () => flushCloudWorkspaceSave({ manualToast: true }),
    onPullCloud: () => pullCloudWorkspaceFromServer(),
    onForcePushCloud: () => flushCloudWorkspaceSave({ force: true, manualToast: true }),
    patch,
    onOpenNotionConfig: () => openSettingsHub('account', 'notion'),
    onOpenAutoSyncSettings: () => openSettingsHub('autosync'),
    onExportProject: activeProj ? () => exportProjectBackup(activeProj.id) : null,
    onDownloadPatch: (p) => {
      const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sync-patch-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('已下载 sync-patch.json');
    },
    onCopySummary: async (p) => {
      const lines = [
        `请同步「${getActiveProjectTitle()}」卡片工坊变更：`,
        `- 新增 ${p.summary.created} 张 / 修改 ${p.summary.updated} 张 / 移除 ${p.summary.deleted} 张`,
        ...p.operations.created.map((c) => `  + [${c.typeName}] ${c.title}`),
        ...p.operations.updated.map((u) => `  ~ [${u.typeName}] ${u.title} (${u.changes.map((x) => x.label).join('、')})`),
        ...p.operations.deleted.map((d) => `  - [${d.typeName}] ${d.title}`)
      ];
      try {
        await navigator.clipboard.writeText(lines.join('\n'));
        showToast('变更摘要已复制');
      } catch {
        showToast('剪贴板不可用，请点击下载补丁', true);
      }
    },
    onDiscardDraft: () => {
      const base = getCurrentBaseline();
      appState.cards = cloneCardsMap(base.cards);
      appState.dictionary = cloneValue(base.dictionary);
      appState.selectedCard = null;
      if (!appState.demoMode && activeProj) {
        if (isLocalProj || (appState.cloudWorkspace && !appState.liveNotionMode)) {
          saveProjectData(activeProj.id, appState.cards, appState.dictionary, undefined, appState.outline);
        } else {
          clearProjectOverlay(activeProj.id);
        }
        if (appState.cloudWorkspace) {
          scheduleCloudWorkspaceSave({ immediate: true });
        }
      }
      showToast('已丢弃本地未同步修改');
      renderWorkspace();
    },
    onSyncRemoteOrPatch: async (p) => {
      const res = await apiFetch('./api/sync', {
        method: 'POST',
        body: JSON.stringify(p)
      });
      if (!res.ok) {
        showToast(res.data?.error || '同步失败', true);
        return false;
      }
      if (res.data.mode === 'notion-live' && res.data.snapshot) {
        appState.baseSnapshot = res.data.snapshot;
        appState.cards = cloneCardsMap(res.data.snapshot.cards);
        if (activeProj) {
          clearProjectOverlay(activeProj.id);
          scheduleCloudWorkspaceSave({ immediate: true });
        }
        showToast('已成功同步到 Notion 权威源');
        renderWorkspace();
        return true;
      }
      if (res.data.mode === 'local-patch') {
        showToast(`已保存补丁：${res.data.savedPath}`);
        return true;
      }
      showToast('补丁包已生成，请使用下载功能保存');
      return true;
    }
  });
}

function pushUndoEntry(entry) {
  if (!entry || typeof entry !== 'object') return;
  appState.undoStack.push(entry);
  if (appState.undoStack.length > MAX_UNDO_HISTORY) {
    appState.undoStack.shift();
  }
}

function pushUndoSnapshot(label) {
  pushUndoEntry({
    id: nextUndoId(),
    kind: 'snapshot',
    label,
    projectId: appState.activeProjectId,
    demoMode: appState.demoMode,
    cards: cloneCardsMap(appState.cards),
    dictionary: cloneValue(appState.dictionary),
    outline: cloneValue(appState.outline),
    activeView: appState.activeView,
    activeDeck: appState.activeDeck,
    selectedCard: appState.selectedCard ? cloneValue(appState.selectedCard) : null
  });
}

function applyUndoEntry(entry) {
  if (entry.kind === 'delete-card') {
    appState.cards = restoreDeletedCardWithRefs(appState.cards, {
      typeKey: entry.typeKey,
      card: entry.card,
      index: entry.index,
      clearedRefs: entry.clearedRefs
    });
    appState.outline = restoreOutlineCardRefs(appState.outline, entry.outlineRemovedEntries);
  } else if (entry.kind === 'save-card') {
    const list = Array.isArray(appState.cards[entry.typeKey]) ? [...appState.cards[entry.typeKey]] : [];
    const currentIdx = list.findIndex((c) => c.id === entry.cardId);
    if (entry.prevCard) {
      if (currentIdx !== -1) list[currentIdx] = cloneValue(entry.prevCard);
      else list.push(cloneValue(entry.prevCard));
      if (appState.selectedCard?.id === entry.cardId) {
        appState.selectedCard = {
          ...appState.selectedCard,
          draft: cloneValue(entry.prevCard)
        };
      }
    } else {
      const prunedList = list.filter((c) => c.id !== entry.cardId);
      appState.cards[entry.typeKey] = prunedList;
      if (appState.selectedCard?.id === entry.cardId) appState.selectedCard = null;
      appState.graphRuntime?.positions?.clear?.();
      persistRealDraftIfNeeded();
      showToast(`已撤销：${entry.label || '新建卡片'}`);
      renderWorkspace();
      return true;
    }
    appState.cards[entry.typeKey] = list;
  } else {
    appState.cards = cloneCardsMap(entry.cards);
    appState.dictionary = cloneValue(entry.dictionary);
    if (entry.outline) appState.outline = cloneValue(entry.outline);
    appState.activeView = entry.activeView || appState.activeView;
    appState.activeDeck = entry.activeDeck || appState.activeDeck;
    appState.selectedCard = entry.selectedCard ? cloneValue(entry.selectedCard) : null;
  }

  appState.graphRuntime?.positions?.clear?.();
  persistRealDraftIfNeeded();
  showToast(`已撤销：${entry.label || '上一步操作'}`);
  renderWorkspace();
  return true;
}

function performUndo(targetId = null) {
  if (targetId) {
    const idx = appState.undoStack.findIndex(
      (item) =>
        item.id === targetId &&
        item.demoMode === appState.demoMode &&
        (appState.demoMode || item.projectId === appState.activeProjectId)
    );
    if (idx === -1) {
      showToast('该步撤销已失效或已完成');
      return false;
    }
    const [entry] = appState.undoStack.splice(idx, 1);
    return applyUndoEntry(entry);
  }

  while (appState.undoStack.length > 0) {
    const entry = appState.undoStack.pop();
    if (entry.demoMode !== appState.demoMode) continue;
    if (!appState.demoMode && entry.projectId !== appState.activeProjectId) continue;
    return applyUndoEntry(entry);
  }
  showToast('当前没有可撤销的操作');
  return false;
}

function openQuickCaptureDialog() {
  setMobileMenuOpen(false);
  openQuickCaptureModal({
    projectTitle: getActiveProjectTitle(),
    activeView: appState.activeView,
    activeDeck: appState.activeDeck,
    cards: appState.cards,
    dictionary: appState.dictionary,
    isOffline: pwaController.getState().online === false,
    onClosed: () => syncQuickCaptureFabVisibility(),
    onSaveCard: (typeKey, newCard, { keepOpen = false } = {}) => {
      if (!Array.isArray(appState.cards[typeKey])) {
        appState.cards[typeKey] = [];
      }
      newCard.updatedAt = newCard.updatedAt || new Date().toISOString();
      pushUndoEntry({
        id: nextUndoId(),
        kind: 'save-card',
        label: `速记卡片「${newCard.title}」`,
        projectId: appState.activeProjectId,
        demoMode: appState.demoMode,
        typeKey,
        cardId: newCard.id,
        prevCard: null,
        prevIndex: -1
      });
      appState.cards[typeKey].push(newCard);
      appState.graphRuntime?.positions?.clear?.();
      recordRecentCard(typeKey, newCard.id);
      const saveRes = persistRealDraftIfNeeded();

      const typeName = getCardType(typeKey)?.name || '卡片';
      if (keepOpen) {
        showToast(`已速记「${newCard.title}」至${typeName}`);
        renderWorkspace();
        return;
      }

      renderWorkspace();
      showToast(`已速记「${newCard.title}」至${typeName}`, {
        actionLabel: '打开完善',
        durationMs: 7000,
        onAction: () => {
          const found = (appState.cards[typeKey] || []).find((c) => c.id === newCard.id);
          if (!found) return;
          appState.activeDeck = typeKey;
          appState.selectedCard = {
            typeKey,
            id: found.id,
            isNew: false,
            editing: true,
            draft: found
          };
          renderWorkspace();
          document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
          window.scrollTo({ top: 0 });
        }
      });
    }
  });
  syncQuickCaptureFabVisibility();
}

function handleLaunchShortcuts() {
  try {
    const url = new URL(window.location.href);
    const openQuick = url.searchParams.get('quick') === '1';
    const openSearch = url.searchParams.get('search') === '1';
    if (!openQuick && !openSearch) return;
    url.searchParams.delete('quick');
    url.searchParams.delete('search');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    if (openQuick) {
      window.setTimeout(() => openQuickCaptureDialog(), 40);
    } else if (openSearch) {
      window.setTimeout(() => openSearchModalDialog(), 40);
    }
  } catch {
    // ignore URL errors
  }
}

function openSearchModalDialog() {
  setMobileMenuOpen(false);
  openGlobalSearchModal({
    cards: appState.cards,
    showPrivate: appState.showPrivate,
    onSelectCard: (typeKey, id) => {
      const list = appState.cards[typeKey] || [];
      const found = list.find((c) => c.id === id);
      if (!found) return;
      recordRecentCard(typeKey, found.id);
      appState.activeDeck = typeKey;
      appState.selectedCard = {
        typeKey,
        id: found.id,
        isNew: false,
        editing: false,
        draft: found
      };
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    }
  });
}

function reloadFromOtherTabStorage() {
  appState.pendingMultiTabConflict = false;
  document.getElementById('multi-tab-banner')?.classList.add('hidden');
  appState.projects = initProjectRegistry(appState.baseSnapshot);
  appState.activeProjectId = getActiveProjectId(appState.projects, null);
  const activeProj = getActiveProject();
  const fallback = activeProj?.source === 'primary' ? appState.baseSnapshot : null;
  const loaded = loadProjectData(activeProj, fallback);
  appState.cards = loaded.cards;
  appState.dictionary = loaded.dictionary;
  appState.outline = loaded.outline || createEmptyOutline();
  appState.plotUi = createDefaultPlotUi();
  appState.selectedCard = null;
  appState.graphRuntime = null;
  appState.beatTraceClueId = null;
  appState.mobileFilterDrawerOpen = false;
  appState.recentCards = loadRecentCards(appState.activeProjectId);
  syncBrowserUrl();
  applyActiveAppearance();
  renderWorkspace();
  showToast('已载入其他标签页的最新改动');
}

function bindGlobalEvents() {
  document.querySelectorAll('.sidebar [data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetView = btn.dataset.view;
      appState.selectedCard = null;
      appState.activeView = targetView;
      syncSectionForView(targetView);
      setMobileMenuOpen(false);
      renderWorkspace();
    });
  });

  document.getElementById('btn-global-search')?.addEventListener('click', () => {
    openSearchModalDialog();
  });

  document.getElementById('btn-multitab-reload')?.addEventListener('click', () => {
    reloadFromOtherTabStorage();
  });

  document.getElementById('btn-multitab-dismiss')?.addEventListener('click', () => {
    appState.pendingMultiTabConflict = false;
    document.getElementById('multi-tab-banner')?.classList.add('hidden');
  });

  window.addEventListener('storage', (e) => {
    if (!e.key || appState.demoMode) return;
    if (
      e.key === 'ha_workshop_projects_v1' ||
      e.key === 'ha_workshop_active_project_v1' ||
      e.key.startsWith('ha_workshop_proj_cards_') ||
      e.key.startsWith('ha_workshop_proj_dict_')
    ) {
      appState.pendingMultiTabConflict = true;
      document.getElementById('multi-tab-banner')?.classList.remove('hidden');
    }
  });

  document.querySelectorAll('.sidebar-section-toggle[data-sidebar-section]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.sidebarSection;
      if (!(key in appState.sidebarSections)) return;

      const isCurrentSection =
        key === 'decks'
          ? Boolean(appState.selectedCard) || appState.activeView === 'gallery'
          : key === 'plot'
            ? !appState.selectedCard && appState.activeView === 'plot'
            : !appState.selectedCard && ['beats', 'matrix', 'graph', 'radar'].includes(appState.activeView);

      if (isCurrentSection) {
        const nextOpen = !appState.sidebarSections[key];
        setExclusiveSidebarSection(nextOpen ? key : null);
        renderSidebar();
        return;
      }

      if (appState.selectedCard?.editing) {
        setExclusiveSidebarSection(key);
        renderSidebar();
        return;
      }

      appState.selectedCard = null;
      if (key === 'decks') {
        appState.activeView = 'gallery';
        appState.activeDeck = appState.activeDeck || 'char';
        setExclusiveSidebarSection('decks');
      } else if (key === 'plot') {
        appState.activeView = 'plot';
        setExclusiveSidebarSection('plot');
      } else if (key === 'views') {
        const targetView = appState.lastStructureView || 'beats';
        appState.activeView = targetView;
        setExclusiveSidebarSection('views');
      }
      setMobileMenuOpen(false);
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    });
  });

  document.getElementById('btn-mobile-menu')?.addEventListener('click', () => setMobileMenuOpen(true));
  document.getElementById('btn-mobile-close')?.addEventListener('click', () => {
    setMobileMenuOpen(false);
  });
  document.getElementById('sidebar-backdrop')?.addEventListener('click', () => {
    setMobileMenuOpen(false);
  });

  document.getElementById('btn-mobile-search')?.addEventListener('click', () => {
    openSearchModalDialog();
  });

  document.getElementById('btn-quick-capture-fab')?.addEventListener('click', () => {
    openQuickCaptureDialog();
  });

  document.getElementById('btn-mobile-new')?.addEventListener('click', () => {
    const typeByView = {
      overview: 'char',
      projects: 'char',
      beats: 'beat',
      matrix: 'fac',
      radar: 'clue',
      gallery: appState.activeDeck,
      graph: appState.activeDeck
    };
    const targetType = typeByView[appState.activeView] || 'char';
    const blank = buildNewBlankCard(targetType);
    appState.activeDeck = targetType;
    appState.selectedCard = { typeKey: targetType, id: blank.id, isNew: true, editing: true, draft: blank };
    setMobileMenuOpen(false);
    renderWorkspace();
  });

  document.getElementById('btn-toggle-demo').addEventListener('click', () => {
    toggleDemoMode();
    setMobileMenuOpen(false);
  });

  document.getElementById('btn-settings').addEventListener('click', () => {
    setMobileMenuOpen(false);
    openSettingsHub(appState.lastSettingsTab);
  });

  document.getElementById('btn-sync').addEventListener('click', () => {
    setMobileMenuOpen(false);
    openSyncDialog();
  });

  document.getElementById('mode-label')?.addEventListener('click', () => {
    if (!appState.cloudWorkspace || appState.demoMode) return;
    setMobileMenuOpen(false);
    openSyncDialog();
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    outlineSaver.flush();
    if (
      !appState.demoMode &&
      appState.cloudWorkspace &&
      !appState.storageBlocked &&
      appState.cloudSyncStatus !== 'conflict' &&
      (cloudSaveTimer || loadCloudSyncMeta().dirty)
    ) {
      await flushCloudWorkspaceSave({ keepalive: true });
    }
    await apiFetch('./api/auth/logout', { method: 'POST' });
    if (appState.cloudWorkspace || appState.liveNotionMode) {
      clearAllWorkshopLocalStorage();
    }
    window.location.reload();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      outlineSaver.flush();
      if (
        appState.autoSync.enabled &&
        !appState.storageBlocked &&
        (cloudSaveTimer || loadCloudSyncMeta().dirty) &&
        !appState.demoMode &&
        appState.cloudWorkspace
      ) {
        flushCloudWorkspaceSave({ keepalive: true });
      }
    }
  });

  window.addEventListener('pagehide', () => {
    outlineSaver.flush();
    if (
      appState.autoSync.enabled &&
      !appState.storageBlocked &&
      (cloudSaveTimer || loadCloudSyncMeta().dirty) &&
      !appState.demoMode &&
      appState.cloudWorkspace
    ) {
      flushCloudWorkspaceSave({ keepalive: true });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setMobileMenuOpen(false);
      const authVisible = !document.getElementById('auth-screen')?.classList.contains('hidden');
      const modalOpen = !document.getElementById('modal-backdrop')?.classList.contains('hidden');
      const searchOpen = Boolean(document.getElementById('gsearch-backdrop'));
      if (!authVisible && !modalOpen && !searchOpen && appState.plotUi?.focusMode) {
        appState.plotUi.focusMode = false;
        renderWorkspace();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openSearchModalDialog();
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'n') {
      const authVisible = !document.getElementById('auth-screen')?.classList.contains('hidden');
      const modalOpen = !document.getElementById('modal-backdrop')?.classList.contains('hidden');
      const searchOpen = Boolean(document.getElementById('gsearch-backdrop'));
      if (!authVisible && !modalOpen && !searchOpen) {
        e.preventDefault();
        openQuickCaptureDialog();
        return;
      }
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      const active = document.activeElement;
      const inEditable =
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable);
      const modalOpen = !document.getElementById('modal-backdrop')?.classList.contains('hidden');
      const searchOpen = Boolean(document.getElementById('gsearch-backdrop'));
      if (!inEditable && !modalOpen && !searchOpen && appState.undoStack.length > 0) {
        e.preventDefault();
        performUndo();
      }
    }
  });

  if (typeof MutationObserver === 'function') {
    const fabSyncObserver = new MutationObserver(() => syncQuickCaptureFabVisibility());
    const authEl = document.getElementById('auth-screen');
    const modalEl = document.getElementById('modal-backdrop');
    if (authEl) fabSyncObserver.observe(authEl, { attributes: true, attributeFilter: ['class'] });
    if (modalEl) fabSyncObserver.observe(modalEl, { attributes: true, attributeFilter: ['class'] });
    fabSyncObserver.observe(document.body, { childList: true });
  }

  window.addEventListener('offline', () => {
    showToast('当前处于离线状态：界面仍可浏览与速记，改动已暂存本机');
  });

  window.addEventListener('online', async () => {
    if (appState.offlineBoot) {
      const me = await apiFetch('./api/auth/me', { method: 'GET' });
      if (me.ok && me.data) {
        if (me.data.authRequired && !me.data.authenticated) {
          showToast('网络已恢复，当前会话已过期，请刷新页面重新解锁', {
            actionLabel: '刷新解锁',
            durationMs: 9000,
            onAction: () => window.location.reload()
          });
          return;
        }
        appState.offlineBoot = false;
        applyServerCapabilities(me.data);
        appState.autoSync = loadAutoSyncPrefs(undefined, appState.workspaceStorage);
        renderSidebar();
      } else {
        return;
      }
    }

    if (
      !appState.demoMode &&
      appState.cloudWorkspace &&
      appState.cloudSyncStatus !== 'conflict' &&
      (cloudSaveTimer || loadCloudSyncMeta().dirty)
    ) {
      flushCloudWorkspaceSave({ manualToast: true });
    }
  });
}

async function bootstrap() {
  Object.assign(appState.sidebarSections, loadSidebarSectionsPrefs());
  syncSidebarSectionsUI();
  appState.autoSync = loadAutoSyncPrefs();

  try {
    const savedProjId = localStorage.getItem('ha_workshop_active_project_v1');
    const preRes = resolveEffectiveAppearance(savedProjId || null);
    appState.appearance = applyAppearanceToDocument(preRes.effective);
  } catch {
    applyAppearanceToDocument(DEFAULT_APPEARANCE);
  }

  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => ensureBaseFontsStylesheet(), { timeout: 1500 });
  } else {
    window.setTimeout(() => ensureBaseFontsStylesheet(), 150);
  }

  bindGlobalEvents();
  registerWorkshopServiceWorker({
    controller: pwaController,
    onUpdateReady: () => {
      showToast('发现新版本离线应用外壳，重新打开即可生效', {
        actionLabel: '立即刷新',
        durationMs: 10000,
        onAction: () => {
          pwaController.clearShellCache().finally(() => window.location.reload());
        }
      });
    }
  });

  const authCheck = await apiFetch('./api/auth/me', { method: 'GET' });
  const authScreen = document.getElementById('auth-screen');
  const authForm = document.getElementById('auth-form');
  const authMsg = document.getElementById('auth-message');
  const authErr = document.getElementById('auth-error');
  const authOfflineActions = document.getElementById('auth-offline-actions');
  const authRetryBtn = document.getElementById('auth-retry-btn');

  authOfflineActions?.classList.add('hidden');
  authForm?.classList.remove('hidden');

  if (authRetryBtn && !authRetryBtn.dataset.boundRetry) {
    authRetryBtn.dataset.boundRetry = '1';
    authRetryBtn.addEventListener('click', () => {
      window.location.reload();
    });
  }

  if (authCheck.networkError) {
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === '1' || hasMeaningfulLocalWorkspace()) {
      appState.offlineBoot = true;
      await initWorkspace({ offline: true });
      showToast('当前处于离线状态，已载入本机缓存（联网后将自动恢复同步）');
      return;
    }
    authScreen?.classList.remove('hidden');
    authForm?.classList.add('hidden');
    authOfflineActions?.classList.remove('hidden');
    if (authMsg) {
      authMsg.textContent = '当前无法连接服务器，且本机尚无离线缓存。请检查网络后点击重试。';
    }
    return;
  }

  applyServerCapabilities(authCheck.data);
  appState.autoSync = loadAutoSyncPrefs(undefined, appState.workspaceStorage);

  if (authCheck.data?.misconfigured) {
    authScreen.classList.remove('hidden');
    authForm.classList.add('hidden');
    authMsg.textContent = authCheck.data.reason || '服务端安全配置不完整，已拒绝访问。';
    return;
  }

  if (authCheck.data?.authRequired && !authCheck.data?.authenticated) {
    authScreen.classList.remove('hidden');
    authMsg.textContent = '已启用私人访问保护，请输入访问口令（登录后可在左下角「设置 → 账户与集成」中随时修改）。';
    authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      authErr.classList.add('hidden');
      const password = document.getElementById('auth-password').value;
      const loginRes = await apiFetch('./api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ password })
      });
      if (!loginRes.ok) {
        authErr.textContent = loginRes.data?.error || '登录失败';
        authErr.classList.remove('hidden');
        return;
      }
      authScreen.classList.add('hidden');
      const refreshedMe = await apiFetch('./api/auth/me', { method: 'GET' });
      if (refreshedMe.ok && refreshedMe.data) {
        applyServerCapabilities(refreshedMe.data);
        appState.autoSync = loadAutoSyncPrefs(undefined, appState.workspaceStorage);
      }
      await initWorkspace();
    });
    return;
  }

  await initWorkspace();
}

async function initWorkspace({ offline = false } = {}) {
  let startupFlushMode = null;
  let startupConflictToast = false;

  if (offline) {
    appState.baseSnapshot = appState.baseSnapshot || createEmptySnapshot();
    const localMeta = loadCloudSyncMeta();
    if (Number(localMeta.revision || 0) > 0) {
      appState.cloudRevision = Number(localMeta.revision) || 0;
      appState.cloudUpdatedAt = localMeta.updatedAt || null;
      if (localMeta.dirty) {
        appState.cloudSyncStatus = 'pending';
      }
    }
  } else {
    await loadRealSnapshot(false, { silentOnNetworkError: true });

    if (appState.cloudWorkspace) {
      const cloudRes = await apiFetch('./api/workspace', { method: 'GET' });
      const localMeta = loadCloudSyncMeta();

      if (cloudRes.ok && cloudRes.data?.exists && cloudRes.data?.workspace) {
        const ws = cloudRes.data.workspace;
        const cloudRev = Number(ws.revision) || 0;

        if (!localMeta.dirty) {
          hydrateFullWorkspace(ws);
          appState.cloudRevision = cloudRev;
          appState.cloudUpdatedAt = ws.updatedAt || null;
          appState.cloudSyncStatus = 'synced';
          appState.cloudSyncError = '';
          appState.cloudConflictWorkspace = null;
          recordSyncedProjectMapFromPayload(ws);
        } else if (cloudRev === localMeta.revision) {
          appState.cloudRevision = cloudRev;
          appState.cloudUpdatedAt = ws.updatedAt || localMeta.updatedAt || null;
          recordSyncedProjectMapFromPayload(ws);
          startupFlushMode = 'catchup';
        } else {
          appState.cloudRevision = localMeta.revision;
          appState.cloudUpdatedAt = ws.updatedAt || localMeta.updatedAt || null;
          appState.cloudSyncStatus = 'conflict';
          appState.cloudConflictWorkspace = ws;
          appState.cloudSyncError = `本机保留了基于修订 #${localMeta.revision} 的离线修改，云端目前已更新至 #${cloudRev}。`;
          recordSyncedProjectMapFromPayload(ws);
          startupConflictToast = true;
        }
      } else if (cloudRes.ok) {
        appState.projects = initProjectRegistry(appState.baseSnapshot);
        if (hasMeaningfulLocalWorkspace()) {
          appState.cloudRevision = 0;
          startupFlushMode = 'migrate';
        } else {
          appState.cloudRevision = 0;
          appState.cloudSyncStatus = 'synced';
        }
      } else if (cloudRes.data?.corrupted || cloudRes.data?.code === 'WORKSPACE_CORRUPTED' || cloudRes.data?.code === 'WORKSPACE_DECRYPT_FAILED') {
        appState.storageBlocked = true;
        appState.storageBlockedMessage =
          cloudRes.data?.error || '服务端工作区读取或解密失败，已暂停自动同步以保护原数据';
        appState.cloudSyncStatus = 'error';
        appState.cloudSyncError = appState.storageBlockedMessage;
      } else {
        appState.cloudSyncStatus = 'error';
        appState.cloudSyncError = cloudRes.data?.error || '读取云端工作区失败，暂时使用本机缓存';
      }
    }
  }

  appState.projects = initProjectRegistry(appState.baseSnapshot);

  const params = new URLSearchParams(window.location.search);
  const preferredId = params.get('project');
  appState.activeProjectId = getActiveProjectId(appState.projects, preferredId);

  if (params.get('demo') === '1') {
    toggleDemoMode(true);
    handleLaunchShortcuts();
    return;
  }

  applyActiveAppearance();

  const activeProj = getActiveProject();
  const fallback = activeProj?.source === 'primary' ? appState.baseSnapshot : null;
  const loaded = loadProjectData(activeProj, fallback);
  appState.cards = loaded.cards;
  appState.dictionary = loaded.dictionary;
  appState.outline = loaded.outline || createEmptyOutline();
  appState.plotUi = createDefaultPlotUi();
  appState.recentCards = loadRecentCards(appState.activeProjectId);

  if (params.get('view') === 'projects') {
    appState.activeView = 'projects';
  }
  renderWorkspace();
  handleLaunchShortcuts();

  if (!offline) {
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => checkForUpdatesInBackground(), { timeout: 2500 });
    } else {
      window.setTimeout(() => checkForUpdatesInBackground(), 1200);
    }
  }

  if (startupConflictToast) {
    showToast('检测到云端与本机存在未同步冲突，请点击左下角状态栏处理', true);
  } else if (startupFlushMode) {
    const ok = await flushCloudWorkspaceSave();
    if (ok && startupFlushMode === 'migrate') {
      showToast('已将本地数据同步至云端');
    }
  }
}

bootstrap();
