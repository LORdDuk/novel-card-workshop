import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createWorkshopServer } from '../server.mjs';
import { saveWorkspace } from '../lib/workspace-store.mjs';
import { backupLocalData } from '../lib/local-updater.mjs';
import { createEmptySnapshot } from '../public/js/core/schema.js';
import { createEmptyOutline, pruneOutlineCardRefs, restoreOutlineCardRefs } from '../public/js/core/outline.js';
import { createDebouncedProjectSaver } from '../public/js/core/outline-persist.js';
import { deleteCardWithCascade, restoreDeletedCardWithRefs } from '../public/js/core/store.js';
import {
  buildProjectExportBundle,
  collectProjectMediaRefs,
  exportFullWorkspace,
  importProjectFromBundle,
  loadProjectData,
  parseProjectExportBundle,
  saveProjectData
} from '../public/js/core/projects.js';

function createMemoryStorage(initial = {}, { failWritesWith = null } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    _map: map,
    get length() {
      return map.size;
    },
    key(idx) {
      return Array.from(map.keys())[idx] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (failWritesWith) {
        throw failWritesWith;
      }
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    }
  };
}

function createTinyWebP() {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
    0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c,
    0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00
  ]);
}

function createAtomicMockD1() {
  const meta = new Map();
  const projects = new Map();
  const media = new Map();
  const revisions = new Map();
  let insertPauseResolve = null;
  let pausedOnce = false;

  const makeStmt = (sql) => {
    let args = [];
    const s = sql.trim();
    const stmt = {
      bind(...params) {
        args = params;
        return stmt;
      },
      async run() {
        if (s.startsWith('CREATE TABLE') || s.startsWith('CREATE INDEX')) return { success: true };
        if (s.startsWith('INSERT INTO workshop_revisions')) {
          if (insertPauseResolve && !pausedOnce) {
            pausedOnce = true;
            await new Promise((r) => {
              insertPauseResolve = r;
            });
          }
          const rev = Number(args[0]);
          if (revisions.has(rev)) throw new Error(`UNIQUE constraint failed: workshop_revisions.rev (${rev})`);
          revisions.set(rev, args[1]);
          return { success: true };
        }
        if (s.startsWith('INSERT OR IGNORE INTO workshop_revisions')) {
          const rev = Number(args[0]);
          if (!revisions.has(rev)) revisions.set(rev, args[1]);
          return { success: true };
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
        if (s.startsWith('INSERT INTO workshop_media')) {
          media.set(args[0], {
            id: args[0],
            project_id: args[1],
            card_id: args[2],
            role: args[3],
            mime_type: args[4],
            size_bytes: args[5],
            r2_key: args[9]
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
        return { success: true };
      },
      async all() {
        if (s.includes('FROM workshop_meta')) return { results: Array.from(meta.values()) };
        if (s.includes('SELECT id FROM workshop_projects')) {
          return { results: Array.from(projects.values()).map((r) => ({ id: r.id })) };
        }
        if (s.includes('FROM workshop_projects')) {
          return { results: Array.from(projects.values()).sort((a, b) => a.sort_order - b.sort_order) };
        }
        if (s.includes('FROM workshop_media WHERE project_id =')) {
          return {
            results: Array.from(media.values())
              .filter((r) => r.project_id === args[0])
              .map((r) => ({ id: r.id, r2_key: r.r2_key }))
          };
        }
        return { results: [] };
      }
    };
    return stmt;
  };

  return {
    _meta: meta,
    _projects: projects,
    _revisions: revisions,
    prepare: (sql) => makeStmt(sql),
    async batch(stmts) {
      const sMeta = new Map(meta);
      const sProj = new Map(projects);
      const sRev = new Map(revisions);
      try {
        const out = [];
        for (const st of stmts) out.push(await st.run());
        return out;
      } catch (err) {
        meta.clear();
        for (const [k, v] of sMeta) meta.set(k, v);
        projects.clear();
        for (const [k, v] of sProj) projects.set(k, v);
        revisions.clear();
        for (const [k, v] of sRev) revisions.set(k, v);
        throw err;
      }
    }
  };
}

function makeWorkspaceDoc(title = '《测试书》', extraCards = {}) {
  return {
    activeProjectId: 'proj_default',
    projects: [{ id: 'proj_default', title, source: 'primary' }],
    projectData: {
      proj_default: {
        cards: { ...createEmptySnapshot().cards, ...extraCards },
        dictionary: { realms: [], volumes: [], worldTracks: [], tabooWords: [] },
        outline: createEmptyOutline()
      }
    }
  };
}

describe('v2.8.0 data safety, concurrency, corruption guard, quota & targeted undo', () => {
  const cleanups = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn().catch(() => {});
    }
  });

  it('serializes concurrent local HTTP PUTs with same expectedRevision (1 wins, 1 receives 409) & keeps .bak', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-safety-http-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const server = await createWorkshopServer({
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: tmpDir,
      PUBLIC_BASE_URL: 'http://127.0.0.1'
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise((resolve) => server.close(resolve)));

    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Seed revision 1
    const seedRes = await fetch(`${baseUrl}/api/workspace`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 0, workspace: makeWorkspaceDoc('《初版书名》') })
    });
    assert.equal(seedRes.status, 200);
    const seedJson = await seedRes.json();
    assert.equal(seedJson.revision, 1);

    // Concurrent race at expectedRevision = 1
    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/workspace`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 1, workspace: makeWorkspaceDoc('《并发写入甲》') })
      }),
      fetch(`${baseUrl}/api/workspace`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: 1, workspace: makeWorkspaceDoc('《并发写入乙》') })
      })
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    const getRes = await fetch(`${baseUrl}/api/workspace`);
    assert.equal(getRes.status, 200);
    const getJson = await getRes.json();
    assert.equal(getJson.workspace.revision, 2);

    const bakRaw = await fs.readFile(path.join(tmpDir, '.workshop-workspace.local.json.bak'), 'utf8');
    const bakJson = JSON.parse(bakRaw);
    assert.equal(bakJson.revision, 1);
    assert.equal(bakJson.projects[0].title, '《初版书名》');
  });

  it('rejects corrupt local workspace JSON on GET (500) and refuses overwrite on subsequent PUT', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-safety-corrupt-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const server = await createWorkshopServer({
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: tmpDir,
      PUBLIC_BASE_URL: 'http://127.0.0.1'
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise((resolve) => server.close(resolve)));

    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const corruptPayload = '{"projects": [';
    const wsPath = path.join(tmpDir, '.workshop-workspace.local.json');
    await fs.writeFile(wsPath, corruptPayload, 'utf8');

    const getRes = await fetch(`${baseUrl}/api/workspace`);
    assert.equal(getRes.status, 500);
    const getJson = await getRes.json();
    assert.equal(getJson.ok, false);
    assert.equal(getJson.corrupted, true);
    assert.equal(getJson.code, 'WORKSPACE_CORRUPTED');

    const putRes = await fetch(`${baseUrl}/api/workspace`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 0, force: true, workspace: makeWorkspaceDoc('《不应覆盖损坏库》') })
    });
    assert.equal(putRes.status, 500);
    assert.equal(await fs.readFile(wsPath, 'utf8'), corruptPayload);
  });

  it('enforces atomic revision uniqueness on concurrent D1 writes and refuses empty fallback on wrong secret', async () => {
    const db = createAtomicMockD1();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'correct-secret-v280',
      WORKSHOP_DB: db
    };

    const first = await saveWorkspace(env, {}, makeWorkspaceDoc('《初始卷》'), { expectedRevision: 0 });
    assert.equal(first.ok, true);
    assert.equal(first.workspace.revision, 1);

    const [c1, c2] = await Promise.all([
      saveWorkspace(env, {}, makeWorkspaceDoc('《D1并发A》'), { expectedRevision: 1 }),
      saveWorkspace(env, {}, makeWorkspaceDoc('《D1并发B》'), { expectedRevision: 1 })
    ]);
    const okCount = [c1, c2].filter((r) => r.ok).length;
    const conflictCount = [c1, c2].filter((r) => r.conflict).length;
    assert.equal(okCount, 1);
    assert.equal(conflictCount, 1);

    // Wrong key must reject read & overwrite instead of fabricating empty cards
    const wrongKeyEnv = { ...env, SESSION_SECRET: 'wrong-secret-key' };
    await assert.rejects(
      () => saveWorkspace(wrongKeyEnv, {}, makeWorkspaceDoc('《错密钥覆盖》'), { expectedRevision: 0, force: true }),
      (err) => err.code === 'WORKSPACE_DECRYPT_FAILED' && err.status === 500
    );
  });

  it('reports QuotaExceededError explicitly while still exporting latest in-memory edits to cloud payload', () => {
    const quotaErr = new Error('QuotaExceededError: Storage full');
    quotaErr.name = 'QuotaExceededError';
    const fullStorage = createMemoryStorage({}, { failWritesWith: quotaErr });

    const cards = createEmptySnapshot().cards;
    cards.char.push({ id: 'c_mem_1', title: '内存新角色' });

    const saveRes = saveProjectData('proj_default', cards, { realms: ['北境'] }, fullStorage);
    assert.equal(saveRes.ok, false);
    assert.equal(saveRes.quotaExceeded, true);

    const wsPayload = exportFullWorkspace(fullStorage, {
      activeProjectId: 'proj_default',
      memoryProjects: [{ id: 'proj_default', title: '《配额满仍可同步》', source: 'primary' }],
      memoryProjectData: {
        proj_default: {
          cards,
          dictionary: { realms: ['北境'] },
          outline: createEmptyOutline()
        }
      }
    });

    assert.equal(wsPayload.projects[0].title, '《配额满仍可同步》');
    assert.equal(wsPayload.projectData.proj_default.cards.char[0].title, '内存新角色');
  });

  it('retains shared media across books when deleting source book & supports v3 self-contained media backup/rewrite', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-safety-media-'));
    cleanups.push(() => fs.rm(tmpDir, { recursive: true, force: true }));

    const server = await createWorkshopServer({
      HOST: '127.0.0.1',
      PORT: '0',
      DATA_DIR: tmpDir,
      PUBLIC_BASE_URL: 'http://127.0.0.1'
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise((resolve) => server.close(resolve)));

    const addr = server.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Upload image owned by proj_default
    const upRes = await fetch(`${baseUrl}/api/media?projectId=proj_default&cardId=c1&role=card-cover`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/webp' },
      body: createTinyWebP()
    });
    assert.equal(upRes.status, 201);
    const { media } = await upRes.json();

    const cardsA = createEmptySnapshot().cards;
    cardsA.char.push({ id: 'c1', title: '带图角色', coverMediaId: media.id, gallery: [{ id: media.id, caption: '立绘' }] });

    // Import into second project WITHOUT deleting media; delete first/second project with shared media
    const twoBookWs = {
      activeProjectId: 'proj_b',
      projects: [
        { id: 'proj_default', title: '《原书》', source: 'primary', coverMediaId: '' },
        { id: 'proj_b', title: '《导入书》', source: 'local', coverMediaId: '' }
      ],
      projectData: {
        proj_default: { cards: cardsA, dictionary: {} },
        proj_b: { cards: cardsA, dictionary: {} }
      }
    };
    const saveBoth = await fetch(`${baseUrl}/api/workspace`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 0, workspace: twoBookWs })
    });
    assert.equal(saveBoth.status, 200);

    // Delete proj_b AFTER proj_default was previously owning media? No, reverse: delete proj_default (or remove proj_b)
    // Simulate proj_a removed via deleting another project proj_extra or removing proj_default when proj_b references media
    const onlyBookB = {
      activeProjectId: 'proj_b',
      projects: [{ id: 'proj_b', title: '《导入书》', source: 'local', coverMediaId: '' }],
      projectData: { proj_b: { cards: cardsA, dictionary: {} } }
    };
    const afterRemove = await fetch(`${baseUrl}/api/workspace`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedRevision: 1, workspace: onlyBookB })
    });
    assert.equal(afterRemove.status, 200);

    // Shared image MUST still return 200 because proj_b still references it
    const mediaStillOk = await fetch(`${baseUrl}/api/media/${media.id}`);
    assert.equal(mediaStillOk.status, 200);

    // Verify self-contained v3 bundle export/import rewrites media IDs independently
    const memStore = createMemoryStorage();
    const b64 = Buffer.from(createTinyWebP()).toString('base64');
    const bundle = buildProjectExportBundle(
      { title: '《迁移书》', coverMediaId: media.id },
      cardsA,
      { realms: [] },
      createEmptyOutline(),
      [{ id: media.id, role: 'card-cover', cardId: 'c1', mimeType: 'image/webp', dataBase64: b64 }]
    );
    assert.equal(bundle.version, 3);
    const parsed = parseProjectExportBundle(JSON.stringify(bundle));
    assert.equal(parsed.mediaAssets.length, 1);
    assert.equal(collectProjectMediaRefs(parsed.meta, parsed.cards).length, 1);

    const imported = importProjectFromBundle(bundle, memStore, {
      mediaIdMap: { [media.id]: 'med_rebound_new_999' }
    });
    const loadedImported = loadProjectData(imported.project, null, memStore);
    assert.equal(imported.project.coverMediaId, 'med_rebound_new_999');
    assert.equal(loadedImported.cards.char[0].coverMediaId, 'med_rebound_new_999');
    assert.equal(loadedImported.cards.char[0].gallery[0].id, 'med_rebound_new_999');

    // Also verify pre-update local backup includes media directory + .bak
    const bakRes = await backupLocalData(tmpDir);
    assert.ok(bakRes.copiedFiles.includes('.workshop-workspace.local.json'));
    assert.ok(bakRes.copiedFiles.includes('.workshop-workspace.local.json.bak'));
    assert.ok(bakRes.copiedFiles.includes('media/'));
    assert.ok(bakRes.copiedMediaCount >= 1);
  });

  it('restores deleted card + refs selectively without reverting later edits to other cards', () => {
    const initialCards = {
      ...createEmptySnapshot().cards,
      char: [
        { id: 'cA', title: '角色甲' },
        { id: 'cB', title: '角色乙 · 初版' }
      ],
      beat: [
        { id: 'b1', title: '节拍一', charIds: ['cA'] }
      ]
    };
    const initialOutline = {
      parts: [
        {
          id: 'p1',
          title: '第一部',
          volumes: [
            {
              id: 'v1',
              title: '第一卷',
              chapters: [
                {
                  id: 'ch1',
                  number: 1,
                  title: '第一章',
                  cardSlots: [{ typeKey: 'char', cardId: 'cA', roleNote: '主角出场' }],
                  scenes: [{ id: 'sc1', title: '场一', cardRefs: [{ typeKey: 'char', cardId: 'cA' }] }]
                }
              ]
            }
          ]
        }
      ]
    };

    // 1. Delete cA
    const delRes = deleteCardWithCascade(initialCards, 'char', 'cA');
    const outlineRes = pruneOutlineCardRefs(initialOutline, 'char', 'cA');
    assert.equal(delRes.nextCards.char.length, 1);
    assert.deepEqual(delRes.nextCards.beat[0].charIds, []);
    assert.equal(outlineRes.nextOutline.parts[0].volumes[0].chapters[0].cardSlots.length, 0);

    // 2. Edit cB after deletion
    const editedCards = {
      ...delRes.nextCards,
      char: [{ ...delRes.nextCards.char[0], title: '角色乙 · 最新修改' }]
    };

    // 3. Targeted undo of delete cA
    const restoredCards = restoreDeletedCardWithRefs(editedCards, {
      typeKey: 'char',
      card: delRes.removedCard,
      index: delRes.removedIndex,
      clearedRefs: delRes.clearedRefs
    });
    const restoredOutline = restoreOutlineCardRefs(outlineRes.nextOutline, outlineRes.removedEntries);

    assert.equal(restoredCards.char.length, 2);
    assert.equal(restoredCards.char[0].id, 'cA');
    assert.equal(restoredCards.char[1].title, '角色乙 · 最新修改');
    assert.deepEqual(restoredCards.beat[0].charIds, ['cA']);
    assert.equal(restoredOutline.parts[0].volumes[0].chapters[0].cardSlots[0].cardId, 'cA');
    assert.equal(restoredOutline.parts[0].volumes[0].chapters[0].scenes[0].cardRefs[0].cardId, 'cA');
  });

  it('flushes debounced outline edits to originating projectId on rapid book switch', async () => {
    const flushed = [];
    const saver = createDebouncedProjectSaver({
      delayMs: 50,
      onFlush: (projectId, snapshot) => {
        flushed.push({ projectId, title: snapshot.parts[0]?.title });
      }
    });

    saver.schedule('book_A', { parts: [{ id: 'pA', title: 'A书最后输入' }] });
    // Immediate switch to book_B schedules/flushes before 50ms expires
    saver.flush();
    saver.schedule('book_B', { parts: [{ id: 'pB', title: 'B书输入' }] });
    await new Promise((r) => setTimeout(r, 80));

    assert.deepEqual(flushed, [
      { projectId: 'book_A', title: 'A书最后输入' },
      { projectId: 'book_B', title: 'B书输入' }
    ]);
  });
});
