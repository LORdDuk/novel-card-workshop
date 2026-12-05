import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from '../lib/router.mjs';
import { WORKSPACE_STORAGE_KEY, sanitizeWorkspacePayload } from '../lib/workspace-store.mjs';
import {
  DEFAULT_PROJECT_ID,
  CLOUD_SYNC_META_KEY,
  createProject,
  exportFullWorkspace,
  hasMeaningfulLocalWorkspace,
  hydrateFullWorkspace,
  initProjectRegistry,
  loadCloudSyncMeta,
  loadProjectData,
  loadProjects,
  projectCardsKey,
  projectDictKey,
  saveProjectData
} from '../public/js/core/projects.js';
import {
  GLOBAL_APPEARANCE_KEY,
  projectAppearanceKey,
  saveGlobalAppearance,
  saveProjectAppearance
} from '../public/js/core/appearance.js';
import { createEmptySnapshot } from '../public/js/core/schema.js';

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

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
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

describe('cloud workspace KV store & frontend sync hydration', () => {
  it('enforces 401 Fail-Closed on GET/PUT /api/workspace without cookie when password is set', async () => {
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'session-secret-workspace-test',
      WORKSHOP_KV: createMockKvStore()
    };

    const getRes = await handleApiRequest(new Request('https://novel.example.com/api/workspace'), env);
    assert.equal(getRes.status, 401);

    const putRes = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projects: [{ id: DEFAULT_PROJECT_ID, title: '《测试》' }] })
      }),
      env
    );
    assert.equal(putRes.status, 401);
  });

  it('persists workspace to WORKSHOP_KV, enforces revision conflict (409), supports force override, and reports cloud-kv health', async () => {
    const mockKv = createMockKvStore();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'session-secret-workspace-test',
      WORKSHOP_KV: mockKv
    };

    const healthRes = await handleApiRequest(new Request('https://novel.example.com/api/health'), env);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.authenticated, false);
    assert.equal(health.authRequired, true);
    assert.equal(health.mode, undefined);
    assert.equal(health.passwordSource, undefined);
    assert.equal(health.workspaceStorage, undefined);

    const loginRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'Strong!TestPassword1' })
      }),
      env
    );
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const authHealthRes = await handleApiRequest(
      new Request('https://novel.example.com/api/health', { headers: { Cookie: cookie } }),
      env
    );
    const authHealth = await authHealthRes.json();
    assert.equal(authHealth.authenticated, true);
    assert.equal(authHealth.mode, 'cloud-kv');
    assert.equal(authHealth.cloudWorkspace, true);
    assert.equal(authHealth.workspaceStorage, 'cloudflare-kv');

    const meRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/me', { headers: { Cookie: cookie } }),
      env
    );
    const meJson = await meRes.json();
    assert.equal(meJson.mode, 'cloud-kv');
    assert.equal(meJson.cloudWorkspace, true);
    assert.equal(meJson.workspaceStorage, 'cloudflare-kv');

    const emptyGet = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(emptyGet.status, 200);
    const emptyJson = await emptyGet.json();
    assert.equal(emptyJson.supported, true);
    assert.equal(emptyJson.storage, 'cloudflare-kv');
    assert.equal(emptyJson.exists, false);

    const payload1 = {
      activeProjectId: 'proj_second',
      projects: [
        { id: DEFAULT_PROJECT_ID, title: '《青禾集》', source: 'primary' },
        { id: 'proj_second', title: '《白夜港》', seal: '白', subtitle: '悬疑', source: 'local' }
      ],
      projectData: {
        [DEFAULT_PROJECT_ID]: {
          cards: { ...createEmptySnapshot().cards, char: [{ id: 'ch_1', title: '陆明河' }] },
          dictionary: { realms: ['东境'], volumes: ['第一卷'], worldTracks: ['主线'], tabooWords: [] }
        },
        proj_second: {
          cards: { ...createEmptySnapshot().cards, clue: [{ id: 'cl_1', title: '旧船票' }] },
          dictionary: { realms: ['雾港'], volumes: [], worldTracks: [], tabooWords: [] }
        }
      },
      appearance: {
        global: { theme: 'sepia', bgPattern: 'paper', font: 'wenkai', fontSize: 'standard' },
        overrides: {
          proj_second: { theme: 'charcoal', bgPattern: 'solid', font: 'editorial', fontSize: 'large' }
        }
      }
    };

    const put1 = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ expectedRevision: 0, workspace: payload1 })
      }),
      env
    );
    assert.equal(put1.status, 200);
    const p1Json = await put1.json();
    assert.equal(p1Json.revision, 1);
    assert.ok(p1Json.updatedAt);
    assert.ok(mockKv.rawMap.has(WORKSPACE_STORAGE_KEY));

    const storedCipherRaw = mockKv.rawMap.get(WORKSPACE_STORAGE_KEY);
    const storedCipherObj = JSON.parse(storedCipherRaw);
    assert.equal(storedCipherObj.__enc, 'aes-256-gcm-v1');
    assert.equal(storedCipherRaw.includes('陆明河'), false);
    assert.equal(storedCipherRaw.includes('白夜港'), false);

    const getAfter1 = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', { headers: { Cookie: cookie } }),
      env
    );
    const after1Json = await getAfter1.json();
    assert.equal(after1Json.exists, true);
    assert.equal(after1Json.workspace.revision, 1);
    assert.equal(after1Json.workspace.projectData[DEFAULT_PROJECT_ID].cards.char[0].title, '陆明河');
    assert.equal(after1Json.workspace.appearance.overrides.proj_second.theme, 'charcoal');

    const put2 = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          expectedRevision: 1,
          workspace: { ...payload1, activeProjectId: DEFAULT_PROJECT_ID }
        })
      }),
      env
    );
    assert.equal(put2.status, 200);
    const p2Json = await put2.json();
    assert.equal(p2Json.revision, 2);

    const stalePut = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ expectedRevision: 1, workspace: payload1 })
      }),
      env
    );
    assert.equal(stalePut.status, 409);
    const staleJson = await stalePut.json();
    assert.equal(staleJson.conflict, true);
    assert.equal(staleJson.currentRevision, 2);

    const forcePut = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ expectedRevision: 1, force: true, workspace: payload1 })
      }),
      env
    );
    assert.equal(forcePut.status, 200);
    const forceJson = await forcePut.json();
    assert.equal(forceJson.revision, 3);
  });

  it('exports full workspace, detects meaningful local data, and hydrates while cleaning stale keys', () => {
    const emptyStorage = createMemoryStorage();
    initProjectRegistry(createEmptySnapshot(), emptyStorage);
    assert.equal(hasMeaningfulLocalWorkspace(emptyStorage), false);

    const storage = createMemoryStorage({
      [projectCardsKey('proj_stale_orphan')]: JSON.stringify(createEmptySnapshot().cards),
      [projectDictKey('proj_stale_orphan')]: JSON.stringify({ realms: ['旧域'] }),
      [projectAppearanceKey('proj_stale_orphan')]: JSON.stringify({ theme: 'charcoal' })
    });
    initProjectRegistry(createEmptySnapshot(), storage);
    const second = createProject({ title: '《新书测试》', seal: '新' }, storage);
    const secondSnap = createEmptySnapshot();
    secondSnap.cards.char.push({ id: 'c1', title: '江砚秋' });
    saveProjectData(second.id, secondSnap.cards, { realms: ['北城'], volumes: [], worldTracks: [], tabooWords: [] }, storage);
    saveGlobalAppearance({ theme: 'sepia', bgPattern: 'paper', font: 'wenkai', fontSize: 'standard' }, storage);
    saveProjectAppearance(second.id, { theme: 'matcha', bgPattern: 'solid', font: 'editorial', fontSize: 'large' }, storage);

    assert.equal(hasMeaningfulLocalWorkspace(storage), true);

    const exported = exportFullWorkspace(storage, {
      activeProjectId: second.id,
      liveNotionMode: true
    });
    assert.equal(exported.activeProjectId, second.id);
    assert.equal(exported.projectData[DEFAULT_PROJECT_ID], null);
    assert.equal(exported.projectData[second.id].cards.char[0].title, '江砚秋');
    assert.equal(exported.appearance.global.theme, 'sepia');
    assert.equal(exported.appearance.overrides[second.id].theme, 'matcha');

    // Hydrate another device's storage that had an old deleted project
    const targetStorage = createMemoryStorage({
      [projectCardsKey('proj_deleted_cloud')]: JSON.stringify(createEmptySnapshot().cards),
      [projectDictKey('proj_deleted_cloud')]: JSON.stringify({}),
      [projectAppearanceKey('proj_deleted_cloud')]: JSON.stringify({ theme: 'charcoal' }),
      [projectCardsKey(DEFAULT_PROJECT_ID)]: JSON.stringify(createEmptySnapshot().cards),
      [projectDictKey(DEFAULT_PROJECT_ID)]: JSON.stringify({ realms: ['旧叠加'] })
    });

    const cloudDoc = {
      ...exported,
      revision: 7,
      updatedAt: '2026-12-03T08:30:00.000Z'
    };
    const meta = hydrateFullWorkspace(cloudDoc, targetStorage);
    assert.equal(meta.revision, 7);
    assert.equal(meta.dirty, false);
    assert.equal(loadCloudSyncMeta(targetStorage).revision, 7);

    // Stale project keys & cleared primary overlay (null) must be removed
    assert.equal(targetStorage.getItem(projectCardsKey('proj_deleted_cloud')), null);
    assert.equal(targetStorage.getItem(projectDictKey('proj_deleted_cloud')), null);
    assert.equal(targetStorage.getItem(projectAppearanceKey('proj_deleted_cloud')), null);
    assert.equal(targetStorage.getItem(projectCardsKey(DEFAULT_PROJECT_ID)), null);
    assert.equal(targetStorage.getItem(projectDictKey(DEFAULT_PROJECT_ID)), null);
    assert.ok(targetStorage.getItem(GLOBAL_APPEARANCE_KEY));
    assert.ok(targetStorage.getItem(CLOUD_SYNC_META_KEY));

    const hydratedProjects = loadProjects(targetStorage);
    assert.equal(hydratedProjects.length, 2);
    const hydratedSecond = hydratedProjects.find((p) => p.id === second.id);
    assert.ok(hydratedSecond);
    const loadedSecond = loadProjectData(hydratedSecond, null, targetStorage);
    assert.equal(loadedSecond.cards.char[0].title, '江砚秋');
    assert.deepEqual(loadedSecond.dictionary.realms, ['北城']);
  });

  it('transparently reads legacy plaintext v1.2.0 KV workspace and upgrades to encrypted format on next PUT', async () => {
    const mockKv = createMockKvStore();
    const env = {
      WORKSHOP_PASSWORD: 'Strong!TestPassword1',
      SESSION_SECRET: 'session-secret-upgrade-test',
      WORKSHOP_KV: mockKv
    };

    const legacyPlainDoc = {
      version: 1,
      revision: 4,
      updatedAt: '2026-12-03T07:00:00.000Z',
      activeProjectId: DEFAULT_PROJECT_ID,
      projects: [{ id: DEFAULT_PROJECT_ID, title: '《旧版明文》', source: 'primary' }],
      projectData: {
        [DEFAULT_PROJECT_ID]: {
          cards: { ...createEmptySnapshot().cards, char: [{ id: 'ch_old', title: '林听泉明文测试' }] },
          dictionary: { realms: ['海市'], volumes: [], worldTracks: [], tabooWords: [] }
        }
      },
      appearance: { global: null, overrides: {} }
    };
    await mockKv.put(WORKSPACE_STORAGE_KEY, JSON.stringify(legacyPlainDoc));

    const loginRes = await handleApiRequest(
      new Request('https://novel.example.com/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'Strong!TestPassword1' })
      }),
      env
    );
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    const getLegacy = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', { headers: { Cookie: cookie } }),
      env
    );
    assert.equal(getLegacy.status, 200);
    const getLegacyJson = await getLegacy.json();
    assert.equal(getLegacyJson.exists, true);
    assert.equal(getLegacyJson.encrypted, false);
    assert.equal(getLegacyJson.workspace.revision, 4);
    assert.equal(getLegacyJson.workspace.projectData[DEFAULT_PROJECT_ID].cards.char[0].title, '林听泉明文测试');

    const putUpgrade = await handleApiRequest(
      new Request('https://novel.example.com/api/workspace', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ expectedRevision: 4, workspace: legacyPlainDoc })
      }),
      env
    );
    assert.equal(putUpgrade.status, 200);
    const putUpgradeJson = await putUpgrade.json();
    assert.equal(putUpgradeJson.revision, 5);

    const storedAfterRaw = mockKv.rawMap.get(WORKSPACE_STORAGE_KEY);
    const storedAfterObj = JSON.parse(storedAfterRaw);
    assert.equal(storedAfterObj.__enc, 'aes-256-gcm-v1');
    assert.equal(storedAfterRaw.includes('林听泉明文测试'), false);
  });

  it('strips __proto__, constructor, and prototype keys when sanitizing workspace cards', () => {
    const evilCard = JSON.parse(
      '{"id":"c1","title":"林沉","__proto__":{"polluted":true},"constructor":{"x":1},"prototype":{"y":2}}'
    );
    const sanitized = sanitizeWorkspacePayload({
      activeProjectId: DEFAULT_PROJECT_ID,
      projects: [{ id: DEFAULT_PROJECT_ID, title: '《测试书》', source: 'primary' }],
      projectData: {
        [DEFAULT_PROJECT_ID]: {
          cards: { char: [evilCard] },
          dictionary: { realms: [], volumes: [], worldTracks: [], tabooWords: [] }
        }
      }
    });
    const cleanCard = sanitized.projectData[DEFAULT_PROJECT_ID].cards.char[0];
    assert.equal(cleanCard.title, '林沉');
    assert.equal(Object.hasOwn(cleanCard, '__proto__'), false);
    assert.equal(Object.hasOwn(cleanCard, 'constructor'), false);
    assert.equal(Object.hasOwn(cleanCard, 'prototype'), false);
    assert.equal(Object.getPrototypeOf(cleanCard), Object.prototype);
    assert.equal(({}).polluted, undefined);
  });
});
