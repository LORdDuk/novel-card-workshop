import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemoSnapshot } from '../public/js/demo-data.js';
import { buildCardIndex } from '../public/js/utils/dom.js';
import {
  CAMP_ACCENT_PALETTE,
  MAX_EGO_SECOND_HOP_NODES,
  buildFilteredLensScene,
  buildPowerBoardModel,
  collectAllEdges,
  collectGraphFilterOptions,
  computeFocusNeighbors,
  hasActiveGraphFilters,
  normalizeGraphRuntime,
  resetGraphFilters,
  shortenCampLabel
} from '../public/js/core/graph-model.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function buildStressDataset({ campCount = 12, facCount = 24, charCount = 120, spyCount = 20 } = {}) {
  const realms = ['东海群岛', '北境雪原', '西漠古道'];
  const volumes = ['第一卷 起风', '第二卷 暗潮'];
  const cards = {
    camp: [],
    loc: [],
    fac: [],
    rule: [],
    char: [],
    beat: [],
    clue: []
  };

  for (let i = 0; i < realms.length * 2; i += 1) {
    cards.loc.push({
      id: `loc_${i}`,
      code: `LOC-${i}`,
      title: `地标_${i}`,
      realm: realms[i % realms.length],
      locType: '城邦/聚落'
    });
  }

  for (let i = 0; i < campCount; i += 1) {
    cards.camp.push({
      id: `camp_${i}`,
      code: `CAMP-${i}`,
      title: `阵营_${i}`,
      activeRealms: [realms[i % realms.length]],
      maturity: '🟡 暂定草案'
    });
  }

  for (let i = 0; i < facCount; i += 1) {
    cards.fac.push({
      id: `fac_${i}`,
      code: `FAC-${i}`,
      title: `势力_${i}`,
      campId: `camp_${i % campCount}`,
      tier: '一方重镇',
      baseLocIds: [`loc_${i % cards.loc.length}`]
    });
  }

  for (let i = 0; i < 6; i += 1) {
    cards.rule.push({
      id: `rule_${i}`,
      code: `RULE-${i}`,
      title: `规则_${i}`,
      locIds: [`loc_${i % cards.loc.length}`]
    });
  }

  const roles = ['主角', '核心配角', '关键对手', '幕后推手', '群像配角', '特殊存在'];
  for (let i = 0; i < charCount; i += 1) {
    const isSpy = i < spyCount;
    const facIdx = i % facCount;
    const surfaceCampIdx = facIdx % campCount;
    const actualCampIdx = isSpy ? (surfaceCampIdx + 1) % campCount : surfaceCampIdx;
    cards.char.push({
      id: `char_${i}`,
      code: `CHAR-${i}`,
      title: `人物_${i}`,
      role: i < spyCount ? '核心配角' : roles[i % roles.length],
      factionIds: i % 10 === 9 ? [] : [`fac_${facIdx}`, `fac_${(facIdx + 3) % facCount}`],
      surfaceCampId: `camp_${surfaceCampIdx}`,
      actualCampId: `camp_${actualCampIdx}`,
      locIds: [`loc_${i % cards.loc.length}`],
      ruleIds: [`rule_${i % cards.rule.length}`]
    });
  }

  cards.char.push({
    id: 'char_isolated',
    code: 'CHAR-ISO',
    title: '孤立路人',
    role: '群像配角',
    factionIds: [],
    surfaceCampId: '',
    actualCampId: '',
    locIds: [],
    ruleIds: []
  });

  for (let i = 0; i < 8; i += 1) {
    cards.beat.push({
      id: `beat_${i}`,
      code: `BEAT-${i}`,
      title: `节拍_${i}`,
      order: (i + 1) * 10,
      volume: volumes[i % volumes.length],
      locIds: [`loc_${i % cards.loc.length}`],
      charIds: [`char_${i}`]
    });
  }

  for (let i = 0; i < 6; i += 1) {
    cards.clue.push({
      id: `clue_${i}`,
      code: `CLUE-${i}`,
      title: `伏笔_${i}`,
      plantedBeatIds: [`beat_${i % cards.beat.length}`],
      payoffBeatIds: i % 2 === 0 ? [`beat_${(i + 1) % cards.beat.length}`] : [],
      charIds: [`char_${i}`],
      status: i % 2 === 0 ? '已确认闭合' : '待拍板'
    });
  }

  return { cards, dictionary: { realms, volumes, worldTracks: [], tabooWords: [] } };
}

describe('graph-model nested power board, filters, 2-hop ego & highlight UI fixes', () => {
  it('groups 120 characters across 12 camps and 24 factions with zero duplicate character IDs and intact spy arcs', () => {
    const { cards, dictionary } = buildStressDataset();
    const cardIndex = buildCardIndex(cards);
    const allEdges = collectAllEdges(cards, cardIndex);

    const opts = collectGraphFilterOptions(cards, dictionary);
    assert.equal(opts.camps.length, 12);
    assert.equal(opts.realms.length, 3);
    assert.equal(opts.volumes.length, 2);

    const rt = normalizeGraphRuntime({ lens: 'power', collapsedCamps: { camp_0: true } });
    const board = buildPowerBoardModel(cards, cardIndex, allEdges, rt);

    assert.equal(board.spyLinks.length, 20);
    assert.equal(board.zones[0].collapsed, true);

    const seenCharIds = [];
    for (const z of board.zones) {
      for (const f of z.factions) {
        for (const ch of f.chars) seenCharIds.push(ch.id);
      }
      for (const ch of z.independentChars) seenCharIds.push(ch.id);
    }
    assert.equal(seenCharIds.length, cards.char.length);
    assert.equal(new Set(seenCharIds).size, cards.char.length);
  });

  it('supports campFilter, realmFilter, coreOnly, spyOnly, hideIsolated, query & subgraphOnly accurately', () => {
    const demo = createDemoSnapshot();
    const demoIdx = buildCardIndex(demo.cards);
    const demoEdges = collectAllEdges(demo.cards, demoIdx);

    const spyBoard = buildPowerBoardModel(demo.cards, demoIdx, demoEdges, { spyOnly: true });
    assert.ok(spyBoard.spyLinks.length >= 1);
    for (const z of spyBoard.zones) {
      for (const f of z.factions) {
        assert.ok(f.chars.every((ch) => ch.isSpy));
      }
      assert.ok(z.independentChars.every((ch) => ch.isSpy));
    }

    const { cards } = buildStressDataset();
    const idx = buildCardIndex(cards);
    const edges = collectAllEdges(cards, idx);

    const noIso = buildPowerBoardModel(cards, idx, edges, { hideIsolated: true });
    assert.equal(noIso.visibleNodeIds.has('char_isolated'), false);

    const coreBoard = buildPowerBoardModel(cards, idx, edges, { coreOnly: true, hideIsolated: true });
    for (const z of coreBoard.zones) {
      for (const f of z.factions) {
        assert.ok(f.chars.every((ch) => ch.isCore));
      }
      assert.ok(z.independentChars.every((ch) => ch.isCore));
    }

    const campFiltered = buildPowerBoardModel(cards, idx, edges, { campFilter: 'camp_3' });
    assert.ok(campFiltered.visibleNodeIds.has('camp_3'));
    assert.ok(campFiltered.zones.some((z) => z.id === 'camp_3'));

    const searchRes = buildPowerBoardModel(cards, idx, edges, { query: '人物_17' });
    assert.equal(searchRes.visibleNodeIds.has('char_17'), true);
    assert.equal(searchRes.visibleNodeIds.has('char_18'), false);

    const subBoard = buildPowerBoardModel(cards, idx, edges, { focusId: 'char_0', subgraphOnly: true });
    const oneHop = computeFocusNeighbors('char_0', edges, 1).nodeIds;
    for (const z of subBoard.zones) {
      for (const f of z.factions) {
        assert.ok(f.chars.every((ch) => oneHop.has(ch.id)));
      }
    }

    const rt = normalizeGraphRuntime({ coreOnly: true, query: 'abc' });
    assert.equal(hasActiveGraphFilters(rt), true);
    resetGraphFilters(rt);
    assert.equal(hasActiveGraphFilters(rt), false);
  });

  it('filters world & plot lenses cleanly, marks compact mode above 12 rows, and supports 2-hop ego truncation', () => {
    const { cards } = buildStressDataset({ campCount: 4, facCount: 8, charCount: 40, spyCount: 4 });
    const idx = buildCardIndex(cards);
    const edges = collectAllEdges(cards, idx);

    const worldFull = buildFilteredLensScene('world', cards, idx, edges, {});
    assert.equal(worldFull.compact, true);
    assert.ok(worldFull.edges.some((e) => e.bypass === true));

    const worldFiltered = buildFilteredLensScene('world', cards, idx, edges, { realmFilter: '东海群岛' });
    const locCol = worldFiltered.columns.find((c) => c.key === 'loc');
    assert.ok(locCol && locCol.nodes.every((n) => n.card.realm === '东海群岛'));

    const plotVol1 = buildFilteredLensScene('plot', cards, idx, edges, { realmFilter: '第一卷 起风' });
    const beatCol = plotVol1.columns.find((c) => c.key === 'beat');
    assert.ok(beatCol && beatCol.nodes.every((n) => n.card.volume === '第一卷 起风'));

    const ego1 = buildFilteredLensScene('ego', cards, idx, edges, { lens: 'ego', egoId: 'char_0', egoDepth: 1 });
    assert.ok(ego1.columns.every((c) => !c.key.endsWith('2')));

    const ego2 = buildFilteredLensScene('ego', cards, idx, edges, { lens: 'ego', egoId: 'char_0', egoDepth: 2 });
    const hop2Nodes = ego2.columns.flatMap((c) => c.nodes).filter((n) => n.hop === 2);
    assert.ok(hop2Nodes.length > 0);
    assert.ok(hop2Nodes.length <= MAX_EGO_SECOND_HOP_NODES);
  });

  it('balances populated masonry columns, isolates empty camps into shelf, and groups spies cleanly (v2.4.1)', () => {
    const cards = {
      camp: [
        { id: 'c_guard', title: '青澜港务阵营', maturity: '🟢 已锁定' },
        { id: 'c_mist', title: '雾岛星议阵营', maturity: '🟡 暂定草案' },
        { id: 'c_empty', title: '空壳待启阵营', maturity: '🟣 灵感孵化' },
        { id: 'c_street', title: '长街散户 / 独立客栈', maturity: '🟢 已锁定' }
      ],
      fac: [
        { id: 'f_empty', title: '零成员行会', campId: 'c_empty', tier: '跨界组织' },
        { id: 'f_escort', title: '顺风商队', campId: 'c_street', tier: '地方行帮' }
      ],
      loc: [],
      rule: [],
      char: [
        { id: 'ch_1', title: '顾承岳', role: '核心配角', factionIds: [], surfaceCampId: 'c_guard', actualCampId: 'c_guard' },
        { id: 'ch_2', title: '江暮云', role: '幕后推手', factionIds: [], surfaceCampId: 'c_mist', actualCampId: 'c_mist' },
        { id: 'ch_s1', title: '沈小渔（船妹）', role: '主角', factionIds: ['f_escort'], surfaceCampId: 'c_street', actualCampId: 'c_empty' },
        { id: 'ch_s2', title: '韩阿叔（老掌柜）', role: '核心配角', factionIds: [], surfaceCampId: 'c_street', actualCampId: 'c_guard' },
        { id: 'ch_s3', title: '严老板', role: '关键对手', factionIds: [], surfaceCampId: 'c_street', actualCampId: 'c_empty' }
      ],
      beat: [],
      clue: []
    };
    const idx = buildCardIndex(cards);
    const edges = collectAllEdges(cards, idx);
    const board = buildPowerBoardModel(cards, idx, edges, { lens: 'power' });

    assert.equal(shortenCampLabel('青澜港务阵营'), '青澜港务');
    assert.equal(shortenCampLabel('长街散户 / 独立客栈'), '长街散户');
    assert.equal(board.emptyZones.map((z) => z.id).join(','), 'c_empty');
    assert.equal(board.emptyZones[0].incomingSpyCount, 2);
    assert.equal(board.populatedZones.length, 3);
    assert.equal(board.balancedColumns[0].length + board.balancedColumns[1].length, 3);
    assert.ok(board.balancedColumns[0].length >= 1 && board.balancedColumns[1].length >= 1);
    assert.equal(board.spyGroups.length, 2);
    assert.equal(board.spyGroups[0].actualCampId, 'c_empty');
    assert.equal(board.spyGroups[0].chars.length, 2);
    assert.ok(CAMP_ACCENT_PALETTE.includes(board.populatedZones[0].accentColor));
  });

  it('ships wire-free masonry DOM, grouped spy inspector, quiet bypass CSS, and zero overlay SVG in source', async () => {
    const graphJs = await fs.readFile(path.join(rootDir, 'public/js/views/relation-graph.js'), 'utf8');
    const css = await fs.readFile(path.join(rootDir, 'public/styles/workshop.css'), 'utf8');

    assert.match(graphJs, /power-board-stage/);
    assert.match(graphJs, /power-empty-shelf/);
    assert.match(graphJs, /power-masonry/);
    assert.match(graphJs, /power-char-row/);
    assert.match(graphJs, /power-dest-pill/);
    assert.match(graphJs, /graph-spy-group/);
    assert.match(graphJs, /graph-highlight-item/);
    assert.match(graphJs, /graph-filter-bar/);
    assert.match(graphJs, /data-ego-depth/);
    assert.match(graphJs, /_lastNodeClick/);
    assert.doesNotMatch(graphJs, /power-overlay-svg/);
    assert.doesNotMatch(graphJs, /drawPowerOverlayLinks/);
    assert.match(css, /\.power-masonry\s*\{/);
    assert.match(css, /\.power-char-row\s*\{/);
    assert.match(css, /\.power-dest-pill\s*\{/);
    assert.match(css, /\.graph-spy-group\s*\{/);
    assert.match(css, /\.graph-highlight-item\s*\{/);
    assert.match(css, /\.graph-highlight-title\s*\{/);
    assert.match(css, /\.maturity-inline\s+svg\s*\{[\s\S]*width:\s*12px/);
    assert.match(css, /\.graph-canvas-wrap\s*>\s*#relation-svg\s*\{/);
    assert.match(css, /#relation-svg\s+\.graph-edge\.is-bypass\s*\{[\s\S]*opacity:\s*0/);
  });
});
