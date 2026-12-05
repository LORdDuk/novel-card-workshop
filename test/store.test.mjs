import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptySnapshot } from '../lib/schema.mjs';
import {
  buildSyncPatch,
  cloneCardsMap,
  computeDiff,
  deleteCardWithCascade,
  findReverseReferences,
  isDoubleAgent,
  reorderBeats,
  searchAllCards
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

  it('finds reverse references, cascades delete cleanly, and searches across all card decks', () => {
    const snap = createEmptySnapshot();
    snap.cards.camp.push({ id: 'camp_a', title: '北境守望' });
    snap.cards.fac.push({ id: 'fac_1', title: '青石会', campId: 'camp_a', hiddenAgenda: '密谋夺城' });
    snap.cards.char.push({
      id: 'char_1',
      title: '陆沉舟',
      alias: '青衣客',
      surfaceCampId: 'camp_a',
      actualCampId: 'camp_a',
      factionIds: ['fac_1'],
      privateScale: '其实早已倒戈',
      body: '深夜密谈记录'
    });
    snap.cards.clue.push({ id: 'clue_1', title: '失踪密信', campIds: ['camp_a'], charIds: ['char_1'] });

    const refs = findReverseReferences(snap.cards, 'camp', 'camp_a');
    assert.equal(refs.length, 4);

    const deleted = deleteCardWithCascade(snap.cards, 'camp', 'camp_a');
    assert.equal(deleted.removedCard.id, 'camp_a');
    assert.equal(deleted.clearedRefs.length, 4);
    assert.equal(deleted.nextCards.camp.length, 0);
    assert.equal(deleted.nextCards.fac[0].campId, '');
    assert.equal(deleted.nextCards.char[0].surfaceCampId, '');
    assert.equal(deleted.nextCards.char[0].actualCampId, '');
    assert.deepEqual(deleted.nextCards.clue[0].campIds, []);

    const hits = searchAllCards(snap.cards, '青衣客');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, 'char_1');

    const bodyHits = searchAllCards(snap.cards, '深夜密谈');
    assert.equal(bodyHits[0].id, 'char_1');

    const hiddenPrivate = searchAllCards(snap.cards, '倒戈', { showPrivate: false });
    assert.equal(hiddenPrivate.length, 0);
  });
});
