/**
 * 外观与字体配置注册表（支持全局默认 + 按书目独立覆盖，零外部依赖）
 */

export const GLOBAL_APPEARANCE_KEY = 'ha_workshop_appearance_v1';
export const LEGACY_THEME_KEY = 'ha_workshop_theme_v2';
export const BASE_GOOGLE_FONTS_URL =
  'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500&family=Noto+Sans+SC:wght@400;500;600&family=Noto+Serif+SC:wght@500;600;700&display=swap';

export function projectAppearanceKey(projectId) {
  return `ha_workshop_proj_appearance_${projectId}`;
}

export const THEME_PRESETS = [
  {
    id: 'xuan',
    name: '生宣朱砂',
    group: 'light',
    vibe: '宣纸底色 · 东方案头',
    bg: '#EFECE5',
    surface: '#FFFFFF',
    accent: '#9C3F2B',
    ink: '#1F1D1A',
    themeColor: '#EFECE5'
  },
  {
    id: 'sepia',
    name: '羊皮旧卷',
    group: 'light',
    vibe: '温润米褐 · 久看不刺眼',
    bg: '#E8DEC6',
    surface: '#FDF9F0',
    accent: '#8C4A27',
    ink: '#2C241B',
    themeColor: '#E8DEC6'
  },
  {
    id: 'matcha',
    name: '豆沙护眼',
    group: 'light',
    vibe: '柔绿低饱和 · 日间码字',
    bg: '#DFEAE0',
    surface: '#FAFDFA',
    accent: '#3B6E52',
    ink: '#1F2B24',
    themeColor: '#DFEAE0'
  },
  {
    id: 'nord-light',
    name: '霜雪青灰',
    group: 'light',
    vibe: 'Nord 清冽 · 理性架构',
    bg: '#E6ECF3',
    surface: '#FFFFFF',
    accent: '#3B658C',
    ink: '#242C37',
    themeColor: '#E6ECF3'
  },
  {
    id: 'rose-dawn',
    name: '蔷薇晨雾',
    group: 'light',
    vibe: 'Rosé Pine · 柔和雅致',
    bg: '#EFE5DB',
    surface: '#FFFDF9',
    accent: '#B4637A',
    ink: '#37324A',
    themeColor: '#EFE5DB'
  },
  {
    id: 'charcoal',
    name: '炭墨夜读',
    group: 'dark',
    vibe: '中性炭灰 · 低蓝光夜景',
    bg: '#141311',
    surface: '#25221E',
    accent: '#C75D45',
    ink: '#F2EFEA',
    themeColor: '#141311'
  },
  {
    id: 'everforest-dark',
    name: '暮林深翠',
    group: 'dark',
    vibe: 'Everforest · 苔绿护眼暗底',
    bg: '#1D2327',
    surface: '#2C353B',
    accent: '#83C092',
    ink: '#D3C6AA',
    themeColor: '#1D2327'
  },
  {
    id: 'nord-dark',
    name: '极夜深蓝',
    group: 'dark',
    vibe: 'Nord Polar · 冷静沉浸',
    bg: '#1A202B',
    surface: '#2B3445',
    accent: '#81A1C1',
    ink: '#ECEFF4',
    themeColor: '#1A202B'
  },
  {
    id: 'rose-moon',
    name: '暮色松烟',
    group: 'dark',
    vibe: 'Rosé Moon · 深夜书房',
    bg: '#1A1828',
    surface: '#2C2942',
    accent: '#EA9A97',
    ink: '#E0DEF4',
    themeColor: '#1A1828'
  }
];

export const BACKGROUND_PRESETS = [
  { id: 'solid', name: '素面纯色', desc: '纯净单色背景，零纹理干扰' },
  { id: 'paper', name: '细腻宣纸纹', desc: '微颗粒纸浆肌理，模拟书页触感' },
  { id: 'dot', name: '建筑点阵', desc: '24px 细微圆点，整齐有序' },
  { id: 'grid', name: '稿纸方格', desc: '极淡方格辅助线，贴近稿纸体验' },
  { id: 'lined', name: '横线信笺', desc: '细横线衬底，带出手写信笺感' }
];

export const FONT_PRESETS = [
  {
    id: 'editorial',
    name: '思源书卷',
    tag: '内置',
    desc: '思源宋体标题 + 思源黑体正文，清晰耐读',
    sample: '山雨欲来风满楼',
    previewFamily: "'Noto Serif SC', 'Source Han Serif SC', serif",
    cdnUrl: null
  },
  {
    id: 'wenkai',
    name: '霞鹜文楷',
    tag: '按需加载',
    desc: '兼具楷意与纸感的温润手写字体，网文笔记热门',
    sample: '月落乌啼霜满天',
    previewFamily: "'LXGW WenKai Screen', 'LXGW WenKai', 'STKaiti', 'KaiTi', serif",
    cdnUrl: 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-screen-webfont@1.1.0/style.css'
  },
  {
    id: 'song',
    name: '全宋出版',
    tag: '内置',
    desc: '标题与正文统一宋体排版，接近实体书出版体验',
    sample: '醉后不知天在水',
    previewFamily: "'Noto Serif SC', 'Source Han Serif SC', 'Songti SC', serif",
    cdnUrl: null
  },
  {
    id: 'fangsong',
    name: '古籍仿宋',
    tag: '按需加载',
    desc: '站酷小薇标题 + 仿宋正文，古典刊物与志怪韵味',
    sample: '风烟望五津',
    previewFamily: "'ZCOOL XiaoWei', 'FangSong', 'STFangsong', 'Noto Serif SC', serif",
    cdnUrl: 'https://fonts.googleapis.com/css2?family=ZCOOL+XiaoWei&display=swap'
  },
  {
    id: 'kaiti',
    name: '手稿楷体',
    tag: '系统原生',
    desc: '调用本机楷体字库，零网络等待、随笔批注感十足',
    sample: '青灯夜雨十年书',
    previewFamily: "'Kaiti SC', 'STKaiti', 'KaiTi', 'Noto Serif SC', serif",
    cdnUrl: null
  },
  {
    id: 'modern',
    name: '极简无衬线',
    tag: '内置',
    desc: '现代干净无衬线体，高信息密度扫读最省力',
    sample: '条分缕析秩序感',
    previewFamily: "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif",
    cdnUrl: null
  }
];

export const FONT_SIZE_PRESETS = [
  { id: 'compact', name: '紧凑', px: '13px' },
  { id: 'standard', name: '标准', px: '14px' },
  { id: 'large', name: '舒适大字', px: '15.5px' }
];

export const DEFAULT_APPEARANCE = {
  theme: 'xuan',
  bgPattern: 'solid',
  font: 'editorial',
  fontSize: 'standard'
};

const VALID_THEME_IDS = new Set(THEME_PRESETS.map((t) => t.id));
const VALID_BG_IDS = new Set(BACKGROUND_PRESETS.map((b) => b.id));
const VALID_FONT_IDS = new Set(FONT_PRESETS.map((f) => f.id));
const VALID_SIZE_IDS = new Set(FONT_SIZE_PRESETS.map((s) => s.id));

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function safeGet(storage, key) {
  const s = resolveStorage(storage);
  if (!s) return null;
  try {
    return s.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(storage, key, val) {
  const s = resolveStorage(storage);
  if (!s) return;
  try {
    s.setItem(key, val);
  } catch {
    // ignore storage quota errors
  }
}

function safeRemove(storage, key) {
  const s = resolveStorage(storage);
  if (!s) return;
  try {
    s.removeItem(key);
  } catch {
    // ignore
  }
}

export function getThemePreset(id) {
  return THEME_PRESETS.find((t) => t.id === id) || THEME_PRESETS[0];
}

export function getFontPreset(id) {
  return FONT_PRESETS.find((f) => f.id === id) || FONT_PRESETS[0];
}

export function normalizeAppearance(raw = {}) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  let theme = String(obj.theme || '').trim();
  if (theme === 'dark') theme = 'charcoal';
  if (theme === 'light') theme = 'xuan';
  if (!VALID_THEME_IDS.has(theme)) theme = DEFAULT_APPEARANCE.theme;

  const bgPattern = VALID_BG_IDS.has(obj.bgPattern) ? obj.bgPattern : DEFAULT_APPEARANCE.bgPattern;
  const font = VALID_FONT_IDS.has(obj.font) ? obj.font : DEFAULT_APPEARANCE.font;
  const fontSize = VALID_SIZE_IDS.has(obj.fontSize) ? obj.fontSize : DEFAULT_APPEARANCE.fontSize;

  return { theme, bgPattern, font, fontSize };
}

export function loadGlobalAppearance(storage) {
  const raw = safeGet(storage, GLOBAL_APPEARANCE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      return normalizeAppearance(parsed);
    } catch {
      // fall through to legacy or default
    }
  }
  const legacyTheme = safeGet(storage, LEGACY_THEME_KEY);
  if (legacyTheme === 'dark' || legacyTheme === 'light') {
    return normalizeAppearance({ theme: legacyTheme });
  }
  return { ...DEFAULT_APPEARANCE };
}

export function saveGlobalAppearance(prefs, storage) {
  const normalized = normalizeAppearance(prefs);
  safeSet(storage, GLOBAL_APPEARANCE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function loadProjectAppearance(projectId, storage) {
  if (!projectId) return null;
  const raw = safeGet(storage, projectAppearanceKey(projectId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeAppearance(parsed);
  } catch {
    return null;
  }
}

export function saveProjectAppearance(projectId, prefs, storage) {
  if (!projectId) return null;
  const normalized = normalizeAppearance(prefs);
  safeSet(storage, projectAppearanceKey(projectId), JSON.stringify(normalized));
  return normalized;
}

export function clearProjectAppearance(projectId, storage) {
  if (!projectId) return;
  safeRemove(storage, projectAppearanceKey(projectId));
}

export function resolveEffectiveAppearance(projectId = null, storage) {
  const global = loadGlobalAppearance(storage);
  const override = projectId ? loadProjectAppearance(projectId, storage) : null;
  return {
    effective: override || global,
    global,
    override,
    isProjectCustom: Boolean(override)
  };
}

export function ensureBaseFontsStylesheet(doc) {
  const targetDoc = doc !== undefined ? doc : typeof document !== 'undefined' ? document : null;
  if (!targetDoc || !targetDoc.head) return false;

  const existing = targetDoc.head.querySelector('link[data-workshop-base-fonts="true"]');
  if (existing) return false;

  const link = targetDoc.createElement('link');
  link.rel = 'stylesheet';
  link.href = BASE_GOOGLE_FONTS_URL;
  link.setAttribute('data-workshop-base-fonts', 'true');
  targetDoc.head.appendChild(link);
  return true;
}

export function ensureFontStylesheet(fontId, doc) {
  const targetDoc = doc !== undefined ? doc : typeof document !== 'undefined' ? document : null;
  if (!targetDoc || !targetDoc.head) return false;

  const preset = getFontPreset(fontId);
  if (!preset?.cdnUrl) return false;

  const existing = targetDoc.head.querySelector(`link[data-workshop-font="${fontId}"]`);
  if (existing) return false;

  const link = targetDoc.createElement('link');
  link.rel = 'stylesheet';
  link.href = preset.cdnUrl;
  link.setAttribute('data-workshop-font', fontId);
  targetDoc.head.appendChild(link);
  return true;
}

export function applyAppearanceToDocument(prefs, doc) {
  const targetDoc = doc !== undefined ? doc : typeof document !== 'undefined' ? document : null;
  const normalized = normalizeAppearance(prefs);
  if (!targetDoc?.documentElement) return normalized;

  const root = targetDoc.documentElement;
  root.dataset.theme = normalized.theme;
  root.dataset.bgPattern = normalized.bgPattern;
  root.dataset.font = normalized.font;
  root.dataset.fontSize = normalized.fontSize;

  const preset = getThemePreset(normalized.theme);
  const themeMeta = targetDoc.querySelector?.('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', preset.themeColor);
  }
  const iosStatusMeta = targetDoc.querySelector?.('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (iosStatusMeta) {
    iosStatusMeta.setAttribute('content', preset.group === 'dark' ? 'black' : 'default');
  }

  ensureFontStylesheet(normalized.font, targetDoc);
  return normalized;
}
