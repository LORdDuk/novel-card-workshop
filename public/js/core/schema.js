/**
 * 核心 Schema、词典配置、禁词检测与快照校验（浏览器、Edge、Node 通用，零外部依赖）
 */

export const MATURITY_OPTIONS = [
  '💡 灵感孵化',
  '🟡 暂定草案',
  '🟠 存在未决依赖',
  '🟢 已锁定定稿',
  '⚫ 已废弃'
];

export const CLUE_STATUS_OPTIONS = [
  '待拍板',
  '暂定方向',
  '已埋设待回收',
  '已确认闭合',
  '已废弃归档'
];

export const REFERENCE_TABOO_PRESET = [
  '境界',
  '修为几阶',
  '突破',
  '级别',
  '第几重',
  '等级',
  '战力'
];

export const DEFAULT_DICTIONARY = {
  realms: [],
  volumes: [],
  worldTracks: [],
  tabooWords: []
};

export const MATURITY_STYLE_MAP = {
  '💡 灵感孵化': { tone: 'idea', label: '灵感孵化' },
  '🟡 暂定草案': { tone: 'draft', label: '暂定草案' },
  '🟠 存在未决依赖': { tone: 'pending', label: '未决依赖' },
  '🟢 已锁定定稿': { tone: 'locked', label: '已锁定' },
  '⚫ 已废弃': { tone: 'archived', label: '已废弃' }
};

export const CLUE_STATUS_STYLE_MAP = {
  '待拍板': { tone: 'danger' },
  '暂定方向': { tone: 'draft' },
  '已埋设待回收': { tone: 'purple' },
  '已确认闭合': { tone: 'locked' },
  '已废弃归档': { tone: 'archived' }
};

const LEGACY_MATURITY_STYLE_MAP = {
  '🔒 已锁定': { tone: 'locked', label: '已锁定' },
  '📝 暂定草案': { tone: 'draft', label: '暂定草案' },
  '🗄️ 已废弃归档': { tone: 'archived', label: '已废弃' }
};

export function getMaturityMeta(maturity) {
  if (!maturity) return null;
  if (MATURITY_STYLE_MAP[maturity]) return MATURITY_STYLE_MAP[maturity];
  if (LEGACY_MATURITY_STYLE_MAP[maturity]) return LEGACY_MATURITY_STYLE_MAP[maturity];
  const label = String(maturity)
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D]+\s*/gu, '')
    .trim();
  return { tone: 'draft', label: label || String(maturity) };
}

export function getClueStatusTone(status) {
  switch (status) {
    case '已确认闭合':
      return 'locked';
    case '暂定方向':
      return 'draft';
    case '已埋设待回收':
      return 'idea';
    case '待拍板':
      return 'pending';
    case '已废弃归档':
      return 'archived';
    default:
      return status ? 'draft' : 'pending';
  }
}

export function isCardLocked(card, typeKey) {
  if (!card) return false;
  if (typeKey === 'clue') return getClueStatusTone(card.status) === 'locked';
  return getMaturityMeta(card.maturity)?.tone === 'locked';
}

export function classifyMaturityStats(cards = {}) {
  let locked = 0;
  let draft = 0;
  let pending = 0;
  let archived = 0;

  for (const typeDef of CARD_TYPES) {
    const list = Array.isArray(cards[typeDef.key]) ? cards[typeDef.key] : [];
    for (const card of list) {
      const tone =
        typeDef.key === 'clue'
          ? getClueStatusTone(card.status)
          : getMaturityMeta(card.maturity)?.tone || 'pending';
      if (tone === 'locked') locked += 1;
      else if (tone === 'draft') draft += 1;
      else if (tone === 'archived') archived += 1;
      else pending += 1;
    }
  }

  const total = locked + draft + pending + archived;
  return { locked, draft, pending, archived, total };
}

export const CARD_TYPES = [
  {
    key: 'camp',
    name: '阵营',
    icon: '🧭',
    prefix: 'CAMP',
    accent: '#2D6A5B',
    envDbKey: 'NOTION_DB_CAMP',
    description: '抽象立场与大派系，与具体组织势力解耦，用于表达双面站队与立场博弈。',
    fields: [
      { key: 'title', label: '阵营名称', notionProp: '阵营名称', type: 'title', required: true, placeholder: '如：守序同盟 / 破局阵营' },
      { key: 'stanceGoal', label: '核心诉求与理念', notionProp: '核心诉求与理念', type: 'rich_text', multiline: true, placeholder: '该阵营最根本的利益、哲学或行动目标' },
      { key: 'conflictDirection', label: '核心冲突方向', notionProp: '核心冲突方向', type: 'rich_text', multiline: true, placeholder: '与哪些立场存在天然冲突，冲突的核心资源是什么' },
      { key: 'knowledgeOverview', label: '信息掌握概览', notionProp: '信息掌握概览', type: 'rich_text', multiline: true, placeholder: '该阵营普遍掌握什么认知，存在什么集体盲区' },
      { key: 'activeRealms', label: '活跃世界/界域', notionProp: '活跃世界/界域', type: 'multi_select', dictionaryKey: 'realms', extensible: true, options: [] },
      { key: 'maturity', label: '成熟度状态', notionProp: '成熟度状态', type: 'select', options: MATURITY_OPTIONS, defaultValue: '💡 灵感孵化' }
    ]
  },
  {
    key: 'loc',
    name: '地域与地图',
    icon: '🗺️',
    prefix: 'LOC',
    accent: '#B08434',
    envDbKey: 'NOTION_DB_LOC',
    description: '世界板块、城邦秘境与过渡夹层，记录环境规则与角色进入门槛。',
    fields: [
      { key: 'title', label: '地点名称', notionProp: '地点名称', type: 'title', required: true, placeholder: '如：黑石镇 / 雾海边界' },
      { key: 'realm', label: '所属世界/界域', notionProp: '所属世界/界域', type: 'select', dictionaryKey: 'realms', extensible: true, options: [], placeholder: '可自由新增世界或界域名称' },
      { key: 'locType', label: '地域层级/类型', notionProp: '地域层级/类型', type: 'select', extensible: true, options: ['宏观界域', '大区/版图', '城邦/聚落', '险地/秘境', '宗门/建筑', '夹层/过渡带'] },
      { key: 'entryThreshold', label: '环境特征与进入门槛', notionProp: '环境特征与进入门槛', type: 'rich_text', multiline: true, placeholder: '特殊规则、危险源，以及什么样的人能进入或停留' },
      { key: 'narrativeRole', label: '核心功能与叙事作用', notionProp: '核心功能与叙事作用', type: 'rich_text', multiline: true, placeholder: '该地点在当前卷承担的冲突或换地图契机' },
      { key: 'maturity', label: '成熟度状态', notionProp: '成熟度状态', type: 'select', options: MATURITY_OPTIONS, defaultValue: '💡 灵感孵化' }
    ]
  },
  {
    key: 'fac',
    name: '势力',
    icon: '🏴',
    prefix: 'FAC',
    accent: '#334E7B',
    envDbKey: 'NOTION_DB_FAC',
    description: '具体组织实体，挂接阵营立场与据点，明确公开形象与暗面诉求。',
    fields: [
      { key: 'title', label: '势力名称', notionProp: '势力名称', type: 'title', required: true, placeholder: '如：某商盟 / 某隐秘结社' },
      { key: 'facType', label: '势力类型', notionProp: '势力类型', type: 'select', extensible: true, options: ['修行宗门', '官方机构', '隐秘组织', '革新派系', '商帮市井', '散修/松散群体'] },
      { key: 'tier', label: '势力层级', notionProp: '势力层级', type: 'select', extensible: true, options: ['顶级巨擘', '一方重镇', '跨界暗网', '地方行帮', '草根微末'] },
      { key: 'campId', label: '所属阵营', notionProp: '所属阵营', type: 'relation', target: 'camp', multiple: false },
      { key: 'baseLocIds', label: '主要据点', notionProp: '主要据点', type: 'relation', target: 'loc', multiple: true },
      { key: 'coreResources', label: '掌握的核心资源', notionProp: '掌握的核心资源', type: 'rich_text', multiline: true, placeholder: '控制的情报、通道、器物、武力或经济命脉' },
      { key: 'publicImage', label: '公开形象', notionProp: '公开形象', type: 'rich_text', multiline: true, placeholder: '外界与普通民众眼中它是什么样的组织' },
      { key: 'hiddenAgenda', label: '暗面诉求与秘密', notionProp: '暗面诉求与秘密', type: 'rich_text', multiline: true, placeholder: '真正推动它行动的隐藏企图与未公开秘密' },
      { key: 'maturity', label: '成熟度状态', notionProp: '成熟度状态', type: 'select', options: MATURITY_OPTIONS, defaultValue: '💡 灵感孵化' }
    ]
  },
  {
    key: 'rule',
    name: '器物与规则',
    icon: '🏺',
    prefix: 'RULE',
    accent: '#7A4B8E',
    envDbKey: 'NOTION_DB_RULE',
    description: '关键器物、世界法则、异象灾害与力量现象，注重可观察现象与代价。',
    fields: [
      { key: 'title', label: '名称', notionProp: '名称', type: 'title', required: true, placeholder: '如：某种信物 / 特定法则' },
      { key: 'category', label: '类别', notionProp: '类别', type: 'select', extensible: true, options: ['关键器物', '世界规则', '异象灾害', '力量现象', '线索文献', '生灵族群'] },
      { key: 'locIds', label: '关联地域', notionProp: '关联地域', type: 'relation', target: 'loc', multiple: true },
      { key: 'phenomenon', label: '外在现象与机制', notionProp: '外在现象与机制', type: 'rich_text', multiline: true, placeholder: '不用数值，而是用读者看得到的现象来描述它如何运作' },
      { key: 'costAndLimit', label: '代价与失效条件', notionProp: '代价与失效条件', type: 'rich_text', multiline: true, placeholder: '触发代价、反噬后果，以及它在什么情况下会失灵' },
      { key: 'maturity', label: '成熟度状态', notionProp: '成熟度状态', type: 'select', options: MATURITY_OPTIONS, defaultValue: '💡 灵感孵化' }
    ]
  },
  {
    key: 'char',
    name: '角色',
    icon: '👥',
    prefix: 'CHAR',
    accent: '#B83B2A',
    envDbKey: 'NOTION_DB_CHAR',
    description: '驱动冲突的人物卡片，重点设计欲望/恐惧、信息盲区与表面/实际双面阵营。',
    fields: [
      { key: 'title', label: '角色名', notionProp: '角色名', type: 'title', required: true, placeholder: '角色姓名' },
      { key: 'alias', label: '别名与标签', notionProp: '别名与标签', type: 'rich_text', placeholder: '绰号、外号或 3 个核心性格关键词' },
      { key: 'role', label: '定位', notionProp: '定位', type: 'select', extensible: true, options: ['主角', '核心配角', '关键对手', '幕后推手', '群像配角', '特殊存在'] },
      { key: 'factionIds', label: '所属势力', notionProp: '所属势力', type: 'relation', target: 'fac', multiple: true },
      { key: 'surfaceCampId', label: '表面阵营', notionProp: '表面阵营', type: 'relation', target: 'camp', multiple: false },
      { key: 'actualCampId', label: '实际阵营', notionProp: '实际阵营', type: 'relation', target: 'camp', multiple: false },
      { key: 'shiftTrigger', label: '立场偏移触发条件', notionProp: '立场偏移触发条件', type: 'rich_text', multiline: true, placeholder: '当表面阵营与实际阵营不一致时，什么事件会迫使他摊牌或倒戈' },
      { key: 'locIds', label: '常驻/初登场地域', notionProp: '常驻/初登场地域', type: 'relation', target: 'loc', multiple: true },
      { key: 'ruleIds', label: '关联器物与规则', notionProp: '关联器物与规则', type: 'relation', target: 'rule', multiple: true },
      { key: 'desireAndFear', label: '核心欲望与恐惧', notionProp: '核心欲望与恐惧', type: 'rich_text', multiline: true, placeholder: '他最想得到什么？最怕失去什么？为什么在压力下不会轻易退出？' },
      { key: 'publicIdentity', label: '公开身份', notionProp: '公开身份', type: 'rich_text', multiline: true, placeholder: '其他人眼中与故事前期展示给读者的身份' },
      { key: 'hiddenTruth', label: '隐藏真相与认知盲区', notionProp: '隐藏真相与认知盲区', type: 'rich_text', multiline: true, placeholder: '他不为人知的真实底牌，以及他自己误以为错的认知盲区' },
      { key: 'privateScale', label: '【私有】现象刻度与代价', notionProp: '【私有】现象刻度与代价', type: 'rich_text', multiline: true, isPrivate: true, placeholder: '仅作者可见：实力现象、能去哪、失效反例、输不起的代价' },
      { key: 'maturity', label: '成熟度状态', notionProp: '成熟度状态', type: 'select', options: MATURITY_OPTIONS, defaultValue: '💡 灵感孵化' }
    ]
  },
  {
    key: 'beat',
    name: '章节与节拍',
    icon: '📖',
    prefix: 'BEAT',
    accent: '#2B6CB0',
    envDbKey: 'NOTION_DB_BEAT',
    description: '双轨时间线排章卡：叙事拍序（可拖拽）与世界内时间锚点解耦，追踪冲突、钩子与信息差。',
    fields: [
      { key: 'title', label: '标题', notionProp: '标题', type: 'title', required: true, placeholder: '节拍或章节标题' },
      { key: 'order', label: '叙事拍序', notionProp: '叙事拍序', type: 'number', defaultValue: 10, placeholder: '10, 20, 30...' },
      { key: 'volume', label: '所属卷次', notionProp: '所属卷次', type: 'select', dictionaryKey: 'volumes', extensible: true, options: [], placeholder: '如：第一卷' },
      { key: 'worldTrack', label: '世界线标签', notionProp: '世界线标签', type: 'select', dictionaryKey: 'worldTracks', extensible: true, options: [], placeholder: '如：主世界线 / 暗线' },
      { key: 'inWorldTime', label: '世界内时间锚点', notionProp: '世界内时间锚点', type: 'rich_text', placeholder: '用于按世界真实时间排序，如：元年秋 / 过去第3日' },
      { key: 'granularity', label: '卡级粒度', notionProp: '卡级粒度', type: 'select', options: ['卷纲节拍', '细纲章节', '已落正文'], defaultValue: '卷纲节拍' },
      { key: 'draftStatus', label: '本地正文状态', notionProp: '本地正文状态', type: 'select', options: ['仅大纲节拍', '细纲就绪', '本地草稿中', '本地已成稿'], defaultValue: '仅大纲节拍' },
      { key: 'localFileRef', label: '本地稿相对路径指针', notionProp: '本地稿相对路径指针', type: 'rich_text', placeholder: '如：manuscript/第01章.txt（正文不进 Notion）' },
      { key: 'goalConflictOutcome', label: '目标-冲突-结果', notionProp: '目标-冲突-结果', type: 'rich_text', multiline: true, placeholder: '人物想做什么 → 遇到什么阻力/意外 → 本节落点结果' },
      { key: 'hookAndExpectation', label: '期待感与章末钩子', notionProp: '期待感与章末钩子', type: 'rich_text', multiline: true, placeholder: '读者此时在期待什么？章末抛出什么悬念诱导点开下一章？' },
      { key: 'infoGapShift', label: '本节制造或打破的信息差', notionProp: '本节制造或打破的信息差', type: 'rich_text', multiline: true, placeholder: '谁知道了新情报？谁仍然被蒙在鼓里？' },
      { key: 'locIds', label: '发生地域', notionProp: '发生地域', type: 'relation', target: 'loc', multiple: true },
      { key: 'charIds', label: '登场角色', notionProp: '登场角色', type: 'relation', target: 'char', multiple: true },
      { key: 'facIds', label: '涉及势力', notionProp: '涉及势力', type: 'relation', target: 'fac', multiple: true },
      { key: 'ruleIds', label: '涉及器物与规则', notionProp: '涉及器物与规则', type: 'relation', target: 'rule', multiple: true },
      { key: 'maturity', label: '成熟度状态', notionProp: '成熟度状态', type: 'select', options: MATURITY_OPTIONS, defaultValue: '💡 灵感孵化' }
    ]
  },
  {
    key: 'clue',
    name: '伏笔与待定',
    icon: '🧩',
    prefix: 'CLUE',
    accent: '#9B4D2B',
    envDbKey: 'NOTION_DB_CLUE',
    description: '管理伏笔「埋设 → 回收」闭环、信息差秘密与作者待拍板依赖，杜绝烂尾与吃书。',
    fields: [
      { key: 'title', label: '事项名称', notionProp: '事项名称', type: 'title', required: true, placeholder: '伏笔、秘密或待拍板依赖' },
      { key: 'clueType', label: '类型', notionProp: '类型', type: 'select', options: ['剧情伏笔', '信息差秘密', '未决依赖', '架构风险', '灵感待定'], defaultValue: '剧情伏笔' },
      { key: 'priority', label: '期待感/阻塞等级', notionProp: '期待感/阻塞等级', type: 'select', options: ['P0 阻塞核心', 'P1 影响架构', '宏观主线期待', '中观卷级悬念', '微观章级伏笔'], defaultValue: '中观卷级悬念' },
      { key: 'surfaceVsTruth', label: '表象与真相/缺口说明', notionProp: '表象与真相/缺口说明', type: 'rich_text', multiline: true, placeholder: '读者表面看到了什么？底层真相或待决策分歧是什么？' },
      { key: 'charIds', label: '关联角色', notionProp: '关联角色', type: 'relation', target: 'char', multiple: true },
      { key: 'facIds', label: '关联势力', notionProp: '关联势力', type: 'relation', target: 'fac', multiple: true },
      { key: 'campIds', label: '关联阵营', notionProp: '关联阵营', type: 'relation', target: 'camp', multiple: true },
      { key: 'ruleIds', label: '关联器物与规则', notionProp: '关联器物与规则', type: 'relation', target: 'rule', multiple: true },
      { key: 'plantedBeatIds', label: '埋设节拍', notionProp: '埋设节拍', type: 'relation', target: 'beat', multiple: true },
      { key: 'payoffBeatIds', label: '回收节拍', notionProp: '回收节拍', type: 'relation', target: 'beat', multiple: true },
      { key: 'status', label: '闭环状态', notionProp: '闭环状态', type: 'status', options: CLUE_STATUS_OPTIONS, defaultValue: '待拍板' }
    ]
  }
];

export const CARD_TEMPLATES = {
  camp: `## 核心理念与底线\n- \n\n## 与其他阵营的张力\n- \n\n## 内部派系分歧\n- `,
  loc: `## 感官特征与氛围\n- 气味 / 光线 / 声音：\n\n## 空间结构与规则细节\n- \n\n## 适合发生的典型冲突\n- `,
  fac: `## 组织架构与关键人物\n- \n\n## 日常运作与资金/资源来源\n- \n\n## 近期行动布局\n- `,
  rule: `## 运作现象（冰山之上）\n- \n\n## 底层逻辑（冰山之下）\n- \n\n## 压力测试与反例\n- `,
  char: `## 一句话出场画面\n- \n\n## 因果链与行为逻辑\n- 因为……所以……：\n\n## 删除测试\n- 若删掉该角色，主线/支线会损失什么：`,
  beat: `## 场景拆解\n1. 开场承接：\n2. 计划与意外：\n3. 情绪落点与章末钩子：\n\n## 写作备忘\n- `,
  clue: `## 埋设细节与释放条件\n- \n\n## 备选方案与取舍\n- 方案 A：\n- 方案 B：`
};

export function getCardType(typeKey) {
  return CARD_TYPES.find((t) => t.key === typeKey) || null;
}

export function createEmptySnapshot(meta = {}) {
  const cards = {};
  for (const type of CARD_TYPES) {
    cards[type.key] = [];
  }
  return {
    version: 2,
    projectName: meta.projectName || '《未命名新作》卡片工坊',
    mode: meta.mode || 'empty-clean',
    updatedAt: meta.updatedAt || null,
    databases: meta.databases || {},
    dictionary: {
      realms: [...(meta.dictionary?.realms || [])],
      volumes: [...(meta.dictionary?.volumes || [])],
      worldTracks: [...(meta.dictionary?.worldTracks || [])],
      tabooWords: [...(meta.dictionary?.tabooWords || [])]
    },
    cards
  };
}

const TABOO_SKIP_KEYS = new Set([
  'id',
  'code',
  'coverMediaId',
  'maturity',
  'status',
  'createdAt',
  'updatedAt',
  '_typeKey',
  'order'
]);

/**
 * 提取卡片中供避讳词检测的可编辑文本字段（跳过系统元数据与关联 ID）
 */
export function collectCardSearchableText(card) {
  if (card == null) return '';
  if (typeof card !== 'object') return String(card);
  const parts = [];
  for (const [key, value] of Object.entries(card)) {
    if (TABOO_SKIP_KEYS.has(key) || /(?:Id|Ids)$/.test(key)) continue;
    if (typeof value === 'string') {
      if (value.trim()) parts.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim()) {
          parts.push(item);
        } else if (item && typeof item === 'object' && typeof item.caption === 'string' && item.caption.trim()) {
          parts.push(item.caption);
        }
      }
    }
  }
  return parts.join('\n');
}

/**
 * 扫描文本或卡片对象中的自定义禁词列表，返回命中记录
 */
export function checkTabooWords(textOrCard, tabooWords = []) {
  const source =
    textOrCard && typeof textOrCard === 'object'
      ? collectCardSearchableText(textOrCard)
      : String(textOrCard || '');
  const cleanWords = Array.from(
    new Set(
      (Array.isArray(tabooWords) ? tabooWords : [])
        .map((w) => String(w || '').trim())
        .filter(Boolean)
    )
  );
  if (!source || cleanWords.length === 0) {
    return [];
  }

  const hits = [];
  for (const word of cleanWords) {
    let idx = source.indexOf(word);
    let count = 0;
    let snippet = '';
    while (idx !== -1) {
      if (count === 0) {
        const start = Math.max(0, idx - 12);
        const end = Math.min(source.length, idx + word.length + 12);
        snippet = (start > 0 ? '…' : '') + source.slice(start, end) + (end < source.length ? '…' : '');
      }
      count += 1;
      idx = source.indexOf(word, idx + word.length);
    }
    if (count > 0) {
      hits.push({ word, count, snippet });
    }
  }
  return hits;
}

/**
 * 校验快照结构与跨库关联完整性
 */
export function validateSnapshot(snapshot) {
  const errors = [];
  if (!snapshot || typeof snapshot !== 'object') {
    return { valid: false, errors: ['Snapshot must be an object'] };
  }
  if (!snapshot.cards || typeof snapshot.cards !== 'object') {
    return { valid: false, errors: ['Snapshot.cards must be an object'] };
  }

  const idIndex = new Map();
  for (const typeDef of CARD_TYPES) {
    const list = snapshot.cards[typeDef.key];
    if (!Array.isArray(list)) {
      errors.push(`Missing array for card type "${typeDef.key}"`);
      continue;
    }
    const typeSet = new Set();
    for (const card of list) {
      if (!card || !card.id) {
        errors.push(`Card in "${typeDef.key}" is missing an id`);
        continue;
      }
      if (typeSet.has(card.id)) {
        errors.push(`Duplicate card id "${card.id}" in "${typeDef.key}"`);
      }
      typeSet.add(card.id);
    }
    idIndex.set(typeDef.key, typeSet);
  }

  for (const typeDef of CARD_TYPES) {
    const list = snapshot.cards[typeDef.key];
    if (!Array.isArray(list)) continue;
    const relationFields = typeDef.fields.filter((f) => f.type === 'relation');

    for (const card of list) {
      for (const field of relationFields) {
        const targetSet = idIndex.get(field.target) || new Set();
        const raw = card[field.key];
        if (field.multiple) {
          if (raw == null) continue;
          if (!Array.isArray(raw)) {
            errors.push(`${typeDef.key}:${card.id}.${field.key} must be an array`);
            continue;
          }
          for (const targetId of raw) {
            if (!targetSet.has(targetId)) {
              errors.push(`Dangling relation ${typeDef.key}:${card.id}.${field.key} -> ${field.target}:${targetId}`);
            }
          }
        } else if (raw) {
          if (!targetSet.has(raw)) {
            errors.push(`Dangling relation ${typeDef.key}:${card.id}.${field.key} -> ${field.target}:${raw}`);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
