import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COOKIE_NAME, HOST_COOKIE_NAME, getAuthPolicy, isLoopbackIp, signSessionToken } from '../lib/auth.mjs';
import { handleApiRequest } from '../lib/router.mjs';
import { createEmptySnapshot } from '../lib/schema.mjs';
import {
  CSP_API_POLICY,
  LOGIN_WINDOW_MS,
  MAX_IN_MEMORY_RATE_LIMIT_ENTRIES,
  enforceHttpsRedirect,
  getInMemoryRateLimitSize,
  isHttpsRequest,
  pruneInMemoryRateLimits,
  recordLoginFailure,
  resetInMemoryRateLimits,
  validateSameOriginMutation
} from '../lib/security.mjs';
import { clearAllWorkshopLocalStorage } from '../public/js/core/projects.js';
import { sanitizeExternalUrl } from '../public/js/utils/dom.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function createMockKvStore() {
  const store = new Map();
  return {
    rawMap: store,
    async get(key, type) {
      const val = store.get(key);
      if (val === undefined) return null;
      return type === 'json' ? JSON.parse(val) : val;
    },
    async put(key, val) {
      store.set(key, String(val));
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    rawMap: map,
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    }
  };
}

describe('transport, headers, CSRF, rate-limit, cookie & frontend hardening', () => {
  beforeEach(() => resetInMemoryRateLimits());
  afterEach(() => resetInMemoryRateLimits());

  it('enforces HTTPS redirect (301) on public GET and 403 on public HTTP mutations while exempting localhost', () => {
    const getRedirect = enforceHttpsRedirect(new Request('http://novel.example.com/overview?a=1'));
    assert.ok(getRedirect);
    assert.equal(getRedirect.status, 301);
    assert.equal(getRedirect.headers.get('location'), 'https://novel.example.com/overview?a=1');

    const postBlock = enforceHttpsRedirect(
      new Request('http://novel.example.com/api/auth/login', { method: 'POST' })
    );
    assert.ok(postBlock);
    assert.equal(postBlock.status, 403);

    assert.equal(enforceHttpsRedirect(new Request('http://127.0.0.1:4173/api/health')), null);
    assert.equal(enforceHttpsRedirect(new Request('http://localhost:4173/api/auth/login', { method: 'POST' })), null);
    assert.equal(enforceHttpsRedirect(new Request('https://novel.example.com/api/health')), null);
  });

  it('blocks cross-origin and sibling-subdomain mutations via Origin & Sec-Fetch-Site CSRF guards', async () => {
    const evilOrigin = validateSameOriginMutation(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' }
      })
    );
    assert.equal(evilOrigin.ok, false);

    const siblingSite = validateSameOriginMutation(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Sec-Fetch-Site': 'same-site' }
      })
    );
    assert.equal(siblingSite.ok, false);

    const crossSite = validateSameOriginMutation(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Sec-Fetch-Site': 'cross-site' }
      })
    );
    assert.equal(crossSite.ok, false);

    const sameOrigin = validateSameOriginMutation(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { Origin: 'https://novel.example.com', 'Sec-Fetch-Site': 'same-origin' }
      })
    );
    assert.equal(sameOrigin.ok, true);

    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'csrf-test-secret'
    };
    const res = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://status.example.com'
        },
        body: JSON.stringify({ password: 'Strong!TestPassword1' })
      }),
      env
    );
    assert.equal(res.status, 403);
  });

  it('rate limits brute-force logins after 5 failures without affecting distinct IPs and resets on valid login', async () => {
    const mockKv = createMockKvStore();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'ratelimit-test-secret',
      WORKSHOP_KV: mockKv
    };

    for (let i = 1; i <= 5; i += 1) {
      const bad = await handleApiRequest(
        new Request('https://novel.example.com/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'cf-connecting-ip': '203.0.113.10'
          },
          body: JSON.stringify({ password: `wrong-${i}` })
        }),
        env
      );
      assert.equal(bad.status, 401);
    }

    const blocked6 = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.10'
        },
        body: JSON.stringify({ password: 'Strong!TestPassword1' })
      }),
      env
    );
    assert.equal(blocked6.status, 429);
    assert.ok(Number(blocked6.headers.get('retry-after')) > 0);

    // Distinct IP remains unaffected and clears its own counter on success
    const otherIpWrong = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.99'
        },
        body: JSON.stringify({ password: 'wrong' })
      }),
      env
    );
    assert.equal(otherIpWrong.status, 401);

    const otherIpGood = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': '203.0.113.99'
        },
        body: JSON.stringify({ password: 'Strong!TestPassword1' })
      }),
      env
    );
    assert.equal(otherIpGood.status, 200);
  });

  it('issues __Host- Strict HTTPS cookies, supports legacy cookies cleanly, attaches security headers, and clears both cookies on logout', async () => {
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'cookie-security-secret'
    };
    const opts = { readLocalSnapshot: async () => createEmptySnapshot() };

    const loginRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'Strong!TestPassword1' })
      }),
      env,
      opts
    );
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.headers.get('x-frame-options'), 'DENY');
    assert.equal(loginRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(loginRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(loginRes.headers.get('content-security-policy'), CSP_API_POLICY);
    assert.equal(loginRes.headers.get('strict-transport-security'), 'max-age=31536000');

    const setCookie = loginRes.headers.get('set-cookie');
    assert.ok(setCookie.startsWith(`${HOST_COOKIE_NAME}=`));
    assert.match(setCookie, /SameSite=Strict/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /Path=\//);

    // Backward-compatible legacy ha_workshop_session cookie also authenticates cleanly
    const legacyToken = await signSessionToken(env.SESSION_SECRET, 60, Date.now(), 0);
    const legacyCheck = await handleApiRequest(
      new Request('https://novel.example.com/api/snapshot', {
        headers: { Cookie: `${COOKIE_NAME}=${encodeURIComponent(legacyToken)}` }
      }),
      env,
      opts
    );
    assert.equal(legacyCheck.status, 200);

    const logoutRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/logout', { method: 'POST' }),
      env,
      opts
    );
    assert.equal(logoutRes.status, 200);
    const clearedCookies = logoutRes.headers.getSetCookie();
    assert.ok(clearedCookies.some((c) => c.startsWith(`${HOST_COOKIE_NAME}=`) && /Max-Age=0/.test(c)));
    assert.ok(clearedCookies.some((c) => c.startsWith(`${COOKIE_NAME}=`) && /Max-Age=0/.test(c)));
  });

  it('sanitizes external URLs and removes only ha_workshop_ keys on logout cleanup', () => {
    assert.equal(sanitizeExternalUrl('https://www.notion.so/page-123'), 'https://www.notion.so/page-123');
    assert.equal(sanitizeExternalUrl('http://example.com/a'), 'http://example.com/a');
    assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeExternalUrl('  JavaScript:alert(1)  '), '');
    assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), '');
    assert.equal(sanitizeExternalUrl('/relative/path'), '');

    const storage = createMemoryStorage({
      ha_workshop_projects_v1: '[]',
      ha_workshop_active_project_v1: 'proj_default',
      ha_workshop_cloud_meta_v1: '{}',
      ha_workshop_appearance_v1: '{}',
      ha_workshop_proj_cards_proj_default: '{}',
      unrelated_site_setting: 'keep-me'
    });
    clearAllWorkshopLocalStorage(storage);
    assert.equal(storage.rawMap.size, 1);
    assert.equal(storage.getItem('unrelated_site_setting'), 'keep-me');
  });

  it('blocks Host spoofing against Fail-Closed and HTTPS enforcement when client IP is non-loopback', async () => {
    assert.equal(isLoopbackIp('127.0.0.1'), true);
    assert.equal(isLoopbackIp('::1'), true);
    assert.equal(isLoopbackIp('::ffff:127.0.0.1'), true);
    assert.equal(isLoopbackIp('203.0.113.5'), false);

    const policy = getAuthPolicy({}, 'http://localhost:4173/api/snapshot', { isLoopbackClient: false });
    assert.equal(policy.misconfigured, true);

    const httpRedirect = await handleApiRequest(
      new Request('http://localhost:4173/api/snapshot'),
      {},
      { isLoopbackClient: false, clientIp: '203.0.113.5' }
    );
    assert.equal(httpRedirect.status, 301);

    const httpsFailClosed = await handleApiRequest(
      new Request('https://localhost:4173/api/snapshot'),
      {},
      { isLoopbackClient: false, clientIp: '203.0.113.5' }
    );
    assert.equal(httpsFailClosed.status, 503);
    const data = await httpsFailClosed.json();
    assert.equal(data.misconfigured, true);
  });

  it('ignores spoofed IP and X-Forwarded-Proto headers on direct Node unless trustProxy is enabled', async () => {
    const spoofedHttps = new Request('http://novel.example.com/api/health', {
      headers: { 'X-Forwarded-Proto': 'https' }
    });
    assert.equal(isHttpsRequest(spoofedHttps, { clientIp: '203.0.113.5', trustProxy: false }), false);
    assert.equal(isHttpsRequest(spoofedHttps, { clientIp: '203.0.113.5', trustProxy: true }), true);

    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'direct-ratelimit-test-secret'
    };

    for (let i = 1; i <= 5; i += 1) {
      const bad = await handleApiRequest(
        new Request('https://novel.example.com/api/auth/login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'CF-Connecting-IP': `198.51.100.${i}`,
            'X-Forwarded-For': `198.51.100.${i}`
          },
          body: JSON.stringify({ password: `wrong-${i}` })
        }),
        env,
        { clientIp: '203.0.113.5', trustProxy: false }
      );
      assert.equal(bad.status, 401);
    }

    const blocked6 = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '198.51.100.99'
        },
        body: JSON.stringify({ password: 'Strong!TestPassword1' })
      }),
      env,
      { clientIp: '203.0.113.5', trustProxy: false }
    );
    assert.equal(blocked6.status, 429);

    const trustedProxyOtherIp = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.77'
        },
        body: JSON.stringify({ password: 'wrong' })
      }),
      env,
      { clientIp: '127.0.0.1', trustProxy: true }
    );
    assert.equal(trustedProxyOtherIp.status, 401);
  });

  it('returns 400 on malformed percent-encoding, validates Notion pageId UUIDs, and enforces CSP headers in vercel.json', async () => {
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'malformed-route-test-secret',
      NOTION_TOKEN: 'secret_notion_test_token',
      NOTION_DB_CHAR: 'a8aec43384f447ed84390e8e42c2e089'
    };

    const loginRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: env.WORKSHOP_PASSWORD })
      }),
      env
    );
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const badMedia = await handleApiRequest(
      new Request('https://novel.example.com/api/media/%E0%A4%A', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(badMedia.status, 400);

    const badCardEncode = await handleApiRequest(
      new Request('https://novel.example.com/api/cards/%E0%A4%A', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(badCardEncode.status, 400);

    const badNotionGet = await handleApiRequest(
      new Request('https://novel.example.com/api/cards/..%2Fusers%2Fme', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(badNotionGet.status, 400);

    const badNotionPatch = await handleApiRequest(
      new Request('https://novel.example.com/api/cards/..%2Fusers%2Fme', {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ typeKey: 'char', fields: { title: 'x' } })
      }),
      env
    );
    assert.equal(badNotionPatch.status, 400);

    const vercelRaw = await fs.readFile(path.join(rootDir, 'vercel.json'), 'utf8');
    const vercelCfg = JSON.parse(vercelRaw);
    const allRule = vercelCfg.headers?.find((h) => h.source === '/(.*)');
    assert.ok(allRule);
    const keys = new Set((allRule.headers || []).map((h) => h.key));
    assert.ok(keys.has('Content-Security-Policy'));
    assert.ok(keys.has('X-Frame-Options'));
    assert.ok(keys.has('Strict-Transport-Security'));
  });

  it('prunes expired login rate-limit entries and caps in-memory map size cleanly', async () => {
    resetInMemoryRateLimits();
    const baseMs = 1_700_000_000_000;

    for (let i = 0; i < 300; i += 1) {
      await recordLoginFailure(
        new Request('https://novel.example.com/api/auth/login', {
          method: 'POST',
          headers: { 'cf-connecting-ip': `198.51.100.${i}` }
        }),
        {},
        baseMs
      );
    }
    assert.equal(getInMemoryRateLimitSize(), 300);

    // 超过窗口期后再记录一次新失败时自动清理全部过期键
    await recordLoginFailure(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '203.0.113.200' }
      }),
      {},
      baseMs + LOGIN_WINDOW_MS + 1000
    );
    assert.equal(getInMemoryRateLimitSize(), 1);

    // 即便全部处于有效窗口内，也不得超过自定义或默认条目上限
    for (let i = 0; i < 25; i += 1) {
      await recordLoginFailure(
        new Request('https://novel.example.com/api/auth/login', {
          method: 'POST',
          headers: { 'cf-connecting-ip': `192.0.2.${i}` }
        }),
        {},
        baseMs + LOGIN_WINDOW_MS + 2000
      );
    }
    const capped = pruneInMemoryRateLimits(baseMs + LOGIN_WINDOW_MS + 2000, 10);
    assert.equal(capped, 9);
    assert.ok(MAX_IN_MEMORY_RATE_LIMIT_ENTRIES >= 1000);
    resetInMemoryRateLimits();
  });
});
