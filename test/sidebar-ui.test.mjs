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
    assert.match(appJs, /sidebarSections:\s*\{\s*decks:\s*false,\s*views:\s*false\s*\}/);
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
    assert.match(css, /\.sidebar-section-toggle\.has-active\s+\.section-active-dot/);
    assert.match(css, /\.sidebar-collapse\.is-open/);
    assert.match(css, /\.project-card-switch-area/);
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
      /id="nav-projects"[\s\S]*?<div class="sidebar-scroll" id="sidebar-scroll">[\s\S]*?id="toggle-sidebar-decks"[\s\S]*?id="toggle-sidebar-views"[\s\S]*?<\/div>\s*<div class="sidebar-foot">/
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
});
