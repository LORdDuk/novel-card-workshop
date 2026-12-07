/**
 * 云端与本地自动同步/保存偏好及间隔解析工具（纯函数，零外部依赖）
 */

export const AUTO_SYNC_PREFS_KEY = 'ha_workshop_auto_sync_v1';
export const IMMEDIATE_SYNC_SECONDS = 0;
export const IMMEDIATE_DEBOUNCE_MS = 1200;
export const MIN_AUTO_SYNC_SECONDS = 5;
export const MAX_AUTO_SYNC_SECONDS = 86400;

export const AUTO_SYNC_PRESETS = [
  { id: 'immediate', label: '修改后立即保存', shortLabel: '实时', seconds: IMMEDIATE_SYNC_SECONDS },
  { id: '30s', label: '30s', seconds: 30 },
  { id: '1min', label: '1min', seconds: 60 },
  { id: '5min', label: '5min', seconds: 300 },
  { id: '15min', label: '15min', seconds: 900 },
  { id: '30min', label: '30min', seconds: 1800 },
  { id: '1h', label: '1h', seconds: 3600 }
];

export const DEFAULT_AUTO_SYNC_PREFS = {
  enabled: true,
  intervalSeconds: 1800
};

export function getDefaultAutoSyncPrefs(workspaceStorage = 'none') {
  if (workspaceStorage === 'local-file') {
    return { enabled: true, intervalSeconds: IMMEDIATE_SYNC_SECONDS };
  }
  return { ...DEFAULT_AUTO_SYNC_PREFS };
}

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function normalizeAutoSyncPrefs(raw = {}, fallback = DEFAULT_AUTO_SYNC_PREFS) {
  const base = fallback && typeof fallback === 'object' ? fallback : DEFAULT_AUTO_SYNC_PREFS;
  const obj = raw && typeof raw === 'object' ? raw : {};
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : Boolean(base.enabled);
  const parsed = Number(obj.intervalSeconds);
  let intervalSeconds = base.intervalSeconds;
  if (parsed === IMMEDIATE_SYNC_SECONDS) {
    intervalSeconds = IMMEDIATE_SYNC_SECONDS;
  } else if (Number.isFinite(parsed) && parsed > 0) {
    const rounded = Math.round(parsed);
    intervalSeconds = Math.min(MAX_AUTO_SYNC_SECONDS, Math.max(MIN_AUTO_SYNC_SECONDS, rounded));
  }
  return { enabled, intervalSeconds };
}

export function parseCustomSyncInterval(rawValue, unit = 's') {
  const rawStr = String(rawValue ?? '').trim();
  if (!rawStr) {
    return { ok: false, error: '请输入 5 秒至 24 小时之间的有效时间' };
  }
  const num = Number(rawStr);
  if (!Number.isFinite(num) || num <= 0) {
    return { ok: false, error: '请输入 5 秒至 24 小时之间的有效时间' };
  }
  const factor = unit === 'h' ? 3600 : unit === 'm' ? 60 : unit === 's' ? 1 : 0;
  if (!factor) {
    return { ok: false, error: '不支持的时间单位' };
  }
  const seconds = Math.round(num * factor);
  if (!Number.isFinite(seconds) || seconds < MIN_AUTO_SYNC_SECONDS || seconds > MAX_AUTO_SYNC_SECONDS) {
    return { ok: false, error: '请输入 5 秒至 24 小时之间的有效时间' };
  }
  return { ok: true, seconds };
}

export function splitIntervalToUnit(seconds) {
  const raw = Number(seconds);
  if (raw === IMMEDIATE_SYNC_SECONDS) {
    return { value: 30, unit: 'm' };
  }
  const safe = normalizeAutoSyncPrefs({ intervalSeconds: seconds }).intervalSeconds;
  if (safe >= 3600 && safe % 3600 === 0) {
    return { value: safe / 3600, unit: 'h' };
  }
  if (safe >= 60 && safe % 60 === 0) {
    return { value: safe / 60, unit: 'm' };
  }
  return { value: safe, unit: 's' };
}

export function formatSyncInterval(seconds) {
  if (Number(seconds) === IMMEDIATE_SYNC_SECONDS) {
    return '修改后立即';
  }
  const safe = normalizeAutoSyncPrefs({ intervalSeconds: seconds }).intervalSeconds;
  const h = Math.floor(safe / 3600);
  const remAfterH = safe % 3600;
  const m = Math.floor(remAfterH / 60);
  const s = remAfterH % 60;
  const parts = [];
  if (h > 0) parts.push(`${h} 小时`);
  if (m > 0) parts.push(`${m} 分钟`);
  if (s > 0 || parts.length === 0) parts.push(`${s} 秒`);
  return parts.join(' ');
}

export function formatSyncIntervalShort(seconds) {
  if (Number(seconds) === IMMEDIATE_SYNC_SECONDS) {
    return '实时';
  }
  const safe = normalizeAutoSyncPrefs({ intervalSeconds: seconds }).intervalSeconds;
  if (safe % 3600 === 0) return `${safe / 3600}h`;
  if (safe % 60 === 0) return `${safe / 60}min`;
  if (safe > 60) {
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${m}m${s}s`;
  }
  return `${safe}s`;
}

export function loadAutoSyncPrefs(storage, workspaceStorage = 'none') {
  const fallback = getDefaultAutoSyncPrefs(workspaceStorage);
  const store = resolveStorage(storage);
  if (!store) return { ...fallback };
  try {
    const raw = store.getItem(AUTO_SYNC_PREFS_KEY);
    if (!raw) return { ...fallback };
    return normalizeAutoSyncPrefs(JSON.parse(raw), fallback);
  } catch {
    return { ...fallback };
  }
}

export function saveAutoSyncPrefs(prefs, storage) {
  const normalized = normalizeAutoSyncPrefs(prefs);
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(AUTO_SYNC_PREFS_KEY, JSON.stringify(normalized));
    } catch {
      // ignore quota errors
    }
  }
  return normalized;
}
