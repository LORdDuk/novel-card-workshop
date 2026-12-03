import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_TYPES,
  REFERENCE_TABOO_PRESET,
  checkTabooWords,
  createEmptySnapshot,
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
});
