import { sanitizeExternalUrl } from '../utils/dom.js';
import { escapeHtml } from '../utils/dom.js';
import { closeModal } from './sync-modal.js';

export const UPDATE_CHECK_STORAGE_KEY = 'ha_workshop_update_check_v1';

let cachedUpdateStatus = null;

export function primeUpdateStatusCache(status) {
  if (status && typeof status === 'object' && status.currentVersion) {
    cachedUpdateStatus = { ...status };
  }
}

const CHECK_INTERVALS = [
  { hours: 6, label: '每 6 小时' },
  { hours: 24, label: '每 24 小时' },
  { hours: 168, label: '每周' }
];

const AUTO_APPLY_INTERVALS = [
  { hours: 6, label: '每 6 小时' },
  { hours: 12, label: '每 12 小时' },
  { hours: 24, label: '每 24 小时' },
  { hours: 168, label: '每周' }
];

export function loadCachedUpdateState(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(UPDATE_CHECK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveCachedUpdateState(payload, storage = globalThis.localStorage) {
  if (!payload || typeof payload !== 'object') return;
  try {
    storage?.setItem?.(UPDATE_CHECK_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

function formatClock(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return String(iso);
  }
}

function getEnvBadgeLabel(env) {
  switch (env) {
    case 'docker':
      return 'Docker 容器';
    case 'local-node':
      return '本地 Node 服务';
    case 'cloudflare':
      return 'Cloudflare Workers';
    default:
      return '无状态预览 / 托管';
  }
}

export function mountUpdatePanel({
  bodyEl,
  footEl,
  closeModal: closeFn = closeModal,
  isActive = () => true,
  apiFetch,
  showToast,
  demoMode = false,
  onUpdateBadgeChange,
  onBeforeLocalUpdate = null,
  initialAppVersion = '',
  initialWorkspaceStorage = 'none',
  initialCanPersist = false,
  pwaController = null
}) {
  const localCache = loadCachedUpdateState();
  const initialCheckPrefs = {
    autoCheckEnabled:
      typeof localCache?.autoCheckEnabled === 'boolean' ? localCache.autoCheckEnabled : true,
    checkIntervalHours: Number(localCache?.checkIntervalHours) || 24
  };
  const resolveFallbackEnv = (storage) => {
    if (storage === 'cloudflare-d1' || storage === 'cloudflare-kv') return 'cloudflare';
    if (storage === 'local-file') return 'local-node';
    return 'serverless';
  };
  const hasInitialMeta = Boolean(
    initialAppVersion || (initialWorkspaceStorage && initialWorkspaceStorage !== 'none')
  );
  const fallbackEnv = resolveFallbackEnv(initialWorkspaceStorage);
  const initialStatus = cachedUpdateStatus
    ? { ...cachedUpdateStatus }
    : hasInitialMeta
      ? {
          currentVersion: initialAppVersion || '2.2.2',
          repo: 'LORdDuk/novel-card-workshop',
          environment: fallbackEnv,
          canPersist: Boolean(initialCanPersist),
          prefs: {
            ...initialCheckPrefs,
            autoApplyLocal: false,
            autoApplyIntervalHours: 24
          },
          local: {
            supported: fallbackEnv === 'local-node',
            hasGit: false,
            canSelfUpdate: false
          },
          cloudflare: {
            supported: fallbackEnv === 'cloudflare',
            hasDeployHook: false
          }
        }
      : null;

  const state = {
    loading: !initialStatus,
    checking: false,
    applyingLocal: false,
    applyingCf: false,
    savingConfig: false,
    restarting: false,
    error: '',
    status: initialStatus,
    release: localCache?.release || null,
    localCheckPrefs: initialCheckPrefs,
    hookInput: '',
    hookError: ''
  };

  const renderFooter = () => {
    if (!footEl || (typeof isActive === 'function' && !isActive())) return;
    footEl.innerHTML = `
      <span class="modal-foot-hint">支持本机 / Docker 备份更新与 Cloudflare Deploy Hook 一键触发</span>
      <button type="button" class="btn btn-sm btn-primary" id="btn-update-done">完成</button>
    `;
    document.getElementById('btn-update-done')?.addEventListener('click', closeFn);
  };

  const getEffectivePrefs = () => {
    const serverPrefs = state.status?.prefs;
    return {
      autoCheckEnabled: serverPrefs?.autoCheckEnabled ?? state.localCheckPrefs.autoCheckEnabled,
      checkIntervalHours: serverPrefs?.checkIntervalHours ?? state.localCheckPrefs.checkIntervalHours,
      autoApplyLocal: Boolean(serverPrefs?.autoApplyLocal),
      autoApplyIntervalHours: Number(serverPrefs?.autoApplyIntervalHours) || 24
    };
  };

  const persistUpdatePrefs = async (patch, toastMsg = '') => {
    state.localCheckPrefs = {
      autoCheckEnabled: patch.autoCheckEnabled ?? state.localCheckPrefs.autoCheckEnabled,
      checkIntervalHours: patch.checkIntervalHours ?? state.localCheckPrefs.checkIntervalHours
    };
    saveCachedUpdateState({
      ...loadCachedUpdateState(),
      ...state.localCheckPrefs
    });

    if (!state.status?.canPersist) {
      if (state.status?.prefs) {
        state.status.prefs = { ...state.status.prefs, ...patch };
        primeUpdateStatusCache(state.status);
      }
      render();
      if (toastMsg) showToast?.(toastMsg);
      return;
    }

    state.savingConfig = true;
    render();
    try {
      const res = await apiFetch('./api/update/config', {
        method: 'PUT',
        body: JSON.stringify(patch)
      });
      if (typeof isActive === 'function' && !isActive()) return;
      if (!res.ok) {
        showToast?.(res.data?.error || '保存更新设置失败', true);
      } else {
        state.status = { ...(state.status || {}), ...res.data };
        primeUpdateStatusCache(state.status);
        if (toastMsg) showToast?.(toastMsg);
      }
    } catch {
      showToast?.('保存更新设置时网络异常', true);
    } finally {
      state.savingConfig = false;
      render();
    }
  };

  const loadStatus = async ({ check = false, force = false } = {}) => {
    if (check) {
      state.checking = true;
    } else if (!state.status) {
      state.loading = true;
    }
    state.error = '';
    if (check || !state.status) {
      render();
    }

    try {
      const qs = check ? (force ? '?check=1&force=1' : '?check=1') : '';
      const res = await apiFetch(`./api/update/status${qs}`, { method: 'GET' });
      if (typeof isActive === 'function' && !isActive()) return;

      if (!res.ok) {
        state.error = res.data?.error || '获取版本信息失败';
      } else {
        state.status = res.data;
        primeUpdateStatusCache(res.data);
        if (res.data.release) {
          state.release = res.data.release;
          if (res.data.release.ok) {
            saveCachedUpdateState({
              ...loadCachedUpdateState(),
              currentVersion: res.data.currentVersion,
              checkedAt: res.data.release.checkedAt || new Date().toISOString(),
              release: res.data.release
            });
            onUpdateBadgeChange?.(Boolean(res.data.release.hasUpdate), res.data.release);
          }
        } else if (
          state.release?.currentVersion &&
          state.release.currentVersion !== res.data.currentVersion
        ) {
          state.release = null;
        }
      }
    } catch (err) {
      if (typeof isActive === 'function' && !isActive()) return;
      state.error = err?.message || '检查更新时连接服务端失败';
    } finally {
      state.loading = false;
      state.checking = false;
      render();
    }
  };

  const pollRestartRecovery = async () => {
    for (let i = 0; i < 16; i += 1) {
      await new Promise((r) => setTimeout(r, 1200));
      try {
        const res = await apiFetch('./api/health', { method: 'GET' });
        if (res.ok) {
          window.location.reload();
          return;
        }
      } catch {
        // 服务重启瞬间连接短暂断开属正常现象，继续重试
      }
    }
    if (typeof isActive === 'function' && isActive()) {
      state.restarting = false;
      render();
      showToast?.('服务端已完成重启但超时未自动刷新，请手动刷新页面', true);
    }
  };

  const renderLocalSectionBody = (info, prefs) => {
    const local = info.local || {};
    const gitBadge = local.hasGit
      ? `${local.branch || 'HEAD'}@${local.commit || 'unknown'}${local.dirty ? '（有未提交修改）' : ''}`
      : '非 Git 源码目录';

    const lastRes = info.lastLocalUpdateResult;
    const lastResText = info.lastLocalUpdateAt
      ? `${formatClock(info.lastLocalUpdateAt)} · ${
          lastRes?.ok
            ? lastRes?.updated
              ? `已更新至 v${lastRes.newVersion || lastRes.nextShort}`
              : '已是最新代码'
            : lastRes?.rolledBack
              ? `测试未通过已自动回滚（${lastRes.prevShort || ''}）`
              : lastRes?.error || '上次检查未完成'
        }`
      : '';

    const canClickLocal = Boolean(local.canSelfUpdate && !state.applyingLocal && !state.restarting);

    return `
      <div class="autosync-status-card">
        <div class="autosync-status-head">
          <div class="autosync-status-main">
            <div class="autosync-status-title">本地 / 自建服务器更新</div>
            <div class="autosync-status-sub tabular-nums">
              Git 状态：${escapeHtml(gitBadge)}${
                lastResText ? `<br />最近记录：${escapeHtml(lastResText)}` : ''
              }
            </div>
          </div>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            id="btn-update-local-apply"
            ${canClickLocal ? '' : 'disabled'}
          >${
            state.restarting
              ? '服务重启中…'
              : state.applyingLocal
                ? '备份、拉取并测试中…'
                : '立即拉取更新并重启'
          }</button>
        </div>
        ${
          !local.canSelfUpdate && local.reason
            ? `<div class="autosync-status-sub" style="margin-top:8px;color:var(--accent);">${escapeHtml(local.reason)}</div>`
            : `<div class="autosync-status-sub" style="margin-top:8px;">点击后将自动备份 <code>data/</code> 数据、执行 <code>git pull --ff-only</code> 并运行全套 <code>npm test</code>；如测试失败会自动回滚，全程零覆盖风险。</div>`
        }
      </div>

      <div class="autosync-switch-row">
        <div class="autosync-switch-text">
          <label class="autosync-switch-label" for="update-autoapply-toggle">开启后台定时自动更新</label>
          <span class="autosync-switch-desc">默认关闭；开启后服务端按下方周期核查新版本，仅在存在新正式版且工作区干净时自动备份、测试通过后重启生效。</span>
        </div>
        <label class="switch-control">
          <input
            type="checkbox"
            id="update-autoapply-toggle"
            ${prefs.autoApplyLocal ? 'checked' : ''}
            ${!info.canPersist || local.disabled || state.savingConfig ? 'disabled' : ''}
          />
          <span class="switch-track"><span class="switch-thumb"></span></span>
        </label>
      </div>

      <div class="autosync-section${prefs.autoApplyLocal ? '' : ' is-dimmed'}">
        <span class="form-label">后台自动更新检查周期</span>
        <div class="sync-preset-grid">
          ${AUTO_APPLY_INTERVALS.map(
            (item) => `
              <button
                type="button"
                class="sync-preset-btn"
                data-autoapply-hours="${item.hours}"
                aria-pressed="${prefs.autoApplyIntervalHours === item.hours ? 'true' : 'false'}"
                ${!info.canPersist || state.savingConfig ? 'disabled' : ''}
              >${escapeHtml(item.label)}</button>
            `
          ).join('')}
        </div>
      </div>

      <div class="update-code-hint">
        <span>命令行 / Docker 升级指令：</span>
        <code>${info.environment === 'docker' ? 'git pull && docker compose up -d --build' : 'npm run update'}</code>
      </div>
    `;
  };

  const renderCloudflareSectionBody = (info) => {
    const cf = info.cloudflare || {};
    const hookStatus = cf.hasDeployHook
      ? `已加密保存（${cf.deployHookKind === 'pages' ? 'Pages' : 'Workers Builds'} · ${cf.deployHookHint}）${
          cf.lastTriggeredAt ? ` · 上次触发：${formatClock(cf.lastTriggeredAt)}` : ''
        }`
      : '尚未绑定 Deploy Hook URL';

    return `
      <div class="autosync-status-card">
        <div class="autosync-status-head">
          <div class="autosync-status-main">
            <div class="autosync-status-title">Cloudflare Workers 手动触发拉取</div>
            <div class="autosync-status-sub tabular-nums">${escapeHtml(hookStatus)}</div>
          </div>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            id="btn-update-cf-apply"
            ${cf.hasDeployHook && !state.applyingCf ? '' : 'disabled'}
          >${state.applyingCf ? '触发中…' : '立即触发 Cloudflare 更新'}</button>
        </div>
      </div>

      <form id="cf-deploy-hook-form" class="form-stack">
        <div class="form-field">
          <label class="form-label" for="cf-hook-url">Cloudflare Deploy Hook URL（仅限 api.cloudflare.com）</label>
          <div class="update-inline-form">
            <input
              type="url"
              id="cf-hook-url"
              class="input-control"
              placeholder="${cf.hasDeployHook ? '已配置（粘贴新 URL 可覆盖更新）' : 'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/...'}"
              value="${escapeHtml(state.hookInput)}"
              autocomplete="off"
              ${!info.canPersist || state.savingConfig ? 'disabled' : ''}
            />
            <button
              type="submit"
              class="btn btn-sm"
              id="btn-cf-hook-save"
              ${!info.canPersist || state.savingConfig ? 'disabled' : ''}
            >加密保存</button>
            ${
              cf.hasDeployHook && cf.deployHookSource === 'runtime'
                ? `<button type="button" class="btn btn-sm btn-ghost" id="btn-cf-hook-clear" ${
                    state.savingConfig ? 'disabled' : ''
                  }>清除</button>`
                : ''
            }
          </div>
          ${
            state.hookError
              ? `<p class="form-error">${escapeHtml(state.hookError)}</p>`
              : `<p class="form-help">URL 经 <code>AES-256-GCM</code> 加密存入 KV/本地配置且绝不回传明文；开启下方 Workers Builds 后，每次 Push 到 GitHub 亦会自动拉取重建。</p>`
          }
        </div>
      </form>

      <details class="account-guide">
        <summary>如何开启 Cloudflare Workers Builds 自动拉取 GitHub 更新（保留私密绑定不丢失）</summary>
        <ol>
          <li>登录 Cloudflare Dashboard → 进入你的 Worker → <strong>Settings → Builds</strong> → 点击 <strong>Connect</strong> 绑定 GitHub 仓库与 <code>main</code> 分支。</li>
          <li>为避免公开仓库里的 <code>wrangler.jsonc</code> 覆盖线上绑定，将 Build / Deploy Command 设为：<br /><code>node scripts/cf-deploy.mjs</code></li>
          <li>在 Builds 环境变量（建议加密 Variables）填入：<code>CF_ACCOUNT_ID</code>、<code>CF_KV_ID</code>、<code>CF_D1_ID</code>、<code>CF_R2_BUCKET</code>、<code>CF_CUSTOM_DOMAIN</code>，此后每次提交到 GitHub 即全自动部署生效；在同页添加一条 <strong>Deploy Hook</strong> 并粘贴到上方即可一键手动触发。</li>
        </ol>
      </details>
    `;
  };

  const render = () => {
    if (typeof isActive === 'function' && !isActive()) return;
    renderFooter();

    if (state.loading && !state.status) {
      bodyEl.innerHTML = `<div class="modal-loading">正在检查版本与部署环境…</div>`;
      return;
    }

    const prevScroll = bodyEl.scrollTop;
    const info = state.status || {
      currentVersion: '2.7.1',
      repo: 'LORdDuk/novel-card-workshop',
      environment: 'serverless',
      canPersist: false,
      prefs: state.localCheckPrefs,
      local: { supported: false, hasGit: false, canSelfUpdate: false },
      cloudflare: { supported: false, hasDeployHook: false }
    };
    const prefs = getEffectivePrefs();
    const rel = state.release;
    const safeReleaseUrl = rel?.htmlUrl
      ? sanitizeExternalUrl(rel.htmlUrl)
      : `https://github.com/${info.repo}/releases`;

    let releaseStatusHtml = `<span class="update-badge is-neutral">尚未检查 GitHub 远端版本</span>`;
    if (state.checking) {
      releaseStatusHtml = `<span class="update-badge is-neutral">正在连接 GitHub Releases…</span>`;
    } else if (rel?.ok && rel.hasUpdate) {
      releaseStatusHtml = `<span class="update-badge is-new">发现新版本 ${escapeHtml(rel.tagName)}</span>`;
    } else if (rel?.ok) {
      releaseStatusHtml = `<span class="update-badge is-ok">已是最新版本（${escapeHtml(rel.tagName)}）</span>`;
    } else if (rel && !rel.ok && rel.error) {
      releaseStatusHtml = `<span class="update-badge is-neutral">${escapeHtml(rel.error)}</span>`;
    }

    const localIsPrimary = info.environment === 'local-node' || info.environment === 'docker' || info.local?.supported;
    const cfIsPrimary = info.environment === 'cloudflare';
    const pwa = pwaController?.getState?.() || null;
    const pwaBadgeText = pwa
      ? pwa.installed
        ? '独立应用运行中'
        : pwa.swReady
          ? '离线外壳已就绪'
          : pwa.supported
            ? '支持添加到桌面/主屏'
            : '当前环境未启用 SW'
      : '离线外壳可用';
    const pwaBadgeClass = pwa?.installed || pwa?.swReady ? 'is-ok' : 'is-neutral';
    const pwaDescText = !pwa
      ? '可将本工作台添加到桌面或手机主屏幕作为独立应用启动；静态界面支持离线缓存，私有设定绝不写入静态缓存。'
      : pwa.installed
        ? '已运行于独立应用窗口；静态外壳离线可用，私有小说数据仍仅随当前会话安全同步。'
        : pwa.canInstall
          ? '支持一键安装到桌面或主屏幕，获得无地址栏独立窗口及「闪念速记」快捷方式；离线缓存仅保存界面代码，绝不缓存私有内容。'
          : pwa.platform === 'ios'
            ? '在 iOS Safari 中点击底部「分享」图标 → 选择「添加到主屏幕」，即可全屏作为独立 App 使用，支持悬浮速记与快捷搜卡。'
            : '可通过浏览器地址栏「安装」按钮添加到桌面或手机主屏幕；联网优先拉新，离线仍可打开界面并暂存新卡片。';

    bodyEl.innerHTML = `
      ${state.error ? `<div class="form-error">${escapeHtml(state.error)}</div>` : ''}
      ${
        demoMode
          ? `<div class="account-success-note">当前处于示例沙盒预览；版本检查与更新配置仍作用于你的真实部署环境。</div>`
          : ''
      }

      <div class="autosync-status-card">
        <div class="autosync-status-head">
          <div class="autosync-status-main">
            <div class="update-version-pills">
              <strong class="autosync-status-title tabular-nums">当前版本 v${escapeHtml(info.currentVersion)}</strong>
              <span class="update-env-pill">${escapeHtml(getEnvBadgeLabel(info.environment))}</span>
              ${releaseStatusHtml}
            </div>
            <div class="autosync-status-sub tabular-nums">
              发布源：<code>${escapeHtml(info.repo)}</code>${
                rel?.checkedAt ? ` · 上次检查：${escapeHtml(formatClock(rel.checkedAt))}` : ''
              }${
                safeReleaseUrl
                  ? ` · <a href="${escapeHtml(safeReleaseUrl)}" target="_blank" rel="noopener noreferrer">查看发行说明</a>`
                  : ''
              }
            </div>
          </div>
          <button type="button" class="btn btn-sm" id="btn-update-check" ${state.checking ? 'disabled' : ''}>
            ${state.checking ? '检查中…' : '检查更新'}
          </button>
        </div>
        ${
          rel?.ok && rel.hasUpdate && rel.notes
            ? `<details class="update-release-notes"><summary>查看 ${escapeHtml(rel.tagName)} 更新内容</summary><pre>${escapeHtml(rel.notes)}</pre></details>`
            : ''
        }
      </div>

      <div class="autosync-switch-row">
        <div class="autosync-switch-text">
          <label class="autosync-switch-label" for="update-autocheck-toggle">自动检查 GitHub 新版本</label>
          <span class="autosync-switch-desc">开启后仅静默检查版本号并在左下角「设置」旁提示小红点，绝不擅自改动代码。</span>
        </div>
        <label class="switch-control">
          <input
            type="checkbox"
            id="update-autocheck-toggle"
            ${prefs.autoCheckEnabled ? 'checked' : ''}
            ${state.savingConfig ? 'disabled' : ''}
          />
          <span class="switch-track"><span class="switch-thumb"></span></span>
        </label>
      </div>

      <div class="autosync-section${prefs.autoCheckEnabled ? '' : ' is-dimmed'}">
        <span class="form-label">版本检查频率</span>
        <div class="sync-preset-grid">
          ${CHECK_INTERVALS.map(
            (item) => `
              <button
                type="button"
                class="sync-preset-btn"
                data-check-hours="${item.hours}"
                aria-pressed="${prefs.checkIntervalHours === item.hours ? 'true' : 'false'}"
                ${state.savingConfig ? 'disabled' : ''}
              >${escapeHtml(item.label)}</button>
            `
          ).join('')}
        </div>
      </div>

      <div class="autosync-status-card" id="update-pwa-card">
        <div class="autosync-status-head">
          <div class="autosync-status-main">
            <div class="update-version-pills">
              <strong class="autosync-status-title">桌面 / 手机应用安装（PWA）</strong>
              <span class="update-badge ${pwaBadgeClass}">${escapeHtml(pwaBadgeText)}</span>
            </div>
            <div class="autosync-status-sub">${escapeHtml(pwaDescText)}</div>
          </div>
          ${
            pwa
              ? `<div class="pwa-card-actions">
                  ${
                    pwa.canInstall
                      ? `<button type="button" class="btn btn-sm btn-primary" id="btn-pwa-install" ${pwa.installing ? 'disabled' : ''}>${
                          pwa.installing ? '唤起安装…' : '安装到桌面 / 主屏'
                        }</button>`
                      : ''
                  }
                  <button type="button" class="btn btn-sm" id="btn-pwa-clear-cache">清理外壳缓存</button>
                </div>`
              : ''
          }
        </div>
      </div>

      ${
        localIsPrimary
          ? `<div class="form-stack">${renderLocalSectionBody(info, prefs)}</div>`
          : `<details class="account-guide"><summary>本地 / Docker 自建服务器更新方式</summary><div class="form-stack" style="margin-top:10px;">${renderLocalSectionBody(info, prefs)}</div></details>`
      }

      ${
        cfIsPrimary
          ? `<div class="form-stack">${renderCloudflareSectionBody(info)}</div>`
          : `<details class="account-guide"><summary>Cloudflare Workers 自动 / 手动拉取 GitHub 更新</summary><div class="form-stack" style="margin-top:10px;">${renderCloudflareSectionBody(info)}</div></details>`
      }
    `;

    bodyEl.scrollTop = prevScroll;

    document.getElementById('btn-update-check')?.addEventListener('click', () => {
      loadStatus({ check: true, force: true });
    });

    document.getElementById('update-autocheck-toggle')?.addEventListener('change', (e) => {
      const enabled = Boolean(e.target.checked);
      persistUpdatePrefs(
        { autoCheckEnabled: enabled },
        enabled ? '已开启自动检查新版本' : '已关闭自动检查新版本'
      );
    });

    bodyEl.querySelectorAll('[data-check-hours]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hours = Number(btn.dataset.checkHours);
        if (!Number.isFinite(hours)) return;
        persistUpdatePrefs({ checkIntervalHours: hours }, `版本检查频率已设为${btn.textContent}`);
      });
    });

    document.getElementById('update-autoapply-toggle')?.addEventListener('change', (e) => {
      const enabled = Boolean(e.target.checked);
      persistUpdatePrefs(
        { autoApplyLocal: enabled },
        enabled ? '已开启本地后台定时自动更新' : '已关闭后台定时自动更新'
      );
    });

    bodyEl.querySelectorAll('[data-autoapply-hours]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hours = Number(btn.dataset.autoapplyHours);
        if (!Number.isFinite(hours)) return;
        persistUpdatePrefs({ autoApplyIntervalHours: hours }, `后台自动更新周期已设为${btn.textContent}`);
      });
    });

    document.getElementById('btn-update-local-apply')?.addEventListener('click', async () => {
      if (state.applyingLocal || state.restarting) return;
      state.applyingLocal = true;
      state.hookError = '';
      render();
      try {
        if (typeof onBeforeLocalUpdate === 'function') {
          const guard = await onBeforeLocalUpdate();
          if (guard && guard.ok === false) {
            state.error = guard.error || '请先保存未同步草稿后再执行更新';
            showToast?.(state.error, true);
            return;
          }
        }
        const res = await apiFetch('./api/update/apply', {
          method: 'POST',
          body: JSON.stringify({ target: 'local', restart: true })
        });
        if (typeof isActive === 'function' && !isActive()) return;
        if (!res.ok) {
          showToast?.(res.data?.error || '拉取更新失败', true);
        } else {
          showToast?.(res.data?.message || '更新操作完成');
          if (res.data?.restarting) {
            state.restarting = true;
            state.applyingLocal = false;
            render();
            pollRestartRecovery();
            return;
          }
          await loadStatus({ check: false });
        }
      } catch (err) {
        showToast?.(err?.message || '请求本地更新失败', true);
      } finally {
        state.applyingLocal = false;
        render();
      }
    });

    document.getElementById('cf-deploy-hook-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inputEl = document.getElementById('cf-hook-url');
      const val = String(inputEl?.value || '').trim();
      state.hookInput = val;
      if (!val) {
        state.hookError = '请输入完整的 Cloudflare Deploy Hook URL';
        render();
        return;
      }
      state.hookError = '';
      state.savingConfig = true;
      render();
      try {
        const res = await apiFetch('./api/update/config', {
          method: 'PUT',
          body: JSON.stringify({ deployHookUrl: val })
        });
        if (typeof isActive === 'function' && !isActive()) return;
        if (!res.ok) {
          state.hookError = res.data?.error || '保存 Deploy Hook 失败';
          showToast?.(state.hookError, true);
        } else {
          state.status = { ...(state.status || {}), ...res.data };
          primeUpdateStatusCache(state.status);
          state.hookInput = '';
          showToast?.('Deploy Hook 已使用 AES-256-GCM 加密保存');
        }
      } catch (err) {
        state.hookError = err?.message || '网络错误';
      } finally {
        state.savingConfig = false;
        render();
      }
    });

    document.getElementById('btn-cf-hook-clear')?.addEventListener('click', async () => {
      state.savingConfig = true;
      render();
      try {
        const res = await apiFetch('./api/update/config', {
          method: 'PUT',
          body: JSON.stringify({ clearDeployHook: true })
        });
        if (typeof isActive === 'function' && !isActive()) return;
        if (res.ok) {
          state.status = { ...(state.status || {}), ...res.data };
          primeUpdateStatusCache(state.status);
          state.hookInput = '';
          state.hookError = '';
          showToast?.('已清除已保存的 Deploy Hook');
        } else {
          showToast?.(res.data?.error || '清除失败', true);
        }
      } finally {
        state.savingConfig = false;
        render();
      }
    });

    document.getElementById('btn-update-cf-apply')?.addEventListener('click', async () => {
      if (state.applyingCf) return;
      state.applyingCf = true;
      render();
      try {
        const res = await apiFetch('./api/update/apply', {
          method: 'POST',
          body: JSON.stringify({ target: 'cloudflare' })
        });
        if (typeof isActive === 'function' && !isActive()) return;
        if (!res.ok) {
          showToast?.(res.data?.error || '触发 Cloudflare 构建失败', true);
        } else {
          showToast?.(res.data?.message || '已触发 Cloudflare 拉取最新代码重建');
          await loadStatus({ check: false });
        }
      } catch (err) {
        showToast?.(err?.message || '触发 Cloudflare 更新网络异常', true);
      } finally {
        state.applyingCf = false;
        render();
      }
    });

    document.getElementById('btn-pwa-install')?.addEventListener('click', async () => {
      if (!pwaController?.promptInstall) return;
      const res = await pwaController.promptInstall();
      if (res?.ok) {
        showToast?.('已提交应用安装，稍后即可从桌面或主屏幕启动');
      } else if (res?.outcome === 'dismissed') {
        showToast?.('已取消安装，需要时可随时在此重试');
      } else if (res?.error) {
        showToast?.(res.error, true);
      }
      render();
    });

    document.getElementById('btn-pwa-clear-cache')?.addEventListener('click', async () => {
      if (!pwaController?.clearShellCache) return;
      await pwaController.clearShellCache();
      showToast?.('已清理离线外壳缓存，下次联网将自动重新预缓存');
      render();
    });
  };

  let unsubscribePwa = null;
  if (typeof pwaController?.subscribe === 'function') {
    unsubscribePwa = pwaController.subscribe(() => {
      if (typeof isActive === 'function' && !isActive()) {
        unsubscribePwa?.();
        unsubscribePwa = null;
        return;
      }
      render();
    });
  }

  render();
  const cachedFresh =
    localCache?.checkedAt &&
    Date.now() - Date.parse(localCache.checkedAt) < (state.localCheckPrefs.checkIntervalHours || 24) * 3600 * 1000;
  loadStatus({ check: state.localCheckPrefs.autoCheckEnabled && !cachedFresh });
}
