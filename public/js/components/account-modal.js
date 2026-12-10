import { CARD_TYPES } from '../core/schema.js';
import { escapeHtml } from '../utils/dom.js';
import { mountAgentPanel } from './agent-panel.js';
import { closeModal, setupModalShell } from './sync-modal.js';

const NOTION_DECK_ORDER = ['char', 'camp', 'fac', 'loc', 'rule', 'beat', 'clue'];
let cachedNotionStatus = null;

export function resetAccountPanelCache() {
  cachedNotionStatus = null;
}

function orderedNotionTypes() {
  return NOTION_DECK_ORDER.map((key) => CARD_TYPES.find((t) => t.key === key)).filter(Boolean);
}

export function generateStrongPassword(length = 20) {
  const groups = [
    'ABCDEFGHJKLMNPQRSTUVWXYZ',
    'abcdefghijkmnopqrstuvwxyz',
    '23456789',
    '-_!@#%'
  ];
  const all = groups.join('');
  const pickRandomIndex = (max) => {
    const arr = new Uint32Array(1);
    globalThis.crypto.getRandomValues(arr);
    return arr[0] % max;
  };

  const chars = groups.map((g) => g[pickRandomIndex(g.length)]);
  while (chars.length < length) {
    chars.push(all[pickRandomIndex(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = pickRandomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function evaluatePasswordStrength(pwd) {
  const s = String(pwd || '');
  if (!s) return { label: '请输入至少 8 位新口令', tone: 'muted' };
  if (s.length < 8 || s.trim().length < 8) return { label: '不足 8 位，请继续补充', tone: 'warn' };
  let classes = 0;
  if (/[a-z]/.test(s)) classes += 1;
  if (/[A-Z]/.test(s)) classes += 1;
  if (/\d/.test(s)) classes += 1;
  if (/[^A-Za-z0-9]/.test(s)) classes += 1;
  if (s.length >= 16 && classes >= 3) return { label: '强口令', tone: 'strong' };
  if (s.length >= 10 && classes >= 2) return { label: '较强', tone: 'good' };
  return { label: '可用（建议混用大小写、数字与符号）', tone: 'good' };
}

function formatIsoTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return String(iso);
  }
}

export function mountAccountPanel({
  bodyEl,
  footEl,
  closeModal: closeFn = closeModal,
  isActive = () => true,
  initialTab = 'notion',
  authRequired = false,
  canPersist = false,
  passwordSource = 'none',
  notionSource = 'none',
  projects = [],
  activeProjectId = 'proj_default',
  demoMode = false,
  cloudWorkspace = false,
  workspaceStorage = 'none',
  apiFetch,
  onNotionUpdated,
  onPasswordUpdated,
  showToast
}) {

  const cached = cachedNotionStatus;
  const state = {
    tab: initialTab === 'password' ? 'password' : initialTab === 'agent' ? 'agent' : 'notion',
    loadingNotion: !cached,
    canPersist: cached ? Boolean(cached.canPersist) : canPersist,
    authRequired,
    passwordSource,
    notion: cached
      ? { ...cached, databases: { ...(cached.databases || {}) } }
      : {
          configured: false,
          hasToken: false,
          source: notionSource,
          tokenHint: '',
          databases: {},
          updatedAt: null
        },
    draftToken: '',
    showToken: false,
    draftDatabases: cached ? { ...(cached.databases || {}) } : {},
    draftDirty: false,
    testReport: null,
    testError: '',
    testing: false,
    savingNotion: false,
    confirmDisconnect: false,
    disconnecting: false,
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
    showPasswords: false,
    savingPassword: false,
    passwordError: '',
    passwordSuccess: ''
  };

  const renderNotionTab = () => {
    const n = state.notion;
    const configuredCount = Object.values(state.draftDatabases).filter((v) => String(v || '').trim()).length;
    const statusBadge = state.loadingNotion
      ? '正在同步集成配置…'
      : n.configured
        ? n.source === 'runtime'
          ? '页面已保存 · 直连启用中'
          : '环境变量 · 直连启用中'
        : state.canPersist
          ? '未连接 · 当前使用云端持久化存储'
          : '未连接 · 当前使用本地快照';

    const persistWarningHtml = !state.canPersist
      ? `<div class="inline-alert"><strong>仅支持只读预览与测试：</strong>当前部署未挂载持久化存储（如 Cloudflare KV <code>WORKSHOP_KV</code>），无法把 Notion 凭据长期保存到云端；若使用本地 <code>node server.mjs</code> 则可直接保存。</div>`
      : '';

    const failClosedNoteHtml =
      state.canPersist && !state.authRequired
        ? `<div class="inline-alert"><strong>安全提示：</strong>为防止公网访问泄露你的 Notion 数据，保存连接前请先切换到「账户与口令」设置访问口令。</div>`
        : '';

    const testHtml = state.testError
      ? `<div class="inline-alert">${escapeHtml(state.testError)}</div>`
      : state.testReport
        ? `
          <div class="account-test-box">
            <div class="account-test-head">
              <strong>连接检测结果：工作区「${escapeHtml(state.testReport.workspaceName)}」</strong>
              <span class="pill-tag tabular-nums">${state.testReport.connectedCount} / 7 库可访问</span>
            </div>
            <div class="account-test-list">
              ${(state.testReport.databases || [])
                .map((row) => {
                  const mark = row.ok ? '✓' : row.configured ? '✗' : '–';
                  const toneClass = row.ok ? 'is-ok' : row.configured ? 'is-fail' : 'is-skip';
                  const detail = row.ok
                    ? row.title
                    : row.configured
                      ? row.error || '无法访问'
                      : '未填写';
                  return `
                    <div class="account-test-row ${toneClass}">
                      <span class="account-test-mark">${mark}</span>
                      <span class="account-test-name">${escapeHtml(row.name)}</span>
                      <span class="account-test-detail">${escapeHtml(detail)}</span>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
        : '';

    const disconnectBarHtml =
      n.source === 'runtime' && state.canPersist
        ? state.confirmDisconnect
          ? `
            <div class="inline-alert" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
              <span>确认清除云端保存的 Notion Token 与库映射，并退回本地快照模式吗？</span>
              <span style="display:inline-flex;gap:8px;">
                <button type="button" class="btn btn-sm btn-danger" id="acct-confirm-disconnect" ${state.disconnecting ? 'disabled' : ''}>${state.disconnecting ? '清除中…' : '确认断开'}</button>
                <button type="button" class="btn btn-sm" id="acct-cancel-disconnect">取消</button>
              </span>
            </div>
          `
          : ''
        : '';

    const dbInputsHtml = orderedNotionTypes()
      .map(
        (t) => `
          <div class="form-field">
            <label for="acct-db-${escapeHtml(t.key)}">
              <span>${escapeHtml(t.name)}</span>
              <span class="account-env-key">${escapeHtml(t.envDbKey)}</span>
            </label>
            <input
              id="acct-db-${escapeHtml(t.key)}"
              type="text"
              class="input-control is-mono-sm"
              autocomplete="off"
              spellcheck="false"
              data-notion-db="${escapeHtml(t.key)}"
              placeholder="粘贴 32 位 ID 或完整 Notion 链接…"
              value="${escapeHtml(state.draftDatabases[t.key] || '')}"
            />
          </div>
        `
      )
      .join('');

    return `
      <div class="account-status-card">
        <div class="account-status-main">
          <div class="account-status-title">${escapeHtml(statusBadge)}</div>
          <div class="account-status-sub">
            ${
              n.hasToken
                ? `当前密钥：<code>${escapeHtml(n.tokenHint || '••••')}</code> · 已填入 ${configuredCount}/7 个数据库${
                    n.updatedAt ? ` · 更新于 ${escapeHtml(formatIsoTime(n.updatedAt))}` : ''
                  }`
                : '配置 Internal Integration Token 并绑定至少 1 个卡片数据库，即可启用云端双向同步。'
            }
          </div>
        </div>
        ${
          n.source === 'runtime' && state.canPersist && !state.confirmDisconnect
            ? `<button type="button" class="btn btn-sm btn-danger" id="acct-ask-disconnect">断开连接</button>`
            : ''
        }
      </div>

      ${persistWarningHtml}
      ${failClosedNoteHtml}
      ${disconnectBarHtml}

      <div class="form-field">
        <label for="acct-notion-token">
          <span>Notion Integration Token</span>
          ${n.hasToken ? '<span class="pill-tag">留空则沿用已保存密钥</span>' : ''}
        </label>
        <div class="input-with-action">
          <input
            id="acct-notion-token"
            type="${state.showToken ? 'text' : 'password'}"
            class="input-control is-mono-sm"
            autocomplete="off"
            spellcheck="false"
            placeholder="${n.hasToken ? `已保存 ${escapeHtml(n.tokenHint)}；如需更换请粘贴新 Token…` : '请输入 ntn_… 或 secret_…'}"
            value="${escapeHtml(state.draftToken)}"
          />
          <button type="button" class="btn btn-sm" id="acct-toggle-token-vis">${state.showToken ? '隐藏' : '显示'}</button>
        </div>
      </div>

      <div class="account-db-section">
        <div class="field-head">
          <span>7 类设定卡片数据库 ID（支持直接粘贴 Notion 完整链接，自动提取目标 ID）</span>
        </div>
        <div class="account-db-grid">${dbInputsHtml}</div>
      </div>

      ${testHtml}

      <details class="account-guide">
        <summary>如何获取 Token 与 7 个数据库 ID（3 步操作）</summary>
        <ol>
          <li>打开 <a href="https://www.notion.so/profile/integrations" target="_blank" rel="noopener noreferrer">Notion Integrations</a> 创建一个 Internal Integration，勾选读写与插入内容权限并复制 Token。</li>
          <li>在你的 Notion 卡片工坊主页面右上角点击 <code>···</code> → <strong>Connections</strong>，授权关联刚才创建的 Integration（页面内的 7 个数据库会自动继承访问权限）。</li>
          <li>逐一复制 7 个数据库页面链接（或 32 位 UUID）粘贴到上方对应框内，点击「测试连接」确认各库显示 <code>✓</code> 后再保存启用。</li>
        </ol>
      </details>
    `;
  };

  const renderPasswordTab = () => {
    const srcText =
      state.passwordSource === 'runtime'
        ? '已在页面自定义（PBKDF2-SHA256 哈希保存，更改后旧口令与其它设备会话立即失效）'
        : state.passwordSource === 'env'
          ? '当前使用部署时生成的初始平台口令，建议立即修改为你自己的强口令'
          : '当前为纯本地免密预览模式，可在此设置私人访问口令';

    const strength = evaluatePasswordStrength(state.newPassword);
    const persistWarningHtml = !state.canPersist
      ? `<div class="inline-alert">当前部署未挂载持久化存储（如 Cloudflare KV <code>WORKSHOP_KV</code>），暂时无法在页面内修改口令。</div>`
      : '';

    return `
      <div class="account-status-card">
        <div class="account-status-main">
          <div class="account-status-title">${state.authRequired ? '访问口令已启用' : '暂未设置访问口令'}</div>
          <div class="account-status-sub">${escapeHtml(srcText)}</div>
        </div>
      </div>

      ${persistWarningHtml}

      <form id="acct-password-form" class="form-stack">
        ${
          state.authRequired
            ? `
              <div class="form-field">
                <label for="acct-pwd-current">当前访问口令</label>
                <input
                  id="acct-pwd-current"
                  type="${state.showPasswords ? 'text' : 'password'}"
                  class="input-control"
                  autocomplete="current-password"
                  spellcheck="false"
                  placeholder="请输入当前正在使用的口令…"
                  value="${escapeHtml(state.currentPassword)}"
                  required
                />
              </div>
            `
            : ''
        }

        <div class="form-field">
          <label for="acct-pwd-new">
            <span>新访问口令（至少 8 位）</span>
            <span class="password-strength is-${escapeHtml(strength.tone)}" id="acct-pwd-strength">${escapeHtml(strength.label)}</span>
          </label>
          <div class="input-with-action">
            <input
              id="acct-pwd-new"
              type="${state.showPasswords ? 'text' : 'password'}"
              class="input-control is-mono-sm"
              autocomplete="new-password"
              spellcheck="false"
              minlength="8"
              maxlength="128"
              placeholder="输入 8-128 位新口令，或点击右侧随机生成…"
              value="${escapeHtml(state.newPassword)}"
              required
            />
            <button type="button" class="btn btn-sm" id="acct-gen-pwd">随机生成强口令</button>
            <button type="button" class="btn btn-sm" id="acct-copy-pwd">复制</button>
            <button type="button" class="btn btn-sm" id="acct-toggle-pwd-vis">${state.showPasswords ? '隐藏' : '显示'}</button>
          </div>
        </div>

        <div class="form-field">
          <label for="acct-pwd-confirm">确认新口令</label>
          <input
            id="acct-pwd-confirm"
            type="${state.showPasswords ? 'text' : 'password'}"
            class="input-control is-mono-sm"
            autocomplete="new-password"
            spellcheck="false"
            minlength="8"
            maxlength="128"
            placeholder="再次输入新口令…"
            value="${escapeHtml(state.confirmPassword)}"
            required
          />
        </div>

        ${state.passwordError ? `<div class="inline-alert" aria-live="polite">${escapeHtml(state.passwordError)}</div>` : ''}
        ${
          state.passwordSuccess
            ? `<div class="account-success-note" aria-live="polite">${escapeHtml(state.passwordSuccess)}</div>`
            : ''
        }
      </form>
    `;
  };

  const bindSharedTabSwitch = () => {
    bodyEl.querySelectorAll('[data-acct-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.acctTab;
        if (!nextTab || nextTab === state.tab) return;
        state.tab = nextTab;
        renderModal();
      });
    });
  };

  const renderModal = () => {
    if (typeof isActive === 'function' && !isActive()) return;
    if (state.tab === 'agent') {
      mountAgentPanel({
        bodyEl,
        footEl,
        closeModal: closeFn,
        isActive: () => (typeof isActive === 'function' ? isActive() : true) && state.tab === 'agent',
        onSwitchTab: (nextTab) => {
          if (!nextTab || nextTab === state.tab) return;
          state.tab = nextTab;
          renderModal();
        },
        projects,
        activeProjectId,
        demoMode,
        cloudWorkspace,
        workspaceStorage,
        canPersist: state.canPersist,
        apiFetch,
        showToast
      });
      return;
    }

    const prevScroll = bodyEl.scrollTop;

    const tabsHtml = `
      <div class="segmented-control account-tabs" role="tablist" aria-label="账户与集成设置页签">
        <button
          type="button"
          class="segmented-btn"
          role="tab"
          aria-selected="${state.tab === 'notion' ? 'true' : 'false'}"
          data-acct-tab="notion"
        >连接 Notion</button>
        <button
          type="button"
          class="segmented-btn"
          role="tab"
          aria-selected="false"
          data-acct-tab="agent"
        >Agent 接口</button>
        <button
          type="button"
          class="segmented-btn"
          role="tab"
          aria-selected="${state.tab === 'password' ? 'true' : 'false'}"
          data-acct-tab="password"
        >账户与口令</button>
      </div>
    `;

    const bodyContent = state.tab === 'notion' ? renderNotionTab() : renderPasswordTab();

    bodyEl.innerHTML = `${tabsHtml}${bodyContent}`;

    if (state.tab === 'notion') {
      footEl.innerHTML = `
        <div style="display:flex;gap:8px;">
          <button
            type="button"
            class="btn btn-sm"
            id="acct-btn-test-notion"
            ${state.loadingNotion || state.testing ? 'disabled' : ''}
          >${state.testing ? '检测中…' : '测试连接'}</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="acct-btn-close">关闭</button>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            id="acct-btn-save-notion"
            ${state.loadingNotion || !state.canPersist || state.savingNotion ? 'disabled' : ''}
          >${state.savingNotion ? '保存中…' : '保存并启用 Notion'}</button>
        </div>
      `;
    } else {
      footEl.innerHTML = `
        <div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="acct-btn-close">关闭</button>
          <button
            type="submit"
            form="acct-password-form"
            class="btn btn-sm btn-primary"
            id="acct-btn-save-password"
            ${!state.canPersist || state.savingPassword ? 'disabled' : ''}
          >${state.savingPassword ? '保存中…' : '保存新口令'}</button>
        </div>
      `;
    }

    bodyEl.scrollTop = prevScroll;
    bindEvents();
  };

  const handleTestNotion = async () => {
    state.testing = true;
    state.testError = '';
    state.testReport = null;
    renderModal();

    const res = await apiFetch('./api/integrations/notion/test', {
      method: 'POST',
      body: JSON.stringify({
        token: state.draftToken.trim(),
        databases: state.draftDatabases
      })
    });

    state.testing = false;
    if (!res.ok) {
      state.testError = res.data?.error || '连接检测失败，请核对 Token 与数据库 ID';
    } else {
      state.testReport = res.data;
    }
    renderModal();
  };

  const handleSaveNotion = async () => {
    state.savingNotion = true;
    state.testError = '';
    renderModal();

    const res = await apiFetch('./api/integrations/notion', {
      method: 'POST',
      body: JSON.stringify({
        token: state.draftToken.trim(),
        databases: state.draftDatabases
      })
    });

    state.savingNotion = false;
    if (!res.ok) {
      state.testError = res.data?.error || '保存 Notion 配置失败';
      renderModal();
      return;
    }

    state.notion = {
      configured: Boolean(res.data?.configured),
      hasToken: Boolean(res.data?.hasToken),
      source: res.data?.source || 'runtime',
      tokenHint: res.data?.tokenHint || '',
      databases: res.data?.databases || {},
      updatedAt: res.data?.updatedAt || null
    };
    state.draftToken = '';
    state.draftDatabases = { ...(state.notion.databases || {}) };
    state.draftDirty = false;
    state.confirmDisconnect = false;
    cachedNotionStatus = {
      canPersist: Boolean(state.canPersist),
      ...state.notion,
      databases: { ...(state.notion.databases || {}) }
    };
    showToast?.('已保存 Notion 连接配置，正在同步卡片数据…');
    renderModal();
    await onNotionUpdated?.(res.data);
  };

  const handleDisconnectNotion = async () => {
    state.disconnecting = true;
    state.testError = '';
    renderModal();

    const res = await apiFetch('./api/integrations/notion', { method: 'DELETE' });
    state.disconnecting = false;
    state.confirmDisconnect = false;

    if (!res.ok) {
      state.testError = res.data?.error || '清除 Notion 连接失败';
      renderModal();
      return;
    }

    state.notion = {
      configured: Boolean(res.data?.configured),
      hasToken: Boolean(res.data?.hasToken),
      source: res.data?.source || 'none',
      tokenHint: res.data?.tokenHint || '',
      databases: res.data?.databases || {},
      updatedAt: null
    };
    state.draftToken = '';
    state.draftDatabases = { ...(state.notion.databases || {}) };
    state.draftDirty = false;
    state.testReport = null;
    cachedNotionStatus = {
      canPersist: Boolean(state.canPersist),
      ...state.notion,
      databases: { ...(state.notion.databases || {}) }
    };
    showToast?.('已断开页面内 Notion 连接');
    renderModal();
    await onNotionUpdated?.(res.data);
  };

  const handleSavePassword = async (e) => {
    e.preventDefault();
    state.passwordError = '';
    state.passwordSuccess = '';

    if (state.newPassword.length < 8 || state.newPassword.trim().length < 8) {
      state.passwordError = '新口令至少需要 8 个非空字符';
      renderModal();
      return;
    }
    if (state.newPassword !== state.confirmPassword) {
      state.passwordError = '两次输入的新口令不一致';
      renderModal();
      return;
    }

    state.savingPassword = true;
    renderModal();

    const res = await apiFetch('./api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: state.currentPassword,
        newPassword: state.newPassword
      })
    });

    state.savingPassword = false;
    if (!res.ok) {
      state.passwordError = res.data?.error || '修改口令失败';
      renderModal();
      return;
    }

    state.authRequired = true;
    state.passwordSource = 'runtime';
    state.currentPassword = '';
    state.newPassword = '';
    state.confirmPassword = '';
    state.passwordSuccess = `口令已更新（${formatIsoTime(res.data?.updatedAt)}）。当前浏览器会话已自动续签，无需重新登录。`;
    showToast?.('访问口令已更新');
    onPasswordUpdated?.(res.data);
    renderModal();
  };

  const bindEvents = () => {
    bindSharedTabSwitch();

    document.getElementById('acct-btn-close')?.addEventListener('click', closeFn);

    if (state.tab === 'notion') {
      document.getElementById('acct-notion-token')?.addEventListener('input', (e) => {
        state.draftToken = e.target.value;
        state.draftDirty = true;
      });
      document.getElementById('acct-toggle-token-vis')?.addEventListener('click', () => {
        state.showToken = !state.showToken;
        renderModal();
      });
      bodyEl.querySelectorAll('[data-notion-db]').forEach((input) => {
        input.addEventListener('input', (e) => {
          state.draftDatabases[e.target.dataset.notionDb] = e.target.value;
          state.draftDirty = true;
        });
      });
      document.getElementById('acct-btn-test-notion')?.addEventListener('click', handleTestNotion);
      document.getElementById('acct-btn-save-notion')?.addEventListener('click', handleSaveNotion);
      document.getElementById('acct-ask-disconnect')?.addEventListener('click', () => {
        state.confirmDisconnect = true;
        renderModal();
      });
      document.getElementById('acct-cancel-disconnect')?.addEventListener('click', () => {
        state.confirmDisconnect = false;
        renderModal();
      });
      document.getElementById('acct-confirm-disconnect')?.addEventListener('click', handleDisconnectNotion);
    } else {
      document.getElementById('acct-pwd-current')?.addEventListener('input', (e) => {
        state.currentPassword = e.target.value;
      });
      document.getElementById('acct-pwd-new')?.addEventListener('input', (e) => {
        state.newPassword = e.target.value;
        const badge = document.getElementById('acct-pwd-strength');
        if (badge) {
          const st = evaluatePasswordStrength(state.newPassword);
          badge.textContent = st.label;
          badge.className = `password-strength is-${st.tone}`;
        }
      });
      document.getElementById('acct-pwd-confirm')?.addEventListener('input', (e) => {
        state.confirmPassword = e.target.value;
      });
      document.getElementById('acct-toggle-pwd-vis')?.addEventListener('click', () => {
        state.showPasswords = !state.showPasswords;
        renderModal();
      });
      document.getElementById('acct-gen-pwd')?.addEventListener('click', () => {
        const generated = generateStrongPassword(20);
        state.newPassword = generated;
        state.confirmPassword = generated;
        state.showPasswords = true;
        state.passwordError = '';
        renderModal();
      });
      document.getElementById('acct-copy-pwd')?.addEventListener('click', async () => {
        if (!state.newPassword) {
          showToast?.('请先输入或生成一个新口令', true);
          return;
        }
        try {
          await navigator.clipboard.writeText(state.newPassword);
          showToast?.('新口令已复制到剪贴板');
        } catch {
          showToast?.('剪贴板不可用，请点击「显示」手动复制', true);
        }
      });
      document.getElementById('acct-password-form')?.addEventListener('submit', handleSavePassword);
    }
  };

  renderModal();

  apiFetch('./api/integrations/notion', { method: 'GET' }).then((res) => {
    if (typeof isActive === 'function' && !isActive()) return;
    state.loadingNotion = false;
    if (res.ok && res.data) {
      const nextCanPersist = Boolean(res.data.canPersist);
      const nextNotion = {
        configured: Boolean(res.data.configured),
        hasToken: Boolean(res.data.hasToken),
        source: res.data.source || 'none',
        tokenHint: res.data.tokenHint || '',
        databases: res.data.databases || {},
        updatedAt: res.data.updatedAt || null
      };
      cachedNotionStatus = {
        canPersist: nextCanPersist,
        ...nextNotion,
        databases: { ...(nextNotion.databases || {}) }
      };
      state.canPersist = nextCanPersist;
      state.notion = nextNotion;
      if (!state.draftDirty) {
        state.draftDatabases = { ...(nextNotion.databases || {}) };
      }
    }
    if (state.tab !== 'notion') return;
    const activeEl = document.activeElement;
    const focusedId = activeEl && bodyEl.contains(activeEl) ? activeEl.id : '';
    renderModal();
    if (focusedId) {
      document.getElementById(focusedId)?.focus?.();
    }
  });
}

export function openAccountModal(options) {
  const { bodyEl, footEl, closeModal: closeFn } = setupModalShell('账户与集成');
  mountAccountPanel({ ...options, bodyEl, footEl, closeModal: closeFn });
}
