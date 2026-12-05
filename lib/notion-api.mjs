/**
 * 官方 Notion REST API v1 客户端（基于原生 fetch，Edge/Node 通用）
 */

import { CARD_TYPES, createEmptySnapshot, getCardType } from './schema.mjs';
import { extractNotionId } from './runtime-config.mjs';

const NOTION_API_BASE = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

export function getConfiguredDatabases(env = {}) {
  const map = {};
  for (const typeDef of CARD_TYPES) {
    const raw = String(env[typeDef.envDbKey] || '').trim();
    if (!raw) continue;
    const normalized = extractNotionId(raw);
    map[typeDef.key] = normalized || raw;
  }
  return map;
}

export function hasLiveNotionConfig(env = {}) {
  const token = String(env.NOTION_TOKEN || '').trim();
  if (!token) return false;
  return Object.keys(getConfiguredDatabases(env)).length > 0;
}

async function notionFetch(token, path, options = {}) {
  const res = await fetch(`${NOTION_API_BASE}${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }

  if (!res.ok) {
    const err = new Error(json?.message || `Notion API 请求失败 (${res.status})`);
    err.status = res.status;
    err.code = json?.code || 'notion_api_error';
    throw err;
  }
  return json;
}

function readPlainText(richTextArr = []) {
  if (!Array.isArray(richTextArr)) return '';
  return richTextArr.map((t) => t?.plain_text || '').join('');
}

function toRichTextBlocks(value) {
  const text = String(value || '');
  if (!text) return [];
  const chunks = [];
  for (let i = 0; i < text.length; i += 1900) {
    chunks.push({ type: 'text', text: { content: text.slice(i, i + 1900) } });
  }
  return chunks;
}

export function notionPageToCard(typeKey, page) {
  const typeDef = getCardType(typeKey);
  if (!typeDef || !page) return null;

  const props = page.properties || {};
  const card = {
    id: page.id,
    notionPageId: page.id,
    url: page.url || null,
    code: '',
    body: '',
    _bodyLoaded: false,
    lastEditedAt: page.last_edited_time || null
  };

  const uniqueIdProp = props['卡号'];
  if (uniqueIdProp?.type === 'unique_id' && uniqueIdProp.unique_id) {
    const prefix = uniqueIdProp.unique_id.prefix ? `${uniqueIdProp.unique_id.prefix}-` : '';
    card.code = `${prefix}${uniqueIdProp.unique_id.number ?? ''}`;
  }

  for (const field of typeDef.fields) {
    const prop = props[field.notionProp];
    if (!prop) {
      card[field.key] = field.multiple ? [] : (field.type === 'number' ? null : '');
      continue;
    }

    switch (field.type) {
      case 'title':
        card[field.key] = readPlainText(prop.title);
        break;
      case 'rich_text':
        card[field.key] = readPlainText(prop.rich_text);
        break;
      case 'select':
        card[field.key] = prop.select?.name || '';
        break;
      case 'multi_select':
        card[field.key] = Array.isArray(prop.multi_select) ? prop.multi_select.map((o) => o.name).filter(Boolean) : [];
        break;
      case 'status':
        card[field.key] = prop.status?.name || '';
        break;
      case 'number':
        card[field.key] = typeof prop.number === 'number' ? prop.number : null;
        break;
      case 'relation': {
        const ids = Array.isArray(prop.relation) ? prop.relation.map((r) => r.id).filter(Boolean) : [];
        card[field.key] = field.multiple ? ids : (ids[0] || '');
        break;
      }
      default:
        card[field.key] = '';
    }
  }

  return card;
}

export function cardToNotionProperties(typeKey, card, idMap = new Map()) {
  const typeDef = getCardType(typeKey);
  if (!typeDef) {
    throw new Error(`Unknown card type: ${typeKey}`);
  }

  const resolveId = (rawId) => {
    const s = String(rawId || '').trim();
    if (!s) return null;
    return idMap.get(s) || s;
  };

  const properties = {};
  for (const field of typeDef.fields) {
    if (!(field.key in card)) continue;
    const value = card[field.key];

    switch (field.type) {
      case 'title':
        properties[field.notionProp] = { title: toRichTextBlocks(value || '(未命名)') };
        break;
      case 'rich_text':
        properties[field.notionProp] = { rich_text: toRichTextBlocks(value || '') };
        break;
      case 'select':
        properties[field.notionProp] = { select: value ? { name: String(value) } : null };
        break;
      case 'multi_select':
        properties[field.notionProp] = {
          multi_select: (Array.isArray(value) ? value : [])
            .map((name) => String(name || '').trim())
            .filter(Boolean)
            .map((name) => ({ name }))
        };
        break;
      case 'status':
        properties[field.notionProp] = { status: value ? { name: String(value) } : null };
        break;
      case 'number': {
        const num = value === '' || value === null || value === undefined ? null : Number(value);
        properties[field.notionProp] = { number: Number.isFinite(num) ? num : null };
        break;
      }
      case 'relation': {
        const rawList = field.multiple ? (Array.isArray(value) ? value : []) : (value ? [value] : []);
        const resolved = rawList
          .map(resolveId)
          .filter((id) => id && !id.startsWith('local_'))
          .map((id) => ({ id }));
        properties[field.notionProp] = { relation: resolved };
        break;
      }
      default:
        break;
    }
  }

  return properties;
}

async function queryDatabaseAllPages(token, dbId) {
  const pages = [];
  let cursor = undefined;
  do {
    const body = { page_size: 100 };
    if (cursor) body.start_cursor = cursor;
    const data = await notionFetch(token, `/databases/${dbId}/query`, {
      method: 'POST',
      body
    });
    if (Array.isArray(data.results)) {
      pages.push(...data.results);
    }
    cursor = data.has_more ? data.next_cursor : undefined;
  } while (cursor);
  return pages;
}

export async function fetchLiveSnapshot(env = {}) {
  const token = String(env.NOTION_TOKEN || '').trim();
  const dbMap = getConfiguredDatabases(env);
  if (!token || Object.keys(dbMap).length === 0) {
    throw new Error('Notion 直连配置不完整');
  }

  const snapshot = createEmptySnapshot({
    mode: 'notion-live',
    updatedAt: new Date().toISOString(),
    databases: dbMap
  });

  const realmSet = new Set();
  const volumeSet = new Set();
  const trackSet = new Set();

  const entries = await Promise.all(
    CARD_TYPES.map(async (typeDef) => {
      const dbId = dbMap[typeDef.key];
      if (!dbId) return [typeDef.key, []];
      const pages = await queryDatabaseAllPages(token, dbId);
      const cards = pages
        .map((p) => notionPageToCard(typeDef.key, p))
        .filter(Boolean);
      return [typeDef.key, cards];
    })
  );

  for (const [typeKey, cards] of entries) {
    snapshot.cards[typeKey] = cards;
    for (const c of cards) {
      if (Array.isArray(c.activeRealms)) c.activeRealms.forEach((r) => r && realmSet.add(r));
      if (c.realm) realmSet.add(c.realm);
      if (c.volume) volumeSet.add(c.volume);
      if (c.worldTrack) trackSet.add(c.worldTrack);
    }
  }

  snapshot.dictionary.realms = Array.from(realmSet);
  snapshot.dictionary.volumes = Array.from(volumeSet);
  snapshot.dictionary.worldTracks = Array.from(trackSet);

  return snapshot;
}

function blocksToMarkdown(blocks = []) {
  const lines = [];
  for (const b of blocks) {
    const type = b.type;
    const data = b[type];
    if (!data) continue;
    const txt = readPlainText(data.rich_text || []);
    switch (type) {
      case 'heading_1':
        lines.push(`# ${txt}`);
        break;
      case 'heading_2':
        lines.push(`## ${txt}`);
        break;
      case 'heading_3':
        lines.push(`### ${txt}`);
        break;
      case 'bulleted_list_item':
        lines.push(`- ${txt}`);
        break;
      case 'numbered_list_item':
        lines.push(`1. ${txt}`);
        break;
      case 'to_do':
        lines.push(`- [${data.checked ? 'x' : ' '}] ${txt}`);
        break;
      case 'quote':
        lines.push(`> ${txt}`);
        break;
      case 'divider':
        lines.push('---');
        break;
      case 'paragraph':
      default:
        lines.push(txt);
        break;
    }
  }
  return lines.join('\n').trim();
}

function markdownToBlocks(markdown = '') {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('### ')) {
      blocks.push({ object: 'block', type: 'heading_3', heading_3: { rich_text: toRichTextBlocks(line.slice(4)) } });
    } else if (line.startsWith('## ')) {
      blocks.push({ object: 'block', type: 'heading_2', heading_2: { rich_text: toRichTextBlocks(line.slice(3)) } });
    } else if (line.startsWith('# ')) {
      blocks.push({ object: 'block', type: 'heading_1', heading_1: { rich_text: toRichTextBlocks(line.slice(2)) } });
    } else if (line.startsWith('- [x] ') || line.startsWith('- [ ] ')) {
      blocks.push({
        object: 'block',
        type: 'to_do',
        to_do: { checked: line.startsWith('- [x] '), rich_text: toRichTextBlocks(line.slice(6)) }
      });
    } else if (line.startsWith('- ')) {
      blocks.push({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: toRichTextBlocks(line.slice(2)) } });
    } else if (/^\d+\.\s+/.test(line)) {
      const stripped = line.replace(/^\d+\.\s+/, '');
      blocks.push({ object: 'block', type: 'numbered_list_item', numbered_list_item: { rich_text: toRichTextBlocks(stripped) } });
    } else if (line.startsWith('> ')) {
      blocks.push({ object: 'block', type: 'quote', quote: { rich_text: toRichTextBlocks(line.slice(2)) } });
    } else if (line.trim() === '---') {
      blocks.push({ object: 'block', type: 'divider', divider: {} });
    } else {
      blocks.push({ object: 'block', type: 'paragraph', paragraph: { rich_text: toRichTextBlocks(line) } });
    }
  }
  return blocks.slice(0, 95);
}

function assertValidNotionPageId(rawId, label = '页面 ID') {
  const normalized = extractNotionId(rawId);
  if (!normalized) {
    const err = new Error(`无效的 Notion ${label} 格式`);
    err.status = 400;
    throw err;
  }
  return normalized;
}

export async function fetchCardBody(env = {}, pageId) {
  const token = String(env.NOTION_TOKEN || '').trim();
  if (!token) throw new Error('未配置 NOTION_TOKEN');
  const safePageId = assertValidNotionPageId(pageId, '卡片 ID');
  const data = await notionFetch(token, `/blocks/${safePageId}/children?page_size=100`);
  return blocksToMarkdown(data.results || []);
}

async function replacePageBody(token, pageId, markdown) {
  const safePageId = assertValidNotionPageId(pageId, '页面 ID');
  const existing = await notionFetch(token, `/blocks/${safePageId}/children?page_size=100`);
  for (const blk of existing.results || []) {
    const safeBlockId = assertValidNotionPageId(blk?.id, '正文块 ID');
    await notionFetch(token, `/blocks/${safeBlockId}`, { method: 'DELETE' });
  }
  const newBlocks = markdownToBlocks(markdown);
  if (newBlocks.length > 0) {
    await notionFetch(token, `/blocks/${safePageId}/children`, {
      method: 'PATCH',
      body: { children: newBlocks }
    });
  }
}

export async function createNotionCard(env = {}, typeKey, card, idMap = new Map()) {
  const token = String(env.NOTION_TOKEN || '').trim();
  const dbMap = getConfiguredDatabases(env);
  const dbId = dbMap[typeKey];
  if (!token || !dbId) {
    throw new Error(`未配置数据库 ${typeKey} 的 Notion ID`);
  }

  const properties = cardToNotionProperties(typeKey, card, idMap);
  const children = card.body ? markdownToBlocks(card.body) : undefined;
  const page = await notionFetch(token, '/pages', {
    method: 'POST',
    body: {
      parent: { database_id: dbId },
      properties,
      ...(children && children.length > 0 ? { children } : {})
    }
  });
  return notionPageToCard(typeKey, page);
}

export async function updateNotionCard(env = {}, typeKey, pageId, fields, idMap = new Map()) {
  const token = String(env.NOTION_TOKEN || '').trim();
  if (!token) throw new Error('未配置 NOTION_TOKEN');
  const safePageId = assertValidNotionPageId(pageId, '卡片 ID');
  const properties = cardToNotionProperties(typeKey, fields, idMap);
  let page = null;
  if (Object.keys(properties).length > 0) {
    page = await notionFetch(token, `/pages/${safePageId}`, {
      method: 'PATCH',
      body: { properties }
    });
  }
  if ('body' in fields) {
    await replacePageBody(token, safePageId, fields.body || '');
  }
  return page ? notionPageToCard(typeKey, page) : { id: safePageId };
}

export async function applyPatchToNotion(env = {}, patch) {
  const token = String(env.NOTION_TOKEN || '').trim();
  if (!token) throw new Error('未配置 NOTION_TOKEN');

  const ops = patch?.operations || {};
  const created = Array.isArray(ops.created) ? ops.created : [];
  const updated = Array.isArray(ops.updated) ? ops.updated : [];
  const deleted = Array.isArray(ops.deleted) ? ops.deleted : [];

  const typeOrder = ['camp', 'loc', 'fac', 'rule', 'char', 'beat', 'clue'];
  const sortedCreated = [...created].sort(
    (a, b) => typeOrder.indexOf(a.typeKey) - typeOrder.indexOf(b.typeKey)
  );

  const idMap = new Map();
  let createdCount = 0;
  let updatedCount = 0;
  let deletedCount = 0;

  for (const item of sortedCreated) {
    const createdCard = await createNotionCard(env, item.typeKey, item.card || item, idMap);
    if (item.id && createdCard?.id) {
      idMap.set(item.id, createdCard.id);
    }
    createdCount += 1;
  }

  for (const item of updated) {
    const targetId = assertValidNotionPageId(item.notionPageId || idMap.get(item.id) || item.id, '更新卡片 ID');
    const fieldValues = {};
    for (const ch of item.changes || []) {
      fieldValues[ch.fieldKey] = ch.to;
    }
    await updateNotionCard(env, item.typeKey, targetId, fieldValues, idMap);
    updatedCount += 1;
  }

  for (const item of deleted) {
    const rawTargetId = item.notionPageId || item.id;
    if (rawTargetId && !String(rawTargetId).startsWith('local_')) {
      const targetId = assertValidNotionPageId(rawTargetId, '删除卡片 ID');
      await notionFetch(token, `/pages/${targetId}`, {
        method: 'PATCH',
        body: { archived: true }
      });
      deletedCount += 1;
    }
  }

  return { createdCount, updatedCount, deletedCount, idMap: Object.fromEntries(idMap) };
}

/**
 * 校验 Notion Integration Token 并逐库检查可访问性与标题
 */
export async function testNotionConnection(token, databasesMap = {}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    const err = new Error('请先提供 Notion Integration Token');
    err.status = 400;
    throw err;
  }

  const me = await notionFetch(cleanToken, '/users/me');
  const workspaceName = me?.bot?.workspace_name || me?.name || 'Notion Integration';

  const results = await Promise.all(
    CARD_TYPES.map(async (typeDef) => {
      const rawId = String(databasesMap[typeDef.key] || '').trim();
      if (!rawId) {
        return {
          key: typeDef.key,
          name: typeDef.name,
          configured: false,
          ok: false,
          status: 'unconfigured'
        };
      }
      const normalized = extractNotionId(rawId);
      if (!normalized) {
        return {
          key: typeDef.key,
          name: typeDef.name,
          configured: true,
          ok: false,
          status: 400,
          error: '数据库 ID 格式无效，请粘贴 32 位 UUID 或完整 Notion 数据库链接'
        };
      }
      try {
        const db = await notionFetch(cleanToken, `/databases/${normalized}`);
        return {
          key: typeDef.key,
          name: typeDef.name,
          configured: true,
          ok: true,
          id: normalized,
          title: readPlainText(db?.title) || typeDef.name
        };
      } catch (err) {
        return {
          key: typeDef.key,
          name: typeDef.name,
          configured: true,
          ok: false,
          id: normalized,
          status: err.status || 502,
          error: err.message || '无法读取该数据库，请确认已在页面 Connections 授权该 Integration'
        };
      }
    })
  );

  return {
    ok: true,
    workspaceName,
    botName: me?.name || '',
    databases: results,
    connectedCount: results.filter((r) => r.ok).length
  };
}
