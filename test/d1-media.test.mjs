import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from '../lib/router.mjs';
import { createEmptySnapshot } from '../lib/schema.mjs';
import { saveWorkspace } from '../lib/workspace-store.mjs';
import { ALLOWED_IMAGE_MIMES, detectImageMime } from '../lib/media-store.mjs';

function createMockD1Database() {
  const meta = new Map();
  const projects = new Map();
  const media = new Map();
  const revisions = new Map();
  const stats = { projectUpserts: 0, globalAppearanceWrites: 0 };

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
          return { success: true };
        }
        if (s.startsWith('INSERT INTO workshop_revisions')) {
          const rev = Number(args[0]);
          if (revisions.has(rev)) {
            throw new Error(`UNIQUE constraint failed: workshop_revisions.rev (${rev})`);
          }
          revisions.set(rev, args[1]);
          return { success: true };
        }
        if (s.startsWith('INSERT OR IGNORE INTO workshop_revisions')) {
          const rev = Number(args[0]);
          if (!revisions.has(rev)) revisions.set(rev, args[1]);
          return { success: true };
        }
        if (s.startsWith('INSERT INTO workshop_projects')) {
          stats.projectUpserts += 1;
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
          return { success: true };
        }
        if (s.startsWith('DELETE FROM workshop_projects WHERE id =')) {
          projects.delete(args[0]);
          return { success: true };
        }
        if (s.startsWith('INSERT INTO workshop_meta')) {
          if (args[0] === 'global_appearance_enc') {
            stats.globalAppearanceWrites += 1;
          }
          meta.set(args[0], { key: args[0], value: args[1], updated_at: args[2] });
          return { success: true };
        }
        if (s.startsWith('INSERT INTO workshop_media')) {
          media.set(args[0], {
            id: args[0],
            project_id: args[1],
            card_id: args[2],
            role: args[3],
            mime_type: args[4],
            size_bytes: args[5],
            width: args[6],
            height: args[7],
            caption: args[8],
            r2_key: args[9],
            created_at: args[10]
          });
          return { success: true };
        }
        if (s.startsWith('UPDATE workshop_media SET project_id =')) {
          const row = media.get(args[1]);
          if (row) row.project_id = args[0];
          return { success: true };
        }
        if (s.startsWith('DELETE FROM workshop_media WHERE id =')) {
          media.delete(args[0]);
          return { success: true };
        }
        if (s.startsWith('DELETE FROM workshop_media WHERE project_id =')) {
          for (const [k, row] of media.entries()) {
            if (row.project_id === args[0]) media.delete(k);
          }
          return { success: true };
        }
        return { success: true };
      },
      async all() {
        if (s.includes('FROM workshop_meta')) {
          return { results: Array.from(meta.values()) };
        }
        if (s.includes('SELECT id FROM workshop_projects')) {
          return { results: Array.from(projects.values()).map((r) => ({ id: r.id })) };
        }
        if (s.includes('FROM workshop_projects')) {
          const sorted = Array.from(projects.values()).sort((a, b) => a.sort_order - b.sort_order);
          return { results: sorted };
        }
        if (s.includes('FROM workshop_media WHERE project_id =')) {
          const rows = Array.from(media.values())
            .filter((r) => r.project_id === args[0])
            .map((r) => ({ id: r.id, r2_key: r.r2_key }));
          return { results: rows };
        }
        if (s.includes('FROM workshop_media') && s.includes('SUM(size_bytes)')) {
          let count = 0;
          let totalBytes = 0;
          for (const row of media.values()) {
            count += 1;
            totalBytes += Number(row.size_bytes) || 0;
          }
          return { results: [{ count, total_bytes: totalBytes }] };
        }
        return { results: [] };
      }
    };
    return stmt;
  };

  return {
    _meta: meta,
    _projects: projects,
    _media: media,
    _revisions: revisions,
    _stats: stats,
    prepare: (sql) => makeStmt(sql),
    async batch(stmts) {
      const snapMeta = new Map(meta);
      const snapProj = new Map(projects);
      const snapMedia = new Map(media);
      const snapRev = new Map(revisions);
      try {
        const out = [];
        for (const st of stmts) out.push(await st.run());
        return out;
      } catch (err) {
        meta.clear();
        for (const [k, v] of snapMeta) meta.set(k, v);
        projects.clear();
        for (const [k, v] of snapProj) projects.set(k, v);
        media.clear();
        for (const [k, v] of snapMedia) media.set(k, v);
        revisions.clear();
        for (const [k, v] of snapRev) revisions.set(k, v);
        throw err;
      }
    }
  };
}

function createMockKv() {
  const map = new Map();
  return {
    _map: map,
    async get(key, type) {
      if (!map.has(key)) return null;
      const val = map.get(key);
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

function createMockR2() {
  const objs = new Map();
  return {
    _objs: objs,
    async put(key, body, opts = {}) {
      const u8 = body instanceof Uint8Array ? body : new Uint8Array(body);
      objs.set(key, {
        bytes: u8,
        httpMetadata: opts.httpMetadata || {},
        customMetadata: opts.customMetadata || {},
        httpEtag: `"etag_${u8.byteLength}"`,
        size: u8.byteLength,
        async arrayBuffer() {
          return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
        }
      });
    },
    async get(key) {
      return objs.get(key) || null;
    },
    async delete(keys) {
      const arr = Array.isArray(keys) ? keys : [keys];
      for (const k of arr) objs.delete(k);
    }
  };
}

function createTinyWebP() {
  // Minimal valid RIFF....WEBP VP8L signature bytes (>= 12 bytes)
  return new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c]);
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

describe('D1 multi-book workspace, lossless KV->D1 migration & private R2 media store', () => {
  it('detects magic image bytes safely and rejects SVGs/HTML', () => {
    const webp = createTinyWebP();
    assert.equal(detectImageMime(webp), 'image/webp');
    assert.ok(ALLOWED_IMAGE_MIMES.has('image/webp'));

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);
    assert.equal(detectImageMime(png), 'image/png');

    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    assert.equal(detectImageMime(jpg), 'image/jpeg');

    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal(detectImageMime(svgBytes), null);
  });

  it('auto-migrates encrypted KV workspace into D1 losslessly while keeping KV backup intact', async () => {
    const kv = createMockKv();
    const db = createMockD1Database();
    const baseEnv = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'secret-d1-migration-test',
      WORKSHOP_KV: kv
    };

    const seedPayload = {
      activeProjectId: 'proj_default',
      projects: [{ id: 'proj_default', title: '《云霄记》', source: 'primary' }],
      projectData: {
        proj_default: {
          cards: { ...createEmptySnapshot().cards, char: [{ id: 'c1', title: '江明月' }] },
          dictionary: { realms: ['九霄'], volumes: [], worldTracks: [], tabooWords: [] }
        }
      },
      appearance: { global: { theme: 'xuan' }, overrides: {} }
    };
    await saveWorkspace(baseEnv, {}, seedPayload, { expectedRevision: 0 });
    assert.ok(kv._map.has('workshop:workspace:v1'));
    const rawKvBefore = kv._map.get('workshop:workspace:v1');

    // Now attach D1 beside KV and call GET /api/workspace
    const d1Env = { ...baseEnv, WORKSHOP_DB: db, WORKSHOP_R2: createMockR2() };
    const cookie = await loginCookie(d1Env);

    const meRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/me', { headers: { Cookie: cookie } }),
      d1Env
    );
    const meJson = await meRes.json();
    assert.equal(meJson.mode, 'cloud-d1');
    assert.equal(meJson.workspaceStorage, 'cloudflare-d1');
    assert.equal(meJson.mediaEnabled, true);
    assert.equal(meJson.mediaStorage, 'cloudflare-r2');

    const getRes = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', { headers: { Cookie: cookie } }),
      d1Env
    );
    const getJson = await getRes.json();
    assert.equal(getJson.exists, true);
    assert.equal(getJson.storage, 'cloudflare-d1');
    assert.equal(getJson.migratedFromKv, true);
    assert.equal(getJson.workspace.projects[0].title, '《云霄记》');
    assert.equal(getJson.workspace.projectData.proj_default.cards.char[0].title, '江明月');

    // KV backup untouched + D1 row encrypted
    assert.equal(kv._map.get('workshop:workspace:v1'), rawKvBefore);
    const d1Row = db._projects.get('proj_default');
    assert.ok(d1Row.encrypted_payload);
    assert.equal(d1Row.encrypted_payload.includes('江明月'), false);
  });

  it('enforces auth on /api/media, uploads/streams WebP from private R2 with private cache, and cleans up on project delete', async () => {
    const kv = createMockKv();
    const db = createMockD1Database();
    const r2 = createMockR2();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'secret-media-r2-test',
      WORKSHOP_KV: kv,
      WORKSHOP_DB: db,
      WORKSHOP_R2: r2
    };

    // Unauthenticated media access must be 401 Fail-Closed
    const unauthGet = await handleApiRequest(new Request('https://novel.example.com/api/media/med_1234567890'), env);
    assert.equal(unauthGet.status, 401);

    const unauthPost = await handleApiRequest(
      new Request('https://novel.example.com/api/media', { method: 'POST', body: createTinyWebP() }),
      env
    );
    assert.equal(unauthPost.status, 401);

    const cookie = await loginCookie(env);

    // Reject SVG upload with 415
    const svgRes = await handleApiRequest(
      new Request('https://novel.example.com/api/media?projectId=proj_second', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'image/svg+xml' },
        body: '<svg></svg>'
      }),
      env
    );
    assert.equal(svgRes.status, 415);

    // Upload valid WebP
    const upRes = await handleApiRequest(
      new Request('https://novel.example.com/api/media?projectId=proj_second&role=book-cover&caption=Cover', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'image/webp' },
        body: createTinyWebP()
      }),
      env
    );
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    const mediaId = upJson.media.id;
    assert.ok(mediaId.startsWith('med_'));
    assert.equal(upJson.media.storage, 'cloudflare-r2');
    assert.equal(r2._objs.has(`media/${mediaId}`), true);
    assert.equal(db._media.has(mediaId), true);

    // Stream back with auth & private immutable cache headers
    const fetchRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/media/${mediaId}`, { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(fetchRes.status, 200);
    assert.equal(fetchRes.headers.get('content-type'), 'image/webp');
    assert.equal(fetchRes.headers.get('cache-control'), 'private, max-age=31536000, immutable');
    assert.match(fetchRes.headers.get('content-security-policy'), /sandbox/);

    // Conditional ETag 304 check
    const notModRes = await handleApiRequest(
      new Request(`https://novel.example.com/api/media/${mediaId}`, {
        headers: { Cookie: cookie, 'If-None-Match': fetchRes.headers.get('etag') }
      }),
      env
    );
    assert.equal(notModRes.status, 304);

    // Saving workspace with proj_second then deleting proj_second cleans up R2 media + D1 index
    const put1 = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          expectedRevision: 0,
          workspace: {
            activeProjectId: 'proj_default',
            projects: [
              { id: 'proj_default', title: '《主项目》', source: 'primary' },
              { id: 'proj_second', title: '《第二部》', coverMediaId: mediaId, source: 'local' }
            ],
            projectData: {
              proj_default: { cards: createEmptySnapshot().cards, dictionary: { realms: [], volumes: [], worldTracks: [], tabooWords: [] } },
              proj_second: { cards: createEmptySnapshot().cards, dictionary: { realms: [], volumes: [], worldTracks: [], tabooWords: [] } }
            }
          }
        })
      }),
      env
    );
    assert.equal(put1.status, 200);

    const put2 = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          expectedRevision: 1,
          workspace: {
            activeProjectId: 'proj_default',
            projects: [{ id: 'proj_default', title: '《主项目》', source: 'primary' }],
            projectData: {
              proj_default: { cards: createEmptySnapshot().cards, dictionary: { realms: [], volumes: [], worldTracks: [], tabooWords: [] } }
            }
          }
        })
      }),
      env
    );
    assert.equal(put2.status, 200);
    assert.equal(r2._objs.has(`media/${mediaId}`), false);
    assert.equal(db._media.has(mediaId), false);
  });

  it('writes only modified books and changed meta keys on subsequent D1 workspace saves', async () => {
    const db = createMockD1Database();
    const kv = createMockKv();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'secret-d1-diff-write-test',
      WORKSHOP_KV: kv,
      WORKSHOP_DB: db
    };

    const initialPayload = {
      activeProjectId: 'proj_default',
      projects: [
        { id: 'proj_default', title: '《第一部》', source: 'primary' },
        { id: 'proj_second', title: '《第二部》', source: 'local' }
      ],
      projectData: {
        proj_default: {
          cards: { ...createEmptySnapshot().cards, char: [{ id: 'c1', title: '沈砚' }] },
          dictionary: { realms: ['北境'], volumes: [], worldTracks: [], tabooWords: [] }
        },
        proj_second: {
          cards: { ...createEmptySnapshot().cards, char: [{ id: 'c2', title: '林雾' }] },
          dictionary: { realms: ['雾海'], volumes: [], worldTracks: [], tabooWords: [] }
        }
      },
      appearance: {
        global: { theme: 'xuan', bgPattern: 'solid', font: 'wenkai', fontSize: 'standard' },
        overrides: {}
      }
    };

    const first = await saveWorkspace(env, {}, initialPayload, { expectedRevision: 0 });
    assert.equal(first.ok, true);
    assert.equal(db._stats.projectUpserts, 2);
    assert.equal(db._stats.globalAppearanceWrites, 1);

    db._stats.projectUpserts = 0;
    db._stats.globalAppearanceWrites = 0;

    // Modify ONLY proj_second while keeping proj_default, activeProjectId, and global appearance identical
    const secondPayload = {
      ...initialPayload,
      projectData: {
        ...initialPayload.projectData,
        proj_second: {
          cards: { ...createEmptySnapshot().cards, char: [{ id: 'c2', title: '林雾（修订）' }] },
          dictionary: { realms: ['雾海'], volumes: [], worldTracks: [], tabooWords: [] }
        }
      }
    };

    const second = await saveWorkspace(env, {}, secondPayload, { expectedRevision: 1 });
    assert.equal(second.ok, true);
    assert.equal(second.workspace.revision, 2);
    assert.equal(db._stats.projectUpserts, 1);
    assert.equal(db._stats.globalAppearanceWrites, 0);

    const cookie = await loginCookie(env);
    const loadedRes = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', { headers: { Cookie: cookie } }),
      env
    );
    const loadedJson = await loadedRes.json();
    assert.equal(loadedJson.workspace.projectData.proj_default.cards.char[0].title, '沈砚');
    assert.equal(loadedJson.workspace.projectData.proj_second.cards.char[0].title, '林雾（修订）');
  });

  it('reports R2 media stats via GET /api/media/stats and handles R2 write failures & missing deletes cleanly', async () => {
    const kv = createMockKv();
    const db = createMockD1Database();
    const r2 = createMockR2();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'secret-media-stats-test',
      WORKSHOP_KV: kv,
      WORKSHOP_DB: db,
      WORKSHOP_R2: r2
    };
    const cookie = await loginCookie(env);

    const tinyWebp = createTinyWebP();
    const upRes = await handleApiRequest(
      new Request('https://novel.example.com/api/media?projectId=proj_default&role=portrait', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'image/webp' },
        body: tinyWebp
      }),
      env
    );
    assert.equal(upRes.status, 201);

    const statsRes = await handleApiRequest(
      new Request('https://novel.example.com/api/media/stats', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(statsRes.status, 200);
    const statsJson = await statsRes.json();
    assert.equal(statsJson.enabled, true);
    assert.equal(statsJson.storage, 'cloudflare-r2');
    assert.equal(statsJson.count, 1);
    assert.equal(statsJson.totalBytes, tinyWebp.byteLength);
    assert.equal(statsJson.quotaBytes, 10 * 1024 * 1024 * 1024);

    // Deleting a non-existent media ID completes gracefully
    const delMissing = await handleApiRequest(
      new Request('https://novel.example.com/api/media/med_000011112222', {
        method: 'DELETE',
        headers: { Cookie: cookie }
      }),
      env
    );
    assert.equal(delMissing.status, 200);

    // R2 storage failure propagates clean JSON error instead of throwing
    r2.put = async () => {
      throw new Error('R2 backend unavailable');
    };
    const failedUp = await handleApiRequest(
      new Request('https://novel.example.com/api/media?projectId=proj_default', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'image/webp' },
        body: tinyWebp
      }),
      env
    );
    assert.ok(failedUp.status >= 400 && failedUp.status < 600);
    const errJson = await failedUp.json();
    assert.match(errJson.error, /R2 backend unavailable/);
  });

  it('refuses empty fallback & protects legacy KV when JSON is corrupt or ciphertext fails decryption', async () => {
    const kv = createMockKv();
    const db = createMockD1Database();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'secret-kv-corrupt-fallback-test',
      WORKSHOP_KV: kv,
      WORKSHOP_DB: db
    };
    const cookie = await loginCookie(env);

    await kv.put('workshop:workspace:v1', '{not-valid-json');
    const resCorruptJson = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(resCorruptJson.status, 500);
    const json1 = await resCorruptJson.json();
    assert.equal(json1.corrupted, true);
    assert.equal(json1.code, 'WORKSPACE_CORRUPTED');

    const tamperedEnvelope = JSON.stringify({
      __enc: 'aes-256-gcm-v1',
      algo: 'aes-256-gcm',
      iv: 'AAAA',
      ct: 'BBBB'
    });
    await kv.put('workshop:workspace:v1', tamperedEnvelope);
    const resTampered = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(resTampered.status, 500);
    const json2 = await resTampered.json();
    assert.equal(json2.corrupted, true);
    assert.equal(json2.code, 'WORKSPACE_DECRYPT_FAILED');

    const resOverwrite = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedRevision: 0,
          workspace: {
            activeProjectId: 'proj_default',
            projects: [{ id: 'proj_default', title: '《误覆盖测试》', source: 'primary' }],
            projectData: {}
          }
        })
      }),
      env
    );
    assert.equal(resOverwrite.status, 500);
    assert.equal(kv._map.get('workshop:workspace:v1'), tamperedEnvelope);
  });
});
