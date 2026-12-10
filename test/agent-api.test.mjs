import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  AGENT_RATE_LIMIT_MAX_ATTEMPTS,
  checkAgentRateLimit,
  createAgentTokenRecord,
  extractBearerToken,
  recordAgentFailure,
  resetInMemoryAgentRateLimits,
  sanitizeAgentTokenForClient,
  verifyAgentBearerToken
} from '../lib/agent-auth.mjs';
import { handleApiRequest } from '../lib/router.mjs';
import { createEmptySnapshot } from '../lib/schema.mjs';
import { saveWorkspace } from '../lib/workspace-store.mjs';
import { createWorkshopServer } from '../server.mjs';
import worker from '../worker.mjs';

function createMemoryKv() {
  const map = new Map();
  return {
    rawMap: map,
    async get(key, type) {
      const val = map.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, val) {
      map.set(key, String(val));
    },
    async delete(key) {
      map.delete(key);
    }
  };
}

function createMemoryJsonStore(initial = null) {
  let doc = initial;
  return {
    kind: 'memory-json',
    async get() {
      return doc;
    },
    async put(next) {
      doc = next;
    }
  };
}

function createSeededWorkspace() {
  const emptyA = createEmptySnapshot();
  const emptyB = createEmptySnapshot();
  return {
    version: 1,
    activeProjectId: 'proj_alpha',
    projects: [
      { id: 'proj_alpha', title: '《潮汐档案》', subtitle: '甲书', source: 'primary' },
      { id: 'proj_beta', title: '《星港手记》', subtitle: '乙书', source: 'local' }
    ],
    projectData: {
      proj_alpha: {
        cards: {
          ...emptyA.cards,
          camp: [
            { id: 'camp_1', code: 'CAMP-1', title: '守灯同盟', stanceGoal: '守护海岸灯塔', maturity: '🟢 已锁定定稿' },
            { id: 'camp_2', code: 'CAMP-2', title: '海雾暗社', stanceGoal: '揭露旧港秘档', maturity: '🟡 暂定草案' }
          ],
          char: [
            {
              id: 'char_1',
              code: 'CHAR-1',
              title: '林青梧',
              alias: '测绘师',
              role: '主角',
              surfaceCampId: 'camp_1',
              actualCampId: 'camp_2',
              shiftTrigger: '第五章雨夜亮明海雾暗哨身份',
              publicIdentity: '东湾旧港水文测绘师',
              desireAndFear: '找出失踪兄长下落，怕连累师门',
              hiddenTruth: '暗中替海雾暗社核对沉船坐标',
              privateScale: '绝密剧透：铜钟夹层里藏着真航图',
              maturity: '🟢 已锁定定稿'
            }
          ],
          beat: [
            {
              id: 'beat_1',
              code: 'BEAT-1',
              title: '雾夜验图',
              order: 10,
              volume: '第一卷',
              worldTrack: '东湾主线',
              inWorldTime: '秋汛初三夜',
              draftStatus: '本地已成稿',
              charIds: ['char_1'],
              goalConflictOutcome: '码头交锋后各自保留试探底牌',
              maturity: '🟢 已锁定定稿'
            }
          ],
          clue: [
            {
              id: 'clue_1',
              code: 'CLUE-1',
              title: '半截铜锚',
              clueType: '剧情伏笔',
              priority: '宏观主线期待',
              surfaceVsTruth: '渔民误当普通废铜，实为当年戊七号船残件',
              plantedBeatIds: ['beat_1'],
              payoffBeatIds: [],
              charIds: ['char_1'],
              status: '已埋设待回收'
            }
          ]
        },
        dictionary: {
          realms: ['东湾', '外海'],
          volumes: ['第一卷'],
          worldTracks: ['东湾主线'],
          tabooWords: ['战力', '几重天']
        }
      },
      proj_beta: {
        cards: {
          ...emptyB.cards,
          char: [
            {
              id: 'char_beta_1',
              code: 'CHAR-1',
              title: '星港船长',
              publicIdentity: '只属于乙书的隐藏角色',
              privateScale: '乙书专属秘档',
              maturity: '🟢 已锁定定稿'
            }
          ]
        },
        dictionary: {
          realms: ['星港'],
          volumes: ['序卷'],
          worldTracks: ['主线'],
          tabooWords: ['禁词乙']
        }
      }
    },
    appearance: { global: null, overrides: {} }
  };
}

async function seedTestContext() {
  const kv = createMemoryKv();
  const runtimeStore = createMemoryJsonStore(null);
  const workspaceStore = createMemoryJsonStore(null);
  const env = {
    WORKSHOP_PASSWORD: 'StrongAgent!Password1',
    SESSION_SECRET: 'agent-test-secret-key-2026',
    WORKSHOP_KV: kv
  };
  const opts = {
    runtimeConfigStore: runtimeStore,
    workspaceStore,
    readLocalSnapshot: async () => createEmptySnapshot()
  };

  await saveWorkspace(env, opts, createSeededWorkspace(), { force: true });

  const loginRes = await handleApiRequest(
    new Request('https://novel.example.com/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'StrongAgent!Password1' })
    }),
    env,
    opts
  );
  assert.equal(loginRes.status, 200);
  const cookie = loginRes.headers.get('set-cookie').split(';')[0];

  return { kv, env, opts, cookie };
}

function listenServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

const tempDirs = [];

describe('agent tokens, project isolation, privacy guard, REST API & MCP protocol', () => {
  beforeEach(() => resetInMemoryAgentRateLimits());
  afterEach(async () => {
    resetInMemoryAgentRateLimits();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('mints salted SHA-256 tokens, never leaks salt/hash, and enforces agent rate limiting', async () => {
    const { record, token } = await createAgentTokenRecord({
      label: 'Test Book Bot',
      projectId: 'proj_alpha',
      scope: 'read',
      allowPrivate: false
    });
    assert.ok(token.startsWith('cw_ag_'));
    assert.ok(!JSON.stringify(record).includes(token));

    const clientView = sanitizeAgentTokenForClient(record);
    assert.equal(clientView.salt, undefined);
    assert.equal(clientView.hash, undefined);
    assert.equal(clientView.projectId, 'proj_alpha');
    assert.equal(clientView.scope, 'read');
    assert.equal(clientView.allowPrivate, false);

    const good = await verifyAgentBearerToken(token, [record]);
    assert.equal(good.ok, true);
    assert.equal(good.tokenRecord.id, record.id);

    const bad = await verifyAgentBearerToken('cw_ag_00000000_invalidsecretvalue1234', [record]);
    assert.equal(bad.ok, false);

    const disabled = await verifyAgentBearerToken(token, [{ ...record, enabled: false }]);
    assert.equal(disabled.ok, false);

    const mockReq = new Request('https://novel.example.com/api/mcp', {
      headers: {
        Authorization: `Bearer ${token}`,
        'cf-connecting-ip': '198.51.100.77'
      }
    });
    assert.equal(extractBearerToken(mockReq), token);

    const kv = createMemoryKv();
    const env = { WORKSHOP_KV: kv };
    for (let i = 0; i < AGENT_RATE_LIMIT_MAX_ATTEMPTS; i += 1) {
      await recordAgentFailure(mockReq, env, 1_000_000);
    }
    const rl = await checkAgentRateLimit(mockReq, env, 1_000_500);
    assert.equal(rl.allowed, false);
    assert.ok(rl.retryAfterSeconds > 0);
  });

  it('enforces Bearer-only auth (rejects cookies), supports CORS preflight, and blocks brute-force probes', async () => {
    const { env, opts, cookie } = await seedTestContext();

    // Missing Bearer even with valid browser Cookie must return 401
    const cookieAttempt = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/projects', {
        method: 'GET',
        headers: { Cookie: cookie }
      }),
      env,
      opts
    );
    assert.equal(cookieAttempt.status, 401);
    assert.match(cookieAttempt.headers.get('www-authenticate') || '', /^Bearer /);

    // CORS preflight succeeds cleanly without Access-Control-Allow-Credentials
    const preflight = await handleApiRequest(
      new Request('https://novel.example.com/api/mcp', {
        method: 'OPTIONS',
        headers: { Origin: 'https://cursor.example' }
      }),
      env,
      opts
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.equal(preflight.headers.get('access-control-allow-credentials'), null);

    // Cross-origin POST with Bearer bypasses browser Origin CSRF block and enforces Bearer auth rate-limit
    for (let i = 0; i < AGENT_RATE_LIMIT_MAX_ATTEMPTS; i += 1) {
      const bad = await handleApiRequest(
        new Request('https://novel.example.com/api/mcp', {
          method: 'POST',
          headers: {
            Origin: 'https://agent-runner.example',
            Authorization: 'Bearer cw_ag_11111111_wrongtoken0000000000000',
            'cf-connecting-ip': '203.0.113.88'
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
        }),
        env,
        opts
      );
      assert.equal(bad.status, 401);
    }

    const locked = await handleApiRequest(
      new Request('https://novel.example.com/api/mcp', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer cw_ag_11111111_wrongtoken0000000000000',
          'cf-connecting-ip': '203.0.113.88'
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
      }),
      env,
      opts
    );
    assert.equal(locked.status, 429);
  });

  it('enforces project-level isolation, dynamic read/read_write & allowPrivate toggles, and full REST + OpenAPI endpoints', async () => {
    const { env, opts, cookie } = await seedTestContext();

    // 1. Issue a project-scoped read-only token (allowPrivate=false) for proj_alpha
    const mintRes = await handleApiRequest(
      new Request('https://novel.example.com/api/integrations/agent/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          label: '甲书只读',
          projectId: 'proj_alpha',
          scope: 'read',
          allowPrivate: false
        })
      }),
      env,
      opts
    );
    assert.equal(mintRes.status, 201);
    const mintData = await mintRes.json();
    const token = mintData.token;
    const tokenId = mintData.record.id;
    assert.ok(token.startsWith('cw_ag_'));

    // Token list must mask secrets
    const listTokRes = await handleApiRequest(
      new Request('https://novel.example.com/api/integrations/agent/tokens', {
        headers: { Cookie: cookie }
      }),
      env,
      opts
    );
    const listTokJson = await listTokRes.json();
    assert.equal(listTokJson.tokens.length, 1);
    assert.equal(JSON.stringify(listTokJson).includes(token), false);

    // 2. REST projects only exposes proj_alpha (hides proj_beta)
    const projRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/projects', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    assert.equal(projRes.status, 200);
    const projJson = await projRes.json();
    assert.equal(projJson.projects.length, 1);
    assert.equal(projJson.projects[0].id, 'proj_alpha');

    // Explicitly querying proj_beta is blocked with 403
    const crossProj = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/cards?projectId=proj_beta', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    assert.equal(crossProj.status, 403);

    // 3. Privacy check: privateScale must be stripped and unsearchable when allowPrivate=false
    const privateSearch = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/cards?q=铜钟夹层', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    const privateSearchJson = await privateSearch.json();
    assert.equal(privateSearchJson.total, 0);

    const cardRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/cards/char_1', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    const cardJson = await cardRes.json();
    assert.equal(cardJson.card.title, '林青梧');
    assert.equal(cardJson.card.privateScale, undefined);

    // 4. Read-only token blocks POST /cards (403), schema hides private fields, timeline/diagnostics/taboo/openapi work
    const writeBlocked = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ typeKey: 'char', fields: { title: '偷写人物' } })
      }),
      env,
      opts
    );
    assert.equal(writeBlocked.status, 403);

    const openapiRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/openapi.json', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    const openapiJson = await openapiRes.json();
    assert.equal(openapiJson.servers[0].url, 'https://novel.example.com');

    const tabooRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/check-taboo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ text: '他的战力突破了几重天' })
      }),
      env,
      opts
    );
    const tabooJson = await tabooRes.json();
    assert.equal(tabooJson.passed, false);
    assert.equal(tabooJson.hitCount, 2);

    const diagRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/diagnostics', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    const diagJson = await diagRes.json();
    assert.equal(diagJson.unresolvedClues.length, 1);
    assert.equal(diagJson.doubleAgents.length, 1);

    const timelineRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/timeline?mode=narrative', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    const timelineJson = await timelineRes.json();
    assert.equal(timelineJson.beats.length, 1);
    assert.equal(timelineJson.beats[0].plantedClues[0].id, 'clue_1');

    // 5. Toggle token to read_write + allowPrivate=true via PATCH -> takes effect immediately
    const patchTokRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/integrations/agent/tokens/${tokenId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ scope: 'read_write', allowPrivate: true })
      }),
      env,
      opts
    );
    assert.equal(patchTokRes.status, 200);

    const cardWithPrivate = await (
      await handleApiRequest(
        new Request('https://novel.example.com/api/agent/v1/cards/char_1', {
          headers: { Authorization: `Bearer ${token}` }
        }),
        env,
        opts
      )
    ).json();
    assert.match(cardWithPrivate.card.privateScale, /铜钟夹层/);

    // Create card + update card with appendBody
    const createRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          typeKey: 'beat',
          fields: { title: '暗渠交锋', volume: '第一卷' },
          body: '初稿备忘'
        })
      }),
      env,
      opts
    );
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    assert.equal(createdJson.card.order, 20);

    const updateRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/agent/v1/cards/${createdJson.card.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          fields: { draftStatus: '本地草稿中' },
          appendBody: '追加第二段场记'
        })
      }),
      env,
      opts
    );
    assert.equal(updateRes.status, 200);
    const updatedJson = await updateRes.json();
    assert.equal(updatedJson.card.draftStatus, '本地草稿中');
    assert.match(updatedJson.card.body, /初稿备忘/);
    assert.match(updatedJson.card.body, /追加第二段场记/);

    // 6. Revoke token -> immediate 401
    const delRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/integrations/agent/tokens/${tokenId}`, {
        method: 'DELETE',
        headers: { Cookie: cookie }
      }),
      env,
      opts
    );
    assert.equal(delRes.status, 200);

    const postRevoke = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/projects', {
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    assert.equal(postRevoke.status, 401);
  });

  it('serves remote MCP JSON-RPC (initialize, tools/list, tools/call, resources/read) and hides write tools in read-only mode', async () => {
    const { env, opts, cookie } = await seedTestContext();

    const mintRes = await handleApiRequest(
      new Request('https://novel.example.com/api/integrations/agent/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ label: 'MCP 客户端', projectId: '*', scope: 'read', allowPrivate: false })
      }),
      env,
      opts
    );
    const { token, record } = await mintRes.json();

    const mcpCall = async (payload) =>
      handleApiRequest(
        new Request('https://novel.example.com/api/mcp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://claude.ai',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify(payload)
        }),
        env,
        opts
      );

    const getMethod = await handleApiRequest(
      new Request('https://novel.example.com/api/mcp', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` }
      }),
      env,
      opts
    );
    assert.equal(getMethod.status, 405);

    const initRes = await mcpCall({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', clientInfo: { name: 'test-agent' } }
    });
    assert.equal(initRes.status, 200);
    const initJson = await initRes.json();
    assert.equal(initJson.result.serverInfo.name, 'novel-card-workshop');

    const notifRes = await mcpCall({ jsonrpc: '2.0', method: 'notifications/initialized' });
    assert.equal(notifRes.status, 202);

    // Read-only tools list excludes create_card & update_card
    const toolsReadJson = await (await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    const readToolNames = toolsReadJson.result.tools.map((t) => t.name);
    assert.ok(readToolNames.includes('search_cards'));
    assert.equal(readToolNames.includes('create_card'), false);

    // Switch to read_write -> write tools appear immediately and work end-to-end
    await handleApiRequest(
      new Request(`https://novel.example.com/api/integrations/agent/tokens/${record.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ scope: 'read_write' })
      }),
      env,
      opts
    );

    const toolsRwJson = await (await mcpCall({ jsonrpc: '2.0', id: 3, method: 'tools/list' })).json();
    const rwToolNames = toolsRwJson.result.tools.map((t) => t.name);
    assert.ok(rwToolNames.includes('create_card'));
    assert.ok(rwToolNames.includes('update_card'));

    const callCreateJson = await (
      await mcpCall({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: {
          name: 'create_card',
          arguments: {
            projectId: 'proj_beta',
            typeKey: 'loc',
            fields: { title: '灰港旧灯塔', realm: '星港' }
          }
        }
      })
    ).json();
    assert.equal(callCreateJson.result.isError, undefined);
    assert.equal(callCreateJson.result.structuredContent.card.title, '灰港旧灯塔');

    const resListJson = await (await mcpCall({ jsonrpc: '2.0', id: 5, method: 'resources/list' })).json();
    assert.ok(resListJson.result.resources.some((r) => r.uri === 'workshop://project/proj_alpha/schema'));

    const resReadJson = await (
      await mcpCall({
        jsonrpc: '2.0',
        id: 6,
        method: 'resources/read',
        params: { uri: 'workshop://project/proj_beta/diagnostics' }
      })
    ).json();
    const diagPayload = JSON.parse(resReadJson.result.contents[0].text);
    assert.equal(diagPayload.project.id, 'proj_beta');
  });

  it('runs end-to-end over real local HTTP server.mjs and Cloudflare worker.mjs entrypoint', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-agent-e2e-'));
    tempDirs.push(tmpDir);
    const server = await createWorkshopServer({ DATA_DIR: tmpDir, HOST: '127.0.0.1', PORT: '0' });
    const baseUrl = await listenServer(server);

    try {
      // Unauthenticated request to Agent endpoint must return 401 even on local loopback
      const noTok = await fetch(`${baseUrl}/api/agent/v1/projects`);
      assert.equal(noTok.status, 401);

      // Local web session issues token -> Agent uses token over real HTTP
      const mintRes = await fetch(`${baseUrl}/api/integrations/agent/tokens`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: '本地写作脚本', projectId: 'proj_default', scope: 'read_write' })
      });
      assert.equal(mintRes.status, 201);
      const { token } = await mintRes.json();

      const createRes = await fetch(`${baseUrl}/api/agent/v1/cards`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          typeKey: 'char',
          fields: { title: '沈夜雨', publicIdentity: '本地服新增角色' }
        })
      });
      assert.equal(createRes.status, 201);

      const mcpRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 9,
          method: 'tools/call',
          params: { name: 'search_cards', arguments: { q: '沈夜雨' } }
        })
      });
      assert.equal(mcpRes.status, 200);
      const mcpJson = await mcpRes.json();
      assert.equal(mcpJson.result.structuredContent.items[0].title, '沈夜雨');

      const openapiLocal = await (
        await fetch(`${baseUrl}/api/agent/v1/openapi.json`, {
          headers: { Authorization: `Bearer ${token}` }
        })
      ).json();
      assert.equal(openapiLocal.servers[0].url, baseUrl);
    } finally {
      await closeServer(server);
    }

    // Also smoke-check Cloudflare worker.fetch entrypoint routing
    const workerRes = await worker.fetch(
      new Request('https://novel.example.com/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
      }),
      {
        WORKSHOP_PASSWORD: 'StrongWorkerPassword!1',
        SESSION_SECRET: 'worker-secret-2026',
        ASSETS: { fetch: async () => new Response('ok') }
      }
    );
    assert.equal(workerRes.status, 401);
    assert.equal(workerRes.headers.get('access-control-allow-origin'), '*');
  });

  it('exposes project-isolated Part/Volume/Chapter outline & chapter plot over MCP and REST with privacy guard', async () => {
    const { env, opts, cookie } = await seedTestContext();

    // 1. Issue a read-only token (allowPrivate=false) for proj_alpha and a read_write token for proj_alpha
    const mintRead = await (
      await handleApiRequest(
        new Request('https://novel.example.com/api/integrations/agent/tokens', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            label: '卷章只读',
            projectId: 'proj_alpha',
            scope: 'read',
            allowPrivate: false
          })
        }),
        env,
        opts
      )
    ).json();

    const mintWrite = await (
      await handleApiRequest(
        new Request('https://novel.example.com/api/integrations/agent/tokens', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({
            label: '卷章读写',
            projectId: 'proj_alpha',
            scope: 'read_write',
            allowPrivate: false
          })
        }),
        env,
        opts
      )
    ).json();

    const readTok = mintRead.token;
    const writeTok = mintWrite.token;

    // Read-only token must block POST /outline/nodes & PATCH /chapters/* and hide write tools in MCP
    const blockedNode = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/outline/nodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readTok}` },
        body: JSON.stringify({ kind: 'part', title: '未授权新建部' })
      }),
      env,
      opts
    );
    assert.equal(blockedNode.status, 403);

    const readToolsList = await (
      await handleApiRequest(
        new Request('https://novel.example.com/api/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readTok}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
        }),
        env,
        opts
      )
    ).json();
    const readToolNames = readToolsList.result.tools.map((t) => t.name);
    assert.ok(readToolNames.includes('get_outline'));
    assert.ok(readToolNames.includes('get_chapter'));
    assert.equal(readToolNames.includes('update_chapter_plot'), false);

    // 2. Write token creates Part -> Volume -> Chapter via REST & MCP
    const partRes = await (
      await handleApiRequest(
        new Request('https://novel.example.com/api/agent/v1/outline/nodes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writeTok}` },
          body: JSON.stringify({ kind: 'part', title: '第一部·海雾' })
        }),
        env,
        opts
      )
    ).json();
    assert.equal(partRes.created, true);

    const volRes = await (
      await handleApiRequest(
        new Request('https://novel.example.com/api/agent/v1/outline/nodes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writeTok}` },
          body: JSON.stringify({ kind: 'volume', parentId: partRes.node.id, title: '第一卷·暗潮' })
        }),
        env,
        opts
      )
    ).json();
    assert.equal(volRes.created, true);

    const chMcpRes = await (
      await handleApiRequest(
        new Request('https://novel.example.com/api/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writeTok}` },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
              name: 'upsert_outline_node',
              arguments: {
                kind: 'chapter',
                parentId: volRes.node.id,
                title: '雨夜闯钟楼',
                status: '排卡中'
              }
            }
          })
        }),
        env,
        opts
      )
    ).json();
    const chId = chMcpRes.result.structuredContent.node.id;

    // 3. Patch chapter with cardSlots (char_1 has privateScale), scenes, hook, taboo word check & syncToBeat=true
    const patchRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/agent/v1/chapters/${encodeURIComponent(chId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writeTok}` },
        body: JSON.stringify({
          addSlots: [
            { typeKey: 'char', cardId: 'char_1', roleNote: '主角强闯暗阁' },
            { typeKey: 'clue', cardId: 'clue_1', roleNote: '本章埋下铜铃来历', clueAction: 'plant' }
          ],
          scenes: [
            {
              title: '场一 · 阁楼试探',
              cardRefs: [{ typeKey: 'char', cardId: 'char_1' }],
              plot: '林青梧展示战力试探机关。',
              turn: '暗闸突然启动'
            }
          ],
          hook: '钟楼深处传来第二次倒响。',
          syncToBeat: true
        })
      }),
      env,
      opts
    );
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.beatSync.created, true);

    // Creating a new card afterward must NOT wipe the outline
    const newCardRes = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${writeTok}` },
        body: JSON.stringify({ typeKey: 'loc', fields: { title: '北堤水闸' } })
      }),
      env,
      opts
    );
    assert.equal(newCardRes.status, 201);

    // 4. GET /chapters/:id via readTok (allowPrivate=false): returns hydrated char_1 WITHOUT privateScale & detects taboo "战力"
    const getChRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/agent/v1/chapters/${encodeURIComponent(chId)}`, {
        headers: { Authorization: `Bearer ${readTok}` }
      }),
      env,
      opts
    );
    assert.equal(getChRes.status, 200);
    const getChJson = await getChRes.json();
    assert.equal(getChJson.chapter.title, '雨夜闯钟楼');
    assert.equal(getChJson.slottedCards[0].card.title, '林青梧');
    assert.equal(getChJson.slottedCards[0].card.privateScale, undefined);
    assert.equal(getChJson.tabooCheck.ok, false);
    assert.ok(getChJson.tabooCheck.hits.some((h) => h.word === '战力'));
    assert.equal(getChJson.linkedBeat.title, '雨夜闯钟楼');

    // Cross-project isolation check
    const crossOutline = await handleApiRequest(
      new Request('https://novel.example.com/api/agent/v1/outline?projectId=proj_beta', {
        headers: { Authorization: `Bearer ${readTok}` }
      }),
      env,
      opts
    );
    assert.equal(crossOutline.status, 403);

    // Delete chapter node
    const delRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/agent/v1/outline/nodes/chapter/${encodeURIComponent(chId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${writeTok}` }
      }),
      env,
      opts
    );
    assert.equal(delRes.status, 200);
  });
});
