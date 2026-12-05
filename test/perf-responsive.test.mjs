import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from '../lib/router.mjs';
import { createEmptySnapshot } from '../lib/schema.mjs';
import { saveWorkspace } from '../lib/workspace-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function createSessionTrackingD1({ simulateUninitialized = false } = {}) {
  let tablesCreated = !simulateUninitialized;
  const meta = new Map();
  const projects = new Map();
  const media = new Map();
  const stats = {
    ddlRuns: 0,
    batchCalls: 0,
    metaSelects: 0,
    projectSelects: 0,
    withSessionCalls: []
  };

  function makeExecutor(bookmarkState = { value: 'bm_initial' }) {
    const makeStmt = (sql) => {
      let args = [];
      const s = sql.trim();
      const stmt = {
        bind(...params) {
          args = params;
          return stmt;
        },
        async run() {
          if (s.startsWith('CREATE TABLE') || s.startsWith('CREATE INDEX')) {
            stats.ddlRuns += 1;
            tablesCreated = true;
            return { success: true };
          }
          if (!tablesCreated) {
            throw new Error('D1_ERROR: no such table: workshop_projects');
          }
          if (s.startsWith('INSERT INTO workshop_projects')) {
            projects.set(args[0], {
              id: args[0],
              sort_order: args[1],
              title: args[2],
              seal: args[3],
              subtitle: args[4],
              cover_media_id: args[5],
              source: args[6],
              created_at: args[7],
              updated_at: args[8],
              encrypted_payload: args[9]
            });
            bookmarkState.value = `bm_write_${projects.size}_${Date.now()}`;
            return { success: true };
          }
          if (s.startsWith('DELETE FROM workshop_projects WHERE id =')) {
            projects.delete(args[0]);
            return { success: true };
          }
          if (s.startsWith('INSERT INTO workshop_meta')) {
            meta.set(args[0], { key: args[0], value: args[1], updated_at: args[2] });
            return { success: true };
          }
          return { success: true };
        },
        async all() {
          if (!tablesCreated) {
            throw new Error('D1_ERROR: no such table: workshop_meta');
          }
          if (s.includes('FROM workshop_meta')) {
            stats.metaSelects += 1;
            return { results: Array.from(meta.values()) };
          }
          if (s.includes('SELECT id FROM workshop_projects')) {
            return { results: Array.from(projects.values()).map((r) => ({ id: r.id })) };
          }
          if (s.includes('FROM workshop_projects')) {
            stats.projectSelects += 1;
            const sorted = Array.from(projects.values()).sort((a, b) => a.sort_order - b.sort_order);
            return { results: sorted };
          }
          if (s.includes('FROM workshop_media')) {
            return { results: Array.from(media.values()) };
          }
          return { results: [] };
        }
      };
      return stmt;
    };

    return {
      prepare: (sql) => makeStmt(sql),
      async batch(stmts) {
        stats.batchCalls += 1;
        const out = [];
        for (const st of stmts) out.push(await st.run());
        return out;
      },
      getBookmark() {
        return bookmarkState.value;
      }
    };
  }

  const rootExec = makeExecutor({ value: 'bm_root' });
  return {
    _stats: stats,
    prepare: rootExec.prepare,
    batch: rootExec.batch,
    withSession(constraint = 'first-unconstrained') {
      stats.withSessionCalls.push(constraint);
      const bm = { value: constraint && constraint.startsWith('bm_') ? constraint : `bm_session_${stats.withSessionCalls.length}` };
      return makeExecutor(bm);
    }
  };
}

function createMockKv() {
  const map = new Map();
  return {
    async get(key, type) {
      if (!map.has(key)) return null;
      const val = map.get(key);
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, val) {
      map.set(key, String(val));
    }
  };
}

async function loginCookie(env) {
  const res = await handleApiRequest(
    new Request('https://novel.example.com/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: env.WORKSHOP_PASSWORD })
    }),
    env
  );
  return res.headers.get('set-cookie').split(';')[0];
}

describe('startup performance, D1 sessions, bootstrap short-circuit & responsive assets', () => {
  it('enforces Fail-Closed on /api/bootstrap, combines startup payload, and short-circuits unchanged revisions', async () => {
    const db = createSessionTrackingD1({ simulateUninitialized: false });
    const kv = createMockKv();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!BootstrapPassword1',
      SESSION_SECRET: 'bootstrap-secret-2026',
      WORKSHOP_KV: kv,
      WORKSHOP_DB: db
    };

    const unauth = await handleApiRequest(new Request('https://novel.example.com/api/bootstrap'), env);
    assert.equal(unauth.status, 200);
    const unauthJson = await unauth.json();
    assert.equal(unauthJson.authenticated, false);
    assert.equal(unauthJson.authRequired, true);
    assert.equal(unauthJson.workspaceResult, undefined);
    assert.equal(unauthJson.snapshot, undefined);

    // Seed workspace via saveWorkspace (uses first-primary session)
    const saved = await saveWorkspace(
      env,
      {},
      {
        activeProjectId: 'proj_default',
        projects: [{ id: 'proj_default', title: '《槐安有客来》', source: 'primary' }],
        projectData: {
          proj_default: {
            cards: { ...createEmptySnapshot().cards, char: [{ id: 'c1', title: '宋哥' }] },
            dictionary: { realms: ['槐安镇'], volumes: [], worldTracks: [], tabooWords: [] }
          }
        }
      },
      { expectedRevision: 0 }
    );
    assert.equal(saved.ok, true);
    assert.equal(db._stats.ddlRuns, 0);
    assert.equal(db._stats.withSessionCalls[0], 'first-primary');
    assert.ok(saved.d1Bookmark);

    const cookie = await loginCookie(env);
    db._stats.metaSelects = 0;
    db._stats.projectSelects = 0;
    db._stats.withSessionCalls.length = 0;

    // 1. Cold bootstrap without knownRevision fetches meta + projects in one request
    const fullBoot = await handleApiRequest(
      new Request('https://novel.example.com/api/bootstrap', {
        headers: { Cookie: cookie }
      }),
      env
    );
    assert.equal(fullBoot.status, 200);
    const fullJson = await fullBoot.json();
    assert.equal(fullJson.authenticated, true);
    assert.equal(fullJson.mode, 'cloud-d1');
    assert.equal(fullJson.workspaceResult.unchanged, false);
    assert.equal(fullJson.workspaceResult.workspace.revision, 1);
    assert.equal(fullJson.workspaceResult.workspace.projectData.proj_default.cards.char[0].title, '宋哥');
    assert.ok(fullJson.snapshot);
    assert.ok(fullJson.d1Bookmark);
    assert.equal(db._stats.ddlRuns, 0);
    assert.equal(db._stats.withSessionCalls[0], 'first-unconstrained');
    assert.equal(db._stats.projectSelects, 1);

    // 2. Warm bootstrap with matching knownRevision + X-D1-Bookmark skips workshop_projects completely
    db._stats.metaSelects = 0;
    db._stats.projectSelects = 0;
    db._stats.withSessionCalls.length = 0;

    const warmBoot = await handleApiRequest(
      new Request('https://novel.example.com/api/bootstrap?knownRevision=1', {
        headers: {
          Cookie: cookie,
          'X-D1-Bookmark': fullJson.d1Bookmark
        }
      }),
      env
    );
    assert.equal(warmBoot.status, 200);
    const warmJson = await warmBoot.json();
    assert.equal(warmJson.workspaceResult.unchanged, true);
    assert.equal(warmJson.workspaceResult.revision, 1);
    assert.equal(warmJson.workspaceResult.workspace, null);
    assert.equal(db._stats.metaSelects, 1);
    assert.equal(db._stats.projectSelects, 0);
    assert.equal(db._stats.withSessionCalls[0], fullJson.d1Bookmark);
  });

  it('lazily initializes uninitialized D1 schema in a single batch and avoids DDL thereafter', async () => {
    const db = createSessionTrackingD1({ simulateUninitialized: true });
    const kv = createMockKv();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!LazySchemaPassword1',
      SESSION_SECRET: 'lazy-schema-secret-2026',
      WORKSHOP_KV: kv,
      WORKSHOP_DB: db
    };
    const cookie = await loginCookie(env);

    const firstBoot = await handleApiRequest(
      new Request('https://novel.example.com/api/bootstrap', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(firstBoot.status, 200);
    const firstJson = await firstBoot.json();
    assert.equal(firstJson.workspaceResult.exists, false);
    assert.equal(db._stats.batchCalls, 1);
    assert.equal(db._stats.ddlRuns, 4);

    // Subsequent calls execute 0 DDL statements
    const secondBoot = await handleApiRequest(
      new Request('https://novel.example.com/api/bootstrap', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(secondBoot.status, 200);
    assert.equal(db._stats.batchCalls, 1);
    assert.equal(db._stats.ddlRuns, 4);
  });

  it('ships modulepreload hints, boot skeleton, SWR Service Worker, scoped wrangler config, and responsive CSS', async () => {
    const html = await fs.readFile(path.join(rootDir, 'public/index.html'), 'utf8');
    assert.match(html, /rel="modulepreload"\s+href="\.\/js\/app\.js"/);
    assert.match(html, /rel="modulepreload"\s+href="\.\/js\/views\/overview\.js"/);
    assert.match(html, /class="boot-skeleton"/);
    assert.doesNotMatch(html, /fonts\.googleapis\.com/);

    const sw = await fs.readFile(path.join(rootDir, 'public/sw.js'), 'utf8');
    assert.match(sw, /revalidateCache\(/);
    assert.match(sw, /event\.waitUntil\(networkPromise\)/);
    assert.doesNotMatch(sw, /icon-512\.png/);
    assert.doesNotMatch(sw, /icon-maskable-512\.png/);

    const css = await fs.readFile(path.join(rootDir, 'public/styles/workshop.css'), 'utf8');
    assert.match(css, /\.workspace-inner\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*1480px;[^}]*margin-inline:\s*auto;/s);
    assert.match(css, /@media\s*\(min-width:\s*1680px\)/);
    assert.match(css, /@media\s*\(max-width:\s*1100px\)/);
    assert.match(css, /@media\s*\(max-width:\s*640px\)/);
    assert.match(css, /\.boot-skeleton\s*\{/);

    const wranglerRaw = await fs.readFile(path.join(rootDir, 'wrangler.jsonc'), 'utf8');
    assert.match(wranglerRaw, /"run_worker_first":\s*\[\s*"\/api\/\*"\s*,\s*"\/api"\s*\]/);
  });
});
