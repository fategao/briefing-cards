#!/usr/bin/env node
/**
 * Reusable mobile UI smoke test (390x844) against built dist/.
 * Covers:
 *   1. Default 班级待办 list view (warning banner, list expand, check -> toast -> undo)
 *   2. Separate 随记 workspace (bottom nav switch, + quick composer, reminder preset, .ics button, check -> undo)
 *   3. Fresh launch Setup view
 *
 * Usage:
 *   node scripts/smoke-ui.mjs
 *   node scripts/smoke-ui.mjs --screenshot-dir <dir>
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT, 'dist');
const require = createRequire(import.meta.url);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
};

function loadPlaywright() {
  const candidates = [
    'playwright',
    process.env.PLAYWRIGHT_PATH || '',
    process.platform === 'win32' ? 'D:/task/Big data analytics exp/node_modules/playwright' : '',
  ].filter(Boolean);

  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    'Playwright not found. Install playwright or set PLAYWRIGHT_PATH to an existing playwright package directory.',
  );
}

function parseScreenshotDir() {
  const idx = process.argv.indexOf('--screenshot-dir');
  if (idx >= 0 && process.argv[idx + 1]) {
    return path.resolve(process.argv[idx + 1]);
  }
  return null;
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const relPath = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      const fullPath = path.join(DIST_DIR, relPath);
      if (!fullPath.startsWith(DIST_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fullPath)] || 'application/octet-stream' });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`SMOKE_ASSERT_FAILED: ${message}`);
  }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found. Run `npm run build` first.');
  }

  const screenshotDir = parseScreenshotDir();
  if (screenshotDir) {
    fs.mkdirSync(screenshotDir, { recursive: true });
  }

  const { chromium } = loadPlaywright();
  const { server, port } = await startStaticServer();
  let browser;

  try {
    const launchOpts = process.platform === 'win32' ? { headless: true, channel: 'msedge' } : { headless: true };
    browser = await chromium.launch(launchOpts);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    const errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });
    page.on('pageerror', (err) => {
      errors.push(`pageerror: ${String(err)}`);
    });

    // 1. Default 班级待办 list view
    await page.goto(`http://127.0.0.1:${port}/?demo=1`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(380);
    const hOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert(!hOverflow, 'horizontal overflow detected at 390x844');
    const briefingCards = await page.locator('.list-card').count();
    assert(briefingCards === 3, `expected 3 briefing list cards, got ${briefingCards}`);
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_briefing.png') });
    }

    // Warning banner toggle
    await page.click('.warning-trigger');
    assert(await page.isVisible('.warning-body'), 'warning banner did not expand');
    await page.click('.warning-trigger');

    // Check off briefing card -> toast -> undo
    await page.click('.list-card:first-child .check-circle');
    assert(await page.isVisible('.toast'), 'undo toast did not appear');
    const countAfterCheck = (await page.textContent('.tab-btn.is-active .tab-num')).trim();
    assert(countAfterCheck === '2', `expected 2 open required cards after check, got ${countAfterCheck}`);
    await page.click('.toast-undo');
    const countAfterUndo = (await page.textContent('.tab-btn.is-active .tab-num')).trim();
    assert(countAfterUndo === '3', `expected 3 open required cards after undo, got ${countAfterUndo}`);

    // 2. Switch to 随记 workspace via bottom nav
    await page.click('button[data-nav="notes"]');
    await page.waitForTimeout(380);
    const initialNotes = await page.locator('.note-card').count();
    assert(initialNotes === 2, `expected 2 open demo notes, got ${initialNotes}`);
    assert((await page.locator('.ics-chip-btn').count()) === 0, 'expected 0 redundant .ics calendar buttons');

    // Quick note owner distinction: every card carries a data-owner marker and
    // the left accent bar must differ between owners.
    const ownerMarks = await page.$$eval('.note-card', (els) =>
      els.map((el) => ({
        owner: el.getAttribute('data-owner'),
        accent: getComputedStyle(el, '::before').backgroundColor,
      })),
    );
    assert(ownerMarks.length === initialNotes, 'expected a data-owner marker on every quick note card');
    assert(
      ownerMarks.every((m) => m.owner === 'self' || m.owner === 'other' || m.owner === 'both'),
      `unexpected data-owner values: ${ownerMarks.map((m) => m.owner).join(',')}`,
    );
    const selfAccent = ownerMarks.find((m) => m.owner === 'self')?.accent;
    const bothAccent = ownerMarks.find((m) => m.owner === 'both')?.accent;
    assert(
      Boolean(selfAccent) && Boolean(bothAccent) && selfAccent !== bothAccent,
      `expected distinct left accent bars per owner, got self=${selfAccent} both=${bothAccent}`,
    );
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_notes.png') });
    }

    // Open + quick composer, verify collapsed state first, then expand minimalist Wheel DateTimePicker
    await page.click('.fab-add');
    assert(await page.isVisible('.sheet-modal'), 'note editor modal did not open');
    const titleAutoFocused = await page.evaluate(() => document.activeElement?.classList.contains('sheet-input-sans') ?? false);
    assert(!titleAutoFocused, 'note title input should not auto-focus on modal open');
    assert((await page.locator('input[type="datetime-local"]').count()) === 0, 'expected 0 native datetime-local inputs');
    assert((await page.locator('.btn-ics-save').count()) === 0, 'expected 0 redundant .ics save buttons');
    await page.fill('.sheet-input-sans', '顺手买一卷电工胶带');
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_editor_collapsed.png') });
    }
    await page.click('.rem-chip.is-custom');
    assert(await page.isVisible('.rem-studio'), 'custom wheel studio did not expand');
    assert((await page.locator('.rem-day-cell').count()) === 7, 'expected 7 day cells in custom date strip');
    await page.click('.rem-day-cell:nth-child(2)');
    await page.click('.wheel-col[aria-label="小时"] .wheel-item[role="option"]:has-text("20")');
    await page.click('.wheel-col[aria-label="分钟"] .wheel-item[role="option"]:has-text("00")');
    await page.waitForTimeout(300);
    // Verify wheel supports scrolling BOTH up and down from 00 (minute column is looped)
    const minScrollTop = await page.evaluate(() => {
      const el = document.querySelector('.wheel-col[aria-label="分钟"]');
      return el ? { top: el.scrollTop, max: el.scrollHeight - el.clientHeight } : null;
    });
    assert(
      minScrollTop && minScrollTop.top > 100 && minScrollTop.top < minScrollTop.max - 100,
      `expected looped minute wheel centered for bidirectional scroll, got ${JSON.stringify(minScrollTop)}`,
    );
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_editor_wheel.png') });
    }
    await page.click('.sheet-actions .btn-primary');
    await page.waitForTimeout(260);
    const notesAfterAdd = await page.locator('.note-card').count();
    assert(notesAfterAdd === 3, `expected 3 open notes after add, got ${notesAfterAdd}`);

    // Verify bidirectional label on viewerRole='me' is 小姜, and adding inside 小姜 defaults to 小姜
    await page.click('.owner-filter-chip:has-text("小姜")');
    await page.waitForTimeout(180);
    await page.click('.fab-add');
    const preselectedPartner = await page.getAttribute('.remind-target-row .rem-chip:has-text("小姜")', 'aria-pressed');
    assert(preselectedPartner === 'true', 'expected 小姜 chip pre-selected when adding inside 小姜 filter');
    await page.fill('.sheet-input-sans', '顺手帮小姜拿充电器');
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_editor_partner.png') });
    }
    await page.click('.sheet-actions .btn-primary');
    await page.waitForTimeout(260);
    const partnerText = await page.textContent('.list-stage');
    assert(partnerText && partnerText.includes('顺手帮小姜拿充电器'), 'expected note added inside 小姜 filter to appear under 小姜');
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_notes_partner.png') });
    }

    // Edit partner note directly (mutual editing)
    await page.click('.note-card:has-text("顺手帮小姜拿充电器") .list-card-main');
    await page.fill('.sheet-input-sans', '顺手帮小姜拿快充头');
    await page.click('.sheet-actions .btn-primary');
    await page.waitForTimeout(220);
    const editedPartnerText = await page.textContent('.list-stage');
    assert(editedPartnerText && editedPartnerText.includes('顺手帮小姜拿快充头'), 'expected edited partner note to stay under 小姜');

    // Switch to 我 filter -> adding defaults to 我
    await page.click('.owner-filter-chip:has-text("我")');
    await page.waitForTimeout(180);
    await page.click('.fab-add');
    const preselectedSelf = await page.getAttribute('.remind-target-row .rem-chip:has-text("我")', 'aria-pressed');
    assert(preselectedSelf === 'true', 'expected 我 chip pre-selected when adding inside 我 filter');
    await page.click('.sheet-icon-btn[aria-label="关闭"]');
    await page.click('.owner-filter-chip:has-text("全部")');

    // Verify MoodStrip & overdue snooze chips on 随记 (mascot lives only on 今天)
    assert(await page.isVisible('.mood-strip'), 'mood strip not visible on 随记');
    assert((await page.locator('.mascot-playground').count()) === 0, 'mascot should not render on 随记');
    assert((await page.locator('.snooze-chip').count()) >= 2, 'expected overdue snooze chips on demo note');

    // Switch to 今天 view and verify living mascot playground + tap bonk
    await page.click('button[data-nav="today"]');
    await page.waitForTimeout(300);
    assert(await page.isVisible('.mood-strip'), 'mood strip not visible on 今天');
    assert(await page.isVisible('.mascot-playground'), 'living mascot playground not visible on 今天');
    await page.click('.mascot-actor-btn');
    await page.waitForTimeout(180);
    const mascotStats = await page.textContent('.mascot-stats');
    assert(mascotStats && mascotStats.includes('1'), `expected bonk count incremented to 1, got ${mascotStats}`);
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_today.png') });
    }

    // Switch to 愿望 view, add a wish, verify no autoFocus
    await page.click('button[data-nav="wishes"]');
    await page.waitForTimeout(300);
    const initialWishes = await page.locator('.wish-card').count();
    assert(initialWishes === 2, `expected 2 open demo wishes, got ${initialWishes}`);
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_wishes.png') });
    }
    await page.click('.fab-add');
    assert(await page.isVisible('.sheet-modal'), 'wish editor modal did not open');
    const wishAutoFocused = await page.evaluate(() => document.activeElement?.classList.contains('sheet-input-sans') ?? false);
    assert(!wishAutoFocused, 'wish input should not auto-focus on modal open');
    await page.fill('.sheet-input-sans', '一起去拍拍立得');
    await page.click('.sheet-actions .btn-primary');
    await page.waitForTimeout(260);
    const wishesAfterAdd = await page.locator('.wish-card').count();
    assert(wishesAfterAdd === 3, `expected 3 open wishes after add, got ${wishesAfterAdd}`);

    // 3. Default first-run Setup view
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle' });
    assert(await page.isVisible('.setup-card'), 'setup card not visible on fresh launch');
    if (screenshotDir) {
      await page.screenshot({ path: path.join(screenshotDir, 'smoke_setup.png') });
    }

    assert(errors.length === 0, `browser errors detected:\n${errors.join('\n')}`);
    console.log(
      JSON.stringify({
        status: 'SMOKE_UI_OK',
        viewport: '390x844',
        hOverflow,
        briefingCards,
        countAfterCheck,
        countAfterUndo,
        initialNotes,
        notesAfterAdd,
        errors,
      }),
    );
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
