/**
 * 远程 MCP（Model Context Protocol）Streamable HTTP 处理器（零外部依赖，JSON-RPC 2.0）
 * 兼容 2025-03-26 与 2024-11-05 协议版本，共用 agent-service 严格隔离逻辑
 */

import {
  checkTaboo,
  createCard,
  deleteOutlineNode,
  getCard,
  getChapter,
  getDiagnostics,
  getOutline,
  getPlotTimeline,
  getSchema,
  listProjects,
  searchCards,
  updateCard,
  updateChapterPlot,
  upsertOutlineNode
} from './agent-service.mjs';
import { CLUE_SLOT_ACTIONS, OUTLINE_CHAPTER_STATUSES } from './outline.mjs';
import { CARD_TYPES } from './schema.mjs';
import { APP_VERSION } from './updater.mjs';

const SUPPORTED_VERSIONS = new Set(['2025-03-26', '2024-11-05']);
const TYPE_KEYS = CARD_TYPES.map((t) => t.key);

const READ_TOOLS = [
  {
    name: 'list_projects',
    description: '列出当前 Agent 令牌被授权访问的小说书目与卡片统计',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'get_schema',
    description: '读取 7 类设定卡的字段 Schema、枚举值与目标书目自定义词典（界域、分卷、世界线、避讳词）',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（单书令牌可留空，自动锁定绑定书目）' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'search_cards',
    description: '按关键词、牌组类型、成熟度、阵营或界域检索卡片摘要列表（省 Token）',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        type: { type: 'string', enum: TYPE_KEYS, description: '限定卡片类型' },
        q: { type: 'string', description: '搜索关键词（标题、别名、编号、正文等）' },
        maturity: { type: 'string', description: '按成熟度或伏笔状态筛选' },
        campId: { type: 'string', description: '按阵营 ID 筛选' },
        realm: { type: 'string', description: '按界域/世界线筛选' },
        limit: { type: 'integer', default: 30, minimum: 1, maximum: 100 },
        offset: { type: 'integer', default: 0, minimum: 0 }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_card',
    description: '读取单张卡片的完整字段设定、正反向关联卡片与涉事伏笔',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        id: { type: 'string', description: '卡片 ID' },
        typeKey: { type: 'string', enum: TYPE_KEYS, description: '可选：明确指定牌组类型以加速查找' },
        includeRelations: { type: 'boolean', default: true, description: '是否同时解析正反向关联名称' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_plot_timeline',
    description: '导出叙事拍序或世界内真实时间线大纲，包含登场人物、地点与埋/收伏笔',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        mode: { type: 'string', enum: ['narrative', 'world'], default: 'narrative', description: 'narrative=叙事拍序，world=世界时间锚点' },
        volume: { type: 'string', description: '按所属卷次筛选' },
        worldTrack: { type: 'string', description: '按世界线标签筛选' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_diagnostics',
    description: '读取书目结构体检：定稿成熟度分布、未闭环伏笔、双面暗桩清单、孤立卡与避讳词命中',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'check_taboo',
    description: '检查一段新写的正文或设定文案是否命中当前书目的避讳词库',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        text: { type: 'string', description: '需要检查的文本内容' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_outline',
    description: '读取项目的「部 → 卷 → 章」完整目录树与卷章数量统计',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'get_chapter',
    description: '读取指定章节的出场卡槽（含卡片设定摘要）、分场景剧情推演与避讳词体检结果',
    inputSchema: {
      type: 'object',
      required: ['chapterId'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        chapterId: { type: 'string', description: '目标章节 ID' },
        includeCardDetails: { type: 'boolean', default: true, description: '是否一并返回入章卡片的脱敏详情' }
      },
      additionalProperties: false
    }
  }
];

const WRITE_TOOLS = [
  {
    name: 'create_card',
    description: '在授权书目内新建单张设定卡（建议先调用 get_schema 确认字段键名）',
    inputSchema: {
      type: 'object',
      required: ['typeKey', 'fields'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        typeKey: { type: 'string', enum: TYPE_KEYS, description: '卡片类型' },
        fields: { type: 'object', description: '卡片字段键值对（至少包含非空 title）' },
        body: { type: 'string', description: '可选：补充 Markdown 正文笔记' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'update_card',
    description: '增量更新单张卡片的指定字段，或追加正文笔记',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        id: { type: 'string', description: '卡片 ID' },
        typeKey: { type: 'string', enum: TYPE_KEYS, description: '可选牌组类型' },
        fields: { type: 'object', description: '需要局部更新的字段键值对' },
        body: { type: 'string', description: '可选：完整替换 Markdown 正文笔记' },
        appendBody: { type: 'string', description: '可选：向 Markdown 正文末尾追加一段新笔记（不覆盖旧内容）' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'upsert_outline_node',
    description: '在授权项目内新建或更新部（part）、卷（volume）或章（chapter）目录节点',
    inputSchema: {
      type: 'object',
      required: ['kind'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        kind: { type: 'string', enum: ['part', 'volume', 'chapter'], description: '节点层级' },
        id: { type: 'string', description: '留空则新建；传入已有 ID 则更新' },
        parentId: { type: 'string', description: '新建 volume 时传 partId；新建 chapter 时传 volumeId' },
        title: { type: 'string', description: '节点标题' },
        summary: { type: 'string', description: '节点梗概' },
        number: { type: 'integer', description: '章节序号（仅 chapter 有效）' },
        status: { type: 'string', enum: OUTLINE_CHAPTER_STATUSES, description: '章节状态' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'update_chapter_plot',
    description: '配置某章的出场卡槽（放入/移出卡片与本章作用）、分场景剧情流，并可选同步至排章板',
    inputSchema: {
      type: 'object',
      required: ['chapterId'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        chapterId: { type: 'string', description: '目标章节 ID' },
        title: { type: 'string', description: '章节标题' },
        status: { type: 'string', enum: OUTLINE_CHAPTER_STATUSES, description: '章节状态' },
        summary: { type: 'string', description: '本章梗概' },
        goalConflictOutcome: { type: 'string', description: '目标-冲突-结果' },
        hook: { type: 'string', description: '期待感与章末钩子' },
        infoGapShift: { type: 'string', description: '信息差变化' },
        addSlots: {
          type: 'array',
          description: '追加/更新放入本章的卡片（{typeKey, cardId, roleNote, clueAction}）',
          items: {
            type: 'object',
            required: ['cardId'],
            properties: {
              typeKey: { type: 'string', enum: TYPE_KEYS },
              cardId: { type: 'string' },
              roleNote: { type: 'string' },
              clueAction: { type: 'string', enum: CLUE_SLOT_ACTIONS }
            }
          }
        },
        removeSlotCardIds: {
          type: 'array',
          description: '要从本章移出的卡片 ID 列表',
          items: { type: 'string' }
        },
        scenes: {
          type: 'array',
          description: '按顺序完整替换本章分场景列表',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              title: { type: 'string' },
              locationId: { type: 'string' },
              cardRefs: { type: 'array' },
              plot: { type: 'string' },
              turn: { type: 'string' }
            }
          }
        },
        syncToBeat: { type: 'boolean', default: false, description: '是否同时生成/更新排章板关联节拍卡' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'delete_outline_node',
    description: '删除指定部（part）、卷（volume）或章（chapter）目录节点',
    inputSchema: {
      type: 'object',
      required: ['kind', 'id'],
      properties: {
        projectId: { type: 'string', description: '目标项目 ID（可留空）' },
        kind: { type: 'string', enum: ['part', 'volume', 'chapter'] },
        id: { type: 'string' }
      },
      additionalProperties: false
    }
  }
];

function jsonRpcSuccess(id, result) {
  return {
    jsonrpc: '2.0',
    id,
    result
  };
}

function jsonRpcError(id, code, message, data = undefined) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: err
  };
}

function parseResourceUri(uri) {
  const raw = String(uri || '').trim();
  if (raw === 'workshop://projects') return { kind: 'projects' };
  const match = /^workshop:\/\/project\/([^/]+)\/(schema|diagnostics|timeline|outline)$/.exec(raw);
  if (match) {
    return { kind: match[2], projectId: decodeURIComponent(match[1]) };
  }
  const cardMatch = /^workshop:\/\/project\/([^/]+)\/card\/([^/]+)$/.exec(raw);
  if (cardMatch) {
    return {
      kind: 'card',
      projectId: decodeURIComponent(cardMatch[1]),
      cardId: decodeURIComponent(cardMatch[2])
    };
  }
  const chapterMatch = /^workshop:\/\/project\/([^/]+)\/chapter\/([^/]+)$/.exec(raw);
  if (chapterMatch) {
    return {
      kind: 'chapter',
      projectId: decodeURIComponent(chapterMatch[1]),
      chapterId: decodeURIComponent(chapterMatch[2])
    };
  }
  return null;
}

async function handleSingleRpcMessage(msg, ctx) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0') {
    return jsonRpcError(null, -32600, '无效的 JSON-RPC 2.0 请求');
  }

  const isNotification = !Object.prototype.hasOwnProperty.call(msg, 'id') || msg.id === undefined;
  const method = String(msg.method || '');
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

  if (isNotification) {
    return null;
  }

  const id = msg.id;

  if (method === 'initialize') {
    const clientVer = String(params.protocolVersion || '');
    const protocolVersion = SUPPORTED_VERSIONS.has(clientVer) ? clientVer : '2025-03-26';
    const boundNote =
      ctx.authCtx?.projectId && ctx.authCtx.projectId !== '*'
        ? `当前令牌绑定单项目 ID「${ctx.authCtx.projectId}」，所有工具自动隔离在该项目内。`
        : '可通过可选 projectId 参数操作不同书目，留空则默认当前活跃书目。';
    const writeNote =
      ctx.authCtx?.scope === 'read_write'
        ? '已开放读写权限：创建或更新卡片前请先调用 get_schema 确认可用字段键名。'
        : '当前令牌为只读模式，仅提供查询与检查类工具。';

    return jsonRpcSuccess(id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
        resources: { subscribe: false, listChanged: false }
      },
      serverInfo: {
        name: 'novel-card-workshop',
        title: '小说卡片工坊',
        version: APP_VERSION
      },
      instructions: `小说卡片工坊（Novel Card Workshop）MCP 服务。${boundNote}${writeNote}`
    });
  }

  if (method === 'ping') {
    return jsonRpcSuccess(id, {});
  }

  if (method === 'tools/list') {
    const tools =
      ctx.authCtx?.scope === 'read_write' ? [...READ_TOOLS, ...WRITE_TOOLS] : [...READ_TOOLS];
    return jsonRpcSuccess(id, { tools });
  }

  if (method === 'tools/call') {
    const toolName = String(params.name || '').trim();
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};

    const handlers = {
      list_projects: () => listProjects(ctx),
      get_schema: () => getSchema(ctx, args),
      search_cards: () => searchCards(ctx, args),
      get_card: () => getCard(ctx, args),
      get_plot_timeline: () => getPlotTimeline(ctx, args),
      get_diagnostics: () => getDiagnostics(ctx, args),
      check_taboo: () => checkTaboo(ctx, args),
      get_outline: () => getOutline(ctx, args),
      get_chapter: () => getChapter(ctx, args),
      create_card: () => createCard(ctx, args),
      update_card: () => updateCard(ctx, args),
      upsert_outline_node: () => upsertOutlineNode(ctx, args),
      update_chapter_plot: () => updateChapterPlot(ctx, args),
      delete_outline_node: () => deleteOutlineNode(ctx, args)
    };

    const handler = handlers[toolName];
    if (!handler) {
      return jsonRpcError(id, -32602, `未知工具名称：${toolName}`);
    }

    try {
      const data = await handler();
      return jsonRpcSuccess(id, {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        structuredContent: data
      });
    } catch (err) {
      return jsonRpcSuccess(id, {
        isError: true,
        content: [{ type: 'text', text: err.message || '工具执行失败' }]
      });
    }
  }

  if (method === 'resources/list') {
    const projInfo = await listProjects(ctx);
    const resources = [
      {
        uri: 'workshop://projects',
        name: '授权书目概览',
        description: '当前 Agent 令牌可访问的小说书目与统计数据',
        mimeType: 'application/json'
      }
    ];
    for (const proj of projInfo.projects || []) {
      const pid = encodeURIComponent(proj.id);
      resources.push(
        {
          uri: `workshop://project/${pid}/schema`,
          name: `${proj.title} · 字段 Schema 与词典`,
          mimeType: 'application/json'
        },
        {
          uri: `workshop://project/${pid}/diagnostics`,
          name: `${proj.title} · 架构体检与未闭环伏笔`,
          mimeType: 'application/json'
        },
        {
          uri: `workshop://project/${pid}/timeline`,
          name: `${proj.title} · 双轨排章大纲`,
          mimeType: 'application/json'
        },
        {
          uri: `workshop://project/${pid}/outline`,
          name: `${proj.title} · 部卷章剧情目录`,
          mimeType: 'application/json'
        }
      );
    }
    return jsonRpcSuccess(id, { resources });
  }

  if (method === 'resources/templates/list') {
    return jsonRpcSuccess(id, {
      resourceTemplates: [
        {
          uriTemplate: 'workshop://project/{projectId}/schema',
          name: '项目字段 Schema 与词典',
          mimeType: 'application/json'
        },
        {
          uriTemplate: 'workshop://project/{projectId}/diagnostics',
          name: '项目架构诊断报告',
          mimeType: 'application/json'
        },
        {
          uriTemplate: 'workshop://project/{projectId}/timeline',
          name: '项目双轨排章大纲',
          mimeType: 'application/json'
        },
        {
          uriTemplate: 'workshop://project/{projectId}/card/{cardId}',
          name: '单张卡片完整详情',
          mimeType: 'application/json'
        },
        {
          uriTemplate: 'workshop://project/{projectId}/outline',
          name: '项目部卷章目录树',
          mimeType: 'application/json'
        },
        {
          uriTemplate: 'workshop://project/{projectId}/chapter/{chapterId}',
          name: '单章卡槽与分场剧情详情',
          mimeType: 'application/json'
        }
      ]
    });
  }

  if (method === 'resources/read') {
    const uri = String(params.uri || '');
    const parsed = parseResourceUri(uri);
    if (!parsed) {
      return jsonRpcError(id, -32602, `不支持或格式无效的资源 URI：${uri}`);
    }
    try {
      let data;
      if (parsed.kind === 'projects') data = await listProjects(ctx);
      else if (parsed.kind === 'schema') data = await getSchema(ctx, { projectId: parsed.projectId });
      else if (parsed.kind === 'diagnostics')
        data = await getDiagnostics(ctx, { projectId: parsed.projectId });
      else if (parsed.kind === 'timeline')
        data = await getPlotTimeline(ctx, { projectId: parsed.projectId });
      else if (parsed.kind === 'outline')
        data = await getOutline(ctx, { projectId: parsed.projectId });
      else if (parsed.kind === 'card')
        data = await getCard(ctx, { projectId: parsed.projectId, id: parsed.cardId });
      else if (parsed.kind === 'chapter')
        data = await getChapter(ctx, { projectId: parsed.projectId, chapterId: parsed.chapterId });

      return jsonRpcSuccess(id, {
        contents: [
          {
            uri,
            mimeType: 'application/json',
            text: JSON.stringify(data, null, 2)
          }
        ]
      });
    } catch (err) {
      return jsonRpcError(id, -32602, err.message || '读取资源失败');
    }
  }

  return jsonRpcError(id, -32601, `不支持的 MCP 方法：${method}`);
}

export async function handleMcpRequest(request, ctx) {
  const method = request.method.toUpperCase();
  if (method === 'GET') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed，请使用 POST /api/mcp' }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Allow: 'POST, DELETE, OPTIONS',
        'Cache-Control': 'no-store'
      }
    });
  }

  if (method === 'DELETE') {
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
  }

  if (method !== 'POST') {
    return new Response(JSON.stringify({ error: `不支持的 HTTP 方法：${method}` }), {
      status: 405,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        Allow: 'POST, DELETE, OPTIONS',
        'Cache-Control': 'no-store'
      }
    });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify(jsonRpcError(null, -32700, '请求体 JSON 解析失败')), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  if (Array.isArray(body)) {
    if (body.length === 0) {
      return new Response(JSON.stringify(jsonRpcError(null, -32600, '批处理数组不能为空')), {
        status: 400,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }
    const responses = [];
    for (const item of body) {
      const resItem = await handleSingleRpcMessage(item, ctx);
      if (resItem !== null) responses.push(resItem);
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
    }
    return new Response(JSON.stringify(responses), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  const single = await handleSingleRpcMessage(body, ctx);
  if (single === null) {
    return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }

  return new Response(JSON.stringify(single), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
