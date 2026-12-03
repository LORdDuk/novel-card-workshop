import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEffectiveEnv,
  createEmptyRuntimeConfig,
  decryptSecret,
  encryptSecret,
  extractNotionId,
  hashPassword,
  maskSecretToken,
  verifyPasswordHash
} from '../lib/runtime-config.mjs';
import { handleApiRequest } from '../lib/router.mjs';
import { createEmptySnapshot } from '../lib/schema.mjs';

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
    }
  };
}

describe('runtime config, encryption, PBKDF2 password change & Notion integration', () => {
  it('extracts Notion UUIDs from raw 32-hex strings, dashed UUIDs, and full URLs with ?v= view IDs', () => {
    assert.equal(extractNotionId(''), '');
    assert.equal(
      extractNotionId('a8aec43384f447ed84390e8e42c2e089'),
      'a8aec433-84f4-47ed-8439-0e8e42c2e089'
    );
    assert.equal(
      extractNotionId('A8AEC433-84F4-47ED-8439-0E8E42C2E089'),
      'a8aec433-84f4-47ed-8439-0e8e42c2e089'
    );
    assert.equal(
      extractNotionId(
        'https://www.notion.so/myteam/Characters-DB-a8aec43384f447ed84390e8e42c2e089?v=11112222333344445555666677778888#sec'
      ),
      'a8aec433-84f4-47ed-8439-0e8e42c2e089'
    );
    assert.equal(extractNotionId('https://example.com/not-a-notion-db'), null);
  });

  it('hashes and verifies passwords with PBKDF2-SHA256', async () => {
    const rec = await hashPassword('Correct-Horse-Battery-99', 20_000);
    assert.equal(rec.algo, 'pbkdf2-sha256');
    assert.equal(await verifyPasswordHash('Correct-Horse-Battery-99', rec), true);
    assert.equal(await verifyPasswordHash('Wrong-Password-123', rec), false);
  });

  it('encrypts and decrypts Notion secrets with AES-256-GCM and rejects tampering', async () => {
    const env = { SESSION_SECRET: '0123456789abcdef0123456789abcdef' };
    const plain = 'ntn_test_secret_token_value_123456';
    const enc = await encryptSecret(plain, env);
    assert.ok(enc && enc.ct && enc.iv);
    assert.equal(JSON.stringify(enc).includes(plain), false);
    assert.equal(await decryptSecret(enc, env), plain);

    const tampered = { ...enc, ct: enc.ct.slice(0, -2) + 'AA' };
    assert.equal(await decryptSecret(tampered, env), '');
    assert.equal(maskSecretToken(plain), 'ntn_••••3456');
  });

  it('enforces full in-app password change lifecycle and invalidates old session cookies', async () => {
    const mockKv = createMockKvStore();
    const env = {
      WORKSHOP_PASSWORD: 'InitStrong!Password1',
      SESSION_SECRET: 'session-secret-for-test-only-2026',
      WORKSHOP_KV: mockKv
    };
    const opts = { readLocalSnapshot: async () => createEmptySnapshot() };

    const loginRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'InitStrong!Password1' })
      }),
      env,
      opts
    );
    assert.equal(loginRes.status, 200);
    const oldCookie = loginRes.headers.get('set-cookie').split(';')[0];

    const wrongCurrent = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: oldCookie },
        body: JSON.stringify({ currentPassword: 'WrongCurrent!99', newPassword: 'NewStrong!Password2' })
      }),
      env,
      opts
    );
    assert.equal(wrongCurrent.status, 401);

    const weakPwd = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: oldCookie },
        body: JSON.stringify({ currentPassword: 'InitStrong!Password1', newPassword: 'short' })
      }),
      env,
      opts
    );
    assert.equal(weakPwd.status, 400);

    const changeRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: oldCookie },
        body: JSON.stringify({
          currentPassword: 'InitStrong!Password1',
          newPassword: 'NewStrong!Password2'
        })
      }),
      env,
      opts
    );
    assert.equal(changeRes.status, 200);
    const changeJson = await changeRes.json();
    assert.equal(changeJson.passwordSource, 'runtime');
    const newCookie = changeRes.headers.get('set-cookie').split(';')[0];

    const oldCookieCheck = await handleApiRequest(
      new Request('https://novel.example.com/api/snapshot', { headers: { Cookie: oldCookie } }),
      env,
      opts
    );
    assert.equal(oldCookieCheck.status, 401);

    const newCookieCheck = await handleApiRequest(
      new Request('https://novel.example.com/api/snapshot', { headers: { Cookie: newCookie } }),
      env,
      opts
    );
    assert.equal(newCookieCheck.status, 200);

    const oldPwdLogin = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'InitStrong!Password1' })
      }),
      env,
      opts
    );
    assert.equal(oldPwdLogin.status, 401);

    const newPwdLogin = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'NewStrong!Password2' })
      }),
      env,
      opts
    );
    assert.equal(newPwdLogin.status, 200);
  });

  it('encrypts Notion config in KV, guards Fail-Closed without password, and never leaks raw token', async () => {
    const mockKv = createMockKvStore();
    const localNoPwdEnv = { WORKSHOP_KV: mockKv };

    const blockedRes = await handleApiRequest(
      new Request('http://127.0.0.1:4173/api/integrations/notion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: 'ntn_demo_secret_9876543210',
          databases: { char: 'a8aec43384f447ed84390e8e42c2e089' }
        })
      }),
      localNoPwdEnv
    );
    assert.equal(blockedRes.status, 400);

    const prodEnv = {
      WORKSHOP_PASSWORD: 'InitStrong!Password1',
      SESSION_SECRET: 'session-secret-for-test-only-2026',
      WORKSHOP_KV: mockKv
    };

    const loginRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'InitStrong!Password1' })
      }),
      prodEnv
    );
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const secretToken = 'ntn_live_secret_token_alpha_4321';
    const saveRes = await handleApiRequest(
      new Request('https://novel.example.com/api/integrations/notion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          token: secretToken,
          databases: {
            char: 'https://www.notion.so/ws/Characters-a8aec43384f447ed84390e8e42c2e089?v=99999999999999999999999999999999'
          }
        })
      }),
      prodEnv
    );
    assert.equal(saveRes.status, 200);
    const saveJson = await saveRes.json();
    assert.equal(saveJson.configured, true);
    assert.equal(saveJson.source, 'runtime');
    assert.equal(saveJson.tokenHint, 'ntn_••••4321');
    assert.equal(saveJson.databases.char, 'a8aec433-84f4-47ed-8439-0e8e42c2e089');
    assert.equal(JSON.stringify(saveJson).includes(secretToken), false);

    const storedKvJson = Array.from(mockKv.rawMap.values())[0];
    assert.ok(storedKvJson);
    assert.equal(storedKvJson.includes(secretToken), false);

    const getRes = await handleApiRequest(
      new Request('https://novel.example.com/api/integrations/notion', {
        headers: { Cookie: cookie }
      }),
      prodEnv
    );
    const getJson = await getRes.json();
    assert.equal(getJson.configured, true);
    assert.equal(getJson.tokenHint, 'ntn_••••4321');
    assert.equal(JSON.stringify(getJson).includes(secretToken), false);

    const meRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/me', {
        headers: { Cookie: cookie }
      }),
      prodEnv
    );
    const meJson = await meRes.json();
    assert.equal(meJson.mode, 'notion-live');
    assert.equal(meJson.notionSource, 'runtime');
    assert.equal(meJson.canPersist, true);

    const delRes = await handleApiRequest(
      new Request('https://novel.example.com/api/integrations/notion', {
        method: 'DELETE',
        headers: { Cookie: cookie }
      }),
      prodEnv
    );
    assert.equal(delRes.status, 200);
    const delJson = await delRes.json();
    assert.equal(delJson.configured, false);
    assert.equal(delJson.source, 'none');

    const builtEmpty = await buildEffectiveEnv(prodEnv, createEmptyRuntimeConfig());
    assert.equal(builtEmpty.notionSource, 'none');
  });
});
