import {
  CARD_TYPES,
  createEmptySnapshot,
  getCardType
} from './core/schema.js';
import {
  buildSyncPatch,
  cloneCardsMap,
  cloneValue,
  computeDiff,
  generateLocalCardId,
  reorderBeats
} from './core/store.js';
import {
  DEFAULT_PROJECT_ID,
  buildProjectExportBundle,
  clearAllWorkshopLocalStorage,
  clearProjectOverlay,
  createProject,
  deleteProject,
  deriveSealChar,
  exportFullWorkspace,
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
  saveCloudSyncMeta,
  saveProjectData,
  setActiveProjectId,
  updateProjectMeta
} from './core/projects.js';
import {
  DEFAULT_APPEARANCE,
  applyAppearanceToDocument,
  clearProjectAppearance,
  getThemePreset,
  resolveEffectiveAppearance,
  saveGlobalAppearance,
  saveProjectAppearance
} from './core/appearance.js';
import { createDemoSnapshot } from './demo-data.js';
import { escapeHtml } from './utils/dom.js';
import { renderGalleryView } from './views/gallery.js';
import { renderOverviewView } from './views/overview.js';
import { renderProjectsHubView } from './views/projects-hub.js';
import { renderBeatBoardView } from './views/beat-board.js';
import { renderFactionMatrixView } from './views/faction-matrix.js';
import { renderRelationGraphView } from './views/relation-graph.js';
import { renderRadarView } from './views/radar.js';
import { renderCardDetailView } from './views/card-detail.js';
import { openAppearanceModal } from './components/appearance-modal.js';
import { openAccountModal } from './components/account-modal.js';
import { openDictionaryModal, openProjectModal, openSyncModal } from './components/sync-modal.js';

const SIDEBAR_DECK_ORDER = ['char', 'camp', 'fac', 'loc', 'rule', 'beat', 'clue'];

function apiUrl(relPath) {
  return new URL(relPath, window.location.href).toString();
}

async function apiFetch(relPath, options = {}) {
  const res = await fetch(apiUrl(relPath), {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function showToast(message, isError = false) {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

const appState = {
  liveNotionMode: false,
  authRequired: false,
  canPersist: false,
  cloudWorkspace: false,
  workspaceStorage: 'none',
  cloudSyncStatus: 'idle',
  cloudRevision: 0,
  cloudUpdatedAt: null,
  cloudSyncError: '',
  cloudConflictWorkspace: null,
  cloudLastSyncedProjectMap: {},
  passwordSource: 'none',
  notionSource: 'none',
  demoMode: false,
  activeView: 'overview',
  activeDeck: 'char',
  selectedCard: null,
  beatTrackMode: 'narrative',
  showPrivate: true,
  appearance: { ...DEFAULT_APPEARANCE },
  projects: [],
  activeProjectId: DEFAULT_PROJECT_ID,
  switcherOpen: false,
  baseSnapshot: createEmptySnapshot(),
  cards: createEmptySnapshot().cards,
  dictionary: createEmptySnapshot().dictionary,
  demoBaseSnapshot: null,
  filters: {
    query: '',
    maturity: '',
    realm: '',
    campId: ''
  },
  graphRuntime: null
};

let cloudSaveTimer = null;
let cloudSaveInFlight = false;
let cloudSaveQueued = false;

function applyServerCapabilities(data) {
  if (!data || typeof data !== 'object') return;
  appState.authRequired = Boolean(data.authRequired);
  appState.canPersist = Boolean(data.canPersist);
  appState.cloudWorkspace = Boolean(data.cloudWorkspace);
  appState.workspaceStorage = data.workspaceStorage || 'none';
  appState.passwordSource = data.passwordSource || appState.passwordSource;
  appState.notionSource = data.notionSource || appState.notionSource;
  appState.liveNotionMode = data.mode === 'notion-live';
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
  appState.cloudSyncStatus = 'syncing';
  appState.cloudSyncError = '';
  renderSidebar();

  try {
    const workspace = exportFullWorkspace(undefined, {
      activeProjectId: appState.activeProjectId,
      baseSnapshot: appState.baseSnapshot,
      liveNotionMode: appState.liveNotionMode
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
      appState.cloudSyncStatus = 'synced';
      appState.cloudSyncError = '';
      appState.cloudConflictWorkspace = null;
      recordSyncedProjectMapFromPayload(res.data.workspace || workspace);
      saveCloudSyncMeta({ revision: rev, updatedAt: updAt, dirty: false });
      renderSidebar();
      if (manualToast) {
        showToast(force ? `已以本机版本覆盖云端（修订 #${rev}）` : `已同步至云端（修订 #${rev}）`);
      }
      return true;
    }

    if (res.status === 409) {
      appState.cloudSyncStatus = 'conflict';
      appState.cloudConflictWorkspace = res.data?.workspace || null;
      appState.cloudSyncError = res.data?.error || '云端在其它设备已有更新版本，请选择以哪一端为准';
      markLocalWorkspaceDirty(true);
      renderSidebar();
      showToast('云端存在更新版本，请点击左下角「同步」处理冲突', true);
      return false;
    }

    appState.cloudSyncStatus = 'error';
    appState.cloudSyncError = res.data?.error || '云端保存失败，改动已暂存本地';
    markLocalWorkspaceDirty(true);
    renderSidebar();
    if (manualToast) showToast(appState.cloudSyncError, true);
    return false;
  } catch (err) {
    appState.cloudSyncStatus = 'error';
    appState.cloudSyncError = err?.message || '网络异常，改动已暂存本地';
    markLocalWorkspaceDirty(true);
    renderSidebar();
    if (manualToast) showToast(appState.cloudSyncError, true);
    return false;
  } finally {
    cloudSaveInFlight = false;
    if (cloudSaveQueued) {
      cloudSaveQueued = false;
      if (appState.cloudSyncStatus !== 'conflict' && !keepalive) {
        setTimeout(() => flushCloudWorkspaceSave(), 0);
      }
    }
  }
}

function scheduleCloudWorkspaceSave({ immediate = false } = {}) {
  if (appState.demoMode || !appState.cloudWorkspace) return;
  markLocalWorkspaceDirty(true);
  if (appState.cloudSyncStatus === 'conflict') {
    renderSidebar();
    return;
  }
  appState.cloudSyncStatus = 'syncing';
  appState.cloudSyncError = '';
  renderSidebar();

  if (cloudSaveTimer) clearTimeout(cloudSaveTimer);
  cloudSaveTimer = setTimeout(
    () => {
      cloudSaveTimer = null;
      flushCloudWorkspaceSave();
    },
    immediate ? 0 : 1200
  );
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
  appState.selectedCard = null;
  appState.graphRuntime = null;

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
  return proj?.title || appState.baseSnapshot.projectName?.replace(/卡片工坊$/, '').trim() || '《未命名新作》';
}

function getActiveProjectSeal() {
  if (appState.demoMode) return '潮';
  const proj = getActiveProject();
  return deriveSealChar(getActiveProjectTitle(), proj?.seal || '');
}

function persistRealDraftIfNeeded() {
  if (appState.demoMode) return;
  saveProjectData(appState.activeProjectId, appState.cards, appState.dictionary);
  const refreshed = loadProjects();
  if (refreshed.length > 0) {
    appState.projects = refreshed;
  }
  scheduleCloudWorkspaceSave();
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

  const labelEl = document.getElementById('appearance-summary-label');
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

function setMobileMenuOpen(open) {
  const sidebar = document.getElementById('app-sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const menuBtn = document.getElementById('btn-mobile-menu');
  if (!sidebar || !backdrop || !menuBtn) return;
  sidebar.classList.toggle('is-open', open);
  backdrop.classList.toggle('hidden', !open);
  menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function positionProjectPopover() {
  const btn = document.getElementById('btn-project-switcher');
  const popover = document.getElementById('project-switcher-popover');
  if (!btn || !popover || popover.classList.contains('hidden')) return;
  const rect = btn.getBoundingClientRect();
  const popWidth = Math.min(256, window.innerWidth - 24);
  const left = Math.max(12, Math.min(rect.left, window.innerWidth - popWidth - 12));
  popover.style.top = `${Math.round(rect.bottom + 6)}px`;
  popover.style.left = `${Math.round(left)}px`;
  popover.style.width = `${popWidth}px`;
}

function setProjectSwitcherOpen(open) {
  const btn = document.getElementById('btn-project-switcher');
  const popover = document.getElementById('project-switcher-popover');
  appState.switcherOpen = Boolean(open);
  if (!btn || !popover) return;
  popover.classList.toggle('hidden', !appState.switcherOpen);
  btn.setAttribute('aria-expanded', appState.switcherOpen ? 'true' : 'false');
  if (appState.switcherOpen) {
    positionProjectPopover();
  }
}

function switchProject(projectId, targetView = 'overview') {
  const target = (appState.projects || []).find((p) => p.id === projectId);
  if (!target) {
    showToast('未找到对应项目', true);
    return;
  }
  setProjectSwitcherOpen(false);
  setMobileMenuOpen(false);
  appState.demoMode = false;
  appState.activeProjectId = target.id;
  setActiveProjectId(target.id);
  appState.selectedCard = null;
  appState.graphRuntime = null;
  appState.filters = { query: '', maturity: '', realm: '', campId: '' };
  appState.activeView = targetView || 'overview';

  const fallback = target.source === 'primary' ? appState.baseSnapshot : null;
  const loaded = loadProjectData(target, fallback);
  appState.cards = loaded.cards;
  appState.dictionary = loaded.dictionary;

  syncBrowserUrl();
  applyActiveAppearance();
  showToast(`已切换至 ${target.title}`);
  renderWorkspace();
  scheduleCloudWorkspaceSave();
}

function openCreateProjectFlow() {
  setProjectSwitcherOpen(false);
  setMobileMenuOpen(false);
  openProjectModal({
    mode: 'create',
    onSubmit: ({ title, seal, subtitle }) => {
      try {
        const created = createProject({ title, seal, subtitle });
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
  openProjectModal({
    mode: 'edit',
    project: proj,
    onSubmit: ({ title, seal, subtitle }) => {
      try {
        updateProjectMeta(projectId, { title, seal, subtitle });
        appState.projects = loadProjects();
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
    const nextProjects = deleteProject(projectId);
    appState.projects = nextProjects;
    if (appState.activeProjectId === projectId) {
      const nextActive = nextProjects[0]?.id || DEFAULT_PROJECT_ID;
      switchProject(nextActive, 'projects');
    } else {
      renderWorkspace();
    }
    scheduleCloudWorkspaceSave();
    showToast('已删除项目');
  } catch (err) {
    showToast(err.message || '无法删除项目', true);
  }
}

function exportProjectBackup(projectId) {
  const proj = (appState.projects || []).find((p) => p.id === projectId);
  if (!proj) return;
  let cards;
  let dictionary;
  if (!appState.demoMode && appState.activeProjectId === proj.id) {
    cards = appState.cards;
    dictionary = appState.dictionary;
  } else {
    const fallback = proj.source === 'primary' ? appState.baseSnapshot : null;
    const loaded = loadProjectData(proj, fallback);
    cards = loaded.cards;
    dictionary = loaded.dictionary;
  }
  const bundle = buildProjectExportBundle(proj, cards, dictionary);
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = proj.title.replace(/[\\/:*?"<>|]/g, '').trim() || 'project';
  a.href = url;
  a.download = `${safeName}-cards-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`已导出「${proj.title}」整本备份`);
}

async function importProjectFromFile(file) {
  try {
    const raw = await file.text();
    const res = importProjectFromBundle(raw);
    appState.projects = loadProjects();
    switchProject(res.project.id, 'overview');
    scheduleCloudWorkspaceSave();
    showToast(`已导入「${res.project.title}」（共 ${res.totalCards} 张卡片）`);
  } catch (err) {
    showToast(err.message || '导入失败，请检查 JSON 文件格式', true);
  }
}

function renderProjectSwitcherPopover() {
  const popover = document.getElementById('project-switcher-popover');
  if (!popover) return;
  const projects = appState.projects || [];

  const listHtml = projects
    .map((proj) => {
      const isCurrent = !appState.demoMode && appState.activeProjectId === proj.id;
      const seal = deriveSealChar(proj.title, proj.seal);
      const fallback = proj.source === 'primary' ? appState.baseSnapshot : null;
      const stats = getProjectStats(proj, fallback);
      return `
        <button
          type="button"
          class="project-popover-item${isCurrent ? ' is-current' : ''}"
          role="menuitem"
          data-pop-project="${escapeHtml(proj.id)}"
        >
          <span class="project-popover-seal${isCurrent ? ' is-current' : ''}" aria-hidden="true">${escapeHtml(seal)}</span>
          <span class="project-popover-text">
            <strong>${escapeHtml(proj.title)}</strong>
            <span class="tabular-nums">${stats.totalCards} 张卡片</span>
          </span>
          ${isCurrent ? '<span class="project-popover-check">当前</span>' : ''}
        </button>
      `;
    })
    .join('');

  popover.innerHTML = `
    <div class="project-popover-head">切换书目（${projects.length}）</div>
    <div class="project-popover-list">${listHtml}</div>
    <div class="project-popover-divider"></div>
    <button type="button" class="project-popover-action is-accent" role="menuitem" id="pop-create-project">
      + 新建小说项目
    </button>
    <button type="button" class="project-popover-action" role="menuitem" id="pop-open-hub">
      全部项目（书架）
    </button>
    ${
      appState.demoMode
        ? '<button type="button" class="project-popover-action" role="menuitem" id="pop-exit-demo">退出演示沙盒</button>'
        : ''
    }
  `;

  popover.querySelectorAll('[data-pop-project]').forEach((btn) => {
    btn.addEventListener('click', () => switchProject(btn.dataset.popProject, 'overview'));
  });

  document.getElementById('pop-create-project')?.addEventListener('click', () => {
    openCreateProjectFlow();
  });

  document.getElementById('pop-open-hub')?.addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
    appState.selectedCard = null;
    appState.activeView = 'projects';
    renderWorkspace();
  });

  document.getElementById('pop-exit-demo')?.addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    toggleDemoMode(false);
  });
}

function renderSidebar() {
  const titleEl = document.getElementById('project-title');
  const sealEl = document.getElementById('brand-seal');
  const mobileTitleEl = document.getElementById('mobile-title');
  const subtitleEl = document.getElementById('brand-subtitle');
  const modeLabelEl = document.getElementById('mode-label');
  const demoBtn = document.getElementById('btn-toggle-demo');
  const demoLabel = document.getElementById('demo-action-label');
  const diffBadge = document.getElementById('diff-badge');
  const logoutBtn = document.getElementById('btn-logout');

  const activeProj = getActiveProject();
  const isLocalProj = Boolean(activeProj && activeProj.source === 'local');
  const displayTitle = getActiveProjectTitle();
  const sealChar = getActiveProjectSeal();
  titleEl.textContent = displayTitle;
  sealEl.textContent = sealChar;
  mobileTitleEl.textContent = `${displayTitle} · 卡片工坊`;
  subtitleEl.textContent = appState.demoMode
    ? '示例沙盒'
    : isLocalProj
      ? appState.cloudWorkspace
        ? '独立云端书目'
        : '独立本地书目'
      : '主项目';

  demoBtn.classList.toggle('hidden', !appState.demoMode);
  modeLabelEl.className = 'mode-caption';
  if (appState.demoMode) {
    demoBtn.classList.add('is-active');
    demoBtn.setAttribute('aria-pressed', 'true');
    demoLabel.textContent = '退出演示沙盒';
    modeLabelEl.title = '';
    modeLabelEl.textContent = '演示沙盒 · 仅内存预览';
  } else {
    demoBtn.classList.remove('is-active');
    demoBtn.setAttribute('aria-pressed', 'false');
    demoLabel.textContent = '演示沙盒';
    if (appState.cloudWorkspace) {
      const prefix = appState.workspaceStorage === 'cloudflare-kv' ? 'Cloudflare 云端' : '本地文件';
      modeLabelEl.classList.add('is-clickable');
      modeLabelEl.title = '点击打开云端同步与差分审阅';
      if (appState.cloudSyncStatus === 'syncing') {
        modeLabelEl.classList.add('is-syncing');
        modeLabelEl.textContent = `${prefix} · 同步中…`;
      } else if (appState.cloudSyncStatus === 'conflict') {
        modeLabelEl.classList.add('is-conflict');
        modeLabelEl.textContent = `${prefix}冲突 · 点同步处理`;
      } else if (appState.cloudSyncStatus === 'error') {
        modeLabelEl.classList.add('is-error');
        modeLabelEl.textContent = `${prefix}待重试 · 已暂存本地`;
      } else {
        modeLabelEl.classList.add('is-synced');
        modeLabelEl.textContent =
          !isLocalProj && appState.liveNotionMode
            ? 'Notion 权威源 · 直连（云端兜底）'
            : isLocalProj
              ? `${prefix}书目 · 已同步`
              : `${prefix}库 · 已同步`;
      }
    } else {
      modeLabelEl.title = '';
      modeLabelEl.textContent = isLocalProj
        ? '独立本地书目 · 浏览器保存'
        : appState.liveNotionMode
          ? 'Notion 权威源 · 直连'
          : '本地库 · 快照模式';
    }
  }

  renderProjectSwitcherPopover();
  applyActiveAppearance();

  logoutBtn.classList.toggle('hidden', !appState.authRequired);

  const accountSummaryEl = document.getElementById('account-summary-label');
  if (accountSummaryEl) {
    accountSummaryEl.textContent = appState.liveNotionMode
      ? 'Notion 已连'
      : appState.authRequired
        ? '已设口令'
        : '本地';
  }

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
      setMobileMenuOpen(false);
      renderWorkspace();
    });
  });

  document.querySelectorAll('.sidebar [data-view]').forEach((btn) => {
    const isCurrent = !appState.selectedCard && appState.activeView === btn.dataset.view;
    if (isCurrent) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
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
  renderSidebar();
  const container = document.getElementById('workspace-inner');

  const actions = {
    setDeck: (deckKey) => {
      appState.selectedCard = null;
      appState.activeView = 'gallery';
      appState.activeDeck = deckKey;
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    },
    setView: (viewKey) => {
      appState.selectedCard = null;
      appState.activeView = viewKey;
      renderWorkspace();
      document.getElementById('workspace-main')?.scrollTo?.({ top: 0 });
      window.scrollTo({ top: 0 });
    },
    openInGraph: (cardId, lens = null) => {
      appState.selectedCard = null;
      appState.activeView = 'graph';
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
    openSettings: () => openSettingsDialog(),
    openSync: () => openSyncDialog(),
    getProjectTitle: () => getActiveProjectTitle(),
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
    saveCard: (typeKey, updatedCard) => {
      const list = appState.cards[typeKey] || [];
      const idx = list.findIndex((c) => c.id === updatedCard.id);
      if (idx === -1) {
        list.push(updatedCard);
        showToast(`已创建卡片：${updatedCard.title}`);
      } else {
        list[idx] = updatedCard;
        showToast(`已保存卡片：${updatedCard.title}`);
      }
      appState.cards[typeKey] = list;
      appState.graphRuntime?.positions?.clear?.();
      persistRealDraftIfNeeded();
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
      const list = appState.cards[typeKey] || [];
      appState.cards[typeKey] = list.filter((c) => c.id !== cardId);
      appState.graphRuntime?.positions?.delete?.(cardId);
      if (appState.graphRuntime?.focusId === cardId) appState.graphRuntime.focusId = null;
      if (appState.graphRuntime?.egoId === cardId) appState.graphRuntime.egoId = null;
      persistRealDraftIfNeeded();
      appState.selectedCard = null;
      showToast('已移除卡片');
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
}

function toggleDemoMode(forceState = null) {
  const next = forceState === null ? !appState.demoMode : Boolean(forceState);
  if (next === appState.demoMode) return;

  appState.demoMode = next;
  appState.selectedCard = null;
  appState.graphRuntime = null;
  appState.filters = { query: '', maturity: '', realm: '', campId: '' };

  if (next) {
    const demo = createDemoSnapshot();
    appState.demoBaseSnapshot = demo;
    appState.cards = cloneCardsMap(demo.cards);
    appState.dictionary = cloneValue(demo.dictionary);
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
    syncBrowserUrl();
    applyActiveAppearance();
    showToast(`已切回项目：${getActiveProjectTitle()}`);
  }
  renderWorkspace();
}

async function loadRealSnapshot(forceRefresh = false) {
  const res = await apiFetch(`./api/snapshot${forceRefresh ? '?refresh=1' : ''}`, { method: 'GET' });
  if (!res.ok) {
    showToast(res.data?.error || '加载快照失败', true);
    return;
  }
  appState.baseSnapshot = res.data;
  appState.liveNotionMode = res.data.mode === 'notion-live';
}

function openSettingsDialog() {
  openDictionaryModal({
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
  });
}

function openAccountDialog(initialTab = 'notion') {
  openAccountModal({
    initialTab,
    authRequired: appState.authRequired,
    canPersist: appState.canPersist,
    passwordSource: appState.passwordSource,
    notionSource: appState.notionSource,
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
    cloudSyncError: appState.cloudSyncError,
    onSaveCloudNow: () => flushCloudWorkspaceSave({ manualToast: true }),
    onPullCloud: () => pullCloudWorkspaceFromServer(),
    onForcePushCloud: () => flushCloudWorkspaceSave({ force: true, manualToast: true }),
    patch,
    onOpenNotionConfig: () => openAccountDialog('notion'),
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
          saveProjectData(activeProj.id, appState.cards, appState.dictionary);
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

function bindGlobalEvents() {
  document.querySelectorAll('.sidebar [data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.selectedCard = null;
      appState.activeView = btn.dataset.view;
      setProjectSwitcherOpen(false);
      setMobileMenuOpen(false);
      renderWorkspace();
    });
  });

  document.getElementById('btn-project-switcher')?.addEventListener('click', (e) => {
    e.stopPropagation();
    setProjectSwitcherOpen(!appState.switcherOpen);
  });

  document.addEventListener('click', (e) => {
    if (!appState.switcherOpen) return;
    const wrap = document.querySelector('.project-switcher-wrap');
    if (wrap && !wrap.contains(e.target)) {
      setProjectSwitcherOpen(false);
    }
  });

  window.addEventListener('resize', () => {
    if (appState.switcherOpen) positionProjectPopover();
  });

  document.getElementById('btn-mobile-menu')?.addEventListener('click', () => setMobileMenuOpen(true));
  document.getElementById('btn-mobile-close')?.addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
  });
  document.getElementById('sidebar-backdrop')?.addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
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
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
    renderWorkspace();
  });

  document.getElementById('btn-toggle-demo').addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    toggleDemoMode();
    setMobileMenuOpen(false);
  });

  document.getElementById('btn-appearance')?.addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
    const activeProj = getActiveProject();
    const res = resolveEffectiveAppearance(appState.demoMode ? null : activeProj?.id);
    openAppearanceModal({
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
    });
  });

  document.getElementById('btn-settings').addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
    openSettingsDialog();
  });

  document.getElementById('btn-account')?.addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
    openAccountDialog('notion');
  });

  document.getElementById('btn-sync').addEventListener('click', () => {
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
    openSyncDialog();
  });

  document.getElementById('mode-label')?.addEventListener('click', () => {
    if (!appState.cloudWorkspace || appState.demoMode) return;
    setProjectSwitcherOpen(false);
    setMobileMenuOpen(false);
    openSyncDialog();
  });

  document.getElementById('btn-logout').addEventListener('click', async () => {
    if (cloudSaveTimer && !appState.demoMode && appState.cloudWorkspace) {
      await flushCloudWorkspaceSave({ keepalive: true });
    }
    await apiFetch('./api/auth/logout', { method: 'POST' });
    if (appState.cloudWorkspace || appState.liveNotionMode) {
      clearAllWorkshopLocalStorage();
    }
    window.location.reload();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && cloudSaveTimer && !appState.demoMode && appState.cloudWorkspace) {
      flushCloudWorkspaceSave({ keepalive: true });
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      setProjectSwitcherOpen(false);
      setMobileMenuOpen(false);
    }
  });
}

async function bootstrap() {
  try {
    const savedProjId = localStorage.getItem('ha_workshop_active_project_v1');
    const preRes = resolveEffectiveAppearance(savedProjId || null);
    appState.appearance = applyAppearanceToDocument(preRes.effective);
  } catch {
    applyAppearanceToDocument(DEFAULT_APPEARANCE);
  }

  bindGlobalEvents();

  const authCheck = await apiFetch('./api/auth/me', { method: 'GET' });
  const authScreen = document.getElementById('auth-screen');
  const authForm = document.getElementById('auth-form');
  const authMsg = document.getElementById('auth-message');
  const authErr = document.getElementById('auth-error');

  applyServerCapabilities(authCheck.data);

  if (authCheck.data?.misconfigured) {
    authScreen.classList.remove('hidden');
    authForm.classList.add('hidden');
    authMsg.textContent = authCheck.data.reason || '服务端安全配置不完整，已拒绝访问。';
    return;
  }

  if (authCheck.data?.authRequired && !authCheck.data?.authenticated) {
    authScreen.classList.remove('hidden');
    authMsg.textContent = '已启用私人访问保护，请输入访问口令（登录后可在左下角「账户与集成」中随时修改）。';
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
      }
      await initWorkspace();
    });
    return;
  }

  await initWorkspace();
}

async function initWorkspace() {
  await loadRealSnapshot(false);

  let startupFlushMode = null;
  let startupConflictToast = false;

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
    } else {
      appState.cloudSyncStatus = 'error';
      appState.cloudSyncError = cloudRes.data?.error || '读取云端工作区失败，暂时使用本机缓存';
    }
  }

  appState.projects = initProjectRegistry(appState.baseSnapshot);

  const params = new URLSearchParams(window.location.search);
  const preferredId = params.get('project');
  appState.activeProjectId = getActiveProjectId(appState.projects, preferredId);

  if (params.get('demo') === '1') {
    toggleDemoMode(true);
    return;
  }

  applyActiveAppearance();

  const activeProj = getActiveProject();
  const fallback = activeProj?.source === 'primary' ? appState.baseSnapshot : null;
  const loaded = loadProjectData(activeProj, fallback);
  appState.cards = loaded.cards;
  appState.dictionary = loaded.dictionary;

  if (params.get('view') === 'projects') {
    appState.activeView = 'projects';
  }
  renderWorkspace();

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
