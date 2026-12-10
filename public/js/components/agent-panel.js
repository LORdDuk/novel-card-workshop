import { escapeHtml } from '../utils/dom.js';

function formatIsoTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return String(iso);
  }
}

function copyText(text, showToast, okMsg = '已复制到剪贴板') {
  const val = String(text || '');
  if (!val) return Promise.resolve(false);
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(val)
      .then(() => {
        showToast?.(okMsg);
        return true;
      })
      .catch(() => {
        showToast?.('剪贴板不可用，请手动选中复制', true);
        return false;
      });
  }
  showToast?.('当前环境不支持自动复制，请手动选中复制', true);
  return Promise.resolve(false);
}

function resolveCurrentOrigin() {
  try {
    return window.location.origin || 'http://127.0.0.1:4173';
  } catch {
    return 'http://127.0.0.1:4173';
  }
}

function buildSnippetText(kind, { origin, tokenText, projectId }) {
  const mcpUrl = `${origin}/api/mcp`;
  const restUrl = `${origin}/api/agent/v1/cards?type=char${
    projectId && projectId !== '*' ? `&projectId=${encodeURIComponent(projectId)}` : ''
  }`;
  if (kind === 'rest') {
    return `curl -H "Authorization: Bearer ${tokenText}" \\\n  "${restUrl}"`;
  }
  if (kind === 'stdio') {
    return JSON.stringify(
      {
        mcpServers: {
          'card-workshop': {
            command: 'node',
            args: ['scripts/mcp-stdio.mjs', '--url', mcpUrl, '--token', tokenText]
          }
        }
      },
      null,
      2
    );
  }
  return JSON.stringify(
    {
      mcpServers: {
        'card-workshop': {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${tokenText}`
          }
        }
      }
    },
    null,
    2
  );
}

export function mountAgentPanel({
  bodyEl,
  footEl,
  closeModal: closeFn,
  isActive = () => true,
  onSwitchTab = null,
  projects = [],
  activeProjectId = 'proj_default',
  demoMode = false,
  cloudWorkspace = false,
  workspaceStorage = 'none',
  canPersist = false,
  apiFetch,
  showToast
}) {
  const origin = resolveCurrentOrigin();
  const projectList =
    Array.isArray(projects) && projects.length > 0
      ? projects
      : [{ id: activeProjectId || 'proj_default', title: '《未命名新作》' }];
  const defaultProjId =
    projectList.find((p) => p.id === activeProjectId)?.id || projectList[0]?.id || 'proj_default';
  const defaultProjTitle =
    projectList.find((p) => p.id === defaultProjId)?.title || '当前项目';

  const state = {
    loading: true,
    canPersist: Boolean(canPersist),
    tokens: [],
    error: '',
    creating: false,
    pendingRevokeId: null,
    busyTokenId: null,
    draftLabel: `${defaultProjTitle} Agent`,
    draftProjectId: defaultProjId,
    draftScope: 'read',
    draftAllowPrivate: false,
    revealedToken: '',
    revealedRecord: null,
    snippetTab: 'mcp'
  };

  const renderProjectOptions = (selectedId) => {
    const opts = projectList.map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${selectedId === p.id ? 'selected' : ''}>仅绑定项目：${escapeHtml(
          p.title
        )}</option>`
    );
    if (selectedId && selectedId !== '*' && !projectList.some((p) => p.id === selectedId)) {
      opts.push(
        `<option value="${escapeHtml(selectedId)}" selected>指定项目：${escapeHtml(selectedId)}</option>`
      );
    }
    opts.push(
      `<option value="*" ${selectedId === '*' ? 'selected' : ''}>全部书目（跨项目通用）</option>`
    );
    return opts.join('');
  };

  const renderBody = () => {
    if (typeof isActive === 'function' && !isActive()) return;
    const prevScroll = bodyEl.scrollTop;
    const mcpEndpoint = `${origin}/api/mcp`;
    const restEndpoint = `${origin}/api/agent/v1`;

    const envNotice = !state.canPersist
      ? `<div class="inline-alert"><strong>无法签发令牌：</strong>当前部署未挂载持久化存储（如 Cloudflare KV <code>WORKSHOP_KV</code> 或本地 <code>data/</code> 目录）。</div>`
      : demoMode
        ? `<div class="inline-alert">当前处于演示沙盒界面；下方签发的 Agent 令牌将接入当前部署的真实书目，不包含演示沙盒内存数据。</div>`
        : !cloudWorkspace && workspaceStorage === 'none'
          ? `<div class="inline-alert">当前网页运行在浏览器纯本地模式，Agent 接口读取部署端存储（本地 <code>node server.mjs</code> 或云端 D1/KV），建议开启服务端持久化同步。</div>`
          : '';

    const revealHtml = state.revealedToken
      ? `
        <div class="agent-secret-reveal" role="region" aria-label="新签发的 Agent 令牌">
          <div class="agent-secret-head">
            <div>
              <strong>令牌签发成功（明文仅展示这一次）</strong>
              <div class="account-status-sub">已按哈希安全落盘，请立即复制保存。遗失后只需吊销重签，不影响既有设定数据。</div>
            </div>
            <button type="button" class="btn btn-sm btn-ghost" id="agent-dismiss-revealed">收起</button>
          </div>
          <div class="agent-token-copy-row">
            <code class="agent-token-plain" id="agent-revealed-token-text">${escapeHtml(state.revealedToken)}</code>
            <button type="button" class="btn btn-sm btn-primary" id="agent-copy-revealed-token">复制 Token</button>
          </div>
          <div class="agent-snippet-bar">
            <div class="segmented-control" role="tablist" aria-label="客户端接入配置格式">
              <button type="button" class="segmented-btn" data-agent-snippet="mcp" aria-selected="${
                state.snippetTab === 'mcp' ? 'true' : 'false'
              }">远程 MCP JSON</button>
              <button type="button" class="segmented-btn" data-agent-snippet="rest" aria-selected="${
                state.snippetTab === 'rest' ? 'true' : 'false'
              }">REST curl</button>
              <button type="button" class="segmented-btn" data-agent-snippet="stdio" aria-selected="${
                state.snippetTab === 'stdio' ? 'true' : 'false'
              }">本地 Stdio 桥接</button>
            </div>
            <button type="button" class="btn btn-sm" id="agent-copy-snippet">复制配置</button>
          </div>
          <pre class="agent-snippet-pre" id="agent-snippet-code">${escapeHtml(
            buildSnippetText(state.snippetTab, {
              origin,
              tokenText: state.revealedToken,
              projectId: state.revealedRecord?.projectId || state.draftProjectId
            })
          )}</pre>
        </div>
      `
      : '';

    const tokensHtml = state.loading
      ? '<div class="account-status-sub">正在读取已签发的 Agent 令牌…</div>'
      : state.tokens.length === 0
        ? '<div class="agent-empty-tokens">尚未签发任何 Agent 令牌。在上方为目标小说项目创建令牌后，即可接入 Antigravity、Claude、Cursor、OpenClaw 或 Dify。</div>'
        : `
          <div class="agent-token-list">
            ${state.tokens
              .map((t) => {
                const busy = state.busyTokenId === t.id;
                const confirming = state.pendingRevokeId === t.id;
                const projObj = projectList.find((p) => p.id === t.projectId);
                const projBadge =
                  t.projectId === '*' ? '全部书目' : projObj ? projObj.title : t.projectId;
                return `
                  <article class="agent-token-card${t.enabled ? '' : ' is-disabled'}" data-token-id="${escapeHtml(t.id)}">
                    <div class="agent-token-head">
                      <div class="agent-token-title-group">
                        <strong class="agent-token-name">${escapeHtml(t.label)}</strong>
                        <code class="agent-token-mask">${escapeHtml(t.maskedToken)}</code>
                      </div>
                      <div class="agent-token-badges">
                        <span class="pill-tag">${escapeHtml(projBadge)}</span>
                        <span class="pill-tag ${t.enabled ? 'is-ok' : 'is-warn'}">${t.enabled ? '启用中' : '已停用'}</span>
                      </div>
                    </div>

                    <div class="agent-token-controls">
                      <label class="agent-control-cell">
                        <span>作用项目</span>
                        <select class="select-control agent-mini-select" data-agent-change-project="${escapeHtml(t.id)}" ${busy ? 'disabled' : ''}>
                          ${renderProjectOptions(t.projectId)}
                        </select>
                      </label>

                      <label class="agent-control-cell">
                        <span>读写权限</span>
                        <select class="select-control agent-mini-select" data-agent-change-scope="${escapeHtml(t.id)}" ${busy ? 'disabled' : ''}>
                          <option value="read" ${t.scope === 'read' ? 'selected' : ''}>仅只读</option>
                          <option value="read_write" ${t.scope === 'read_write' ? 'selected' : ''}>允许读写</option>
                        </select>
                      </label>

                      <div class="agent-control-switches">
                        <label class="agent-inline-switch">
                          <span class="switch-control">
                            <input type="checkbox" data-agent-toggle-private="${escapeHtml(t.id)}" ${t.allowPrivate ? 'checked' : ''} ${busy ? 'disabled' : ''} />
                            <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
                          </span>
                          <span>私有笔记</span>
                        </label>

                        <label class="agent-inline-switch">
                          <span class="switch-control">
                            <input type="checkbox" data-agent-toggle-enabled="${escapeHtml(t.id)}" ${t.enabled ? 'checked' : ''} ${busy ? 'disabled' : ''} />
                            <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
                          </span>
                          <span>启用</span>
                        </label>
                      </div>
                    </div>

                    <div class="agent-token-foot">
                      <span class="account-status-sub tabular-nums">创建于 ${escapeHtml(
                        formatIsoTime(t.createdAt) || '刚刚'
                      )}</span>
                      <div class="agent-token-actions">
                        <button type="button" class="btn btn-sm btn-ghost" data-agent-copy-template="${escapeHtml(
                          t.id
                        )}">复制 MCP 模板</button>
                        ${
                          confirming
                            ? `<button type="button" class="btn btn-sm btn-danger" data-agent-confirm-revoke="${escapeHtml(
                                t.id
                              )}" ${busy ? 'disabled' : ''}>确认吊销</button>
                               <button type="button" class="btn btn-sm" data-agent-cancel-revoke="${escapeHtml(t.id)}">取消</button>`
                            : `<button type="button" class="btn btn-sm btn-ghost btn-danger-text" data-agent-ask-revoke="${escapeHtml(
                                t.id
                              )}" ${busy ? 'disabled' : ''}>吊销</button>`
                        }
                      </div>
                    </div>
                  </article>
                `;
              })
              .join('')}
          </div>
        `;

    bodyEl.innerHTML = `
      <div class="segmented-control account-tabs" role="tablist" aria-label="账户与集成设置页签">
        <button type="button" class="segmented-btn" role="tab" aria-selected="false" data-acct-tab="notion">连接 Notion</button>
        <button type="button" class="segmented-btn" role="tab" aria-selected="true" data-acct-tab="agent">Agent 接口</button>
        <button type="button" class="segmented-btn" role="tab" aria-selected="false" data-acct-tab="password">账户与口令</button>
      </div>

      ${envNotice}
      ${state.error ? `<div class="inline-alert">${escapeHtml(state.error)}</div>` : ''}

      <section class="agent-endpoint-card" aria-label="当前部署接入地址">
        <div class="agent-endpoint-head">
          <div>
            <div class="account-status-title">当前部署接口地址（部署即用）</div>
            <div class="account-status-sub">支持远程 MCP（Streamable HTTP）与语义级 REST API；只认可独立签发的 Bearer Token，绝不泄露登录口令与系统密钥。</div>
          </div>
          <div class="agent-openapi-btns">
            <button type="button" class="btn btn-sm" id="agent-copy-openapi">复制 OpenAPI</button>
            <button type="button" class="btn btn-sm" id="agent-download-openapi">下载 OpenAPI</button>
          </div>
        </div>
        <div class="agent-endpoint-rows">
          <div class="agent-endpoint-row">
            <span class="agent-endpoint-label">远程 MCP</span>
            <code class="agent-endpoint-url">${escapeHtml(mcpEndpoint)}</code>
            <button type="button" class="btn btn-sm" data-agent-copy-url="${escapeHtml(mcpEndpoint)}">复制</button>
          </div>
          <div class="agent-endpoint-row">
            <span class="agent-endpoint-label">REST API</span>
            <code class="agent-endpoint-url">${escapeHtml(restEndpoint)}</code>
            <button type="button" class="btn btn-sm" data-agent-copy-url="${escapeHtml(restEndpoint)}">复制</button>
          </div>
        </div>
      </section>

      ${revealHtml}

      <form id="agent-create-form" class="agent-create-box">
        <div class="field-head">
          <span>签发项目级 Agent 令牌</span>
          <span class="account-status-sub">可随时切换读写权限或停用</span>
        </div>
        <div class="agent-create-grid">
          <div class="form-field">
            <label for="agent-new-label">令牌备注名称</label>
            <input
              id="agent-new-label"
              type="text"
              class="input-control"
              maxlength="60"
              placeholder="如：主线写作助手"
              value="${escapeHtml(state.draftLabel)}"
              required
            />
          </div>
          <div class="form-field">
            <label for="agent-new-project">授权范围（项目隔离）</label>
            <select id="agent-new-project" class="select-control">
              ${renderProjectOptions(state.draftProjectId)}
            </select>
          </div>
          <div class="form-field">
            <label for="agent-new-scope">读写权限</label>
            <select id="agent-new-scope" class="select-control">
              <option value="read" ${state.draftScope === 'read' ? 'selected' : ''}>仅只读查询（推荐）</option>
              <option value="read_write" ${state.draftScope === 'read_write' ? 'selected' : ''}>允许读写卡片</option>
            </select>
          </div>
          <div class="form-field agent-private-field">
            <label for="agent-new-private">私有笔记权限</label>
            <label class="agent-private-switch-box">
              <span class="switch-control">
                <input type="checkbox" id="agent-new-private" ${state.draftAllowPrivate ? 'checked' : ''} />
                <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
              </span>
              <span>允许读取私有剧透（<code>privateScale</code>）</span>
            </label>
          </div>
        </div>
        <div class="agent-create-foot">
          <span class="account-status-sub">单项目令牌会自动隔离其他书目；默认屏蔽仅作者可见的私有笔记。</span>
          <button
            type="submit"
            class="btn btn-sm btn-primary"
            id="agent-btn-create-token"
            ${!state.canPersist || state.creating ? 'disabled' : ''}
          >${state.creating ? '生成中…' : '生成 Agent 令牌'}</button>
        </div>
      </form>

      <section class="agent-tokens-section" aria-label="已签发令牌列表">
        <div class="field-head">
          <span>已签发令牌（${state.tokens.length} / 20）</span>
        </div>
        ${tokensHtml}
      </section>
    `;

    footEl.innerHTML = `
      <div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm" id="acct-btn-close">关闭</button>
      </div>
    `;

    bodyEl.scrollTop = prevScroll;
    bindEvents();
  };

  const patchToken = async (tokenId, patch, toastMsg) => {
    state.busyTokenId = tokenId;
    state.error = '';
    renderBody();
    const res = await apiFetch(`./api/integrations/agent/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
    state.busyTokenId = null;
    if (!res.ok) {
      state.error = res.data?.error || '更新 Agent 令牌失败';
      renderBody();
      return;
    }
    state.tokens = state.tokens.map((t) => (t.id === tokenId ? res.data.record : t));
    if (toastMsg) showToast?.(toastMsg);
    renderBody();
  };

  const revokeToken = async (tokenId) => {
    state.busyTokenId = tokenId;
    state.error = '';
    renderBody();
    const res = await apiFetch(`./api/integrations/agent/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE'
    });
    state.busyTokenId = null;
    state.pendingRevokeId = null;
    if (!res.ok) {
      state.error = res.data?.error || '吊销 Agent 令牌失败';
      renderBody();
      return;
    }
    state.tokens = state.tokens.filter((t) => t.id !== tokenId);
    showToast?.('已吊销该 Agent 令牌');
    renderBody();
  };

  const bindEvents = () => {
    bodyEl.querySelectorAll('[data-acct-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.acctTab;
        if (nextTab && nextTab !== 'agent') onSwitchTab?.(nextTab);
      });
    });

    document.getElementById('acct-btn-close')?.addEventListener('click', closeFn);

    bodyEl.querySelectorAll('[data-agent-copy-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        copyText(btn.dataset.agentCopyUrl, showToast, '接入地址已复制到剪贴板');
      });
    });

    document.getElementById('agent-copy-openapi')?.addEventListener('click', async () => {
      const res = await apiFetch('./api/integrations/agent/openapi', { method: 'GET' });
      if (!res.ok || !res.data) {
        showToast?.(res.data?.error || '获取 OpenAPI 规范失败', true);
        return;
      }
      await copyText(JSON.stringify(res.data, null, 2), showToast, 'OpenAPI 3.1 JSON 已复制到剪贴板');
    });

    document.getElementById('agent-download-openapi')?.addEventListener('click', async () => {
      const res = await apiFetch('./api/integrations/agent/openapi', { method: 'GET' });
      if (!res.ok || !res.data) {
        showToast?.(res.data?.error || '获取 OpenAPI 规范失败', true);
        return;
      }
      try {
        const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = 'card-workshop-openapi.json';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(blobUrl);
        showToast?.('已开始下载 card-workshop-openapi.json');
      } catch {
        showToast?.('当前环境无法直接下载，请点击「复制 OpenAPI」', true);
      }
    });

    document.getElementById('agent-new-label')?.addEventListener('input', (e) => {
      state.draftLabel = e.target.value;
    });
    document.getElementById('agent-new-project')?.addEventListener('change', (e) => {
      state.draftProjectId = e.target.value;
    });
    document.getElementById('agent-new-scope')?.addEventListener('change', (e) => {
      state.draftScope = e.target.value;
    });
    document.getElementById('agent-new-private')?.addEventListener('change', (e) => {
      state.draftAllowPrivate = Boolean(e.target.checked);
    });

    document.getElementById('agent-create-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.canPersist || state.creating) return;
      state.creating = true;
      state.error = '';
      renderBody();
      const res = await apiFetch('./api/integrations/agent/tokens', {
        method: 'POST',
        body: JSON.stringify({
          label: state.draftLabel.trim() || `${defaultProjTitle} Agent`,
          projectId: state.draftProjectId,
          scope: state.draftScope,
          allowPrivate: state.draftAllowPrivate
        })
      });
      state.creating = false;
      if (!res.ok) {
        state.error = res.data?.error || '签发 Agent 令牌失败';
        renderBody();
        return;
      }
      state.revealedToken = res.data.token || '';
      state.revealedRecord = res.data.record || null;
      state.snippetTab = 'mcp';
      if (res.data.record) {
        state.tokens = [...state.tokens, res.data.record];
      }
      showToast?.('Agent 令牌已签发，请及时复制保存');
      renderBody();
    });

    document.getElementById('agent-dismiss-revealed')?.addEventListener('click', () => {
      state.revealedToken = '';
      state.revealedRecord = null;
      renderBody();
    });

    document.getElementById('agent-copy-revealed-token')?.addEventListener('click', () => {
      copyText(state.revealedToken, showToast, 'Agent Token 已复制到剪贴板');
    });

    bodyEl.querySelectorAll('[data-agent-snippet]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextKind = btn.dataset.agentSnippet;
        if (!nextKind || nextKind === state.snippetTab) return;
        state.snippetTab = nextKind;
        renderBody();
      });
    });

    document.getElementById('agent-copy-snippet')?.addEventListener('click', () => {
      const code = buildSnippetText(state.snippetTab, {
        origin,
        tokenText: state.revealedToken,
        projectId: state.revealedRecord?.projectId || state.draftProjectId
      });
      copyText(code, showToast, '接入配置代码已复制到剪贴板');
    });

    bodyEl.querySelectorAll('[data-agent-change-project]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        patchToken(sel.dataset.agentChangeProject, { projectId: e.target.value }, '已更新令牌绑定项目');
      });
    });

    bodyEl.querySelectorAll('[data-agent-change-scope]').forEach((sel) => {
      sel.addEventListener('change', (e) => {
        patchToken(
          sel.dataset.agentChangeScope,
          { scope: e.target.value },
          e.target.value === 'read_write' ? '已切换为「允许读写」' : '已切换为「仅只读」'
        );
      });
    });

    bodyEl.querySelectorAll('[data-agent-toggle-private]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const allowPrivate = Boolean(e.target.checked);
        patchToken(
          chk.dataset.agentTogglePrivate,
          { allowPrivate },
          allowPrivate ? '已允许该令牌读取私有笔记' : '已关闭该令牌的私有笔记权限'
        );
      });
    });

    bodyEl.querySelectorAll('[data-agent-toggle-enabled]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const enabled = Boolean(e.target.checked);
        patchToken(chk.dataset.agentToggleEnabled, { enabled }, enabled ? '令牌已启用' : '令牌已停用');
      });
    });

    bodyEl.querySelectorAll('[data-agent-copy-template]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tok = state.tokens.find((t) => t.id === btn.dataset.agentCopyTemplate);
        const placeholder = tok ? `<请填入_${tok.prefix}_完整明文令牌>` : '<请填入_cw_ag_完整明文令牌>';
        const snippet = buildSnippetText('mcp', {
          origin,
          tokenText: placeholder,
          projectId: tok?.projectId
        });
        copyText(snippet, showToast, 'MCP 配置模板已复制（替换占位符为完整 Token 即可）');
      });
    });

    bodyEl.querySelectorAll('[data-agent-ask-revoke]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.pendingRevokeId = btn.dataset.agentAskRevoke;
        renderBody();
      });
    });

    bodyEl.querySelectorAll('[data-agent-cancel-revoke]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.pendingRevokeId = null;
        renderBody();
      });
    });

    bodyEl.querySelectorAll('[data-agent-confirm-revoke]').forEach((btn) => {
      btn.addEventListener('click', () => {
        revokeToken(btn.dataset.agentConfirmRevoke);
      });
    });
  };

  renderBody();

  apiFetch('./api/integrations/agent/tokens', { method: 'GET' }).then((res) => {
    if (typeof isActive === 'function' && !isActive()) return;
    state.loading = false;
    if (res.ok && res.data) {
      state.canPersist = Boolean(res.data.canPersist);
      state.tokens = Array.isArray(res.data.tokens) ? res.data.tokens : [];
    } else if (!res.ok) {
      state.error = res.data?.error || '读取 Agent 令牌配置失败';
    }
    renderBody();
  });
}
