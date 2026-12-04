import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptySnapshot } from '../public/js/core/schema.js';
import {
  DEFAULT_PROJECT_ID,
  PROJECTS_INDEX_KEY,
  buildProjectExportBundle,
  createProject,
  deleteProject,
  deriveSealChar,
  formatBookTitle,
  getActiveProjectId,
  getProjectStats,
  importProjectFromBundle,
  initProjectRegistry,
  loadProjectData,
  loadProjects,
  projectCardsKey,
  projectDictKey,
  saveProjectData,
  stripBookTitleMarks,
  updateProjectMeta
} from '../public/js/core/projects.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    }
  };
}

describe('multi-project registry & isolation', () => {
  it('initializes registry and migrates legacy single-book drafts into proj_default', () => {
    const legacyCards = createEmptySnapshot().cards;
    legacyCards.char.push({ id: 'char_legacy_1', title: '陆明河', maturity: '🔒 已锁定' });
    const legacyDict = {
      realms: ['青石港'],
      volumes: ['第一卷'],
      worldTracks: ['主线'],
      tabooWords: ['灵力']
    };

    const storage = createMemoryStorage({
      ha_workshop_custom_title_v1: '《旧稿测试》',
      ha_workshop_real_draft_v2: JSON.stringify(legacyCards),
      ha_workshop_real_dict_v2: JSON.stringify(legacyDict)
    });

    const projects = initProjectRegistry(createEmptySnapshot(), storage);
    assert.equal(projects.length, 1);
    assert.equal(projects[0].id, DEFAULT_PROJECT_ID);
    assert.equal(projects[0].title, '《旧稿测试》');
    assert.equal(projects[0].source, 'primary');

    const loaded = loadProjectData(projects[0], createEmptySnapshot(), storage);
    assert.equal(loaded.hasLocalOverlay, true);
    assert.equal(loaded.cards.char.length, 1);
    assert.equal(loaded.cards.char[0].title, '陆明河');
    assert.deepEqual(loaded.dictionary.realms, ['青石港']);
    assert.ok(storage.getItem(projectCardsKey(DEFAULT_PROJECT_ID)));
    assert.ok(storage.getItem(projectDictKey(DEFAULT_PROJECT_ID)));
  });

  it('creates a second book with clean 0-card storage isolated from proj_default', () => {
    const storage = createMemoryStorage();
    const base = createEmptySnapshot('《未命名新作》');
    const projects = initProjectRegistry(base, storage);
    const primary = projects[0];

    const second = createProject(
      { title: '《沧海拾遗》', seal: '沧', subtitle: '航海奇幻' },
      storage
    );
    assert.ok(second.id.startsWith('proj_'));
    assert.equal(second.source, 'local');
    assert.equal(deriveSealChar(second.title, second.seal), '沧');
    assert.equal(deriveSealChar('《无名城》'), '无');

    const secondLoaded = loadProjectData(second, base, storage);
    assert.equal(secondLoaded.cards.char.length, 0);
    assert.deepEqual(secondLoaded.dictionary.realms, []);

    // Add cards exclusively inside second book
    secondLoaded.cards.char.push({ id: 'c_sea_1', title: '林逐波', maturity: '💡 灵感孵化' });
    secondLoaded.cards.clue.push({ id: 'cl_sea_1', title: '沉船罗盘', status: '待拍板' });
    secondLoaded.dictionary.realms = ['外海'];
    saveProjectData(second.id, secondLoaded.cards, secondLoaded.dictionary, storage);

    const primaryReloaded = loadProjectData(primary, base, storage);
    assert.equal(primaryReloaded.cards.char.length, 0);
    assert.equal(primaryReloaded.cards.clue.length, 0);

    const secondStats = getProjectStats(second, base, storage);
    assert.equal(secondStats.totalCards, 2);
    assert.equal(secondStats.charCount, 1);
    assert.equal(secondStats.openClueCount, 1);

    const activeId = getActiveProjectId(loadProjects(storage), second.id, storage);
    assert.equal(activeId, second.id);
  });

  it('updates metadata, deletes local projects safely, and protects proj_default', () => {
    const storage = createMemoryStorage();
    initProjectRegistry(createEmptySnapshot(), storage);
    const second = createProject({ title: '《临时试验集》' }, storage);

    const updated = updateProjectMeta(second.id, { title: '《定稿试验集》', seal: '定' }, storage);
    assert.equal(updated.title, '《定稿试验集》');
    assert.equal(updated.seal, '定');

    assert.throws(() => deleteProject(DEFAULT_PROJECT_ID, storage), /主项目不可删除/);

    const remaining = deleteProject(second.id, storage);
    assert.equal(remaining.length, 1);
    assert.equal(storage.getItem(projectCardsKey(second.id)), null);
    assert.equal(storage.getItem(projectDictKey(second.id)), null);

    // Deleting when only 1 project remains should fail
    storage.setItem(PROJECTS_INDEX_KEY, JSON.stringify([{ id: 'only_one', title: '《独本》', source: 'local' }]));
    assert.throws(() => deleteProject('only_one', storage), /至少需要保留一个项目/);
  });

  it('exports bundles and imports validated JSON into a new isolated project', () => {
    const storage = createMemoryStorage();
    initProjectRegistry(createEmptySnapshot(), storage);
    const book = createProject({ title: '《白夜案卷》', subtitle: '都市怪谈' }, storage);
    const snap = createEmptySnapshot();
    snap.cards.char.push({ id: 'ch_1', title: '顾灯' });
    snap.cards.beat.push({ id: 'bt_1', title: '第一章 · 雾夜档案', order: 10 });
    const dict = { realms: ['夜城'], volumes: ['第一卷'], worldTracks: ['主线'], tabooWords: [] };

    const bundle = buildProjectExportBundle(book, snap.cards, dict);
    assert.equal(bundle.format, 'ha-card-workshop-project');
    assert.equal(bundle.cards.char.length, 1);

    const imported = importProjectFromBundle(JSON.stringify(bundle), storage);
    assert.notEqual(imported.project.id, book.id);
    assert.equal(imported.project.title, '《白夜案卷》');
    assert.equal(imported.totalCards, 2);

    const loadedImported = loadProjectData(imported.project, null, storage);
    assert.equal(loadedImported.cards.char[0].title, '顾灯');
    assert.deepEqual(loadedImported.dictionary.realms, ['夜城']);

    assert.throws(() => importProjectFromBundle('{bad json', storage), /有效的 JSON/);
    assert.throws(() => importProjectFromBundle(JSON.stringify({ cards: { unknown: 'nope' } }), storage), /可识别/);
  });

  it('auto-wraps book titles with 《》, deduplicates brackets, and normalizes legacy entries', () => {
    assert.equal(stripBookTitleMarks('  《山海遗录》 '), '山海遗录');
    assert.equal(stripBookTitleMarks('《《山海遗录》》'), '山海遗录');
    assert.equal(stripBookTitleMarks('《》'), '');
    assert.equal(formatBookTitle('山海遗录'), '《山海遗录》');
    assert.equal(formatBookTitle('《《山海遗录》》'), '《山海遗录》');
    assert.equal(formatBookTitle('   '), '');

    const storage = createMemoryStorage();
    initProjectRegistry(createEmptySnapshot(), storage);

    const autoWrapped = createProject({ title: '山海遗录' }, storage);
    assert.equal(autoWrapped.title, '《山海遗录》');

    const deduped = createProject({ title: '《《雾港长夜》》' }, storage);
    assert.equal(deduped.title, '《雾港长夜》');

    assert.throws(() => createProject({ title: '《》' }, storage), /请输入书名或项目名称/);

    const updated = updateProjectMeta(autoWrapped.id, { title: '山海新卷' }, storage);
    assert.equal(updated.title, '《山海新卷》');

    storage.setItem(PROJECTS_INDEX_KEY, JSON.stringify([{ id: 'proj_legacy', title: '无括号旧书目', source: 'local' }]));
    const normalized = loadProjects(storage);
    assert.equal(normalized[0].title, '《无括号旧书目》');
  });
});
