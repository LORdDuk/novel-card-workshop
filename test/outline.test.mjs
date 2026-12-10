import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { describe, it } from 'node:test';

import {
  addChapter,
  addChapterScene,
  addPart,
  addVolume,
  collectChapterTabooText,
  createEmptyOutline,
  deleteOutlineNode,
  findChapterByBeatId,
  findChaptersForCard,
  findOutlineNode,
  getOutlineStats,
  moveOutlineNode,
  normalizeOutline,
  pruneOutlineCardRefs,
  pullBeatIntoChapter,
  removeChapterCardSlot,
  seedOutlineFromBeats,
  syncChapterToBeat,
  toggleSceneCardRef,
  upsertChapterCardSlot
} from '../public/js/core/outline.js';
import {
  buildProjectExportBundle,
  exportFullWorkspace,
  hasMeaningfulLocalWorkspace,
  hydrateFullWorkspace,
  importProjectFromBundle,
  initProjectRegistry,
  loadProjectData,
  projectOutlineKey,
  saveProjectData
} from '../public/js/core/projects.js';
import { createEmptySnapshot } from '../public/js/core/schema.js';
import { loadWorkspace, sanitizeWorkspacePayload, saveWorkspace } from '../lib/workspace-store.mjs';

if (!globalThis.crypto) {
  globalThis.crypto = webcrypto;
}

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    clear() {
      map.clear();
    }
  };
}

function createMockD1() {
  const meta = new Map();
  const projects = new Map();
  const media = new Map();

  function makeStmt(sql) {
    let args = [];
    const normalizedSql = sql.replace(/\s+/g, ' ').trim();
    const applyRun = () => {
      if (normalizedSql.startsWith('INSERT INTO workshop_meta')) {
        const [key, value, updatedAt] = args;
        meta.set(key, { key, value, updated_at: updatedAt });
      } else if (normalizedSql.startsWith('INSERT INTO workshop_projects')) {
        const [id, sortOrder, title, seal, subtitle, coverMediaId, source, createdAt, updatedAt, encryptedPayload] =
          args;
        projects.set(id, {
          id,
          sort_order: sortOrder,
          title,
          seal,
          subtitle,
          cover_media_id: coverMediaId,
          source,
          created_at: createdAt,
          updated_at: updatedAt,
          encrypted_payload: encryptedPayload
        });
      } else if (normalizedSql.startsWith('DELETE FROM workshop_projects')) {
        projects.delete(args[0]);
      }
      return { success: true };
    };

    const api = {
      bind(...params) {
        args = params;
        return api;
      },
      async run() {
        return applyRun();
      },
      async all() {
        if (normalizedSql.includes('FROM workshop_meta')) {
          return { results: Array.from(meta.values()) };
        }
        if (normalizedSql.startsWith('SELECT id FROM workshop_projects')) {
          return { results: Array.from(projects.values()).map((r) => ({ id: r.id })) };
        }
        if (normalizedSql.includes('FROM workshop_projects')) {
          return {
            results: Array.from(projects.values()).sort((a, b) => a.sort_order - b.sort_order)
          };
        }
        if (normalizedSql.includes('FROM workshop_media')) {
          return { results: Array.from(media.values()) };
        }
        return { results: [] };
      }
    };
    return api;
  }

  return {
    prepare(sql) {
      return makeStmt(sql);
    },
    async batch(statements) {
      for (const s of statements) await s.run();
    }
  };
}

describe('outline tree, chapter slots, scene refs, beat sync & persistence', () => {
  it('manages part/volume/chapter CRUD, deduplicates cardSlots, and auto-slots scene cards', () => {
    let outline = createEmptyOutline();
    const partRes = addPart(outline, { title: '第一部' });
    outline = partRes.nextOutline;
    const volRes = addVolume(outline, partRes.part.id, { title: '第一卷' });
    outline = volRes.nextOutline;
    const ch1 = addChapter(outline, volRes.volume.id, { title: '起风' });
    outline = ch1.nextOutline;
    const ch2 = addChapter(outline, volRes.volume.id, { title: '入港' });
    outline = ch2.nextOutline;

    assert.equal(ch1.chapter.number, 1);
    assert.equal(ch2.chapter.number, 2);
    assert.equal(ch1.chapter.scenes.length, 1);

    // Move ch2 before ch1
    outline = moveOutlineNode(outline, 'chapter', ch2.chapter.id, -1).nextOutline;
    assert.equal(outline.parts[0].volumes[0].chapters[0].id, ch2.chapter.id);

    // Upsert slot twice -> deduplicates cleanly and preserves clueAction
    outline = upsertChapterCardSlot(outline, ch1.chapter.id, {
      typeKey: 'clue',
      cardId: 'clue_9',
      roleNote: '埋下悬念'
    }).nextOutline;
    outline = upsertChapterCardSlot(outline, ch1.chapter.id, {
      typeKey: 'clue',
      cardId: 'clue_9',
      roleNote: '改为本章回收',
      clueAction: 'payoff'
    }).nextOutline;

    const foundCh1 = findOutlineNode(outline, 'chapter', ch1.chapter.id).chapter;
    assert.equal(foundCh1.cardSlots.length, 1);
    assert.equal(foundCh1.cardSlots[0].clueAction, 'payoff');
    assert.equal(foundCh1.cardSlots[0].roleNote, '改为本章回收');

    // Adding a scene ref for a card not yet in cardSlots automatically slots it into chapter
    const scnId = foundCh1.scenes[0].id;
    outline = toggleSceneCardRef(
      outline,
      ch1.chapter.id,
      scnId,
      { typeKey: 'char', cardId: 'char_hero' },
      true
    ).nextOutline;

    const chAfterScene = findOutlineNode(outline, 'chapter', ch1.chapter.id).chapter;
    assert.equal(chAfterScene.cardSlots.length, 2);
    assert.ok(chAfterScene.cardSlots.some((s) => s.cardId === 'char_hero'));

    // Removing slot also strips scene cardRefs & matching locationId
    outline = addChapterScene(outline, ch1.chapter.id, {
      title: '码头戏',
      locationId: 'loc_dock',
      cardRefs: [{ typeKey: 'char', cardId: 'char_hero' }]
    }).nextOutline;
    outline = removeChapterCardSlot(outline, ch1.chapter.id, 'char_hero').nextOutline;
    const chAfterRemove = findOutlineNode(outline, 'chapter', ch1.chapter.id).chapter;
    assert.equal(chAfterRemove.scenes.every((s) => !s.cardRefs.some((r) => r.cardId === 'char_hero')), true);

    const tabooText = collectChapterTabooText(chAfterRemove);
    assert.match(tabooText, /起风/);
    assert.match(tabooText, /改为本章回收/);

    const stats = getOutlineStats(outline);
    assert.equal(stats.partCount, 1);
    assert.equal(stats.volumeCount, 1);
    assert.equal(stats.chapterCount, 2);
    assert.equal(stats.sceneCount, 3);

    outline = deleteOutlineNode(outline, 'chapter', ch2.chapter.id).nextOutline;
    assert.equal(getOutlineStats(outline).chapterCount, 1);
  });

  it('prunes deleted card references cleanly across slots, scenes, locations, and linkedBeatId', () => {
    let outline = createEmptyOutline();
    const p = addPart(outline, { title: 'P1' });
    const v = addVolume(p.nextOutline, p.part.id, { title: 'V1' });
    const c = addChapter(v.nextOutline, v.volume.id, { title: 'C1', linkedBeatId: 'beat_1' });
    outline = c.nextOutline;
    outline = upsertChapterCardSlot(outline, c.chapter.id, {
      typeKey: 'loc',
      cardId: 'loc_1',
      roleNote: '码头'
    }).nextOutline;
    outline = addChapterScene(outline, c.chapter.id, {
      title: '第二场',
      locationId: 'loc_1',
      cardRefs: [{ typeKey: 'loc', cardId: 'loc_1' }]
    }).nextOutline;

    const refsBefore = findChaptersForCard(outline, 'loc', 'loc_1');
    assert.equal(refsBefore.length, 1);
    assert.equal(refsBefore[0].roleNote, '码头');

    const prunedLoc = pruneOutlineCardRefs(outline, 'loc', 'loc_1');
    assert.equal(prunedLoc.removedCount, 3);
    assert.equal(findChaptersForCard(prunedLoc.nextOutline, 'loc', 'loc_1').length, 0);

    const prunedBeat = pruneOutlineCardRefs(prunedLoc.nextOutline, 'beat', 'beat_1');
    assert.equal(findChapterByBeatId(prunedBeat.nextOutline, 'beat_1'), null);
  });

  it('seeds outline from existing beats and syncs chapter plot back to beat + clue cards', () => {
    const snap = createEmptySnapshot('测试');
    snap.dictionary.volumes = ['第一卷', '第二卷'];
    snap.cards.char.push({ id: 'c_1', title: '沈言' });
    snap.cards.loc.push({ id: 'l_1', title: '灰港' });
    snap.cards.beat.push({
      id: 'b_1',
      code: 'BEAT-1',
      title: '雨夜潜入',
      order: 10,
      volume: '第一卷',
      draftStatus: '细纲就绪',
      goalConflictOutcome: '欲盗账簿却被堵门',
      hookAndExpectation: '发现内鬼指纹',
      infoGapShift: '双方猜忌升级',
      charIds: ['c_1'],
      locIds: ['l_1'],
      facIds: [],
      ruleIds: []
    });
    snap.cards.clue.push({
      id: 'cl_1',
      title: '旧船票',
      plantedBeatIds: ['b_1'],
      payoffBeatIds: []
    });

    const seeded = seedOutlineFromBeats(snap.cards, snap.dictionary);
    assert.equal(seeded.parts[0].volumes.length, 2);
    const ch = seeded.parts[0].volumes[0].chapters[0];
    assert.equal(ch.linkedBeatId, 'b_1');
    assert.equal(ch.cardSlots.length, 3);
    assert.equal(ch.cardSlots.find((s) => s.cardId === 'cl_1')?.clueAction, 'plant');

    // Add a new chapter not yet linked to any beat -> syncChapterToBeat creates beat & updates clue payoff
    const newChRes = addChapter(seeded, seeded.parts[0].volumes[1].id, {
      title: '灯塔摊牌',
      status: '已落正文'
    });
    let outline = newChRes.nextOutline;
    outline = upsertChapterCardSlot(outline, newChRes.chapter.id, {
      typeKey: 'clue',
      cardId: 'cl_1',
      clueAction: 'payoff'
    }).nextOutline;

    const latestCh = findOutlineNode(outline, 'chapter', newChRes.chapter.id).chapter;
    const syncRes = syncChapterToBeat(latestCh, '第三卷', snap.cards, snap.dictionary);
    assert.equal(syncRes.created, true);
    assert.equal(syncRes.nextDictionary.volumes.includes('第三卷'), true);
    const createdBeat = syncRes.nextCards.beat.find((b) => b.id === syncRes.beatId);
    assert.equal(createdBeat.title, '灯塔摊牌');
    assert.equal(createdBeat.draftStatus, '本地已成稿');
    const updatedClue = syncRes.nextCards.clue.find((cl) => cl.id === 'cl_1');
    assert.ok(updatedClue.payoffBeatIds.includes(syncRes.beatId));

    // pullBeatIntoChapter syncs beat updates back cleanly
    createdBeat.hookAndExpectation = '海钟倒响三声';
    const pulled = pullBeatIntoChapter(latestCh, createdBeat, syncRes.nextCards.clue);
    assert.equal(pulled.hook, '海钟倒响三声');
  });

  it('persists outline in projects.js (both saveProjectData signatures), export/import & workspace hydration', () => {
    const storage = createMemoryStorage();
    const base = createEmptySnapshot('《多卷测试》卡片工坊');
    const projects = initProjectRegistry(base, storage);
    const proj = projects[0];

    let outline = createEmptyOutline();
    const p = addPart(outline, { title: '第一部' });
    const v = addVolume(p.nextOutline, p.part.id, { title: '第一卷' });
    const c = addChapter(v.nextOutline, v.volume.id, { title: '第1章·测试' });
    outline = c.nextOutline;

    // 1. Classic 4-arg call preserves existing outline cleanly
    saveProjectData(proj.id, base.cards, base.dictionary, storage, outline);
    assert.ok(storage.getItem(projectOutlineKey(proj.id)));
    saveProjectData(proj.id, base.cards, base.dictionary, storage);
    assert.equal(loadProjectData(proj, base, storage).outline.parts[0].volumes[0].chapters[0].title, '第1章·测试');

    // 2. Alternate (storage omitted, outline 4th arg) call works identically
    const nextPart = addPart(outline, { title: '第二部' }).nextOutline;
    saveProjectData(proj.id, base.cards, base.dictionary, nextPart, storage);
    assert.equal(loadProjectData(proj, base, storage).outline.parts.length, 2);

    // 3. meaningful workspace detection counts outline alone
    assert.equal(hasMeaningfulLocalWorkspace(storage), true);

    // 4. Export & import bundle preserves outline
    const bundle = buildProjectExportBundle(proj, base.cards, base.dictionary, outline);
    const imported = importProjectFromBundle(bundle, storage);
    const importedLoaded = loadProjectData(imported.project, null, storage);
    assert.equal(importedLoaded.outline.parts[0].title, '第一部');

    // 5. exportFullWorkspace & hydrateFullWorkspace preserve outline across cloud sync
    const ws = exportFullWorkspace(storage, { activeProjectId: proj.id, baseSnapshot: base });
    assert.equal(ws.projectData[proj.id].outline.parts.length, 2);
    const cleanStorage = createMemoryStorage();
    hydrateFullWorkspace({ ...ws, revision: 3 }, cleanStorage);
    assert.equal(loadProjectData(proj, base, cleanStorage).outline.parts.length, 2);
  });

  it('preserves outline across sanitizeWorkspacePayload and Cloudflare D1 encrypted save/load', async () => {
    const base = createEmptySnapshot('云端卷章');
    const p = addPart(createEmptyOutline(), { title: '云端第一部' });
    const v = addVolume(p.nextOutline, p.part.id, { title: '云端第一卷' });
    const c = addChapter(v.nextOutline, v.volume.id, { title: '云端第一章' });

    const sanitized = sanitizeWorkspacePayload({
      activeProjectId: 'proj_default',
      projects: [{ id: 'proj_default', title: '《云端卷章》', source: 'primary' }],
      projectData: {
        proj_default: {
          cards: base.cards,
          dictionary: base.dictionary,
          outline: {
            ...c.nextOutline,
            __proto__: { polluted: true }
          }
        }
      }
    });
    assert.equal(sanitized.projectData.proj_default.outline.parts[0].volumes[0].chapters[0].title, '云端第一章');
    assert.equal(({}).polluted, undefined);

    const db = createMockD1();
    const env = {
      WORKSHOP_DB: db,
      SESSION_SECRET: 'outline-d1-test-secret-0123456789'
    };
    const saveRes = await saveWorkspace(env, {}, sanitized);
    assert.equal(saveRes.ok, true);

    const loaded = await loadWorkspace(env, {});
    assert.equal(loaded.storage, 'cloudflare-d1');
    assert.equal(
      loaded.workspace.projectData.proj_default.outline.parts[0].volumes[0].chapters[0].title,
      '云端第一章'
    );
  });

  it('gracefully normalizes corrupt or non-object outline inputs', () => {
    assert.deepEqual(normalizeOutline(null), createEmptyOutline());
    assert.deepEqual(normalizeOutline('invalid'), createEmptyOutline());
    assert.deepEqual(normalizeOutline([]), createEmptyOutline());
  });
});
