import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDaemon, openUi, api, launchBrowser } from '../harness.mjs';

// Minimal valid 1x1 PNGs (dark & light) for real bitmap attachments and file images.
const PNG_DARK = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_LIGHT = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const svgCard = (bg, fg, title) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 320" width="560" height="320">` +
  `<rect width="560" height="320" rx="14" fill="${bg}"/>` +
  `<text x="28" y="64" fill="${fg}" font-family="sans-serif" font-size="24" font-weight="600">${title}</text>` +
  `<text x="28" y="128" fill="${fg}" font-family="monospace" font-size="44">5.37</text>` +
  `</svg>`;

async function waitIdle(daemon, threadId) {
  const deadline = Date.now() + 10_000;
  while ((await (await api(daemon, `/api/threads/${threadId}`)).json()).status === 'running') {
    assert.ok(Date.now() < deadline, 'turn finished in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('image quoting works from corner pill and lightbox, persists across reload, and renders thumbnails in sent history (desktop & phone, light & dark)', async () => {
  const artifacts = mkdtempSync(join(tmpdir(), 'calli-img-quote-'));
  let daemon, browser;
  try {
    daemon = await startDaemon();
    browser = await launchBrowser();
    const darkSvg = join(artifacts, 'metrics-dark.svg');
    const lightSvg = join(artifacts, 'arch-light.svg');
    writeFileSync(darkSvg, svgCard('#18191b', '#f5f6f8', 'Q4 Delivery Metrics'));
    writeFileSync(lightSvg, svgCard('#ffffff', '#111827', 'White Card Contrast'));

    const post = (path, body) => api(daemon, path, { method: 'POST', body: JSON.stringify(body) });
    const thread = await (await post('/api/threads', { agent: 'pi', cwd: daemon.workdir })).json();

    // Seed a user turn with 2 sent images (multi-image gallery) whose fake-agent echo mentions both local files.
    await post(`/api/threads/${thread.id}/turns`, {
      text: `请核对这两张图：\n\n- 深色看板：${darkSvg}\n- 白底图：${lightSvg}`,
      images: [
        { data: PNG_DARK.toString('base64'), mimeType: 'image/png' },
        { data: PNG_LIGHT.toString('base64'), mimeType: 'image/png' },
      ],
    });
    await waitIdle(daemon, thread.id);

    for (const mobile of [false, true]) {
      for (const colorScheme of ['light', 'dark']) {
        const context = await browser.newContext({
          viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
          isMobile: mobile,
          hasTouch: mobile,
          colorScheme,
        });
        try {
          const page = await context.newPage();
          await openUi(page, daemon);
          if (mobile) await page.locator('.menu-btn').click();
          await page.locator('.thread-item', { hasText: '请核对这两张图' }).click();

          const answer = page.locator('.row.assistant').first();
          await answer.locator('.file-image img').nth(1).waitFor();
          const firstFileFrame = answer.locator('.file-image .img-frame').first();

          // 1. Quote assistant local image via corner pill
          if (!mobile) {
            await firstFileFrame.hover();
            await firstFileFrame.locator('.img-quote-btn').waitFor({ state: 'visible' });
          } else {
            // Mobile: single image pill is visible without hover and has >= 32px touch target; multi-grid stays clean.
            const box = await firstFileFrame.locator('.img-quote-btn').boundingBox();
            assert.ok(box && box.width >= 32 && box.height >= 32, `mobile quote target too small: ${JSON.stringify(box)}`);
            assert.equal(await firstFileFrame.locator('.img-dl-btn').isVisible(), false, 'mobile hides download icon on image corner');
            const multiGalleryBar = page.locator('.sent-images-multi .img-quote-bar').first();
            assert.equal(await multiGalleryBar.isVisible(), false, 'mobile multi-image grid stays uncluttered');
          }
          await firstFileFrame.locator('.img-quote-btn').click();

          // Quoted note strip appears in composer with real thumbnail and green badge #1 on image
          const composerNotes = page.locator('.composer .notes .note-strip');
          await composerNotes.first().waitFor();
          assert.equal(await composerNotes.count(), 1);
          assert.equal(await firstFileFrame.locator('.img-quoted-badge').textContent(), '1');
          await page.waitForFunction(() => {
            const img = document.querySelector('.composer .notes .note-thumb img');
            return Boolean(img && img.complete && img.naturalWidth > 0);
          });

          // Inline comment editing on quoted image note
          await composerNotes.first().locator('.note-edit-btn').click();
          const editInput = composerNotes.first().locator('.note-edit-input');
          await editInput.waitFor();
          await editInput.fill('等待时长口径待核对');
          await editInput.press('Enter');
          assert.equal(await composerNotes.first().locator('.note-comment').textContent(), '等待时长口径待核对');

          // 2. Open user multi-image gallery in Lightbox, step to 2/2, and quote from Lightbox toolbar
          await page.locator('.sent-images-multi .sent-image').first().click();
          await page.locator('.lightbox').waitFor();
          await page.locator('.lightbox-bar button[aria-label*="下一"], .lightbox-bar button[aria-label*="Next"]').click();
          await page.waitForFunction(() => document.querySelector('.lightbox-count')?.textContent?.trim() === '2 / 2');

          if (process.env.CALLI_E2E_SHOTS_DIR && !mobile && colorScheme === 'dark') {
            mkdirSync(process.env.CALLI_E2E_SHOTS_DIR, { recursive: true });
            await page.screenshot({ animations: 'disabled', path: join(process.env.CALLI_E2E_SHOTS_DIR, 'image-quote-lightbox-dark.png') });
          }

          await page.locator('.lightbox-bar .lightbox-quote').click();
          await page.locator('.lightbox').waitFor({ state: 'detached' });
          await composerNotes.nth(1).waitFor();
          assert.equal(await composerNotes.count(), 2, 'lightbox quote added 2nd image note');
          await page.waitForFunction(() => {
            const imgs = [...document.querySelectorAll('.composer .notes .note-thumb img')];
            return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
          });

          // 3. Reload persistence: full reload wipes in-memory drafts Map, proving localStorage restore + thumbnail reload
          await page.waitForTimeout(500); // wait for 400ms debounced draft save
          await page.reload();
          await page.locator('.sidebar-inner').waitFor({ state: 'attached' });
          if (mobile) await page.locator('.menu-btn').click();
          await page.locator('.thread-item', { hasText: '请核对这两张图' }).click();
          await page.locator('.composer .notes .note-strip').nth(1).waitFor();
          assert.equal(await page.locator('.composer .notes .note-strip').first().locator('.note-comment').textContent(), '等待时长口径待核对');
          await page.waitForFunction(() => {
            const imgs = [...document.querySelectorAll('.composer .notes .note-thumb img')];
            return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
          });

          // Zero horizontal overflow check
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          assert.ok(overflow <= 1, `horizontal overflow ${overflow}px on ${mobile ? 'phone' : 'desktop'}/${colorScheme}`);

          if (process.env.CALLI_E2E_SHOTS_DIR) {
            mkdirSync(process.env.CALLI_E2E_SHOTS_DIR, { recursive: true });
            if (!mobile) await firstFileFrame.hover();
            await page.screenshot({
              animations: 'disabled',
              path: join(process.env.CALLI_E2E_SHOTS_DIR, `image-quote-${mobile ? 'phone' : 'desktop'}-${colorScheme}.png`),
            });
          }

          // 4. Send on desktop light only (avoid mutating thread repeatedly across all 4 passes)
          if (!mobile && colorScheme === 'light') {
            await page.locator('.composer textarea').fill('帮我核对这两张引用图');
            await page.locator('.composer .send-btn').click();
            await waitIdle(daemon, thread.id);

            const latestUser = page.locator('.row.user').last();
            await latestUser.locator('.notes-chip').waitFor();
            assert.equal(await latestUser.locator('.sent-images').count(), 0, 'quoted images do not duplicate into sent-images bubble');
            await latestUser.locator('.notes-chip').click();
            const sentStrips = latestUser.locator('.sent-notes .note-strip');
            assert.equal(await sentStrips.count(), 2);
            await page.waitForFunction(() => {
              const imgs = [...document.querySelectorAll('.row.user .sent-notes .note-thumb img')];
              return imgs.length === 2 && imgs.every((img) => img.complete && img.naturalWidth > 0);
            });
            if (process.env.CALLI_E2E_SHOTS_DIR) {
              await page.screenshot({ animations: 'disabled', path: join(process.env.CALLI_E2E_SHOTS_DIR, 'image-quote-sent-desktop-light.png') });
            }
            // Clicking a thumbnail inside sent notes opens Lightbox
            await sentStrips.first().locator('.note-thumb').click();
            await page.locator('.lightbox').waitFor();
            await page.locator('.lightbox-close').click();
          } else {
            // Clean draft so next matrix pass starts fresh
            while (await page.locator('.composer .quote-remove').count()) {
              await page.locator('.composer .quote-remove').first().click();
            }
            await page.waitForTimeout(450);
          }
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser?.close();
    await daemon?.stop();
    rmSync(artifacts, { recursive: true, force: true });
  }
});
