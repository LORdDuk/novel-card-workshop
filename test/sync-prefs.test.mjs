import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_SYNC_PREFS_KEY,
  AUTO_SYNC_PRESETS,
  DEFAULT_AUTO_SYNC_PREFS,
  IMMEDIATE_SYNC_SECONDS,
  MAX_AUTO_SYNC_SECONDS,
  MIN_AUTO_SYNC_SECONDS,
  formatSyncInterval,
  formatSyncIntervalShort,
  getDefaultAutoSyncPrefs,
  loadAutoSyncPrefs,
  normalizeAutoSyncPrefs,
  parseCustomSyncInterval,
  saveAutoSyncPrefs,
  splitIntervalToUnit
} from '../public/js/core/sync-prefs.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    }
  };
}

describe('auto-sync preferences & interval validation', () => {
  it('exposes the 7 presets (including immediate) and storage-aware defaults', () => {
    assert.deepEqual(
      AUTO_SYNC_PRESETS.map((p) => [p.label, p.seconds]),
      [
        ['修改后立即保存', 0],
        ['30s', 30],
        ['1min', 60],
        ['5min', 300],
        ['15min', 900],
        ['30min', 1800],
        ['1h', 3600]
      ]
    );
    assert.deepEqual(DEFAULT_AUTO_SYNC_PREFS, { enabled: true, intervalSeconds: 1800 });
    assert.deepEqual(getDefaultAutoSyncPrefs('local-file'), { enabled: true, intervalSeconds: 0 });
    assert.deepEqual(getDefaultAutoSyncPrefs('cloudflare-d1'), { enabled: true, intervalSeconds: 1800 });
    assert.deepEqual(getDefaultAutoSyncPrefs('cloudflare-kv'), { enabled: true, intervalSeconds: 1800 });
  });

  it('validates custom numeric intervals across s/m/h and rejects out-of-range input', () => {
    assert.deepEqual(parseCustomSyncInterval('45', 's'), { ok: true, seconds: 45 });
    assert.deepEqual(parseCustomSyncInterval('2.5', 'm'), { ok: true, seconds: 150 });
    assert.deepEqual(parseCustomSyncInterval('2', 'h'), { ok: true, seconds: 7200 });
    assert.deepEqual(parseCustomSyncInterval('24', 'h'), { ok: true, seconds: MAX_AUTO_SYNC_SECONDS });
    assert.deepEqual(parseCustomSyncInterval('5', 's'), { ok: true, seconds: MIN_AUTO_SYNC_SECONDS });

    assert.equal(parseCustomSyncInterval('', 's').ok, false);
    assert.equal(parseCustomSyncInterval('0', 'm').ok, false);
    assert.equal(parseCustomSyncInterval('-10', 's').ok, false);
    assert.equal(parseCustomSyncInterval('4', 's').ok, false);
    assert.equal(parseCustomSyncInterval('25', 'h').ok, false);
    assert.equal(parseCustomSyncInterval('10', 'day').ok, false);
  });

  it('splits seconds into natural units and formats human labels', () => {
    assert.deepEqual(splitIntervalToUnit(0), { value: 30, unit: 'm' });
    assert.deepEqual(splitIntervalToUnit(30), { value: 30, unit: 's' });
    assert.deepEqual(splitIntervalToUnit(1800), { value: 30, unit: 'm' });
    assert.deepEqual(splitIntervalToUnit(300), { value: 5, unit: 'm' });
    assert.deepEqual(splitIntervalToUnit(3600), { value: 1, unit: 'h' });
    assert.deepEqual(splitIntervalToUnit(90), { value: 90, unit: 's' });

    assert.equal(formatSyncInterval(0), '修改后立即');
    assert.equal(formatSyncInterval(30), '30 秒');
    assert.equal(formatSyncInterval(1800), '30 分钟');
    assert.equal(formatSyncInterval(300), '5 分钟');
    assert.equal(formatSyncInterval(3600), '1 小时');
    assert.equal(formatSyncInterval(90), '1 分钟 30 秒');

    assert.equal(formatSyncIntervalShort(0), '实时');
    assert.equal(formatSyncIntervalShort(30), '30s');
    assert.equal(formatSyncIntervalShort(1800), '30min');
    assert.equal(formatSyncIntervalShort(300), '5min');
    assert.equal(formatSyncIntervalShort(3600), '1h');
    assert.equal(formatSyncIntervalShort(90), '1m30s');
  });

  it('persists preferences to storage and normalizes corrupted entries cleanly', () => {
    const storage = createMemoryStorage();
    assert.deepEqual(loadAutoSyncPrefs(storage), DEFAULT_AUTO_SYNC_PREFS);
    assert.deepEqual(loadAutoSyncPrefs(storage, 'local-file'), {
      enabled: true,
      intervalSeconds: IMMEDIATE_SYNC_SECONDS
    });

    saveAutoSyncPrefs({ enabled: false, intervalSeconds: 0 }, storage);
    assert.equal(storage.getItem(AUTO_SYNC_PREFS_KEY), '{"enabled":false,"intervalSeconds":0}');
    assert.deepEqual(loadAutoSyncPrefs(storage, 'cloudflare-d1'), { enabled: false, intervalSeconds: 0 });

    const badStorage = createMemoryStorage({ [AUTO_SYNC_PREFS_KEY]: '{broken-json' });
    assert.deepEqual(loadAutoSyncPrefs(badStorage), DEFAULT_AUTO_SYNC_PREFS);
    assert.deepEqual(loadAutoSyncPrefs(badStorage, 'local-file'), { enabled: true, intervalSeconds: 0 });

    assert.deepEqual(normalizeAutoSyncPrefs({ enabled: true, intervalSeconds: 1 }), {
      enabled: true,
      intervalSeconds: MIN_AUTO_SYNC_SECONDS
    });
    assert.deepEqual(normalizeAutoSyncPrefs({ enabled: false, intervalSeconds: 999999 }), {
      enabled: false,
      intervalSeconds: MAX_AUTO_SYNC_SECONDS
    });
  });
});
