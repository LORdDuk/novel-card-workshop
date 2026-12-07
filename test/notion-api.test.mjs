import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPatchToNotion,
  cardToNotionProperties,
  createNotionCard,
  fetchCardBody,
  fetchLiveSnapshot,
  getConfiguredDatabases,
  hasLiveNotionConfig,
  notionPageToCard,
  testNotionConnection,
  updateNotionCard
} from '../lib/notion-api.mjs';

const DB_CAMP = '11111111-1111-4111-8111-111111111111';
const DB_CHAR = '22222222-2222-4222-8222-222222222222';
const DB_BEAT = '33333333-3333-4333-8333-333333333333';
const DB_CLUE = '44444444-4444-4444-8444-444444444444';
const PAGE_CAMP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PAGE_CHAR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PAGE_BLK1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

async function withMockFetch(handler, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe('Notion REST client formatting, pagination, patching & connection check', () => {
  it('parses configured Notion database IDs from raw hex, dashed UUIDs, and full URLs', () => {
    const env = {
      NOTION_TOKEN: 'secret_mock_token_123',
      NOTION_DB_CAMP: '11111111111141118111111111111111',
      NOTION_DB_CHAR: `https://www.notion.so/myteam/${DB_CHAR.replace(/-/g, '')}?v=99999999999949998999999999999999`
    };
    assert.equal(hasLiveNotionConfig(env), true);
    assert.equal(hasLiveNotionConfig({ NOTION_TOKEN: 'secret_only' }), false);

    const dbMap = getConfiguredDatabases(env);
    assert.equal(dbMap.camp, DB_CAMP);
    assert.equal(dbMap.char, DB_CHAR);
  });

  it('converts Notion pages <-> local cards faithfully across all field types and idMap', () => {
    const samplePage = {
      id: PAGE_CHAR,
      url: 'https://www.notion.so/char',
      last_edited_time: '2026-12-07T01:00:00.000Z',
      properties: {
        卡号: { type: 'unique_id', unique_id: { prefix: 'CHAR', number: 12 } },
        角色名: { type: 'title', title: [{ plain_text: '林青梧' }] },
        别名与标签: { type: 'rich_text', rich_text: [{ plain_text: '渡口守望人' }] },
        定位: { type: 'select', select: { name: '主角' } },
        表面阵营: { type: 'relation', relation: [{ id: PAGE_CAMP }] },
        常驻_无效键: { type: 'rich_text', rich_text: [{ plain_text: 'ignored' }] }
      }
    };

    const card = notionPageToCard('char', samplePage);
    assert.equal(card.id, PAGE_CHAR);
    assert.equal(card.code, 'CHAR-12');
    assert.equal(card.title, '林青梧');
    assert.equal(card.alias, '渡口守望人');
    assert.equal(card.role, '主角');
    assert.equal(card.surfaceCampId, PAGE_CAMP);
    assert.deepEqual(card.factionIds, []);

    const longNote = '星'.repeat(2100);
    const idMap = new Map([['local_camp_1', PAGE_CAMP]]);
    const props = cardToNotionProperties(
      'char',
      {
        title: '林青梧',
        alias: longNote,
        role: '主角',
        surfaceCampId: 'local_camp_1',
        factionIds: ['local_unresolved_fac', PAGE_BLK1]
      },
      idMap
    );

    assert.equal(props['角色名'].title[0].text.content, '林青梧');
    assert.equal(props['别名与标签'].rich_text.length, 2);
    assert.equal(props['别名与标签'].rich_text[0].text.content.length, 1900);
    assert.equal(props['别名与标签'].rich_text[1].text.content.length, 200);
    assert.deepEqual(props['表面阵营'].relation, [{ id: PAGE_CAMP }]);
    assert.deepEqual(props['所属势力'].relation, [{ id: PAGE_BLK1 }]);

    const beatProps = cardToNotionProperties('beat', { title: '第一拍', order: 20 });
    assert.equal(beatProps['叙事拍序'].number, 20);
    assert.throws(() => cardToNotionProperties('unknown_type', { title: 'x' }), /Unknown card type/);
  });

  it('fetches paginated live snapshots and aggregates dictionary options across card types', async () => {
    const calls = [];
    const env = {
      NOTION_TOKEN: 'secret_mock_token',
      NOTION_DB_CAMP: DB_CAMP,
      NOTION_DB_BEAT: DB_BEAT
    };

    await withMockFetch(
      async (url, init = {}) => {
        calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
        if (url.endsWith(`/databases/${DB_CAMP}/query`)) {
          const reqBody = JSON.parse(init.body || '{}');
          if (!reqBody.start_cursor) {
            return jsonResponse({
              has_more: true,
              next_cursor: 'cur_2',
              results: [
                {
                  id: PAGE_CAMP,
                  properties: {
                    阵营名称: { type: 'title', title: [{ plain_text: '潮汐守望' }] },
                    '活跃世界/界域': { type: 'multi_select', multi_select: [{ name: '东海群岛' }] }
                  }
                }
              ]
            });
          }
          return jsonResponse({
            has_more: false,
            results: [
              {
                id: PAGE_CHAR,
                properties: {
                  阵营名称: { type: 'title', title: [{ plain_text: '远洋行商' }] },
                  '活跃世界/界域': { type: 'multi_select', multi_select: [{ name: '东海群岛' }, { name: '北境寒港' }] }
                }
              }
            ]
          });
        }
        if (url.endsWith(`/databases/${DB_BEAT}/query`)) {
          return jsonResponse({
            has_more: false,
            results: [
              {
                id: PAGE_BLK1,
                properties: {
                  标题: { type: 'title', title: [{ plain_text: '第1章 起帆' }] },
                  所属卷次: { type: 'select', select: { name: '第一卷' } },
                  世界线标签: { type: 'select', select: { name: '主线' } },
                  叙事拍序: { type: 'number', number: 10 }
                }
              }
            ]
          });
        }
        return jsonResponse({ message: 'unexpected url' }, 500);
      },
      async () => {
        const snap = await fetchLiveSnapshot(env);
        assert.equal(snap.mode, 'notion-live');
        assert.equal(snap.cards.camp.length, 2);
        assert.equal(snap.cards.beat.length, 1);
        assert.deepEqual(snap.dictionary.realms, ['东海群岛', '北境寒港']);
        assert.deepEqual(snap.dictionary.volumes, ['第一卷']);
        assert.deepEqual(snap.dictionary.worldTracks, ['主线']);
        assert.equal(calls.filter((c) => c.url.includes(DB_CAMP)).length, 2);
      }
    );
  });

  it('reads markdown body, updates properties, replaces blocks cleanly, and rejects malformed IDs', async () => {
    const env = { NOTION_TOKEN: 'secret_mock_token', NOTION_DB_CLUE: DB_CLUE };
    const opsLog = [];

    await assert.rejects(() => fetchCardBody(env, '../users/me'), (err) => err?.status === 400);
    await assert.rejects(
      () => updateNotionCard(env, 'clue', 'bad-id', { title: 'nope' }),
      (err) => err?.status === 400
    );

    await withMockFetch(
      async (url, init = {}) => {
        const method = init.method || 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        opsLog.push({ method, url, body });

        if (method === 'GET' && url.includes(`/blocks/${PAGE_CHAR}/children`)) {
          return jsonResponse({
            results: [
              { type: 'heading_2', heading_2: { rich_text: [{ plain_text: '核心设定' }] } },
              { type: 'to_do', to_do: { checked: true, rich_text: [{ plain_text: '已验证' }] } },
              { type: 'divider', divider: {} },
              { type: 'paragraph', paragraph: { rich_text: [{ plain_text: '补充说明' }] } }
            ]
          });
        }
        if (method === 'PATCH' && url.endsWith(`/pages/${PAGE_CHAR}`)) {
          return jsonResponse({
            id: PAGE_CHAR,
            properties: { 事项名称: { type: 'title', title: [{ plain_text: '星盘伏笔' }] } }
          });
        }
        if (method === 'GET' && url.includes(`/blocks/${PAGE_CHAR}/children`) === false && url.includes('/children')) {
          return jsonResponse({ results: [{ id: PAGE_BLK1 }] });
        }
        if (method === 'DELETE' && url.endsWith(`/blocks/${PAGE_BLK1}`)) {
          return jsonResponse({ archived: true });
        }
        if (method === 'PATCH' && url.endsWith(`/blocks/${PAGE_CHAR}/children`)) {
          return jsonResponse({ results: body?.children || [] });
        }
        if (method === 'GET' && url.includes('/children')) {
          return jsonResponse({ results: [{ id: PAGE_BLK1 }] });
        }
        return jsonResponse({}, 404);
      },
      async () => {
        const md = await fetchCardBody(env, PAGE_CHAR);
        assert.equal(md, '## 核心设定\n- [x] 已验证\n---\n补充说明');

        opsLog.length = 0;
        // Separate mock response for GET children during replacePageBody
        await withMockFetch(
          async (url, init = {}) => {
            const method = init.method || 'GET';
            const body = init.body ? JSON.parse(init.body) : null;
            opsLog.push({ method, url, body });
            if (method === 'PATCH' && url.endsWith(`/pages/${PAGE_CHAR}`)) {
              return jsonResponse({
                id: PAGE_CHAR,
                properties: {
                  事项名称: { type: 'title', title: [{ plain_text: '星盘伏笔' }] },
                  闭环状态: { type: 'status', status: { name: '已确认闭合' } }
                }
              });
            }
            if (method === 'GET' && url.includes(`/blocks/${PAGE_CHAR}/children`)) {
              return jsonResponse({ results: [{ id: PAGE_BLK1 }] });
            }
            if (method === 'DELETE' && url.endsWith(`/blocks/${PAGE_BLK1}`)) {
              return jsonResponse({ archived: true });
            }
            if (method === 'PATCH' && url.endsWith(`/blocks/${PAGE_CHAR}/children`)) {
              return jsonResponse({ results: body?.children || [] });
            }
            return jsonResponse({}, 500);
          },
          async () => {
            const updated = await updateNotionCard(env, 'clue', PAGE_CHAR, {
              title: '星盘伏笔',
              status: '已确认闭合',
              body: '# 新标题\n- 条目一\n> 引用\n---'
            });
            assert.equal(updated.title, '星盘伏笔');
            assert.equal(updated.status, '已确认闭合');
            assert.ok(opsLog.some((o) => o.method === 'DELETE' && o.url.endsWith(`/blocks/${PAGE_BLK1}`)));
            const patchBlocks = opsLog.find((o) => o.method === 'PATCH' && o.url.endsWith('/children'));
            assert.equal(patchBlocks.body.children.length, 4);
            assert.equal(patchBlocks.body.children[0].type, 'heading_1');
            assert.equal(patchBlocks.body.children[2].type, 'quote');
          }
        );
      }
    );
  });

  it('executes createNotionCard & applyPatchToNotion in dependency order and maps local IDs cleanly', async () => {
    const env = {
      NOTION_TOKEN: 'secret_mock_token',
      NOTION_DB_CAMP: DB_CAMP,
      NOTION_DB_CHAR: DB_CHAR
    };
    const sequence = [];

    await withMockFetch(
      async (url, init = {}) => {
        const method = init.method || 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        sequence.push({ method, url, body });

        if (method === 'POST' && url.endsWith('/pages')) {
          const isCamp = body.parent.database_id === DB_CAMP;
          return jsonResponse({
            id: isCamp ? PAGE_CAMP : PAGE_CHAR,
            properties: isCamp
              ? { 阵营名称: { type: 'title', title: [{ plain_text: '新阵营' }] } }
              : { 角色名: { type: 'title', title: [{ plain_text: '新角色' }] } }
          });
        }
        if (method === 'PATCH' && url.endsWith(`/pages/${PAGE_BLK1}`)) {
          return jsonResponse({ id: PAGE_BLK1, archived: true });
        }
        return jsonResponse({}, 400);
      },
      async () => {
        const directCard = await createNotionCard(env, 'camp', { title: '测试阵营' });
        assert.equal(directCard.id, PAGE_CAMP);

        sequence.length = 0;
        const summary = await applyPatchToNotion(env, {
          operations: {
            // Deliberately put char before camp to verify topological ordering
            created: [
              { id: 'local_char_1', typeKey: 'char', card: { title: '新角色', surfaceCampId: 'local_camp_1', body: '正文' } },
              { id: 'local_camp_1', typeKey: 'camp', card: { title: '新阵营' } }
            ],
            updated: [
              {
                id: PAGE_BLK1,
                typeKey: 'camp',
                changes: [{ fieldKey: 'title', to: '改名阵营' }]
              }
            ],
            deleted: [
              { id: 'local_unsynced_2' },
              { id: PAGE_BLK1 }
            ]
          }
        });

        assert.equal(summary.createdCount, 2);
        assert.equal(summary.updatedCount, 1);
        assert.equal(summary.deletedCount, 1);
        assert.equal(summary.idMap.local_camp_1, PAGE_CAMP);
        assert.equal(summary.idMap.local_char_1, PAGE_CHAR);

        // Camp must be created first, then char receives mapped PAGE_CAMP relation ID
        const posts = sequence.filter((s) => s.method === 'POST');
        assert.equal(posts[0].body.parent.database_id, DB_CAMP);
        assert.equal(posts[1].body.parent.database_id, DB_CHAR);
        assert.deepEqual(posts[1].body.properties['表面阵营'].relation, [{ id: PAGE_CAMP }]);
        assert.equal(posts[1].body.children[0].type, 'paragraph');

        const archiveCalls = sequence.filter((s) => s.method === 'PATCH' && s.body?.archived === true);
        assert.equal(archiveCalls.length, 1);
        assert.ok(archiveCalls[0].url.endsWith(`/pages/${PAGE_BLK1}`));
      }
    );
  });

  it('validates Notion connection, database access, malformed UUIDs & permission errors cleanly', async () => {
    await assert.rejects(() => testNotionConnection('  ', {}), (err) => err?.status === 400);

    await withMockFetch(
      async (url) => {
        if (url.endsWith('/users/me')) {
          return jsonResponse({ name: 'Bot', bot: { workspace_name: '作者工作区' } });
        }
        if (url.endsWith(`/databases/${DB_CAMP}`)) {
          return jsonResponse({ id: DB_CAMP, title: [{ plain_text: '阵营库' }] });
        }
        if (url.endsWith(`/databases/${DB_CHAR}`)) {
          return jsonResponse({ message: 'Could not find database' }, 404);
        }
        return jsonResponse({}, 500);
      },
      async () => {
        const res = await testNotionConnection('secret_ok', {
          camp: DB_CAMP,
          char: DB_CHAR,
          fac: 'not-a-uuid'
        });
        assert.equal(res.ok, true);
        assert.equal(res.workspaceName, '作者工作区');
        assert.equal(res.connectedCount, 1);

        const campRes = res.databases.find((d) => d.key === 'camp');
        const charRes = res.databases.find((d) => d.key === 'char');
        const facRes = res.databases.find((d) => d.key === 'fac');
        const locRes = res.databases.find((d) => d.key === 'loc');

        assert.equal(campRes.ok, true);
        assert.equal(campRes.title, '阵营库');
        assert.equal(charRes.ok, false);
        assert.equal(charRes.status, 404);
        assert.equal(facRes.ok, false);
        assert.equal(facRes.status, 400);
        assert.equal(locRes.configured, false);
        assert.equal(locRes.status, 'unconfigured');
      }
    );
  });
});
