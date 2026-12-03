import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptySnapshot } from '../lib/schema.mjs';
import {
  buildSyncPatch,
  cloneCardsMap,
  computeDiff,
  isDoubleAgent,
  reorderBeats
} from '../lib/store.mjs';

describe('store operations', () => {
  it('identifies double-agent characters when surfaceCampId differs from actualCampId', () => {
    assert.equal(isDoubleAgent({ surfaceCampId: 'c1', actualCampId: 'c2' }), true);
    assert.equal(isDoubleAgent({ surfaceCampId: 'c1', actualCampId: 'c1' }), false);
    assert.equal(isDoubleAgent({ surfaceCampId: 'c1', actualCampId: '' }), false);
  });

  it('reorders beats cleanly and assigns 10-step integer orders', () => {
    const beats = [
      { id: 'b1', title: '一', order: 10 },
      { id: 'b2', title: '二', order: 20 },
      { id: 'b3', title: '三', order: 30 }
    ];

    const moved = reorderBeats(beats, 'b3', 'b1');
    assert.deepEqual(
      moved.beats.map((b) => [b.id, b.order]),
      [
        ['b3', 10],
        ['b1', 20],
        ['b2', 30]
      ]
    );
    assert.equal(moved.changedOrders.length, 3);
  });

  it('computes created, updated, and deleted field-level diff', () => {
    const base = createEmptySnapshot();
    base.cards.char.push({
      id: 'ch_1',
      title: '旧名字',
      role: '主角',
      body: '旧内容'
    });
    base.cards.camp.push({
      id: 'cp_1',
      title: '待删阵营'
    });

    const working = cloneCardsMap(base.cards);
    working.char[0].title = '新名字';
    working.char.push({
      id: 'local_char_2',
      title: '新人物',
      role: '关键对手',
      body: ''
    });
    working.camp = [];

    const diff = computeDiff(base, working);
    assert.equal(diff.created.length, 1);
    assert.equal(diff.updated.length, 1);
    assert.equal(diff.deleted.length, 1);
    assert.equal(diff.totalChanges, 3);
    assert.equal(diff.updated[0].changes[0].fieldKey, 'title');

    const patch = buildSyncPatch(base, working, base.dictionary);
    assert.equal(patch.summary.totalChanges, 3);
  });
});
