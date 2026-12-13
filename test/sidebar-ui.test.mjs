import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function readText(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), 'utf8');
}

describe('sidebar brand lockup, project hub & collapsible sections', () => {
  it('index.html renders brand logo + fixed title at top-left without dropdown switcher popover', () => {
    const html = readText('public/index.html');
    assert.match(html, /id="btn-brand-home"[^>]*data-view="overview"/);
    assert.match(html, /id="btn-brand-home"[\s\S]*src="\.\/favicon\.svg"/);
    assert.match(html, /id="brand-title">卡片工坊</);
    assert.match(html, /id="brand-subtitle">《未命名新作》</);
    assert.match(html, /class="mobile-brand"[\s\S]*src="\.\/favicon\.svg"[\s\S]*id="mobile-title"/);
    assert.doesNotMatch(html, /id="btn-project-switcher"/);
    assert.doesNotMatch(html, /id="project-switcher-popover"/);
    assert.doesNotMatch(html, /class="switcher-caret"/);
  });

  it('index.html defaults 卡片 and 视图 groups to collapsed with inert panels', () => {
    const html = readText('public/index.html');
    assert.match(
      html,
      /id="toggle-sidebar-decks"[^>]*data-sidebar-section="decks"[^>]*aria-expanded="false"[^>]*aria-controls="sidebar-decks-panel"/
    );
    assert.match(html, /id="sidebar-decks-panel"[^>]*\binert\b/);
    assert.match(
      html,
      /id="toggle-sidebar-views"[^>]*data-sidebar-section="views"[^>]*aria-expanded="false"[^>]*aria-controls="sidebar-views-panel"/
    );
    assert.match(html, /id="sidebar-views-panel"[^>]*\binert\b/);
    assert.match(html, /id="nav-projects"[\s\S]*id="projects-count-badge"/);
  });

  it('app.js defaults sidebarSections to collapsed and removes legacy popover logic', () => {
    const appJs = readText('public/js/app.js');
    assert.match(appJs, /sidebarSections:\s*\{\s*decks:\s*false,\s*plot:\s*false,\s*views:\s*false\s*\}/);
    assert.match(appJs, /syncSidebarSectionsUI\(/);
    assert.match(appJs, /panelEl\.inert\s*=\s*!isOpen/);
    assert.doesNotMatch(appJs, /renderProjectSwitcherPopover/);
    assert.doesNotMatch(appJs, /setProjectSwitcherOpen/);
    assert.doesNotMatch(appJs, /positionProjectPopover/);
    assert.doesNotMatch(appJs, /switcherOpen/);
  });

  it('workshop.css removes obsolete popover styles and defines prominent collapsible toggle rules', () => {
    const css = readText('public/styles/workshop.css');
    assert.doesNotMatch(css, /\.project-popover/);
    assert.doesNotMatch(css, /\.switcher-caret/);
    assert.match(css, /\.sidebar\s+\.brand-seal\.is-logo/);
    assert.match(css, /\.sidebar-section-toggle/);
    assert.match(css, /\.sidebar-section-copy/);
    assert.match(css, /\.sidebar-section-heading/);
    assert.match(css, /\.sidebar-section-title[\s\S]*?white-space:\s*nowrap/);
    assert.match(css, /\.sidebar-section-toggle\.has-active\s+\.section-active-dot/);
    assert.match(css, /\.sidebar-collapse\.is-open/);
    assert.match(css, /\.project-card-switch-area/);
  });

  it('activates clicked sidebar section page directly, keeps unique white highlight & uses soft hover wash', () => {
    const css = readText('public/styles/workshop.css');
    const appJs = readText('public/js/app.js');
    assert.match(appJs, /setExclusiveSidebarSection\(/);
    assert.match(appJs, /syncSectionForView\(/);
    assert.match(appJs, /lastStructureView:\s*'beats'/);
    assert.match(appJs, /appState\.selectedCard\?\.editing/);
    assert.match(css, /\.sidebar-section-toggle\.has-active\s*\{[^}]*background:\s*var\(--surface\)/);
    assert.match(css, /\.sidebar-section-toggle:hover\s*\{[^}]*var\(--ink\)\s*5\.5%/);
    assert.match(css, /\.nav-item:hover\s*\{[^}]*var\(--ink\)\s*5\.5%/);
    assert.doesNotMatch(css, /has-open-section|:has\(/);
    assert.doesNotMatch(appJs, /has-open-section/);
  });

  it('projects-hub.js provides click-to-switch project cards and active project header pill', () => {
    const hubJs = readText('public/js/views/projects-hub.js');
    assert.match(hubJs, /data-switch-project="/);
    assert.match(hubJs, /class="project-card-switch-area"/);
    assert.match(hubJs, /当前：\$\{escapeHtml\(activeProjectTitle\)\}/);
  });

  it('removes empty overview banner and wraps book title inputs cleanly with 《》', () => {
    const overviewJs = readText('public/js/views/overview.js');
    assert.doesNotMatch(overviewJs, /overview-empty-banner/);
    assert.doesNotMatch(overviewJs, /纯净空库已就绪/);

    const css = readText('public/styles/workshop.css');
    assert.doesNotMatch(css, /\.overview-empty-banner/);
    assert.match(css, /\.book-title-input-wrap/);

    const syncModalJs = readText('public/js/components/sync-modal.js');
    assert.match(syncModalJs, /class="book-title-input-wrap"/);
    assert.match(syncModalJs, /stripBookTitleMarks\(/);

    const appearanceModalJs = readText('public/js/components/appearance-modal.js');
    assert.doesNotMatch(appearanceModalJs, /《\$\{escapeHtml\(projectTitle\)\}》/);
  });

  it('pins sidebar footer and restricts scrolling to middle .sidebar-scroll region', () => {
    const html = readText('public/index.html');
    assert.match(
      html,
      /id="nav-projects"[\s\S]*?<div class="sidebar-scroll" id="sidebar-scroll">[\s\S]*?id="toggle-sidebar-decks"[\s\S]*?id="toggle-sidebar-plot"[\s\S]*?id="toggle-sidebar-views"[\s\S]*?<\/div>\s*<div class="sidebar-foot">/
    );

    const css = readText('public/styles/workshop.css');
    assert.match(css, /\.sidebar\s*\{[^}]*overflow:\s*hidden;/s);
    assert.match(css, /\.sidebar-scroll\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/s);
    assert.match(css, /\.sidebar-foot\s*\{[^}]*flex:\s*0\s+0\s+auto;/s);
  });

  it('wires global Ctrl+K search, multi-tab storage notice, undo stack & cover/portrait media UI', () => {
    const html = readText('public/index.html');
    assert.match(html, /id="btn-global-search"/);
    assert.match(html, /id="multi-tab-banner"/);

    const appJs = readText('public/js/app.js');
    assert.match(appJs, /window\.addEventListener\('storage'/);
    assert.match(appJs, /performUndo\(/);
    assert.match(appJs, /deleteCardWithCascade\(/);
    assert.match(appJs, /openGlobalSearchModal\(/);

    const hubJs = readText('public/js/views/projects-hub.js');
    assert.match(hubJs, /class="project-cover-thumb"/);

    const detailJs = readText('public/js/views/card-detail.js');
    assert.match(detailJs, /findReverseReferences\(/);
    assert.match(detailJs, /detail-gallery-grid/);
    assert.match(detailJs, /data-lightbox-url/);
  });

  it('meets WCAG AA contrast across all 9 themes and ships v2.0.1 polish details', () => {
    const css = readText('public/styles/workshop.css');
    const html = readText('public/index.html');
    const appJs = readText('public/js/app.js');
    const galleryJs = readText('public/js/views/gallery.js');
    const hubJs = readText('public/js/views/projects-hub.js');

    const lum = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const cr = (h1, h2) => {
      const l1 = lum(h1);
      const l2 = lum(h2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const parseVars = (block) => {
      const map = {};
      for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g)) {
        map[m[1]] = m[2];
      }
      return map;
    };

    const rootBlock = css.match(/:root,\s*\[data-theme='xuan'\]\s*\{([\s\S]*?)\}/)?.[1] || '';
    const baseVars = parseVars(rootBlock);
    const themes = [
      'xuan',
      'sepia',
      'matcha',
      'nord-light',
      'rose-dawn',
      'charcoal',
      'everforest-dark',
      'nord-dark',
      'rose-moon'
    ];
    for (const id of themes) {
      const selector = id === 'charcoal' ? "\\[data-theme='charcoal'\\],\\s*\\[data-theme='dark'\\]" : `\\[data-theme='${id}'\\]`;
      const block = css.match(new RegExp(`${selector}\\s*\\{([\\s\\S]*?)\\}`))?.[1] || '';
      const merged = { ...baseVars, ...parseVars(block) };
      assert.ok(cr(merged['--ink-muted'], merged['--surface']) >= 4.5, `${id} --ink-muted contrast < 4.5`);
      assert.ok(cr(merged['--ink-subtle'], merged['--surface']) >= 4.5, `${id} --ink-subtle vs --surface < 4.5`);
      assert.ok(cr(merged['--ink-subtle'], merged['--sidebar-bg']) >= 4.5, `${id} --ink-subtle vs --sidebar-bg < 4.5`);
      assert.ok(cr(merged['--danger'], merged['--surface']) >= 4.5, `${id} --danger vs --surface < 4.5`);
      assert.ok(cr(merged['--danger-contrast'], merged['--danger']) >= 4.5, `${id} --danger-contrast vs --danger < 4.5`);
      assert.ok(cr(merged['--tone-locked-ink'], merged['--surface']) >= 4.5, `${id} --tone-locked-ink vs --surface < 4.5`);
      assert.ok(cr(merged['--tone-locked-ink'], merged['--sidebar-bg']) >= 4.5, `${id} --tone-locked-ink vs --sidebar-bg < 4.5`);
      assert.ok(cr(merged['--tone-draft-ink'], merged['--surface']) >= 4.5, `${id} --tone-draft-ink vs --surface < 4.5`);
      assert.ok(cr(merged['--tone-idea-ink'], merged['--surface']) >= 4.5, `${id} --tone-idea-ink vs --surface < 4.5`);
      assert.ok(cr(merged['--tone-pending-ink'], merged['--surface']) >= 4.5, `${id} --tone-pending-ink vs --surface < 4.5`);
      assert.ok(cr(merged['--ink-subtle'], merged['--bg']) >= 4.5, `${id} --ink-subtle vs --bg < 4.5`);
      assert.ok(cr(merged['--bg'], merged['--surface']) >= 1.15, `${id} card --bg vs --surface separation < 1.15`);
    }

    assert.match(css, /\.btn:active:not\(:disabled\)/);
    assert.match(css, /@media\s*\(max-width:\s*900px\)[\s\S]*\.sidebar-sublist\s+\.nav-item[\s\S]*min-height:\s*44px;/);
    assert.match(css, /\.mode-caption::before/);
    assert.doesNotMatch(html, /fonts\.googleapis\.com/);
    assert.match(appJs, /ha_workshop_sidebar_sections_v1/);
    assert.match(appJs, /ensureBaseFontsStylesheet\(/);
    assert.match(galleryJs, /<h2 class="gallery-card-title" title="/);
    assert.match(hubJs, /<strong class="project-card-title" title="/);
  });

  it('consolidates footer settings into one modal entry and adds 4-tab settings + auto-sync UI', () => {
    const html = readText('public/index.html');
    assert.match(html, /id="btn-settings"[\s\S]*id="settings-summary-label"[\s\S]*<\/button>\s*<button[^>]*id="btn-sync"/);
    assert.doesNotMatch(html, /id="btn-appearance"/);
    assert.doesNotMatch(html, /id="btn-account"/);
    assert.match(html, /id="modal-subbar"/);

    const settingsJs = readText('public/js/components/settings-modal.js');
    assert.match(settingsJs, /id:\s*'dictionary'/);
    assert.match(settingsJs, /id:\s*'appearance'/);
    assert.match(settingsJs, /id:\s*'account'/);
    assert.match(settingsJs, /id:\s*'autosync'/);
    assert.match(settingsJs, /autosync-enabled-toggle/);
    assert.match(settingsJs, /autosync-custom-form/);
  });

  it('uses schema maturity helpers and semantic color pills in overview and dom utils', () => {
    const overviewJs = readText('public/js/views/overview.js');
    assert.doesNotMatch(overviewJs, /'🔒 已锁定'/);
    assert.match(overviewJs, /classifyMaturityStats\(/);
    assert.match(overviewJs, /isCardLocked\(/);
    assert.match(overviewJs, /checkTabooWords\(collectCardSearchableText\(card\)/);

    const domJs = readText('public/js/utils/dom.js');
    assert.match(domJs, /getMaturityMeta\(/);
    assert.match(domJs, /getClueStatusTone\(/);
    assert.match(domJs, /is-\$\{(?:meta\.tone|tone)\}/);

    const css = readText('public/styles/workshop.css');
    assert.match(css, /\.maturity-inline\.is-locked\b/);
    assert.match(css, /\.maturity-inline\.is-draft\b/);
    assert.match(css, /\.maturity-inline\.is-idea\b/);
    assert.match(css, /\.maturity-inline\.is-pending\b/);
    assert.match(css, /\.maturity-inline\.is-archived\b/);
  });

  it('centers select controls and differentiates cards from canvas with shadows and deck accents', () => {
    const css = readText('public/styles/workshop.css');
    assert.match(css, /\.filter-select\s*\{[^}]*padding:\s*8px 12px;[^}]*line-height:\s*22px;/s);
    assert.match(css, /\.select-control\s*\{[^}]*padding:\s*8px 12px;[^}]*line-height:\s*22px;/s);
    assert.doesNotMatch(css, /--select-chevron/);
    assert.match(css, /\.gallery-card\s*\{[^}]*box-shadow:\s*var\(--card-shadow\)/s);
    assert.match(css, /\.overview-deck-tile\s*\{[^}]*box-shadow:\s*var\(--card-shadow\)/s);
    assert.match(css, /\.gallery-card\[data-deck\]::before/);

    const overviewJs = readText('public/js/views/overview.js');
    const galleryJs = readText('public/js/views/gallery.js');
    assert.match(overviewJs, /class="overview-deck-tile(?:\s+is-empty)?"\s+data-deck=/);
    assert.match(galleryJs, /data-deck="\$\{escapeHtml\(typeDef\.key\)\}"/);
  });

  it('adds version & update tab in unified settings and update badge in sidebar', () => {
    const html = readText('public/index.html');
    assert.match(html, /id="settings-update-dot"/);

    const settingsJs = readText('public/js/components/settings-modal.js');
    assert.match(settingsJs, /id:\s*'update'/);
    assert.match(settingsJs, /mountUpdatePanel/);

    const updateModalJs = readText('public/js/components/update-modal.js');
    assert.match(updateModalJs, /btn-update-check/);
    assert.match(updateModalJs, /btn-update-local-apply/);
    assert.match(updateModalJs, /btn-update-cf-apply/);
    assert.match(updateModalJs, /update-autoapply-toggle/);
  });

  it('prevents settings modal tab flicker and renders dictionary title without guillemet marks', () => {
    const css = readText('public/styles/workshop.css');
    assert.match(css, /\.modal-panel\.is-settings-modal\s*\{[^}]*height:\s*min\(680px,\s*86svh\);/s);
    assert.match(css, /\.modal-panel\.is-settings-modal\s+\.panel-body\s*\{[^}]*scrollbar-gutter:\s*stable;/s);

    const settingsJs = readText('public/js/components/settings-modal.js');
    assert.match(settingsJs, /setupModalShell\('设置',\s*\{\s*isSettings:\s*true\s*\}\)/);

    const syncModalJs = readText('public/js/components/sync-modal.js');
    assert.match(syncModalJs, /panel\?\.classList\.remove\('is-settings-modal'\)/);
    const dictSection = syncModalJs.match(/export function mountDictionaryPanel[\s\S]*?export function openDictionaryModal/)?.[0] || '';
    assert.match(dictSection, /id="dict-project-title"[\s\S]*?class="input-control"/);
    assert.match(dictSection, /stripBookTitleMarks\(/);
    assert.doesNotMatch(dictSection, /book-title-mark/);

    const accountModalJs = readText('public/js/components/account-modal.js');
    assert.match(accountModalJs, /let cachedNotionStatus = null;/);
    assert.doesNotMatch(accountModalJs, /正在读取当前集成配置…/);

    const updateModalJs = readText('public/js/components/update-modal.js');
    assert.match(updateModalJs, /export function primeUpdateStatusCache\(/);
    assert.match(updateModalJs, /let cachedUpdateStatus = null;/);
    assert.match(updateModalJs, /class="btn btn-sm btn-primary" id="btn-update-done"/);
  });

  it('ships async image decoding, media usage stats, pre-update draft guard, docker healthcheck, and CI workflow', () => {
    for (const viewPath of [
      'public/js/views/gallery.js',
      'public/js/views/projects-hub.js',
      'public/js/views/card-detail.js'
    ]) {
      const code = readText(viewPath);
      assert.match(code, /decoding="async"/, `missing decoding="async" in ${viewPath}`);
    }

    const updateModalJs = readText('public/js/components/update-modal.js');
    assert.match(updateModalJs, /onBeforeLocalUpdate/);
    assert.match(updateModalJs, /guard && guard\.ok === false/);

    const appJs = readText('public/js/app.js');
    assert.match(appJs, /onBeforeLocalUpdate:/);
    assert.match(appJs, /flushCloudWorkspaceSave\(/);

    const settingsJs = readText('public/js/components/settings-modal.js');
    assert.match(settingsJs, /id="autosync-media-stats"/);
    assert.match(settingsJs, /invalidateMediaStatsCache/);

    const composeYml = readText('docker-compose.yml');
    assert.match(composeYml, /healthcheck:/);
    assert.match(composeYml, /\/api\/health/);

    const ciYml = readText('.github/workflows/test.yml');
    assert.match(ciYml, /npm test/);

    const dependabotYml = readText('.github/dependabot.yml');
    assert.match(dependabotYml, /github-actions/);
  });

  it('ships v2.5.0 UI craft polish: sidebar icons, recent slips, compact roster, secret seal, beat spine & mobile filter drawer', () => {
    const html = readText('public/index.html');
    assert.match(html, /id="btn-settings"[\s\S]*class="foot-action-icon"/);
    assert.match(html, /id="btn-sync"[\s\S]*class="foot-action-icon"/);
    assert.match(html, /id="btn-logout"[\s\S]*class="foot-action-icon"/);

    const appJs = readText('public/js/app.js');
    assert.match(appJs, /ha_workshop_gallery_density_v1/);
    assert.match(appJs, /ha_workshop_recent_cards_v1/);
    assert.match(appJs, /setGalleryDensity:/);
    assert.match(appJs, /toggleMobileFilterDrawer:/);
    assert.match(appJs, /setBeatTraceClue:/);

    const domJs = readText('public/js/utils/dom.js');
    assert.match(domJs, /formatRelativeTime\(/);
    assert.match(domJs, /class="empty-seal/);
    assert.match(domJs, /filter:\s*`<svg/);

    const overviewJs = readText('public/js/views/overview.js');
    assert.match(overviewJs, /今日案头 · 最近编辑便签/);
    assert.match(overviewJs, /class="recent-slip-card"/);

    const galleryJs = readText('public/js/views/gallery.js');
    assert.match(galleryJs, /class="card-roster"/);
    assert.match(galleryJs, /class="roster-row"/);
    assert.match(galleryJs, /id="gallery-mobile-filter-toggle"/);
    assert.match(galleryJs, /data-gallery-density="compact"/);

    const detailJs = readText('public/js/views/card-detail.js');
    assert.match(detailJs, /id="btn-detail-toggle-private"/);
    assert.match(detailJs, /class="private-seal-badge"/);
    assert.match(detailJs, /class="contrast-sealed-mask"/);
    assert.match(detailJs, /detail-wrap\$\{editing \? '' : ' is-reading'\}/);

    const beatJs = readText('public/js/views/beat-board.js');
    assert.match(beatJs, /class="beat-list is-spine-timeline"/);
    assert.match(beatJs, /class="beat-spine-node is-\$\{spineState\.key\}"/);
    assert.match(beatJs, /clue-tag is-plant/);
    assert.match(beatJs, /clue-tag is-payoff/);
    assert.match(beatJs, /data-clue-trace=/);
    assert.match(beatJs, /class="beat-trace-banner"/);

    const css = readText('public/styles/workshop.css');
    assert.match(css, /--paper-lamp-glow:/);
    assert.match(css, /:root,\s*\[data-theme='xuan'\][\s\S]*inset 0 1px 0 rgba\(255,\s*255,\s*255,\s*0\.68\)/);
    assert.match(css, /:is\(\[data-theme='charcoal'\][\s\S]*\.gsearch-box[\s\S]*backdrop-filter:\s*blur\(12px\)/);
    assert.match(css, /\.empty-seal\s*\{/);
    assert.match(css, /\.recent-slips-grid\s*\{/);
    assert.match(css, /\.card-roster\s*\{/);
    assert.match(css, /\.toolbar-secondary\.is-open\s*\{/);
    assert.match(css, /\.beat-spine-rail\s*\{/);
  });

  it('ships v2.6.0 Agent integration UI tab, endpoints card, token controls & sw precache', () => {
    const accountJs = readText('public/js/components/account-modal.js');
    assert.match(accountJs, /data-acct-tab="agent"/);
    assert.match(accountJs, /mountAgentPanel\(/);
    assert.match(accountJs, /if \(state\.tab !== 'notion'\) return;/);

    const agentPanelJs = readText('public/js/components/agent-panel.js');
    assert.match(agentPanelJs, /id="agent-create-form"/);
    assert.match(agentPanelJs, /id="agent-new-project"/);
    assert.match(agentPanelJs, /id="agent-new-scope"/);
    assert.match(agentPanelJs, /id="agent-new-private"/);
    assert.match(agentPanelJs, /data-agent-change-scope=/);
    assert.match(agentPanelJs, /data-agent-toggle-private=/);
    assert.match(agentPanelJs, /data-agent-toggle-enabled=/);

    const swJs = readText('public/sw.js');
    assert.match(swJs, /'\.\/js\/components\/agent-panel\.js'/);

    const css = readText('public/styles/workshop.css');
    assert.match(css, /\.agent-endpoint-card/);
    assert.match(css, /\.agent-secret-reveal/);
    assert.match(css, /\.agent-token-card/);
  });

  it('ships v2.7.1 standalone Plot & Chapter Studio sidebar module with Part/Volume/Chapter hierarchy & sw precache', () => {
    const html = readText('public/index.html');
    assert.match(html, /id="sidebar-views-summary">4 项</);
    assert.doesNotMatch(html, /data-view="plot"/);
    assert.match(
      html,
      /id="toggle-sidebar-plot"[^>]*data-sidebar-section="plot"[^>]*aria-expanded="false"[^>]*aria-controls="sidebar-plot-panel"/
    );
    assert.match(html, /id="sidebar-plot-panel"[^>]*\binert\b/);
    assert.match(html, /id="sidebar-plot-tree"/);

    const appJs = readText('public/js/app.js');
    assert.match(appJs, /renderSidebarPlotTree\(/);
    assert.match(appJs, /openPlotScope:/);

    const plotJs = readText('public/js/views/plot-studio.js');
    assert.match(plotJs, /renderPlotStudioView/);
    assert.match(plotJs, /renderOverviewStageMarkup/);
    assert.match(plotJs, /renderPartStageMarkup/);
    assert.match(plotJs, /renderVolumeStageMarkup/);
    assert.match(plotJs, /renderChapterCenterMarkup/);
    assert.match(plotJs, /data-chapter-dropzone/);
    assert.match(plotJs, /data-plot-sync-beat/);
    assert.match(plotJs, /data-plot-seed-beats/);

    const beatJs = readText('public/js/views/beat-board.js');
    assert.match(beatJs, /findChapterByBeatId/);
    assert.match(beatJs, /data-open-plot-chapter/);

    const detailJs = readText('public/js/views/card-detail.js');
    assert.match(detailJs, /findChaptersForCard/);
    assert.match(detailJs, /登场卷章/);

    const swJs = readText('public/sw.js');
    assert.match(swJs, /CACHE_VERSION = '2\.9\.1'/);
    assert.match(swJs, /'\.\/js\/core\/outline\.js'/);
    assert.match(swJs, /'\.\/js\/core\/outline-persist\.js'/);
    assert.match(swJs, /'\.\/js\/views\/plot-studio\.js'/);

    assert.match(html, /class="sidebar-section-copy"/);
    assert.match(html, /class="sidebar-section-heading"/);

    const css = readText('public/styles/workshop.css');
    assert.match(css, /\.splot-level-tag\.is-part/);
    assert.match(css, /\.plot-stage-wide/);
    assert.match(css, /\.plot-studio-grid/);
    assert.match(css, /\.plot-peek-drawer/);
  });

  it('ships v2.9.0 editorial art direction: implicit sidebar, editorial desk hero, portrait seals & focus mode', () => {
    const html = readText('public/index.html');
    assert.match(html, /id="save-seal-flash"[^>]*>已落笔</);

    const css = readText('public/styles/workshop.css');
    assert.match(css, /\.sidebar-section-meta\s*\{[^}]*display:\s*none;/);
    assert.match(css, /\.sidebar-section-right\s*\{[^}]*display:\s*none;/);
    assert.match(css, /\.sidebar-section-toggle\[aria-expanded='true'\]\s+\.sidebar-section-meta/);
    assert.match(css, /\.overview-editorial-hero/);
    assert.match(css, /\.overview-book-cover/);
    assert.match(css, /\.gallery-role-tag/);
    assert.doesNotMatch(css, /\.gallery-portrait-seal/);
    assert.match(css, /aspect-ratio:\s*3\s*\/\s*4/);
    assert.match(css, /aspect-ratio:\s*16\s*\/\s*10/);
    assert.match(css, /html\[data-plot-focus='true'\]\s+\.plot-focus-bar/);
    assert.match(css, /\.save-seal-flash\.is-visible/);

    const overviewJs = readText('public/js/views/overview.js');
    assert.match(overviewJs, /class="overview-editorial-hero/);
    assert.match(overviewJs, /overview-book-cover/);
    assert.match(overviewJs, /data-open-plot-chapter=/);
    assert.match(overviewJs, /今日案头 · 最近编辑便签/);
    assert.match(overviewJs, /class="recent-slip-card"/);

    const galleryJs = readText('public/js/views/gallery.js');
    assert.match(galleryJs, /const DECK_STAMPS =/);
    assert.match(galleryJs, /gallery-role-tag/);
    assert.doesNotMatch(galleryJs, /gallery-portrait-seal/);
    assert.match(galleryJs, /gallery-card-thumb is-landscape/);

    const plotJs = readText('public/js/views/plot-studio.js');
    assert.match(plotJs, /data-plot-toggle-focus/);
    assert.match(plotJs, /专注编排/);

    const appJs = readText('public/js/app.js');
    assert.match(appJs, /focusMode:\s*false/);
    assert.match(appJs, /dataset\.plotFocus\s*=\s*'true'/);
    assert.match(appJs, /triggerSaveSealFlash\(/);
  });
});
