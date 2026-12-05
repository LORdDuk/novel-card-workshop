/**
 * 移动端 / 快捷键「闪念速记」核心构建与默认类型解析逻辑（零 DOM 依赖，可独立单测）
 */

import { getCardType } from './schema.js';
import { generateLocalCardId } from './store.js';

export const QUICK_CAPTURE_ORDER = ['clue', 'char', 'beat', 'rule', 'loc', 'fac', 'camp'];

export const QUICK_CAPTURE_META = {
  clue: {
    label: '伏笔灵感',
    summaryField: 'surfaceVsTruth',
    titlePlaceholder: '例：雨夜客栈柜台下的半枚铜钱',
    noteLabel: '表象与疑点（可选）',
    notePlaceholder: '记下当下闪过的悬念、秘密或预期回收方式…',
    hint: '将归入「伏笔与待定」并标记为「灵感待定 / 待拍板」'
  },
  char: {
    label: '人物剪影',
    summaryField: 'publicIdentity',
    titlePlaceholder: '例：摆渡老丈 / 林听泉',
    noteLabel: '表面身份或一句戏（可选）',
    notePlaceholder: '外貌记忆点、公开身份，或他为什么此刻出场…',
    hint: '将归入「角色」并标记为「💡 灵感孵化」'
  },
  beat: {
    label: '剧情节拍',
    summaryField: 'goalConflictOutcome',
    titlePlaceholder: '例：客栈灯灭，密信易主',
    noteLabel: '目标-冲突-落点（可选）',
    notePlaceholder: '谁想做什么 → 遇到什么意外 → 本节落点结果…',
    hint: '自动接续最末拍序（+10）并归入「章节与节拍」'
  },
  rule: {
    label: '器物规则',
    summaryField: 'phenomenon',
    titlePlaceholder: '例：子时燃香不熄之禁',
    noteLabel: '表层现象或代价（可选）',
    notePlaceholder: '用读者看得到的现象描述它如何运作与触发代价…',
    hint: '将归入「器物与规则」并标记为「💡 灵感孵化」'
  },
  loc: {
    label: '地点场景',
    summaryField: 'narrativeRole',
    titlePlaceholder: '例：渡口旧苇棚',
    noteLabel: '氛围特征或进入门槛（可选）',
    notePlaceholder: '气味光线、空间特征，或这里适合发生什么冲突…',
    hint: '将归入「地域与地图」并标记为「💡 灵感孵化」'
  },
  fac: {
    label: '组织势力',
    summaryField: 'publicImage',
    titlePlaceholder: '例：漕运盐帮暗哨',
    noteLabel: '公开形象与暗面图谋（可选）',
    notePlaceholder: '外人眼中的模样，以及暗地里真正盘算什么…',
    hint: '将归入「势力」并标记为「💡 灵感孵化」'
  },
  camp: {
    label: '阵营立场',
    summaryField: 'stanceGoal',
    titlePlaceholder: '例：守秘保全派',
    noteLabel: '核心诉求与底线（可选）',
    notePlaceholder: '该立场最根本的利益、理念或天然冲突方向…',
    hint: '将归入「阵营」并标记为「💡 灵感孵化」'
  }
};

export function resolveDefaultQuickType({ activeView = 'overview', activeDeck = 'char', lastType = '' } = {}) {
  if (activeView === 'gallery' && QUICK_CAPTURE_ORDER.includes(activeDeck)) {
    return activeDeck;
  }
  if (activeView === 'beats') return 'beat';
  if (activeView === 'radar') return 'clue';
  if (activeView === 'matrix') return 'fac';
  if (QUICK_CAPTURE_ORDER.includes(lastType)) return lastType;
  return 'clue';
}

export function buildQuickCaptureCard({
  typeKey = 'clue',
  title = '',
  note = '',
  existingCards = {}
} = {}) {
  const resolvedType = QUICK_CAPTURE_ORDER.includes(typeKey) ? typeKey : 'clue';
  const typeDef = getCardType(resolvedType);
  if (!typeDef) {
    throw new Error(`未知卡片类型：${typeKey}`);
  }

  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    throw new Error('请输入卡片名称或一句话标题');
  }
  const cleanNote = String(note || '').trim();

  const list = Array.isArray(existingCards?.[resolvedType]) ? existingCards[resolvedType] : [];
  const card = {
    id: generateLocalCardId(resolvedType, list),
    code: `${typeDef.prefix}-NEW`,
    body: cleanNote ? `## 闪念速记\n${cleanNote}` : '',
    _bodyLoaded: true
  };

  for (const field of typeDef.fields) {
    if (field.key === 'order') {
      const maxOrder = (existingCards?.beat || []).reduce((m, b) => Math.max(m, Number(b?.order) || 0), 0);
      card.order = maxOrder + 10;
    } else if ('defaultValue' in field) {
      card[field.key] = field.defaultValue;
    } else {
      card[field.key] = field.multiple ? [] : '';
    }
  }

  card.title = cleanTitle;
  if (resolvedType === 'clue') {
    card.clueType = '灵感待定';
    card.priority = '中观卷级悬念';
    card.status = '待拍板';
  } else {
    card.maturity = '💡 灵感孵化';
  }

  const meta = QUICK_CAPTURE_META[resolvedType];
  if (cleanNote && meta?.summaryField) {
    card[meta.summaryField] = cleanNote;
  }

  return { typeKey: resolvedType, card };
}
