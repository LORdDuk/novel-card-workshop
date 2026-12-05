import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createEmptySnapshot } from '../public/js/core/schema.js';
import { createProject, deleteProject, initProjectRegistry } from '../public/js/core/projects.js';
import {
  BACKGROUND_PRESETS,
  DEFAULT_APPEARANCE,
  FONT_PRESETS,
  FONT_SIZE_PRESETS,
  LEGACY_THEME_KEY,
  THEME_PRESETS,
  applyAppearanceToDocument,
  clearProjectAppearance,
  ensureBaseFontsStylesheet,
  ensureFontStylesheet,
  loadGlobalAppearance,
  normalizeAppearance,
  projectAppearanceKey,
  resolveEffectiveAppearance,
  saveGlobalAppearance,
  saveProjectAppearance
} from '../public/js/core/appearance.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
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

function createMockDocument() {
  const headChildren = [];
  const metaTheme = {
    attrs: { name: 'theme-color', content: '#FAF9F6' },
    setAttribute(k, v) {
      this.attrs[k] = v;
    },
    getAttribute(k) {
      return this.attrs[k];
    }
  };
  return {
    headChildren,
    metaTheme,
    documentElement: { dataset: {} },
    head: {
      querySelector(sel) {
        const match = /link\[data-workshop-font="([^"]+)"\]/.exec(sel);
        if (!match) return null;
        return headChildren.find((el) => el.attrs['data-workshop-font'] === match[1]) || null;
      },
      appendChild(el) {
        headChildren.push(el);
      }
    },
    querySelector(sel) {
      return sel === 'meta[name="theme-color"]' ? metaTheme : null;
    },
    createElement(tag) {
      return {
        tag,
        rel: '',
        href: '',
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = String(v);
        }
      };
    }
  };
}

describe('appearance registry & per-book isolation', () => {
  it('validates complete preset metadata across all themes, textures, fonts, and sizes', () => {
    assert.equal(THEME_PRESETS.length, 9);
    assert.equal(THEME_PRESETS.filter((t) => t.group === 'light').length, 5);
    assert.equal(THEME_PRESETS.filter((t) => t.group === 'dark').length, 4);
    for (const t of THEME_PRESETS) {
      assert.match(t.themeColor, /^#[0-9A-Fa-f]{6}$/);
      assert.match(t.bg, /^#[0-9A-Fa-f]{6}$/);
      assert.match(t.surface, /^#[0-9A-Fa-f]{6}$/);
      assert.match(t.accent, /^#[0-9A-Fa-f]{6}$/);
    }
    assert.equal(BACKGROUND_PRESETS.length, 5);
    assert.equal(FONT_PRESETS.length, 6);
    assert.equal(FONT_SIZE_PRESETS.length, 3);
  });

  it('migrates legacy ha_workshop_theme_v2 and normalizes invalid values safely', () => {
    const darkStorage = createMemoryStorage({ [LEGACY_THEME_KEY]: 'dark' });
    assert.equal(loadGlobalAppearance(darkStorage).theme, 'charcoal');

    const lightStorage = createMemoryStorage({ [LEGACY_THEME_KEY]: 'light' });
    assert.equal(loadGlobalAppearance(lightStorage).theme, 'xuan');

    assert.deepEqual(
      normalizeAppearance({ theme: 'unknown', bgPattern: 'bad', font: 123, fontSize: null }),
      DEFAULT_APPEARANCE
    );
  });

  it('resolves global defaults alongside per-book overrides and cleans up on deletion', () => {
    const storage = createMemoryStorage();
    initProjectRegistry(createEmptySnapshot(), storage);
    const second = createProject({ title: '《极夜测试》' }, storage);

    saveGlobalAppearance({ theme: 'sepia', bgPattern: 'grid', font: 'wenkai', fontSize: 'large' }, storage);
    const resDefault = resolveEffectiveAppearance(second.id, storage);
    assert.equal(resDefault.isProjectCustom, false);
    assert.equal(resDefault.effective.theme, 'sepia');

    saveProjectAppearance(second.id, { theme: 'nord-dark', bgPattern: 'dot', font: 'modern', fontSize: 'compact' }, storage);
    const resCustom = resolveEffectiveAppearance(second.id, storage);
    assert.equal(resCustom.isProjectCustom, true);
    assert.equal(resCustom.effective.theme, 'nord-dark');
    assert.equal(resCustom.global.theme, 'sepia');

    // Clear override -> reverts to global
    clearProjectAppearance(second.id, storage);
    const resCleared = resolveEffectiveAppearance(second.id, storage);
    assert.equal(resCleared.isProjectCustom, false);
    assert.equal(resCleared.effective.theme, 'sepia');

    // Re-save override and verify deleteProject removes its key cleanly
    saveProjectAppearance(second.id, { theme: 'rose-moon', bgPattern: 'lined', font: 'fangsong', fontSize: 'standard' }, storage);
    assert.ok(storage.getItem(projectAppearanceKey(second.id)));
    deleteProject(second.id, storage);
    assert.equal(storage.getItem(projectAppearanceKey(second.id)), null);
  });

  it('applies document dataset attributes, theme-color, and deduplicates Webfont stylesheets', () => {
    const doc = createMockDocument();

    applyAppearanceToDocument({ theme: 'everforest-dark', bgPattern: 'paper', font: 'wenkai', fontSize: 'large' }, doc);
    assert.equal(doc.documentElement.dataset.theme, 'everforest-dark');
    assert.equal(doc.documentElement.dataset.bgPattern, 'paper');
    assert.equal(doc.documentElement.dataset.font, 'wenkai');
    assert.equal(doc.documentElement.dataset.fontSize, 'large');
    assert.equal(doc.metaTheme.getAttribute('content'), '#1D2327');
    assert.equal(doc.headChildren.length, 1);
    assert.equal(doc.headChildren[0].attrs['data-workshop-font'], 'wenkai');

    // Repeated call should NOT inject duplicate stylesheet link
    assert.equal(ensureFontStylesheet('wenkai', doc), false);
    assert.equal(doc.headChildren.length, 1);

    // Built-in font should NOT inject any network link
    assert.equal(ensureFontStylesheet('editorial', doc), false);
    assert.equal(doc.headChildren.length, 1);

    // Lazy-loaded second font injects once
    assert.equal(ensureFontStylesheet('fangsong', doc), true);
    assert.equal(doc.headChildren.length, 2);

    // Base Google Fonts defer loader deduplicates separately
    doc.head.querySelector = (sel) => {
      const fontMatch = /link\[data-workshop-font="([^"]+)"\]/.exec(sel);
      if (fontMatch) {
        return doc.headChildren.find((el) => el.attrs['data-workshop-font'] === fontMatch[1]) || null;
      }
      if (sel === 'link[data-workshop-base-fonts="true"]') {
        return doc.headChildren.find((el) => el.attrs['data-workshop-base-fonts'] === 'true') || null;
      }
      return null;
    };
    assert.equal(ensureBaseFontsStylesheet(doc), true);
    assert.equal(doc.headChildren.length, 3);
    assert.equal(ensureBaseFontsStylesheet(doc), false);
    assert.equal(doc.headChildren.length, 3);
  });
});
