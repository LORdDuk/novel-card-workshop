import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createLocalUpdater } from '../lib/local-updater.mjs';
import { handleApiRequest } from '../lib/router.mjs';
import {
  APP_VERSION,
  clearReleaseCache,
  checkLatestRelease,
  compareSemver,
  normalizeUpdatePrefs,
  triggerCloudflareDeployHook,
  validateDeployHookUrl
} from '../lib/updater.mjs';
import { buildCfDeployConfig, stripJsonComments } from '../scripts/cf-deploy.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function createMockKV() {
  const store = new Map();
  return {
    async get(key, type) {
      if (!store.has(key)) return null;
      const val = store.get(key);
      if (type === 'json') return JSON.parse(val);
      return val;
    },
    async put(key, value) {
      store.set(key, String(value));
    }
  };
}

async function loginCookie(env) {
  const res = await handleApiRequest(
    new Request('https://workshop.example.com/api/auth/login', {
      method: 'POST',
      headers: {
        Origin: 'https://workshop.example.com',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ password: env.WORKSHOP_PASSWORD })
    }),
    env
  );
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie);
  return cookie;
}

async function gitCmd(cwd, args) {
  return execFileAsync('git', args, { cwd, windowsHide: true });
}

describe('update center, release checker, Cloudflare hook & local git updater', () => {
  it('matches package.json version and compares semver correctly', async () => {
    const pkg = JSON.parse(await fs.readFile(path.join(rootDir, 'package.json'), 'utf8'));
    assert.equal(APP_VERSION, pkg.version);
    assert.equal(compareSemver('2.2.0', '2.1.3'), 1);
    assert.equal(compareSemver('v2.2.0', '2.2.0'), 0);
    assert.equal(compareSemver('2.1.3', '2.2.0'), -1);
    assert.equal(compareSemver('2.2.0', '2.2.0-rc.1'), 1);
    assert.equal(compareSemver('2.2.0-rc.2', '2.2.0-rc.1'), 1);

    assert.deepEqual(normalizeUpdatePrefs({ autoCheckEnabled: false, checkIntervalHours: 0, autoApplyLocal: true, autoApplyIntervalHours: 9999 }), {
      autoCheckEnabled: false,
      checkIntervalHours: 24,
      autoApplyLocal: true,
      autoApplyIntervalHours: 720
    });
  });

  it('strictly validates Cloudflare Deploy Hook URLs and blocks SSRF targets', () => {
    const workersOk = validateDeployHookUrl(
      'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/abcdef123456_XYZ'
    );
    assert.equal(workersOk.ok, true);
    assert.equal(workersOk.kind, 'workers');

    const pagesOk = validateDeployHookUrl(
      'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/hook-9876543210'
    );
    assert.equal(pagesOk.ok, true);
    assert.equal(pagesOk.kind, 'pages');

    assert.equal(validateDeployHookUrl('http://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/abcdef1234').ok, false);
    assert.equal(validateDeployHookUrl('https://evil.example.com/client/v4/workers/builds/deploy_hooks/abcdef1234').ok, false);
    assert.equal(validateDeployHookUrl('https://127.0.0.1:4173/api/update/apply').ok, false);
    assert.equal(
      validateDeployHookUrl('https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/abcdef1234?foo=bar').ok,
      false
    );
    assert.equal(validateDeployHookUrl('https://api.cloudflare.com/client/v4/accounts/abc/workers').ok, false);
  });

  it('checks GitHub Releases with caching and force bypass', async () => {
    clearReleaseCache();
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          tag_name: 'v2.9.0',
          name: 'Release v2.9.0',
          body: 'New features',
          published_at: '2026-12-06T00:00:00Z',
          html_url: 'https://github.com/LORdDuk/novel-card-workshop/releases/tag/v2.9.0'
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const first = await checkLatestRelease({ currentVersion: '2.2.0', fetchImpl: mockFetch });
    assert.equal(first.ok, true);
    assert.equal(first.hasUpdate, true);
    assert.equal(first.latestVersion, '2.9.0');
    assert.equal(first.cached, false);
    assert.equal(calls, 1);

    const second = await checkLatestRelease({ currentVersion: '2.2.0', fetchImpl: mockFetch });
    assert.equal(second.cached, true);
    assert.equal(calls, 1);

    const forced = await checkLatestRelease({ currentVersion: '2.2.0', force: true, fetchImpl: mockFetch });
    assert.equal(forced.cached, false);
    assert.equal(calls, 2);

    const triggerRes = await triggerCloudflareDeployHook(
      'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/test_hook_12345',
      {
        fetchImpl: async (url, init) => {
          assert.equal(init.method, 'POST');
          assert.match(url, /^https:\/\/api\.cloudflare\.com\//);
          return new Response(JSON.stringify({ success: true, result: { id: 'bld_1' } }), { status: 200 });
        }
      }
    );
    assert.equal(triggerRes.ok, true);
    assert.equal(triggerRes.kind, 'workers');
  });

  it('enforces auth, encrypts Deploy Hook, triggers Cloudflare hook, and dispatches local updater via router', async () => {
    const env = {
      WORKSHOP_KV: createMockKV(),
      WORKSHOP_PASSWORD: 'Strong-Update-Password-2026!',
      SESSION_SECRET: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    };

    const unauth = await handleApiRequest(new Request('https://workshop.example.com/api/update/status'), env);
    assert.equal(unauth.status, 401);

    // Localhost without password allows prefs update but blocks saving Deploy Hook URL
    const noPwdKvEnv = { WORKSHOP_KV: createMockKV() };
    const prefsOnlyRes = await handleApiRequest(
      new Request('http://127.0.0.1:4173/api/update/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoCheckEnabled: false })
      }),
      noPwdKvEnv
    );
    assert.equal(prefsOnlyRes.status, 200);

    const noPwdHookRes = await handleApiRequest(
      new Request('http://127.0.0.1:4173/api/update/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deployHookUrl: 'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/abcdef123456'
        })
      }),
      noPwdKvEnv
    );
    assert.equal(noPwdHookRes.status, 400);

    const cookie = await loginCookie(env);
    const badHook = await handleApiRequest(
      new Request('https://workshop.example.com/api/update/config', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://workshop.example.com',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ deployHookUrl: 'https://attacker.test/hook' })
      }),
      env
    );
    assert.equal(badHook.status, 400);

    const hookSecret = 'https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/secret_hook_token_999';
    const saveRes = await handleApiRequest(
      new Request('https://workshop.example.com/api/update/config', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://workshop.example.com',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          autoCheckEnabled: true,
          checkIntervalHours: 6,
          autoApplyLocal: false,
          deployHookUrl: hookSecret
        })
      }),
      env
    );
    assert.equal(saveRes.status, 200);
    const saveData = await saveRes.json();
    assert.equal(saveData.cloudflare.hasDeployHook, true);
    assert.doesNotMatch(JSON.stringify(saveData), /secret_hook_token_999/);
    assert.match(saveData.cloudflare.deployHookHint, /secr••••_999/);

    let triggeredUrl = '';
    const cfApply = await handleApiRequest(
      new Request('https://workshop.example.com/api/update/apply', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: 'https://workshop.example.com',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ target: 'cloudflare' })
      }),
      env,
      {
        updateFetch: async (url) => {
          triggeredUrl = url;
          return new Response(JSON.stringify({ success: true }), { status: 200 });
        }
      }
    );
    assert.equal(cfApply.status, 200);
    assert.equal(triggeredUrl, hookSecret);

    let localCalled = false;
    const localApply = await handleApiRequest(
      new Request('https://workshop.example.com/api/update/apply', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: 'https://workshop.example.com',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ target: 'local', restart: false })
      }),
      env,
      {
        localUpdater: {
          async getCapabilities() {
            return { supported: true, hasGit: true, branch: 'main', commit: 'abc1234', canSelfUpdate: true };
          },
          async applyUpdate() {
            localCalled = true;
            return { ok: true, updated: false, message: 'already up to date' };
          }
        }
      }
    );
    assert.equal(localApply.status, 200);
    assert.equal(localCalled, true);
  });

  it('builds sanitized Cloudflare deploy configs cleanly from wrangler.jsonc comments + env vars', async () => {
    const rawJsonc = await fs.readFile(path.join(rootDir, 'wrangler.jsonc'), 'utf8');
    const base = JSON.parse(stripJsonComments(rawJsonc));
    assert.equal(base.name, 'novel-card-workshop');

    const built = buildCfDeployConfig(base, {
      CF_ACCOUNT_ID: 'acc_123',
      CF_KV_ID: 'kv_456',
      CF_D1_ID: 'd1_789',
      CF_R2_BUCKET: 'my-r2',
      CF_CUSTOM_DOMAIN: 'notes.example.com'
    });
    assert.equal(built.$schema, undefined);
    assert.equal(built.account_id, 'acc_123');
    assert.deepEqual(built.kv_namespaces, [{ binding: 'WORKSHOP_KV', id: 'kv_456' }]);
    assert.equal(built.d1_databases[0].database_id, 'd1_789');
    assert.deepEqual(built.r2_buckets, [{ binding: 'WORKSHOP_R2', bucket_name: 'my-r2' }]);
    assert.equal(built.workers_dev, false);
    assert.deepEqual(built.routes, [{ pattern: 'notes.example.com', custom_domain: true }]);
  });

  it('backs up local data, fast-forwards clean git repos, rejects dirty trees, and rolls back failing tests', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-updater-'));
    try {
      const originBare = path.join(tmpBase, 'origin.git');
      const authorDir = path.join(tmpBase, 'author');
      const cloneDir = path.join(tmpBase, 'clone');
      const dataDir = path.join(tmpBase, 'data');

      await fs.mkdir(originBare, { recursive: true });
      await gitCmd(originBare, ['init', '--bare', '-b', 'main']);

      await fs.mkdir(authorDir, { recursive: true });
      await gitCmd(authorDir, ['init', '-b', 'main']);
      await gitCmd(authorDir, ['config', 'user.email', 'tester@example.com']);
      await gitCmd(authorDir, ['config', 'user.name', 'Tester']);
      await gitCmd(authorDir, ['config', 'commit.gpgsign', 'false']);

      await fs.mkdir(path.join(authorDir, 'test'), { recursive: true });
      await fs.writeFile(path.join(authorDir, 'package.json'), JSON.stringify({ version: '2.2.0' }), 'utf8');
      await fs.writeFile(
        path.join(authorDir, 'test', 'smoke.test.mjs'),
        `import test from 'node:test'; import assert from 'node:assert/strict'; test('ok', () => assert.equal(1, 1));\n`,
        'utf8'
      );
      await gitCmd(authorDir, ['add', '.']);
      await gitCmd(authorDir, ['commit', '-m', 'init v2.2.0']);
      await gitCmd(authorDir, ['remote', 'add', 'origin', originBare]);
      await gitCmd(authorDir, ['push', '-u', 'origin', 'main']);

      await gitCmd(tmpBase, ['clone', originBare, 'clone']);
      await fs.mkdir(dataDir, { recursive: true });
      await fs.writeFile(path.join(dataDir, '.workshop-workspace.local.json'), '{"hello":"world"}', 'utf8');

      // 1. Push valid v2.2.1 to origin
      await fs.writeFile(path.join(authorDir, 'package.json'), JSON.stringify({ version: '2.2.1' }), 'utf8');
      await gitCmd(authorDir, ['add', '.']);
      await gitCmd(authorDir, ['commit', '-m', 'release v2.2.1']);
      await gitCmd(authorDir, ['push', 'origin', 'main']);

      let restartCount = 0;
      const updater = createLocalUpdater({
        repoDir: cloneDir,
        dataDir,
        env: {},
        onRequestRestart: () => {
          restartCount += 1;
        }
      });

      const resOk = await updater.applyUpdate({ runTests: true, restart: true });
      assert.equal(resOk.ok, true);
      assert.equal(resOk.updated, true);
      assert.equal(resOk.newVersion, '2.2.1');
      assert.equal(resOk.restarting, true);
      assert.equal(restartCount, 1);
      assert.ok(resOk.backupDir);
      assert.equal(
        await fs.readFile(path.join(resOk.backupDir, '.workshop-workspace.local.json'), 'utf8'),
        '{"hello":"world"}'
      );

      // 2. Push broken commit v2.2.2 -> verify automatic rollback
      await fs.writeFile(path.join(authorDir, 'package.json'), JSON.stringify({ version: '2.2.2' }), 'utf8');
      await fs.writeFile(
        path.join(authorDir, 'test', 'smoke.test.mjs'),
        `import test from 'node:test'; import assert from 'node:assert/strict'; test('fail', () => assert.equal(1, 2));\n`,
        'utf8'
      );
      await gitCmd(authorDir, ['add', '.']);
      await gitCmd(authorDir, ['commit', '-m', 'broken v2.2.2']);
      await gitCmd(authorDir, ['push', 'origin', 'main']);

      const resFail = await updater.applyUpdate({ runTests: true, restart: true });
      assert.equal(resFail.ok, false);
      assert.equal(resFail.rolledBack, true);
      assert.equal(restartCount, 1);
      const restoredPkg = JSON.parse(await fs.readFile(path.join(cloneDir, 'package.json'), 'utf8'));
      assert.equal(restoredPkg.version, '2.2.1');

      // 3. Dirty working tree safely aborts update
      await fs.writeFile(path.join(cloneDir, 'untracked.txt'), 'dirty edit', 'utf8');
      const dirtyRes = await updater.applyUpdate({ runTests: true });
      assert.equal(dirtyRes.ok, false);
      assert.match(dirtyRes.error, /未提交/);
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });
});
