// End-to-end verification of LoopX-migrated Fold.images horizontal edge-fade strip,
// coalesced answer multi-image square grid (3x2 + "+N"), and multi-image gallery Lightbox
// in default pure-white light theme on desktop (1440px) and mobile (390px touch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Store } from '../../daemon/dist/store.js';
import { api, launchBrowser, openUi, startDaemon } from '../harness.mjs';

function makeSvgImage(title, w, h, accent) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" fill="#ffffff"/>
    <rect x="0" y="0" width="${w}" height="${Math.round(h * 0.2)}" fill="#f5f4f7"/>
    <rect x="20" y="${Math.round(h * 0.28)}" width="${w - 40}" height="${Math.round(h * 0.44)}" rx="10" fill="${accent}" fill-opacity="0.14" stroke="${accent}" stroke-opacity="0.4"/>
    <text x="32" y="${Math.round(h * 0.54)}" font-family="sans-serif" font-size="22" font-weight="600" fill="#18181b">${title}</text>
  </svg>`;
}

function seedFoldAndGridTurn(dataDir, threadId, paths) {
  const store = new Store(dataDir);
  try {
    store.appendEvent(threadId, 'img-t1', 'turn.started', { text: '生成 8 张预览截图并汇总展示' });
    store.appendEvent(threadId, 'img-t1', 'tool.start', {
      id: 'call-shots',
      kind: 'execute',
      title: `capture ${paths[0]}`,
      input: { command: 'node capture-shots.mjs' },
    });
    store.appendEvent(threadId, 'img-t1', 'tool.end', {
      id: 'call-shots',
      kind: 'execute',
      status: 'completed',
      output: paths.map((p) => `saved ${p}`).join('\n'),
    });
    store.appendEvent(threadId, 'img-t1', 'message.delta', {
      text: `已完成 8 张纯白浅色视图核验：\n\n${paths.map((p) => `- ${p}`).join('\n')}\n\n全部校验通过。`,
    });
    store.appendEvent(threadId, 'img-t1', 'turn.done', { stopReason: 'end_turn' });
  } finally {
    store.close();
  }
}

test('fold horizontal edge-fade strip, coalesced 3x2 +N answer grid, and gallery Lightbox work on desktop and phone', { timeout: 120_000 }, async () => {
  const daemon = await startDaemon();
  const browser = await launchBrowser();
  const shotsDir = process.env.CALLI_E2E_SHOTS_DIR || '';
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });

  try {
    const shotFolder = join(daemon.workdir, 'shots');
    mkdirSync(shotFolder, { recursive: true });
    const specs = [
      ['shot-1-home.svg', 540, 300, '#1677ff'],
      ['shot-2-fold.svg', 540, 300, '#2f5bd3'],
      ['shot-3-square.svg', 480, 300, '#15803d'],
      ['shot-4-phone.svg', 480, 300, '#b97336'],
      ['shot-5-grid.svg', 540, 300, '#1677ff'],
      ['shot-6-lightbox.svg', 540, 300, '#7c3aed'],
      ['shot-7-patrol.svg', 540, 300, '#c2410c'],
      ['shot-8-tray.svg', 540, 300, '#1677ff'],
      ['shot-9-dark.svg', 540, 300, '#237a54'],
      ['shot-10-detail.svg', 540, 300, '#2f5bd3'],
    ];
    const paths = specs.map(([name, w, h, color]) => {
      const full = join(shotFolder, name);
      writeFileSync(full, makeSvgImage(name.replace('.svg', ''), w, h, color), 'utf8');
      return full;
    });

    const created = await (await api(daemon, '/api/threads', {
      method: 'POST',
      body: JSON.stringify({ agent: 'pi', cwd: daemon.workdir, title: '多图横条与方形网格验收' }),
    })).json();
    seedFoldAndGridTurn(daemon.dataDir, created.id, paths);

    for (const mobile of [false, true]) {
      const ctx = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        isMobile: mobile,
        hasTouch: mobile,
        colorScheme: 'light',
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      try {
        await openUi(page, daemon);
        await page.goto(`${daemon.base}/#/thread/${encodeURIComponent(created.id)}`);

        // 1. Fold.images horizontal strip renders all 10 tiles with right edge-fade overflow button.
        const fold = page.getByTestId('fold-images');
        await fold.waitFor({ timeout: 10_000 });
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="image-strip-tile"]').length === 10, { timeout: 10_000 });
        assert.equal(await fold.getAttribute('data-image-count'), '10');
        const moreBtn = page.getByTestId('image-strip-more');
        await moreBtn.waitFor({ timeout: 5_000 });
        assert.match((await moreBtn.textContent()) ?? '', /\+\d+\s*›/);

        // Scrolling right reveals the left scroll cue button.
        await moreBtn.click();
        await page.waitForFunction(() => {
          const track = document.querySelector('[data-testid="fold-images-track"]');
          return track && track.scrollLeft > 10;
        }, { timeout: 5_000 });
        await page.getByTestId('image-strip-prev').waitFor({ timeout: 5_000 });

        // 2. Coalesced answer multi-image square grid (3x2 with +4 on cell 6).
        const grid = page.getByTestId('answer-image-grid');
        await grid.waitFor({ timeout: 10_000 });
        assert.equal(await grid.getAttribute('data-grid-cols'), '3');
        assert.equal(await grid.getAttribute('data-grid-more'), '4');
        assert.equal(await page.getByTestId('image-grid-tile').count(), 6);
        assert.equal((await page.getByTestId('image-grid-overflow').textContent())?.trim(), '+4');

        // Confirm default pure-white light background and zero horizontal overflow.
        const geom = await page.evaluate(() => ({
          bg: getComputedStyle(document.body).backgroundColor,
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        }));
        assert.equal(geom.bg, 'rgb(255, 255, 255)');
        assert.equal(geom.overflow, false, `no horizontal overflow (${mobile ? 'phone' : 'desktop'})`);

        if (shotsDir) {
          await page.screenshot({ path: join(shotsDir, `images-${mobile ? 'phone' : 'desktop'}-light.png`) });
        }

        // 3. Clicking cell 6 (+4) opens the complete 10-image gallery Lightbox with header, side nav & filmstrip.
        await page.getByTestId('image-grid-tile').nth(5).click();
        await page.getByTestId('lightbox-header').waitFor({ timeout: 5_000 });
        assert.equal((await page.getByTestId('lightbox-counter').textContent())?.trim(), '6 / 10');
        await page.getByTestId('lightbox-filmstrip').waitFor();
        assert.equal(await page.locator('.lightbox-film-item').count(), 10);

        await page.getByTestId('lightbox-next').click();
        assert.equal((await page.getByTestId('lightbox-counter').textContent())?.trim(), '7 / 10');
        await page.locator('.lightbox-film-item').first().click();
        assert.equal((await page.getByTestId('lightbox-counter').textContent())?.trim(), '1 / 10');

        if (shotsDir && !mobile) {
          await page.screenshot({ path: join(shotsDir, 'lightbox-gallery-desktop-light.png') });
        }

        await page.keyboard.press('Escape');
        await page.locator('.lightbox').waitFor({ state: 'detached' });
        assert.deepEqual(errors, []);
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    await daemon.stop();
  }
});
