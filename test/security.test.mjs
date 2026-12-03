import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COOKIE_NAME, HOST_COOKIE_NAME, signSessionToken } from '../lib/auth.mjs';
import { handleApiRequest } from '../lib/router.mjs';
import { createEmptySnapshot } from '../lib/schema.mjs';
import {
  CSP_API_POLICY,
  enforceHttpsRedirect,
  resetInMemoryRateLimits,
  validateSameOriginMutation
} from '../lib/security.mjs';
import { clearAllWorkshopLocalStorage } from '../public/js/core/projects.js';
import { sanitizeExternalUrl } from '../public/js/utils/dom.js';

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
});
