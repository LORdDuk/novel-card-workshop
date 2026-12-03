import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  constantTimeEqual,
  getAuthPolicy,
  signSessionToken,
  verifySessionToken
} from '../lib/auth.mjs';
import { handleApiRequest } from '../lib/router.mjs';
import { createEmptySnapshot } from '../lib/schema.mjs';

describe('auth & fail-closed router', () => {
  it('signs and verifies HMAC session tokens and rejects tampered/expired tokens', async () => {
    const secret = 'test-secret-key-2026';
    const now = 1_700_000_000_000;
    const token = await signSessionToken(secret, 60, now);

    assert.equal(await verifySessionToken(token, secret, now + 10_000), true);
    assert.equal(await verifySessionToken(token, 'wrong-secret', now + 10_000), false);
    assert.equal(await verifySessionToken(token + 'x', secret, now + 10_000), false);
    assert.equal(await verifySessionToken(token, secret, now + 65_000), false);
  });

  it('compares secrets via constantTimeEqual', async () => {
    assert.equal(await constantTimeEqual('abc123', 'abc123'), true);
    assert.equal(await constantTimeEqual('abc123', 'abc124'), false);
    assert.equal(await constantTimeEqual('short', 'much-longer-string'), false);
  });

  it('enforces fail-closed 503 on public host or Notion token without WORKSHOP_PASSWORD', async () => {
    const policy = getAuthPolicy(
      { NOTION_TOKEN: 'secret_token', NOTION_DB_CHAR: 'db_1' },
      'http://127.0.0.1:4173/api/snapshot'
    );
    assert.equal(policy.misconfigured, true);

    const res = await handleApiRequest(
      new Request('https://cards.example.com/api/snapshot'),
      {}
    );
    assert.equal(res.status, 503);
    const data = await res.json();
    assert.equal(data.misconfigured, true);
  });

  it('enforces full login -> cookie -> snapshot -> logout roundtrip when password is set', async () => {
    const env = {
      WORKSHOP_PASSWORD: 'my-strong-password',
      SESSION_SECRET: 'super-secret-hmac-key'
    };
    const opts = {
      readLocalSnapshot: async () => createEmptySnapshot()
    };

    const unauthRes = await handleApiRequest(
      new Request('https://cards.example.com/api/snapshot'),
      env,
      opts
    );
    assert.equal(unauthRes.status, 401);

    const badLogin = await handleApiRequest(
      new Request('https://cards.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'wrong' })
      }),
      env,
      opts
    );
    assert.equal(badLogin.status, 401);

    const goodLogin = await handleApiRequest(
      new Request('https://cards.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'my-strong-password' })
      }),
      env,
      opts
    );
    assert.equal(goodLogin.status, 200);
    const setCookie = goodLogin.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('ha_workshop_session='));
    const cookiePair = setCookie.split(';')[0];

    const meRes = await handleApiRequest(
      new Request('https://cards.example.com/api/auth/me', {
        headers: { Cookie: cookiePair }
      }),
      env,
      opts
    );
    const meJson = await meRes.json();
    assert.equal(meJson.authenticated, true);

    const snapRes = await handleApiRequest(
      new Request('https://cards.example.com/api/snapshot', {
        headers: { Cookie: cookiePair }
      }),
      env,
      opts
    );
    assert.equal(snapRes.status, 200);
    const snapJson = await snapRes.json();
    assert.equal(snapJson.mode, 'empty-clean');

    const logoutRes = await handleApiRequest(
      new Request('https://cards.example.com/api/auth/logout', {
        method: 'POST',
        headers: { Cookie: cookiePair }
      }),
      env,
      opts
    );
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.headers.get('set-cookie'), /Max-Age=0/);
  });

  it('enforces session epoch validation when verifying session tokens', async () => {
    const secret = 'test-secret-key-2026';
    const now = 1_700_000_000_000;
    const tokenEpoch0 = await signSessionToken(secret, 60, now, 0);
    const tokenEpoch2 = await signSessionToken(secret, 60, now, 2);

    assert.equal(await verifySessionToken(tokenEpoch0, secret, now + 10_000, 0), true);
    assert.equal(await verifySessionToken(tokenEpoch0, secret, now + 10_000, 1), false);
    assert.equal(await verifySessionToken(tokenEpoch2, secret, now + 10_000, 2), true);
    assert.equal(await verifySessionToken(tokenEpoch2, secret, now + 10_000, 1), false);
  });

  it('allows local passwordless preview when neither NOTION_TOKEN nor WORKSHOP_PASSWORD is set', async () => {
    const res = await handleApiRequest(
      new Request('http://127.0.0.1:4173/api/snapshot'),
      {},
      { readLocalSnapshot: async () => createEmptySnapshot() }
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(data.cards.char, []);
  });
});
