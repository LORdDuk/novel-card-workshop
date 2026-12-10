import {
  CARD_TEMPLATES,
  CARD_TYPES,
  checkTabooWords,
  getCardType
} from '../core/schema.js';
import { findChaptersForCard } from '../core/outline.js';
import { findReverseReferences, isDoubleAgent } from '../core/store.js';
import {
  ICONS,
  buildCardIndex,
  escapeHtml,
  renderClueStatusIndicator,
  renderMaturityIndicator,
  sanitizeExternalUrl,
  stripEmojiLabel
} from '../utils/dom.js';
import { mediaUrl } from '../utils/media.js';

function collectLinkedItems(typeKey, card, cardsMap, cardIndex) {
  const seen = new Set();
  const links = [];

  const pushRef = (targetTypeKey, id) => {
    if (!id || id === card.id) return;
    const key = `${targetTypeKey}:${id}`;
    if (seen.has(key)) return;
    const target = cardIndex.get(id);
    if (!target) return;
    const def = getCardType(targetTypeKey || target._typeKey);
    seen.add(key);
    links.push({
      typeKey: def ? def.key : target._typeKey,
      typeName: (def ? def.name : '卡片').replace(/与.+$/, ''),
      id: target.id,
      title: target.title || '(未命名)'
    });
  };

  const typeDef = getCardType(typeKey);
  if (typeDef) {
    for (const f of typeDef.fields) {
      if (f.type !== 'relation') continue;
      if (typeKey === 'char' && (f.key === 'surfaceCampId' || f.key === 'actualCampId')) continue;
      const val = card[f.key];
      const arr = Array.isArray(val) ? val : val ? [val] : [];
      arr.forEach((id) => pushRef(f.target, id));
    }
  }

  // 反向关联（非伏笔类）
  for (const tDef of CARD_TYPES) {
    if (tDef.key === 'clue') continue;
    for (const other of cardsMap[tDef.key] || []) {
      if (other.id === card.id) continue;
      for (const f of tDef.fields) {
        if (f.type === 'relation' && f.target === typeKey) {
          const val = other[f.key];
          const hit = Array.isArray(val) ? val.includes(card.id) : val === card.id;
          if (hit) pushRef(tDef.key, other.id);
        }
      }
    }
  }

  return links;
}

function collectHookClues(typeKey, card, cardsMap) {
  if (typeKey === 'clue') return [];
  const clues = cardsMap.clue || [];
  const result = [];
  for (const clue of clues) {
    const match =
      (Array.isArray(clue.charIds) && clue.charIds.includes(card.id)) ||
      (Array.isArray(clue.facIds) && clue.facIds.includes(card.id)) ||
      (Array.isArray(clue.campIds) && clue.campIds.includes(card.id)) ||
      (Array.isArray(clue.ruleIds) && clue.ruleIds.includes(card.id)) ||
      (Array.isArray(clue.plantedBeatIds) && clue.plantedBeatIds.includes(card.id)) ||
      (Array.isArray(clue.payoffBeatIds) && clue.payoffBeatIds.includes(card.id));
    if (match) {
      result.push({
        id: clue.id,
        title: clue.title || '(未命名伏笔)',
        status: clue.status || '待拍板'
      });
    }
  }
  return result;
}

function renderProseBlock(label, text, { lead = false, emptyHint = '暂未填写' } = {}) {
  const hasVal = Boolean(String(text || '').trim());
  return `
    <section class="detail-section">
      <h2 class="detail-section-label">${escapeHtml(label)}</h2>
      <p class="detail-prose${lead ? ' is-lead' : ''}${hasVal ? '' : ' is-muted'}">${escapeHtml(
        hasVal ? text : emptyHint
      )}</p>
    </section>
  `;
}

function renderReadOnlyMain(typeKey, card, cardIndex, showPrivate = true) {
  if (typeKey === 'char') {
    const surfaceCamp = card.surfaceCampId ? cardIndex.get(card.surfaceCampId) : null;
    const actualCamp = card.actualCampId ? cardIndex.get(card.actualCampId) : null;
    const dbl = isDoubleAgent(card);
    const sealed = !showPrivate;

    return `
      ${renderProseBlock('公开身份与摘要', card.publicIdentity, { lead: true })}

      <div class="detail-two-col">
        ${renderProseBlock('核心欲望与恐惧', card.desireAndFear)}
        ${
          sealed
            ? `
              <section class="detail-section">
                <h2 class="detail-section-label">隐藏真相与信息盲区</h2>
                <div class="contrast-sealed-mask">
                  ${ICONS.lock}
                  <span>已随秘档封缄，截屏前隐藏真实底牌与剧透（点击「秘档：已封缄」展开）。</span>
                </div>
              </section>
            `
            : renderProseBlock('隐藏真相与信息盲区', card.hiddenTruth)
        }
      </div>

      <section class="detail-section">
        <h2 class="detail-section-label">表面与实际</h2>
        <div class="contrast-split-box">
          <div class="contrast-half">
            <div class="contrast-caption">表面阵营 · ${escapeHtml(surfaceCamp?.title || '未设置')}</div>
            <p class="detail-prose${card.publicIdentity ? '' : ' is-muted'}">${escapeHtml(
              card.publicIdentity || '在外界视线中维持的表面立场'
            )}</p>
          </div>
          <div class="contrast-half">
            <div class="contrast-caption${dbl && !sealed ? ' is-accent' : ''}">${
              sealed
                ? '实际阵营 · 已封缄'
                : `实际阵营 · ${escapeHtml(actualCamp?.title || surfaceCamp?.title || '未设置')}`
            }</div>
            ${
              sealed
                ? `<div class="contrast-sealed-mask">${ICONS.lock}<span>暗线阵营与立场偏移触发条件已封缄隐藏。</span></div>`
                : `
                  <p class="detail-prose${card.hiddenTruth ? '' : ' is-muted'}">${escapeHtml(
                    card.hiddenTruth || '暂无隐秘立场说明'
                  )}</p>
                  ${
                    card.shiftTrigger
                      ? `<div class="contrast-subnote">立场偏移触发条件：${escapeHtml(card.shiftTrigger)}</div>`
                      : ''
                  }
                `
            }
          </div>
        </div>
      </section>

      ${card.body ? renderProseBlock('补充正文笔记', card.body) : ''}
    `;
  }

  if (typeKey === 'camp') {
    return `
      ${renderProseBlock('核心诉求与理念', card.stanceGoal, { lead: true })}
      <div class="detail-two-col">
        ${renderProseBlock('信息掌握概览', card.knowledgeOverview)}
        ${renderProseBlock('核心冲突方向', card.conflictDirection)}
      </div>
      ${card.body ? renderProseBlock('补充正文笔记', card.body) : ''}
    `;
  }

  if (typeKey === 'fac') {
    return `
      ${renderProseBlock('掌握的核心资源', card.coreResources, { lead: true })}
      <section class="detail-section">
        <h2 class="detail-section-label">公开形象与暗面诉求</h2>
        <div class="contrast-split-box">
          <div class="contrast-half">
            <div class="contrast-caption">公开形象</div>
            <p class="detail-prose${card.publicImage ? '' : ' is-muted'}">${escapeHtml(
              card.publicImage || '暂未填写'
            )}</p>
          </div>
          <div class="contrast-half">
            <div class="contrast-caption is-accent">暗面诉求与秘密</div>
            <p class="detail-prose${card.hiddenAgenda ? '' : ' is-muted'}">${escapeHtml(
              card.hiddenAgenda || '暂未填写'
            )}</p>
          </div>
        </div>
      </section>
      ${card.body ? renderProseBlock('补充正文笔记', card.body) : ''}
    `;
  }

  if (typeKey === 'loc') {
    return `
      ${renderProseBlock('环境特征与进入门槛', card.entryThreshold, { lead: true })}
      ${renderProseBlock('核心功能与叙事作用', card.narrativeRole)}
      ${card.body ? renderProseBlock('补充正文笔记', card.body) : ''}
    `;
  }

  if (typeKey === 'rule') {
    return `
      <div class="detail-two-col" style="padding-top:0;border-top:0;">
        ${renderProseBlock('外在现象与机制', card.phenomenon, { lead: true })}
        ${renderProseBlock('代价与失效条件', card.costAndLimit)}
      </div>
      ${card.body ? renderProseBlock('补充正文笔记', card.body) : ''}
    `;
  }

  if (typeKey === 'beat') {
    return `
      ${renderProseBlock('目标 — 冲突 — 结果', card.goalConflictOutcome, { lead: true })}
      <div class="detail-two-col">
        ${renderProseBlock('期待感与章末钩子', card.hookAndExpectation)}
        ${renderProseBlock('本节信息差变化', card.infoGapShift)}
      </div>
      ${card.body ? renderProseBlock('场景拆解笔记', card.body) : ''}
    `;
  }

  return `
    ${renderProseBlock('表象与真相 / 缺口说明', card.surfaceVsTruth, { lead: true })}
    ${card.body ? renderProseBlock('补充正文笔记', card.body) : ''}
  `;
}

function buildAttributeRows(typeKey, card, cardIndex) {
  const rows = [];
  const valOrEmpty = (v) => (v ? { text: v, empty: false } : { text: '未设置', empty: true });

  if (typeKey === 'clue') {
    rows.push({ label: '闭环状态', html: renderClueStatusIndicator(card.status || '待拍板') });
    rows.push({ label: '类型', ...valOrEmpty(card.clueType) });
    rows.push({ label: '阻塞等级', ...valOrEmpty(card.priority) });
    return rows;
  }

  rows.push({
    label: '成熟度',
    html: renderMaturityIndicator(card.maturity || '💡 灵感孵化')
  });

  if (typeKey === 'char') {
    const surfaceCamp = card.surfaceCampId ? cardIndex.get(card.surfaceCampId) : null;
    const facNames = (card.factionIds || [])
      .map((id) => cardIndex.get(id)?.title)
      .filter(Boolean)
      .join('、');
    const locRealms = (card.locIds || [])
      .map((id) => cardIndex.get(id)?.realm)
      .filter(Boolean);
    rows.push({ label: '角色定位', ...valOrEmpty(card.role) });
    rows.push({ label: '活跃界域', ...valOrEmpty(locRealms[0] || '') });
    rows.push({ label: '表面阵营', ...valOrEmpty(surfaceCamp?.title || '') });
    rows.push({ label: '所属势力', ...valOrEmpty(facNames) });
  } else if (typeKey === 'camp') {
    rows.push({
      label: '活跃界域',
      ...valOrEmpty((card.activeRealms || []).join('、'))
    });
  } else if (typeKey === 'fac') {
    const camp = card.campId ? cardIndex.get(card.campId) : null;
    rows.push({ label: '势力类型', ...valOrEmpty(card.facType) });
    rows.push({ label: '势力层级', ...valOrEmpty(card.tier) });
    rows.push({ label: '所属阵营', ...valOrEmpty(camp?.title || '') });
  } else if (typeKey === 'loc') {
    rows.push({ label: '所属界域', ...valOrEmpty(card.realm) });
    rows.push({ label: '地域层级', ...valOrEmpty(card.locType) });
  } else if (typeKey === 'rule') {
    rows.push({ label: '类别', ...valOrEmpty(card.category) });
  } else if (typeKey === 'beat') {
    rows.push({ label: '叙事拍序', ...valOrEmpty(card.order != null ? `#${card.order}` : '') });
    rows.push({ label: '所属卷次', ...valOrEmpty(card.volume) });
    rows.push({ label: '世界线', ...valOrEmpty(card.worldTrack) });
    rows.push({ label: '世界时间锚点', ...valOrEmpty(card.inWorldTime) });
    rows.push({ label: '卡级粒度', ...valOrEmpty(card.granularity) });
    rows.push({ label: '正文状态', ...valOrEmpty(card.draftStatus) });
    rows.push({ label: '本地稿路径', ...valOrEmpty(card.localFileRef) });
  }

  return rows;
}

function renderReadOnlySide(typeKey, card, state, cardIndex) {
  const attrRows = buildAttributeRows(typeKey, card, cardIndex);
  const links = collectLinkedItems(typeKey, card, state.cards, cardIndex);
  const hooks = collectHookClues(typeKey, card, state.cards);

  const attrHtml = attrRows
    .map((r) => {
      if (r.html) {
        return `<div class="hairline-row"><dt class="hairline-dt">${escapeHtml(r.label)}</dt><dd class="hairline-dd">${r.html}</dd></div>`;
      }
      return `<div class="hairline-row"><dt class="hairline-dt">${escapeHtml(r.label)}</dt><dd class="hairline-dd${r.empty ? ' is-empty' : ''}">${escapeHtml(r.text)}</dd></div>`;
    })
    .join('');

  const linksHtml =
    links.length === 0
      ? `<div class="hairline-row"><span class="hairline-dd is-empty">暂无关联卡片</span></div>`
      : links
          .map(
            (l) => `
          <li class="hairline-row">
            <button type="button" class="hairline-link-btn" data-open-type="${escapeHtml(l.typeKey)}" data-open-id="${escapeHtml(l.id)}">${escapeHtml(l.title)}</button>
            <span class="hairline-right-tag">${escapeHtml(l.typeName)}</span>
          </li>
        `
          )
          .join('');

  const chapterRefs = findChaptersForCard(state.outline, typeKey, card.id);
  const chaptersSectionHtml = `
    <section class="side-section">
      <h2 class="detail-section-label">登场卷章</h2>
      <ul class="hairline-ul">
        ${
          chapterRefs.length === 0
            ? '<li class="hairline-row"><span class="hairline-dd is-empty">尚未放入任何卷章</span></li>'
            : chapterRefs
                .map(
                  (ref) => `
                <li class="hairline-row">
                  <button
                    type="button"
                    class="hairline-link-btn"
                    data-open-plot-chapter="${escapeHtml(ref.chapterId)}"
                    title="${escapeHtml(ref.roleNote || '点击直达卷章剧情台')}"
                  >${escapeHtml(ref.volumeTitle)} · 第${escapeHtml(ref.chapterNumber)}章 ${escapeHtml(ref.chapterTitle)}</button>
                  <span class="hairline-right-tag">${escapeHtml(ref.roleNote ? ref.roleNote.slice(0, 12) : ref.chapterStatus)}</span>
                </li>
              `
                )
                .join('')
        }
      </ul>
    </section>
  `;

  const hooksSectionHtml =
    typeKey === 'clue'
      ? ''
      : `
        <section class="side-section">
          <h2 class="detail-section-label">钩子与伏笔</h2>
          <ul class="hairline-ul">
            ${
              hooks.length === 0
                ? `<li class="hairline-row"><span class="hairline-dd is-empty">暂无关联伏笔</span></li>`
                : hooks
                    .map(
                      (h) => `
                    <li class="hairline-row">
                      <button type="button" class="hairline-link-btn" data-open-type="clue" data-open-id="${escapeHtml(h.id)}">${escapeHtml(h.title)}</button>
                      <span class="hairline-right-tag">${escapeHtml(h.status)}</span>
                    </li>
                  `
                    )
                    .join('')
            }
          </ul>
        </section>
      `;

  const privateSectionHtml =
    typeKey === 'char'
      ? `
        <section class="private-box${state.showPrivate ? '' : ' is-sealed'}">
          <div class="private-box-head">
            <h2 class="private-box-title">${ICONS.lock}<span class="private-seal-badge">秘档 · 仅作者可见</span></h2>
            <button type="button" class="text-link-btn is-sm private-box-toggle" data-action="toggle-private">${
              state.showPrivate ? '一键封缄' : '展开秘档'
            }</button>
          </div>
          ${
            state.showPrivate
              ? `<p class="private-box-text">${escapeHtml(card.privateScale || '暂无私有笔记与现象刻度。')}</p>`
              : '<div class="private-sealed-note">私有剧透笔记与现象刻度已封缄隐藏，适合导出或向他人截屏展示。</div>'
          }
          <div class="private-box-foot">仅自己可见，导出时隐藏</div>
        </section>
      `
      : '';

  return `
    <section class="side-section">
      <h2 class="detail-section-label">属性</h2>
      <dl class="hairline-dl">${attrHtml}</dl>
    </section>

    <section class="side-section">
      <h2 class="detail-section-label">关联卡片</h2>
      <ul class="hairline-ul">${linksHtml}</ul>
    </section>

    ${chaptersSectionHtml}
    ${hooksSectionHtml}
    ${privateSectionHtml}
  `;
}

function getFieldOptions(field, dictionary, currentVal) {
  const base = Array.isArray(field.options) ? [...field.options] : [];
  const dictItems =
    field.dictionaryKey && Array.isArray(dictionary?.[field.dictionaryKey])
      ? dictionary[field.dictionaryKey]
      : [];
  const merged = new Set([...base, ...dictItems]);
  if (Array.isArray(currentVal)) {
    currentVal.forEach((v) => v && merged.add(v));
  } else if (currentVal) {
    merged.add(currentVal);
  }
  return Array.from(merged);
}

function renderEditFieldHtml(field, draft, cardsMap, dictionary) {
  const val = draft[field.key];
  const reqMark = field.required ? ' *' : '';

  if (field.type === 'title') {
    return `
      <div class="form-field">
        <label for="field-${escapeHtml(field.key)}">${escapeHtml(field.label)}${reqMark}</label>
        <input
          id="field-${escapeHtml(field.key)}"
          class="input-control is-title"
          type="text"
          autocomplete="off"
          data-field-key="${escapeHtml(field.key)}"
          value="${escapeHtml(val ?? '')}"
          placeholder="${escapeHtml(field.placeholder || '')}…"
          required
        />
      </div>
    `;
  }

  if (field.type === 'rich_text' && !field.multiline) {
    return `
      <div class="form-field">
        <label for="field-${escapeHtml(field.key)}">${escapeHtml(field.label)}</label>
        <input
          id="field-${escapeHtml(field.key)}"
          class="input-control"
          type="text"
          autocomplete="off"
          data-field-key="${escapeHtml(field.key)}"
          value="${escapeHtml(val ?? '')}"
          placeholder="${escapeHtml(field.placeholder || '')}…"
        />
      </div>
    `;
  }

  if (field.type === 'number') {
    return `
      <div class="form-field">
        <label for="field-${escapeHtml(field.key)}">${escapeHtml(field.label)}</label>
        <input
          id="field-${escapeHtml(field.key)}"
          class="input-control"
          type="number"
          autocomplete="off"
          data-field-key="${escapeHtml(field.key)}"
          value="${escapeHtml(val ?? '')}"
          placeholder="${escapeHtml(field.placeholder || '')}…"
        />
      </div>
    `;
  }

  if (field.type === 'rich_text' && field.multiline) {
    return `
      <div class="form-field">
        <label for="field-${escapeHtml(field.key)}">
          <span>${escapeHtml(field.label)}</span>
          ${field.isPrivate ? '<span class="pill-tag">仅自己可见</span>' : ''}
        </label>
        <textarea
          id="field-${escapeHtml(field.key)}"
          class="textarea-control"
          data-field-key="${escapeHtml(field.key)}"
          placeholder="${escapeHtml(field.placeholder || '')}…"
        >${escapeHtml(val ?? '')}</textarea>
      </div>
    `;
  }

  if (field.type === 'select' || field.type === 'status') {
    const opts = getFieldOptions(field, dictionary, val);
    return `
      <div class="form-field">
        <label for="field-${escapeHtml(field.key)}">${escapeHtml(field.label)}</label>
        <div class="inline-add-row">
          <select id="field-${escapeHtml(field.key)}" class="select-control" data-field-key="${escapeHtml(field.key)}">
            <option value="">（未设置）</option>
            ${opts
              .map(
                (opt) =>
                  `<option value="${escapeHtml(opt)}" ${val === opt ? 'selected' : ''}>${escapeHtml(
                    stripEmojiLabel(opt)
                  )}</option>`
              )
              .join('')}
          </select>
          ${
            field.extensible
              ? `<button type="button" class="btn btn-sm" data-toggle-add-opt="${escapeHtml(field.key)}">新增</button>`
              : ''
          }
        </div>
        ${
          field.extensible
            ? `<div class="inline-add-row hidden" data-inline-add-box="${escapeHtml(field.key)}">
                 <input type="text" class="input-control" autocomplete="off" placeholder="输入新选项名称…" data-inline-add-input="${escapeHtml(field.key)}" />
                 <button type="button" class="btn btn-sm btn-primary" data-commit-add-opt="${escapeHtml(field.key)}" data-dict-key="${escapeHtml(field.dictionaryKey || '')}">确定</button>
               </div>`
            : ''
        }
      </div>
    `;
  }

  if (field.type === 'multi_select') {
    const opts = getFieldOptions(field, dictionary, val);
    const selectedSet = new Set(Array.isArray(val) ? val : []);
    return `
      <div class="form-field">
        <div class="field-head">
          <span>${escapeHtml(field.label)}</span>
          ${
            field.extensible
              ? `<button type="button" class="text-link-btn is-sm" data-toggle-add-opt="${escapeHtml(field.key)}">新增选项</button>`
              : ''
          }
        </div>
        <div class="chip-picker" data-multi-key="${escapeHtml(field.key)}">
          ${
            opts.length === 0
              ? '<span class="hairline-right-tag">暂无选项，点击右上角新增</span>'
              : opts
                  .map(
                    (opt) =>
                      `<button type="button" class="chip-option${selectedSet.has(opt) ? ' is-selected' : ''}" data-multi-val="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`
                  )
                  .join('')
          }
        </div>
        ${
          field.extensible
            ? `<div class="inline-add-row hidden" data-inline-add-box="${escapeHtml(field.key)}">
                 <input type="text" class="input-control" autocomplete="off" placeholder="输入新标签名…" data-inline-add-input="${escapeHtml(field.key)}" />
                 <button type="button" class="btn btn-sm btn-primary" data-commit-add-multi="${escapeHtml(field.key)}" data-dict-key="${escapeHtml(field.dictionaryKey || '')}">确定</button>
               </div>`
            : ''
        }
      </div>
    `;
  }

  if (field.type === 'relation') {
    const candidates = (cardsMap[field.target] || []).filter((c) => c.id !== draft.id);
    const selectedSet = new Set(field.multiple ? (Array.isArray(val) ? val : []) : val ? [val] : []);
    return `
      <div class="form-field">
        <span class="field-head">${escapeHtml(field.label)}（${field.multiple ? '可多选' : '单选'}）</span>
        <div class="chip-picker" data-rel-key="${escapeHtml(field.key)}" data-multiple="${field.multiple ? '1' : '0'}">
          ${
            candidates.length === 0
              ? '<span class="hairline-right-tag">目标卡库暂无卡片</span>'
              : candidates
                  .map(
                    (c) =>
                      `<button type="button" class="chip-option${selectedSet.has(c.id) ? ' is-selected' : ''}" data-rel-id="${escapeHtml(c.id)}">${escapeHtml(c.title || '(未命名)')}</button>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  }

  return '';
}

function renderReadOnlyGallerySection(card) {
  const items = Array.isArray(card.gallery) ? card.gallery.filter((g) => g && g.id) : [];
  if (items.length === 0) return '';
  return `
    <section class="detail-section">
      <h2 class="detail-section-label">插画与视觉参考（${items.length}）</h2>
      <div class="detail-gallery-grid">
        ${items
          .map(
            (item) => `
          <figure class="detail-gallery-item">
            <button
              type="button"
              class="detail-gallery-thumb-btn"
              data-lightbox-url="${escapeHtml(mediaUrl(item.id))}"
              data-lightbox-caption="${escapeHtml(item.caption || card.title || '')}"
              aria-label="放大查看 ${escapeHtml(item.caption || card.title || '插画')}"
            >
              <img src="${escapeHtml(mediaUrl(item.id))}" alt="${escapeHtml(item.caption || card.title || '插画')}" loading="lazy" decoding="async" />
            </button>
            ${item.caption ? `<figcaption class="detail-gallery-caption">${escapeHtml(item.caption)}</figcaption>` : ''}
          </figure>
        `
          )
          .join('')}
      </div>
    </section>
  `;
}

function renderEditMediaPanel(typeKey, draft, state) {
  const canUpload = Boolean(state.mediaEnabled && !state.demoMode);
  const coverId = String(draft.coverMediaId || '').trim();
  const galleryItems = Array.isArray(draft.gallery) ? draft.gallery : [];
  const mainLabel = typeKey === 'char' ? '人物画像 / 立绘' : typeKey === 'loc' ? '地域地图 / 场景图' : '主视觉配图';

  return `
    <div class="media-edit-panel">
      <div class="media-edit-block">
        <div class="media-edit-head">
          <span class="field-head">${escapeHtml(mainLabel)}</span>
          <div class="media-edit-btns">
            <input type="file" id="detail-cover-file" accept="image/png,image/jpeg,image/webp,image/gif" class="hidden" />
            <button type="button" class="btn btn-sm" id="btn-detail-upload-cover" ${canUpload ? '' : 'disabled'}>
              ${coverId ? '更换主图' : '上传主图'}
            </button>
            <button type="button" class="btn btn-sm btn-ghost ${coverId ? '' : 'hidden'}" id="btn-detail-remove-cover">移除</button>
          </div>
        </div>
        <div id="detail-cover-preview-box" class="media-main-preview${typeKey === 'char' ? ' is-portrait' : ''}">
          ${
            coverId
              ? `<img src="${escapeHtml(mediaUrl(coverId))}" alt="${escapeHtml(draft.title || '主图')}" decoding="async" />`
              : `<span class="media-empty-hint">${
                  state.demoMode
                    ? '演示沙盒下不支持上传图片'
                    : canUpload
                      ? '自动压成高清 WebP 存入私有 R2 存储'
                      : '当前环境未配置媒体存储'
                }</span>`
          }
        </div>
      </div>

      <div class="media-edit-block">
        <div class="media-edit-head">
          <span id="detail-gallery-count-heading" class="field-head">插画与参考图集（${galleryItems.length}）</span>
          <div class="media-edit-btns">
            <input type="file" id="detail-gallery-file" accept="image/png,image/jpeg,image/webp,image/gif" multiple class="hidden" />
            <button type="button" class="btn btn-sm" id="btn-detail-upload-gallery" ${canUpload ? '' : 'disabled'}>
              + 添加插画
            </button>
          </div>
        </div>
        <div id="detail-gallery-edit-list" class="media-gallery-edit-list">
          ${
            galleryItems.length === 0
              ? '<div class="media-empty-hint">暂无补充插画（可多选上传场景、服装、道具草图）。</div>'
              : galleryItems
                  .map(
                    (g, idx) => `
                  <div class="media-gallery-edit-item" data-gallery-idx="${idx}">
                    <img src="${escapeHtml(mediaUrl(g.id))}" alt="" loading="lazy" decoding="async" />
                    <input
                      type="text"
                      class="input-control media-caption-input"
                      data-gallery-caption-idx="${idx}"
                      placeholder="输入图注（选填）…"
                      value="${escapeHtml(g.caption || '')}"
                    />
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost btn-danger-text"
                      data-gallery-remove-idx="${idx}"
                    >移除</button>
                  </div>
                `
                  )
                  .join('')
          }
        </div>
      </div>
    </div>
  `;
}

function renderEditLayout(typeDef, draft, cardsMap, dictionary, state) {
  const mainKeys = new Set([
    'title',
    'stanceGoal',
    'knowledgeOverview',
    'conflictDirection',
    'entryThreshold',
    'narrativeRole',
    'coreResources',
    'publicImage',
    'hiddenAgenda',
    'phenomenon',
    'costAndLimit',
    'desireAndFear',
    'publicIdentity',
    'hiddenTruth',
    'shiftTrigger',
    'goalConflictOutcome',
    'hookAndExpectation',
    'infoGapShift',
    'surfaceVsTruth'
  ]);

  const mainFields = typeDef.fields.filter((f) => mainKeys.has(f.key));
  const sideFields = typeDef.fields.filter((f) => !mainKeys.has(f.key));

  return `
    <div id="detail-taboo-box" class="inline-alert hidden" aria-live="polite"></div>
    <div id="detail-validation-box" class="inline-alert hidden" aria-live="polite"></div>
    <form id="detail-edit-form" class="detail-columns">
      <div class="detail-main-col">
        <div class="form-stack">
          ${mainFields.map((f) => renderEditFieldHtml(f, draft, cardsMap, dictionary)).join('')}
          <div class="form-field">
            <label for="detail-body-md">
              <span>补充正文笔记（Markdown）</span>
              <button type="button" class="text-link-btn is-sm" id="btn-apply-template">套用标准卡片模板</button>
            </label>
            <textarea
              id="detail-body-md"
              class="textarea-control is-mono"
              placeholder="可记录详细细节、备选方案与压力测试结论…"
            >${escapeHtml(draft.body || '')}</textarea>
          </div>
          ${renderEditMediaPanel(typeDef.key, draft, state)}
        </div>
      </div>

      <aside class="detail-side-col">
        <div class="form-stack">
          ${sideFields.map((f) => renderEditFieldHtml(f, draft, cardsMap, dictionary)).join('')}
        </div>
      </aside>
    </form>
  `;
}

export function renderCardDetailView(container, state, actions) {
  const sel = state.selectedCard;
  if (!sel) return;

  const typeDef = getCardType(sel.typeKey);
  if (!typeDef) return;

  const isNew = Boolean(sel.isNew);
  const editing = isNew || Boolean(sel.editing);
  const cardIndex = buildCardIndex(state.cards);

  const list = state.cards[sel.typeKey] || [];
  const sourceCard = isNew ? sel.draft : list.find((c) => c.id === sel.id) || sel.draft;
  if (!sourceCard) {
    actions.closeDetail();
    return;
  }

  const draft = structuredClone(sourceCard);
  if (!Array.isArray(draft.gallery)) draft.gallery = [];
  draft.coverMediaId = String(draft.coverMediaId || '').trim();
  const removedMediaIds = [];
  const reverseRefs = !editing ? findReverseReferences(state.cards, sel.typeKey, draft.id) : [];
  const chapterRefs = !editing ? findChaptersForCard(state.outline, sel.typeKey, draft.id) : [];

  const subtitleParts = [];
  if (draft.alias) subtitleParts.push(draft.alias);
  if (draft.role) subtitleParts.push(draft.role);
  if (draft.facType) subtitleParts.push(draft.facType);
  if (draft.tier) subtitleParts.push(draft.tier);
  if (draft.locType) subtitleParts.push(draft.locType);
  if (draft.category) subtitleParts.push(draft.category);
  if (draft.clueType) subtitleParts.push(draft.clueType);
  if (draft.volume) subtitleParts.push(draft.volume);

  const secretToggleBtn =
    !editing && sel.typeKey === 'char'
      ? `<button type="button" class="btn btn-sm detail-secret-btn${state.showPrivate ? '' : ' is-sealed'}" id="btn-detail-toggle-private" aria-pressed="${
          state.showPrivate ? 'false' : 'true'
        }">${ICONS.lock}<span>${state.showPrivate ? '秘档：显示中' : '秘档：已封缄'}</span></button>`
      : '';

  const safeNotionUrl = sanitizeExternalUrl(draft.url);
  const topActionsHtml = editing
    ? `
      <span class="save-hint">${isNew ? '正在创建新卡' : '编辑中…'}</span>
      <button type="button" class="btn btn-sm" id="btn-detail-cancel">取消</button>
      <button type="button" class="btn btn-primary btn-sm" id="btn-detail-save">保存卡片</button>
    `
    : `
      <span class="save-hint">${state.demoMode ? '示例模式 · 仅内存' : state.cloudWorkspace ? '已开启云端自动同步' : '已自动暂存本地'}</span>
      ${secretToggleBtn}
      <button type="button" class="btn btn-sm" id="btn-detail-edit">编辑</button>
      <button type="button" class="btn btn-icon btn-sm" id="btn-detail-more" aria-label="更多操作" aria-expanded="false">
        ${ICONS.more}
      </button>
      <div id="detail-overflow-menu" class="overflow-menu hidden" role="menu">
        <button type="button" class="overflow-item" id="menu-edit-card" role="menuitem">编辑字段与关系</button>
        ${
          safeNotionUrl
            ? `<a class="overflow-item" href="${escapeHtml(safeNotionUrl)}" target="_blank" rel="noopener noreferrer" role="menuitem">在 <span translate="no">Notion</span> 打开 ${ICONS.external}</a>`
            : ''
        }
        <button type="button" class="overflow-item is-danger" id="menu-delete-card" role="menuitem">删除此卡片</button>
      </div>
    `;

  const refParts = [];
  if (reverseRefs.length > 0) {
    refParts.push(
      `${reverseRefs.length} 处卡片引用（${reverseRefs
        .slice(0, 3)
        .map((r) => `${r.cardTitle}(${r.fieldLabel})`)
        .join('、')}${reverseRefs.length > 3 ? '…' : ''}）`
    );
  }
  if (chapterRefs.length > 0) {
    refParts.push(`${chapterRefs.length} 个登场卷章`);
  }
  const deleteWarningText =
    refParts.length > 0
      ? `确定移除「${draft.title || '(未命名)'}」？将自动解除 ${refParts.join(' 与 ')}`
      : `确定要移除卡片「${draft.title || '(未命名)'}」吗？（删除后 8 秒内可按撤销恢复）`;

  const hasCover = Boolean(draft.coverMediaId);
  const isPortraitCover = sel.typeKey === 'char';
  const bodyContentHtml = editing
    ? renderEditLayout(typeDef, draft, state.cards, state.dictionary, state)
    : `
      <header class="detail-header${hasCover && isPortraitCover ? ' detail-header-with-media' : ''}" data-deck="${escapeHtml(sel.typeKey)}">
        <div class="detail-header-text">
          <div class="detail-meta-kicker">
            <span class="detail-deck-chip">${escapeHtml(typeDef.name)}</span>
            ${state.demoMode ? '<span class="pill-tag">示例数据</span>' : ''}
            ${draft.code ? `<span class="detail-code-pill tabular-nums">${escapeHtml(draft.code)}</span>` : ''}
          </div>
          <h1 class="detail-title">${escapeHtml(draft.title || '(未命名)')}</h1>
          ${
            subtitleParts.length > 0
              ? `<p class="detail-subtitle">${escapeHtml(subtitleParts.join(' · '))}</p>`
              : ''
          }
        </div>
        ${
          hasCover && isPortraitCover
            ? `
              <button
                type="button"
                class="detail-portrait-btn"
                data-lightbox-url="${escapeHtml(mediaUrl(draft.coverMediaId))}"
                data-lightbox-caption="${escapeHtml(draft.title || '人物立绘')}"
                aria-label="放大查看人物画像"
              >
                <img src="${escapeHtml(mediaUrl(draft.coverMediaId))}" alt="${escapeHtml(draft.title || '人物画像')}" decoding="async" />
              </button>
            `
            : ''
        }
      </header>

      ${
        hasCover && !isPortraitCover
          ? `
            <div class="detail-hero-media">
              <button
                type="button"
                class="detail-hero-btn"
                data-lightbox-url="${escapeHtml(mediaUrl(draft.coverMediaId))}"
                data-lightbox-caption="${escapeHtml(draft.title || '主视觉配图')}"
                aria-label="放大查看主图"
              >
                <img src="${escapeHtml(mediaUrl(draft.coverMediaId))}" alt="${escapeHtml(draft.title || '主图')}" decoding="async" />
              </button>
            </div>
          `
          : ''
      }

      <div id="detail-delete-confirm" class="inline-alert hidden">
        <span>${escapeHtml(deleteWarningText)}</span>
        <span style="display:inline-flex;gap:8px;margin-left:12px;">
          <button type="button" class="btn btn-sm btn-primary" id="btn-confirm-delete">确认删除</button>
          <button type="button" class="btn btn-sm" id="btn-cancel-delete">保留</button>
        </span>
      </div>

      <div class="detail-columns">
        <div class="detail-main-col">
          ${renderReadOnlyMain(sel.typeKey, draft, cardIndex, state.showPrivate)}
          ${renderReadOnlyGallerySection(draft)}
        </div>
        <aside class="detail-side-col">
          ${renderReadOnlySide(sel.typeKey, draft, state, cardIndex)}
        </aside>
      </div>
    `;

  container.innerHTML = `
    <div class="detail-wrap${editing ? '' : ' is-reading'}">
      <div class="detail-topbar">
        <button type="button" class="detail-back-btn" id="btn-detail-back">
          ${ICONS.back}
          <span>${escapeHtml(typeDef.name)}</span>
        </button>
        <div class="detail-top-actions">${topActionsHtml}</div>
      </div>
      ${bodyContentHtml}
    </div>
  `;

  if (!isNew && draft._bodyLoaded === false && draft.notionPageId && actions.loadBody) {
    actions.loadBody(draft.notionPageId).then((loadedBody) => {
      if (loadedBody != null && state.selectedCard?.id === draft.id) {
        draft.body = loadedBody;
        draft._bodyLoaded = true;
        const mdEl = document.getElementById('detail-body-md');
        if (mdEl && !mdEl.value) {
          mdEl.value = loadedBody;
        }
      }
    });
  }

  document.getElementById('btn-detail-back')?.addEventListener('click', () => {
    actions.closeDetail();
  });

  if (!editing) {
    document.getElementById('btn-detail-toggle-private')?.addEventListener('click', () => {
      actions.togglePrivate();
    });
    container.querySelectorAll('[data-action="toggle-private"]').forEach((btn) => {
      btn.addEventListener('click', () => actions.togglePrivate());
    });

    document.getElementById('btn-detail-edit')?.addEventListener('click', () => {
      actions.setDetailEditing(true);
    });

    const moreBtn = document.getElementById('btn-detail-more');
    const menuEl = document.getElementById('detail-overflow-menu');
    moreBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = menuEl.classList.contains('hidden');
      menuEl.classList.toggle('hidden', !willOpen);
      moreBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });

    const closeMenu = () => {
      menuEl?.classList.add('hidden');
      moreBtn?.setAttribute('aria-expanded', 'false');
    };
    document.addEventListener('click', closeMenu, { once: true });

    document.getElementById('menu-edit-card')?.addEventListener('click', () => {
      actions.setDetailEditing(true);
    });

    document.getElementById('menu-delete-card')?.addEventListener('click', () => {
      document.getElementById('detail-delete-confirm')?.classList.remove('hidden');
    });
    document.getElementById('btn-cancel-delete')?.addEventListener('click', () => {
      document.getElementById('detail-delete-confirm')?.classList.add('hidden');
    });
    document.getElementById('btn-confirm-delete')?.addEventListener('click', () => {
      actions.deleteCard(sel.typeKey, draft.id);
    });

    container.querySelectorAll('[data-open-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        actions.openCard(btn.dataset.openType, btn.dataset.openId);
      });
    });
    container.querySelectorAll('[data-open-plot-chapter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        actions.openPlotChapter?.(btn.dataset.openPlotChapter);
      });
    });

    container.querySelectorAll('[data-lightbox-url]').forEach((btn) => {
      btn.addEventListener('click', () => {
        actions.openLightbox?.(btn.dataset.lightboxUrl, btn.dataset.lightboxCaption || '');
      });
    });
    return;
  }

  // 编辑模式媒体上传、移除与图注事件绑定
  const coverFileEl = document.getElementById('detail-cover-file');
  const uploadCoverBtn = document.getElementById('btn-detail-upload-cover');
  const removeCoverBtn = document.getElementById('btn-detail-remove-cover');
  const coverPreviewEl = document.getElementById('detail-cover-preview-box');

  const refreshCoverPreview = () => {
    if (coverPreviewEl) {
      coverPreviewEl.innerHTML = draft.coverMediaId
        ? `<img src="${escapeHtml(mediaUrl(draft.coverMediaId))}" alt="${escapeHtml(draft.title || '主图')}" decoding="async" />`
        : `<span class="media-empty-hint">${
            state.demoMode
              ? '演示沙盒下不支持上传图片'
              : state.mediaEnabled
                ? '自动压成高清 WebP 存入私有 R2 存储'
                : '当前环境未配置媒体存储'
          }</span>`;
    }
    if (uploadCoverBtn) uploadCoverBtn.textContent = draft.coverMediaId ? '更换主图' : '上传主图';
    if (removeCoverBtn) removeCoverBtn.classList.toggle('hidden', !draft.coverMediaId);
  };

  uploadCoverBtn?.addEventListener('click', () => coverFileEl?.click());
  coverFileEl?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !actions.uploadMedia) return;
    const valBox = document.getElementById('detail-validation-box');
    uploadCoverBtn.disabled = true;
    uploadCoverBtn.textContent = '压缩上传中…';
    try {
      const media = await actions.uploadMedia(file, {
        cardId: draft.id,
        role: sel.typeKey === 'char' ? 'portrait' : 'card-cover',
        maxEdge: 1600
      });
      if (draft.coverMediaId && draft.coverMediaId !== media.id) {
        removedMediaIds.push(draft.coverMediaId);
      }
      draft.coverMediaId = media.id;
      valBox?.classList.add('hidden');
      refreshCoverPreview();
    } catch (err) {
      if (valBox) {
        valBox.textContent = err.message || '图片上传失败';
        valBox.classList.remove('hidden');
      }
    } finally {
      uploadCoverBtn.disabled = !state.mediaEnabled || state.demoMode;
      refreshCoverPreview();
      coverFileEl.value = '';
    }
  });

  removeCoverBtn?.addEventListener('click', () => {
    if (draft.coverMediaId) {
      removedMediaIds.push(draft.coverMediaId);
      draft.coverMediaId = '';
    }
    refreshCoverPreview();
  });

  const galleryFileEl = document.getElementById('detail-gallery-file');
  const uploadGalleryBtn = document.getElementById('btn-detail-upload-gallery');
  const galleryListEl = document.getElementById('detail-gallery-edit-list');
  const galleryCountHeadingEl = document.getElementById('detail-gallery-count-heading');

  const renderGalleryEditList = () => {
    if (galleryCountHeadingEl) {
      const count = Array.isArray(draft.gallery) ? draft.gallery.length : 0;
      galleryCountHeadingEl.textContent = `插画与参考图集（${count}）`;
    }
    if (!galleryListEl) return;
    if (!Array.isArray(draft.gallery) || draft.gallery.length === 0) {
      galleryListEl.innerHTML = '<div class="media-empty-hint">暂无补充插画（可多选上传场景、服装、道具草图）。</div>';
      return;
    }
    galleryListEl.innerHTML = draft.gallery
      .map(
        (g, idx) => `
          <div class="media-gallery-edit-item" data-gallery-idx="${idx}">
            <img src="${escapeHtml(mediaUrl(g.id))}" alt="" loading="lazy" decoding="async" />
            <input
              type="text"
              class="input-control media-caption-input"
              data-gallery-caption-idx="${idx}"
              placeholder="输入图注（选填）…"
              value="${escapeHtml(g.caption || '')}"
            />
            <button
              type="button"
              class="btn btn-sm btn-ghost btn-danger-text"
              data-gallery-remove-idx="${idx}"
            >移除</button>
          </div>
        `
      )
      .join('');

    galleryListEl.querySelectorAll('[data-gallery-caption-idx]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const i = Number(inp.dataset.galleryCaptionIdx);
        if (draft.gallery[i]) draft.gallery[i].caption = inp.value;
      });
    });
    galleryListEl.querySelectorAll('[data-gallery-remove-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const i = Number(btn.dataset.galleryRemoveIdx);
        const [removed] = draft.gallery.splice(i, 1);
        if (removed?.id) removedMediaIds.push(removed.id);
        renderGalleryEditList();
      });
    });
  };

  renderGalleryEditList();
  uploadGalleryBtn?.addEventListener('click', () => galleryFileEl?.click());
  galleryFileEl?.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0 || !actions.uploadMedia) return;
    const valBox = document.getElementById('detail-validation-box');
    uploadGalleryBtn.disabled = true;
    uploadGalleryBtn.textContent = '上传中…';
    try {
      for (const file of files) {
        const media = await actions.uploadMedia(file, {
          cardId: draft.id,
          role: 'gallery',
          maxEdge: 1600
        });
        draft.gallery.push({ id: media.id, caption: '' });
      }
      valBox?.classList.add('hidden');
      renderGalleryEditList();
    } catch (err) {
      if (valBox) {
        valBox.textContent = err.message || '添加插画失败';
        valBox.classList.remove('hidden');
      }
    } finally {
      uploadGalleryBtn.disabled = !state.mediaEnabled || state.demoMode;
      uploadGalleryBtn.textContent = '+ 添加插画';
      galleryFileEl.value = '';
    }
  });

  // 编辑模式交互绑定
  const refreshTabooAlert = () => {
    const tabooWords = state.dictionary?.tabooWords || [];
    const box = document.getElementById('detail-taboo-box');
    if (!box) return;
    if (tabooWords.length === 0) {
      box.classList.add('hidden');
      return;
    }
    const texts = [];
    container.querySelectorAll('input[type="text"], textarea').forEach((el) => {
      if (!el.hasAttribute('data-inline-add-input')) {
        texts.push(el.value || '');
      }
    });
    const hits = checkTabooWords(texts.join('\n'), tabooWords);
    if (hits.length === 0) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = `<strong>自定义禁词提醒（不阻断保存）：</strong>${hits
      .map((h) => `${escapeHtml(h.word)}（${h.count} 处）`)
      .join('、')}`;
  };

  refreshTabooAlert();
  container.querySelectorAll('input, textarea').forEach((el) => {
    el.addEventListener('input', refreshTabooAlert);
  });

  container.querySelectorAll('[data-rel-key] .chip-option').forEach((btn) => {
    btn.addEventListener('click', () => {
      const picker = btn.closest('[data-rel-key]');
      const isMultiple = picker.dataset.multiple === '1';
      if (!isMultiple) {
        const wasSelected = btn.classList.contains('is-selected');
        picker.querySelectorAll('.chip-option').forEach((b) => b.classList.remove('is-selected'));
        if (!wasSelected) btn.classList.add('is-selected');
      } else {
        btn.classList.toggle('is-selected');
      }
    });
  });

  container.querySelectorAll('[data-multi-key] .chip-option').forEach((btn) => {
    btn.addEventListener('click', () => btn.classList.toggle('is-selected'));
  });

  container.querySelectorAll('[data-toggle-add-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.toggleAddOpt;
      const box = container.querySelector(`[data-inline-add-box="${CSS.escape(key)}"]`);
      const input = container.querySelector(`[data-inline-add-input="${CSS.escape(key)}"]`);
      if (box) {
        box.classList.toggle('hidden');
        if (!box.classList.contains('hidden')) input?.focus();
      }
    });
  });

  container.querySelectorAll('[data-commit-add-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.commitAddOpt;
      const dictKey = btn.dataset.dictKey;
      const input = container.querySelector(`[data-inline-add-input="${CSS.escape(key)}"]`);
      const box = container.querySelector(`[data-inline-add-box="${CSS.escape(key)}"]`);
      const clean = (input?.value || '').trim();
      if (!clean) return;
      const selEl = container.querySelector(`select[data-field-key="${CSS.escape(key)}"]`);
      if (selEl) {
        const opt = document.createElement('option');
        opt.value = clean;
        opt.textContent = clean;
        opt.selected = true;
        selEl.appendChild(opt);
      }
      if (dictKey && actions.addDictOption) {
        actions.addDictOption(dictKey, clean);
      }
      if (input) input.value = '';
      box?.classList.add('hidden');
    });
  });

  container.querySelectorAll('[data-commit-add-multi]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.commitAddMulti;
      const dictKey = btn.dataset.dictKey;
      const input = container.querySelector(`[data-inline-add-input="${CSS.escape(key)}"]`);
      const box = container.querySelector(`[data-inline-add-box="${CSS.escape(key)}"]`);
      const picker = container.querySelector(`[data-multi-key="${CSS.escape(key)}"]`);
      const clean = (input?.value || '').trim();
      if (!clean || !picker) return;
      const placeholder = picker.querySelector('.hairline-right-tag');
      if (placeholder) placeholder.remove();
      const tag = document.createElement('button');
      tag.type = 'button';
      tag.className = 'chip-option is-selected';
      tag.dataset.multiVal = clean;
      tag.textContent = clean;
      tag.addEventListener('click', () => tag.classList.toggle('is-selected'));
      picker.appendChild(tag);
      if (dictKey && actions.addDictOption) {
        actions.addDictOption(dictKey, clean);
      }
      if (input) input.value = '';
      box?.classList.add('hidden');
    });
  });

  document.getElementById('btn-apply-template')?.addEventListener('click', () => {
    const mdEl = document.getElementById('detail-body-md');
    const tpl = CARD_TEMPLATES[sel.typeKey] || '';
    if (!mdEl || !tpl) return;
    mdEl.value = mdEl.value.trim() ? `${mdEl.value.trim()}\n\n${tpl}` : tpl;
    refreshTabooAlert();
  });

  document.getElementById('btn-detail-cancel')?.addEventListener('click', () => {
    if (isNew) {
      actions.closeDetail();
    } else {
      actions.setDetailEditing(false);
    }
  });

  const handleSave = () => {
    const valBox = document.getElementById('detail-validation-box');
    for (const field of typeDef.fields) {
      if (field.type === 'relation') {
        const picker = container.querySelector(`[data-rel-key="${CSS.escape(field.key)}"]`);
        const selected = Array.from(picker?.querySelectorAll('.chip-option.is-selected') || []).map(
          (b) => b.dataset.relId
        );
        draft[field.key] = field.multiple ? selected : selected[0] || '';
      } else if (field.type === 'multi_select') {
        const picker = container.querySelector(`[data-multi-key="${CSS.escape(field.key)}"]`);
        draft[field.key] = Array.from(picker?.querySelectorAll('.chip-option.is-selected') || []).map(
          (b) => b.dataset.multiVal
        );
      } else {
        const el = container.querySelector(`[data-field-key="${CSS.escape(field.key)}"]`);
        if (!el) continue;
        if (field.type === 'number') {
          draft[field.key] = el.value === '' ? null : Number(el.value);
        } else {
          draft[field.key] = el.value.trim();
        }
      }
    }

    if (!draft.title) {
      if (valBox) {
        valBox.textContent = `请先填写「${typeDef.fields[0].label}」，再保存卡片。`;
        valBox.classList.remove('hidden');
      }
      container.querySelector(`[data-field-key="${CSS.escape(typeDef.fields[0].key)}"]`)?.focus();
      return;
    }

    draft.body = document.getElementById('detail-body-md')?.value || '';
    draft._bodyLoaded = true;
    actions.saveCard(sel.typeKey, draft, removedMediaIds);
  };

  document.getElementById('btn-detail-save')?.addEventListener('click', handleSave);
}
