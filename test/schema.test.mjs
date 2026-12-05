import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_TYPES,
  REFERENCE_TABOO_PRESET,
  checkTabooWords,
  classifyMaturityStats,
  collectCardSearchableText,
  createEmptySnapshot,
  getMaturityMeta,
  isCardLocked,
  validateSnapshot
} from '../lib/schema.mjs';
import { createDemoSnapshot } from '../public/js/demo-data.js';

describe('schema & validation', () => {
  it('defines all 7 decoupled card types with Notion env keys', () => {
    const keys = CARD_TYPES.map((t) => t.key);
    assert.deepEqual(keys, ['camp', 'loc', 'fac', 'rule', 'char', 'beat', 'clue']);
    for (const type of CARD_TYPES) {
      assert.ok(type.envDbKey.startsWith('NOTION_DB_'));
      assert.ok(type.fields.length >= 5);
    }
  });

  it('creates a clean 0-card snapshot with empty custom dictionary', () => {
    const snap = createEmptySnapshot();
    assert.equal(snap.mode, 'empty-clean');
    for (const type of CARD_TYPES) {
      assert.deepEqual(snap.cards[type.key], []);
    }
    assert.deepEqual(snap.dictionary.tabooWords, []);
    const res = validateSnapshot(snap);
    assert.equal(res.valid, true, res.errors.join('; '));
  });

  it('validates the isolated demo snapshot with zero dangling relations', () => {
    const demo = createDemoSnapshot();
    const res = validateSnapshot(demo);
    assert.equal(res.valid, true, res.errors.join('; '));
    assert.equal(demo.cards.char.length, 5);
    assert.equal(demo.cards.beat.length, 5);
  });

  it('detects dangling relation IDs', () => {
    const snap = createEmptySnapshot();
    snap.cards.char.push({
      id: 'c1',
      title: '测试人物',
      surfaceCampId: 'missing_camp_id'
    });
    const res = validateSnapshot(snap);
    assert.equal(res.valid, false);
    assert.match(res.errors[0], /Dangling relation/);
  });

  it('checks taboo words only when configured and reports counts', () => {
    assert.deepEqual(checkTabooWords('她的境界突破到第三重', []), []);
    const hits = checkTabooWords('突破之后战力飙升，境界再破', REFERENCE_TABOO_PRESET);
    const words = hits.map((h) => h.word);
    assert.ok(words.includes('境界'));
    assert.ok(words.includes('突破'));
    assert.ok(words.includes('战力'));
  });

  it('classifies canonical and legacy maturity values accurately across decks', () => {
    const demo = createDemoSnapshot();
    assert.deepEqual(classifyMaturityStats(demo.cards), {
      locked: 10,
      draft: 9,
      pending: 9,
      archived: 0,
      total: 28
    });

    const snap = createEmptySnapshot();
    snap.cards.char.push(
      { id: 'c_canon', title: '甲', maturity: '🟢 已锁定定稿' },
      { id: 'c_legacy_lock', title: '乙', maturity: '🔒 已锁定' },
      { id: 'c_legacy_draft', title: '丙', maturity: '📝 暂定草案' },
      { id: 'c_legacy_arch', title: '丁', maturity: '🗄️ 已废弃归档' },
      { id: 'c_idea', title: '戊', maturity: '💡 灵感孵化' }
    );
    snap.cards.clue.push(
      { id: 'cl_done', title: '线一', status: '已确认闭合' },
      { id: 'cl_wait', title: '线二', status: '待拍板' }
    );

    assert.equal(isCardLocked(snap.cards.char[0], 'char'), true);
    assert.equal(isCardLocked(snap.cards.char[1], 'char'), true);
    assert.equal(isCardLocked(snap.cards.char[4], 'char'), false);
    assert.equal(isCardLocked(snap.cards.clue[0], 'clue'), true);
    assert.equal(getMaturityMeta('🔒 已锁定')?.tone, 'locked');

    assert.deepEqual(classifyMaturityStats(snap.cards), {
      locked: 3,
      draft: 1,
      pending: 2,
      archived: 1,
      total: 7
    });
  });

  it('collects searchable card text for taboo checks while skipping technical metadata', () => {
    const cardObj = {
      id: '境界_char_id',
      code: '铜铃_CODE',
      coverMediaId: 'med_境界_01',
      surfaceCampId: '铜铃_camp_id',
      factionIds: ['境界_fac_id'],
      maturity: '🟢 已锁定定稿',
      title: '青铜铎主',
      desireAndFear: '忌惮夜半铜铃作响',
      body: '绝不按境界划分高下',
      gallery: [{ mediaId: 'med_铜铃', caption: '手持铜铃立绘' }]
    };

    const collected = collectCardSearchableText(cardObj);
    assert.match(collected, /青铜铎主/);
    assert.match(collected, /手持铜铃立绘/);
    assert.doesNotMatch(collected, /境界_char_id|铜铃_CODE|med_境界_01|铜铃_camp_id|境界_fac_id|med_铜铃/);

    const hits = checkTabooWords(cardObj, ['铜铃', '境界', 'med_境界_01']);
    assert.deepEqual(
      hits.map((h) => ({ word: h.word, count: h.count })),
      [
        { word: '铜铃', count: 2 },
        { word: '境界', count: 1 }
      ]
    );
  });
});
