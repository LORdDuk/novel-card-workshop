/**
 * 统一版本检测、更新策略校验与 Cloudflare Deploy Hook 触发模块（Edge / Node 通用，零外部依赖）
 */

export const APP_VERSION = '2.2.0';
export const DEFAULT_UPDATE_REPO = 'LORdDuk/novel-card-workshop';

export const CHECK_INTERVAL_PRESETS = [6, 24, 168];
export const AUTO_APPLY_INTERVAL_PRESETS = [6, 12, 24, 168];

export const DEFAULT_UPDATE_PREFS = {
  autoCheckEnabled: true,
  checkIntervalHours: 24,
  autoApplyLocal: false,
  autoApplyIntervalHours: 24
};

const RELEASE_CACHE_TTL_MS = 5 * 60 * 1000;
const releaseCache = new Map();

export function clearReleaseCache() {
  releaseCache.clear();
}

function parseSemverParts(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(cleaned);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split('.') : []
  };
}

/**
 * 比较语义化版本号 a 与 b：a > b 返回 1，a < b 返回 -1，相等或不可解析返回 0 / 降级对比
 */
export function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) {
    const sa = String(a || '').trim().replace(/^v/i, '');
    const sb = String(b || '').trim().replace(/^v/i, '');
    if (sa === sb) return 0;
    return sa > sb ? 1 : -1;
  }

  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] > pb[key]) return 1;
    if (pa[key] < pb[key]) return -1;
  }

  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;

  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i += 1) {
    const segA = pa.pre[i];
    const segB = pb.pre[i];
    if (segA === undefined) return -1;
    if (segB === undefined) return 1;
    const numA = /^\d+$/.test(segA) ? Number(segA) : null;
    const numB = /^\d+$/.test(segB) ? Number(segB) : null;
    if (numA !== null && numB !== null) {
      if (numA > numB) return 1;
      if (numA < numB) return -1;
    } else if (numA !== null) {
      return -1;
    } else if (numB !== null) {
      return 1;
    } else if (segA !== segB) {
      return segA > segB ? 1 : -1;
    }
  }
  return 0;
}

function clampHours(val, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(720, n);
}

export function normalizeUpdatePrefs(raw = {}) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  return {
    autoCheckEnabled:
      typeof obj.autoCheckEnabled === 'boolean' ? obj.autoCheckEnabled : DEFAULT_UPDATE_PREFS.autoCheckEnabled,
    checkIntervalHours: clampHours(obj.checkIntervalHours, DEFAULT_UPDATE_PREFS.checkIntervalHours),
    autoApplyLocal: typeof obj.autoApplyLocal === 'boolean' ? obj.autoApplyLocal : DEFAULT_UPDATE_PREFS.autoApplyLocal,
    autoApplyIntervalHours: clampHours(obj.autoApplyIntervalHours, DEFAULT_UPDATE_PREFS.autoApplyIntervalHours)
  };
}

const WORKERS_HOOK_PATH_RE = /^\/client\/v4\/workers\/builds\/deploy_hooks\/[A-Za-z0-9_-]{8,128}$/;
const PAGES_HOOK_PATH_RE = /^\/client\/v4\/pages\/webhooks\/deploy_hooks\/[A-Za-z0-9_-]{8,128}$/;

/**
 * 严格校验 Cloudflare Deploy Hook URL 白名单，防止 SSRF 与错误外呼
 */
export function validateDeployHookUrl(rawUrl) {
  const input = String(rawUrl ?? '').trim();
  if (!input) {
    return { ok: false, error: 'Deploy Hook URL 不能为空' };
  }

  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false, error: 'Deploy Hook URL 格式无效，请粘贴完整的 Cloudflare Hook 链接' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Deploy Hook URL 必须使用 https:// 协议' };
  }
  if (parsed.username || parsed.password || parsed.port || parsed.search || parsed.hash) {
    return { ok: false, error: 'Deploy Hook URL 不能包含认证凭据、自定义端口或查询参数' };
  }
  if (parsed.hostname.toLowerCase() !== 'api.cloudflare.com') {
    return { ok: false, error: '出于安全限制，仅允许 api.cloudflare.com 官方 Deploy Hook 域名' };
  }

  if (WORKERS_HOOK_PATH_RE.test(parsed.pathname)) {
    return { ok: true, url: parsed.toString(), kind: 'workers' };
  }
  if (PAGES_HOOK_PATH_RE.test(parsed.pathname)) {
    return { ok: true, url: parsed.toString(), kind: 'pages' };
  }

  return {
    ok: false,
    error: '路径格式不匹配 Cloudflare Workers Builds 或 Pages Deploy Hook 规范'
  };
}

export function maskDeployHookUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    const parts = parsed.pathname.split('/');
    const id = parts[parts.length - 1] || '';
    const maskedId = id.length > 8 ? `${id.slice(0, 4)}••••${id.slice(-4)}` : '••••';
    return `${parsed.origin}/.../${maskedId}`;
  } catch {
    return '••••';
  }
}

export function formatHourIntervalLabel(hours) {
  const h = Number(hours) || 24;
  if (h % 24 === 0) {
    const days = h / 24;
    return days === 7 ? '每周' : days === 1 ? '每 24 小时' : `每 ${days} 天`;
  }
  return `每 ${h} 小时`;
}

/**
 * 查询 GitHub Releases 最新正式版本（带 5 分钟缓存，永不向外抛网络异常）
 */
export async function checkLatestRelease({
  repo = DEFAULT_UPDATE_REPO,
  currentVersion = APP_VERSION,
  force = false,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000
} = {}) {
  const cleanRepo = String(repo || DEFAULT_UPDATE_REPO).trim();
  const cacheKey = `${cleanRepo}::${currentVersion}`;
  const cached = releaseCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < RELEASE_CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  const checkedAt = new Date().toISOString();
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      currentVersion,
      repo: cleanRepo,
      error: '当前运行环境不支持 fetch 请求',
      checkedAt
    };
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(`https://api.github.com/repos/${cleanRepo}/releases/latest`, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `novel-card-workshop/${currentVersion}`
      },
      ...(controller ? { signal: controller.signal } : {})
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg =
        res.status === 404
          ? '尚未在 GitHub Releases 找到正式发布版'
          : res.status === 403 || res.status === 429
            ? 'GitHub API 触发频率限制，请稍后再试'
            : data?.message || `GitHub 返回异常状态（HTTP ${res.status}）`;
      return {
        ok: false,
        currentVersion,
        repo: cleanRepo,
        status: res.status,
        error: msg,
        checkedAt
      };
    }

    const tagName = String(data?.tag_name || '').trim();
    const latestVersion = tagName.replace(/^v/i, '');
    if (!latestVersion) {
      return {
        ok: false,
        currentVersion,
        repo: cleanRepo,
        error: 'GitHub Release 响应缺少 tag_name 字段',
        checkedAt
      };
    }

    const rawBody = String(data?.body || '').trim();
    const notes = rawBody.length > 1200 ? `${rawBody.slice(0, 1200)}\n…` : rawBody;
    const payload = {
      ok: true,
      currentVersion,
      repo: cleanRepo,
      tagName,
      latestVersion,
      releaseName: String(data?.name || tagName).trim(),
      notes,
      publishedAt: data?.published_at || null,
      htmlUrl: data?.html_url || `https://github.com/${cleanRepo}/releases/tag/${encodeURIComponent(tagName)}`,
      hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
      checkedAt,
      cached: false
    };

    releaseCache.set(cacheKey, { at: Date.now(), data: payload });
    return payload;
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return {
      ok: false,
      currentVersion,
      repo: cleanRepo,
      error: isTimeout ? '连接 GitHub Releases 超时，请检查网络或代理设置' : err?.message || '检查更新请求失败',
      checkedAt
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * 通过官方 Deploy Hook URL 触发 Cloudflare Workers Builds / Pages 重新拉取 GitHub 构建
 */
export async function triggerCloudflareDeployHook(
  hookUrl,
  { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}
) {
  const check = validateDeployHookUrl(hookUrl);
  if (!check.ok) {
    return { ok: false, status: 400, error: check.error };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, status: 501, error: '当前运行环境不支持 fetch 请求' };
  }

  const triggeredAt = new Date().toISOString();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(check.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': `novel-card-workshop/${APP_VERSION}`
      },
      ...(controller ? { signal: controller.signal } : {})
    });
    const text = await res.text().catch(() => '');
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok || parsed?.success === false) {
      const apiErr =
        parsed?.errors?.[0]?.message ||
        parsed?.error ||
        `Cloudflare Deploy Hook 响应异常（HTTP ${res.status}）`;
      return {
        ok: false,
        status: res.status || 502,
        kind: check.kind,
        error: apiErr,
        triggeredAt
      };
    }

    return {
      ok: true,
      status: res.status,
      kind: check.kind,
      triggeredAt,
      message: '已向 Cloudflare 发送构建触发指令，通常 15 – 45 秒内完成拉取与部署'
    };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    return {
      ok: false,
      status: 502,
      kind: check.kind,
      error: isTimeout ? '连接 Cloudflare Deploy Hook 超时' : err?.message || '触发 Cloudflare 更新失败',
      triggeredAt
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
