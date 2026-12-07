import { CLUE_STATUS_STYLE_MAP, getClueStatusTone, getMaturityMeta } from '../core/schema.js';

export const ICONS = {
  plus: `<svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M7 2v10M2 7h10"/></svg>`,
  search: `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg>`,
  lock: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="5.5" width="7" height="5" rx="1"/><path d="M4 5.5V4a2 2 0 014 0v1.5"/></svg>`,
  back: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.5 3L4.5 6l3 3"/></svg>`,
  more: `<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>`,
  up: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5l3-3 3 3"/></svg>`,
  down: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>`,
  external: `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3H3v6h6V7"/><path d="M6.5 5.5L9.5 2.5"/><path d="M7 2.5h2.5V5"/></svg>`,
  filter: `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.25 3.5h11.5L9.5 8.5v4l-3-1.5v-2.5l-4.25-5z"/></svg>`
};

export function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const ts = Date.parse(isoString);
  if (!Number.isFinite(ts)) return '';
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return '刚刚';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(ts).toISOString().slice(0, 10);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeExternalUrl(rawUrl) {
  const input = String(rawUrl ?? '').trim();
  if (!input) return '';
  try {
    const parsed = new URL(input);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
  } catch {
    return '';
  }
}

export function stripEmojiLabel(str) {
  return String(str ?? '')
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/gu, '')
    .trim();
}

export function buildCardIndex(cardsMap = {}) {
  const map = new Map();
  for (const [typeKey, list] of Object.entries(cardsMap)) {
    if (!Array.isArray(list)) continue;
    for (const card of list) {
      map.set(card.id, { ...card, _typeKey: typeKey });
    }
  }
  return map;
}

export function getCardDisplayName(cardIndex, id) {
  const item = cardIndex.get(id);
  return item ? item.title : '';
}

function maturityDotSvg(tone) {
  switch (tone) {
    case 'locked':
      return `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.8" fill="currentColor"/><path d="M3.7 6.1l1.55 1.55 3.1-3.2" fill="none" stroke="var(--surface)" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    case 'idea':
      return `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" stroke-width="1.35" stroke-dasharray="2.2 1.7"/></svg>`;
    case 'pending':
      return `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6 1.8A4.2 4.2 0 0 0 6 10.2Z" fill="currentColor"/></svg>`;
    case 'archived':
      return `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" stroke-width="1.25" opacity="0.7"/><line x1="3" y1="9" x2="9" y2="3" stroke="currentColor" stroke-width="1.25"/></svg>`;
    case 'draft':
    default:
      return `<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" stroke-width="1.45"/></svg>`;
  }
}

export function renderMaturityIndicator(maturity) {
  if (!maturity) return '';
  const meta = getMaturityMeta(maturity);
  if (!meta) return '';
  const toneClass = meta.tone ? ` is-${meta.tone}` : '';
  return `<span class="maturity-inline${toneClass}">${maturityDotSvg(meta.tone)}<span>${escapeHtml(meta.label)}</span></span>`;
}

export function renderClueStatusIndicator(status) {
  if (!status) return '';
  const tone = getClueStatusTone(status);
  const toneClass = tone ? ` is-${tone}` : '';
  return `<span class="maturity-inline${toneClass}">${maturityDotSvg(tone)}<span>${escapeHtml(status)}</span></span>`;
}

export const renderMaturityBadge = renderMaturityIndicator;
export const renderClueStatusBadge = renderClueStatusIndicator;

export function renderRelationLinks(cardIndex, ids, targetTypeKey, prefix = '') {
  const arr = Array.isArray(ids) ? ids : ids ? [ids] : [];
  if (arr.length === 0) return '';
  return arr
    .map((id) => {
      const target = cardIndex.get(id);
      if (!target) return '';
      const label = prefix ? `${prefix}${target.title}` : target.title;
      return `<button type="button" class="inline-link" data-open-type="${escapeHtml(targetTypeKey)}" data-open-id="${escapeHtml(id)}">${escapeHtml(label)}</button>`;
    })
    .filter(Boolean)
    .join('');
}

export const renderRelationPills = renderRelationLinks;

const EMPTY_DESCRIPTIONS = {
  char: '一张角色卡记录一个人想要什么、害怕什么，以及他知道和不知道的事。新库不含任何预设内容。',
  camp: '阵营记录抽象立场与长期利益边界，帮助把“表面站队”和“真实归属”拆开。新库不含任何预设内容。',
  fac: '势力用于组织实际团体、据点与公开/暗面议程。新库不含任何预设内容。',
  loc: '地域卡记录环境门槛与空间尺度，方便核对角色动线是否自洽。新库不含任何预设内容。',
  rule: '器物与规则卡用现象、门槛与代价定义力量体系，不受死板数值束缚。新库不含任何预设内容。',
  beat: '节拍卡把叙事拍序与世界内时间锚点分开记录，方便试排插叙与多线收束。新库不含任何预设内容。',
  clue: '伏笔与待定用来追踪埋设与回收节点，避免连载后半程遗漏线头。新库不含任何预设内容。'
};

export function renderEmptyState({ isRealMode, typeName = '设定', typeKey = 'char', customNote = '' }) {
  if (isRealMode) {
    const bodyText = customNote || EMPTY_DESCRIPTIONS[typeKey] || '新库不含任何预设内容，一切设定由你亲手写就。';
    return `
      <section class="empty-state">
        <div class="empty-seal" aria-hidden="true">空牌组 · 提笔落墨</div>
        <h2>还没有${escapeHtml(typeName)}卡</h2>
        <p>${escapeHtml(bodyText)}</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-outline-strong" data-action="create-card">新建第一张${escapeHtml(typeName)}卡</button>
          <button type="button" class="text-link-btn" data-action="enter-demo">载入演示沙盒</button>
        </div>
      </section>
    `;
  }
  return `
    <section class="empty-state">
      <div class="empty-seal is-filter" aria-hidden="true">查无此卡</div>
      <h2>没有匹配的${escapeHtml(typeName)}卡</h2>
      <p>当前检索或筛选条件下暂无结果，可以清空筛选，或直接新建一张卡片。</p>
      <div class="empty-actions">
        <button type="button" class="btn btn-outline-strong" data-action="clear-filters">清空筛选</button>
        <button type="button" class="text-link-btn" data-action="create-card">新建${escapeHtml(typeName)}卡</button>
      </div>
    </section>
  `;
}

export { CLUE_STATUS_STYLE_MAP };
