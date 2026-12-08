import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startDaemon, openUi, api, launchBrowser } from '../harness.mjs';

const rect = (page, selector) => page.locator(selector).first().evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), width: Math.round(r.width) };
});

async function openOverview(page) {
  if (await page.locator('.right-rail-overview').count()) await page.locator('.right-rail-overview').click();
  else await page.locator('.topbar-overview').click();
}

async function closeOverview(page) {
  if (await page.locator('.overview-panel .overview-close').count()) await page.locator('.overview-panel .overview-close').click();
  else await page.locator('.topbar-overview').click();
}

async function openFiles(page) {
  const railFiles = page.locator('.right-rail button[aria-label="浏览文件"], .right-rail button[aria-label="文件"]').first();
  if (await railFiles.count()) {
    await railFiles.click();
    return;
  }
  await page.locator('.topbar-more').click();
  await page.locator('.menu-float').getByRole('menuitem', { name: '文件', exact: true }).click();
}

function seedLongThread(daemon, threadId) {
  const db = new DatabaseSync(join(daemon.dataDir, 'hub.db'));
  let seq = Number(db.prepare('SELECT MAX(seq) AS n FROM events WHERE thread_id=?').get(threadId).n ?? 0);
  const insert = db.prepare('INSERT INTO events VALUES (?, ?, ?, ?, ?, ?)');
  const base = Date.now() - 600_000;
  const push = (turnId, type, data) => insert.run(threadId, ++seq, turnId, type, new Date(base + seq * 1000).toISOString(), JSON.stringify(data));
  const sentence = (label) => `${label}：这是一段用于验证宽屏正文换行与右侧面板开合时阅读位置保持稳定的长文本，包含 packages/web/src/content-width.css、packages/web/src/scroll-anchor.ts 与 packages/e2e/test/adaptive-width.spec.mjs 等完整路径信息。`;

  for (let i = 1; i <= 2; i++) {
    const turnId = `turn-${i}`;
    push(turnId, 'turn.started', { text: `请分析第 ${i} 组改动并核对端到端验证结果` });
    if (i === 1) {
      push(turnId, 'message.delta', {
        text: Array.from({ length: 8 }, (_, k) => sentence(`ANS-1-${k + 1}`)).join('\n\n')
          + '\n\n```ts\nexport const columnMeasure_1 = "clamp(780px, calc(var(--main-w) - 240px), 960px)";\n```',
      });
    } else {
      push(turnId, 'tool.start', { id: 'call-work-1', title: 'npm run typecheck', kind: 'execute', status: 'in_progress' });
      push(turnId, 'tool.end', { id: 'call-work-1', status: 'completed' });
      push(turnId, 'message.delta', { text: Array.from({ length: 4 }, (_, k) => sentence(`WORK-ANCHOR-${k + 1}`)).join('\n\n') });
      push(turnId, 'tool.start', { id: 'call-work-2', title: 'npm test', kind: 'execute', status: 'in_progress' });
      push(turnId, 'tool.end', { id: 'call-work-2', status: 'completed' });
      push(turnId, 'message.delta', { text: Array.from({ length: 4 }, (_, k) => sentence(`WORK-ANCHOR-${k + 5}`)).join('\n\n') });
      push(turnId, 'tool.start', { id: 'call-work-3', title: 'npm run build', kind: 'execute', status: 'in_progress' });
      push(turnId, 'tool.end', { id: 'call-work-3', status: 'completed' });
      push(turnId, 'message.delta', {
        text: Array.from({ length: 8 }, (_, k) => sentence(`ANS-2-${k + 1}`)).join('\n\n')
          + '\n\n| 视口 | 收起栏宽 | 展开栏宽 | 说明 |\n| --- | --- | --- | --- |\n| 1920px | 960px | 780px | 宽屏常规对话与表格齐边 |\n| 1440px | 920px | 780px | 笔记本默认保留左右呼吸感 |\n',
      });
    }
    push(turnId, 'turn.done', {});
  }
  db.close();
}

test('collapsing the right panel widens desktop reading measure while preserving scroll anchor on panel toggle', { timeout: 180_000 }, async () => {
  const daemon = await startDaemon();
  let browser;
  try {
    const thread = await (await api(daemon, '/api/threads', {
      method: 'POST',
      body: JSON.stringify({ agent: 'pi', cwd: daemon.workdir, title: '宽屏栏宽与锚点验收' }),
    })).json();
    seedLongThread(daemon, thread.id);

    browser = await launchBrowser();
    const shots = process.env.CALLI_E2E_SHOTS_DIR;
    if (shots) mkdirSync(shots, { recursive: true });

    for (const vp of [
      { id: '1920', width: 1920, height: 1000, minWide: 955, maxWide: 965, minOpen: 955, maxOpen: 965 },
      { id: '1680', width: 1680, height: 960, minWide: 955, maxWide: 965, minOpen: 900, maxOpen: 965 },
      { id: '1440', width: 1440, height: 900, minWide: 920, maxWide: 960, minOpen: 660, maxOpen: 782 },
    ]) {
      for (const colorScheme of ['light', 'dark']) {
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, colorScheme });
        await context.addInitScript((mode) => localStorage.setItem('calli.appearance', JSON.stringify({ mode, palette: 'pure' })), colorScheme);
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        try {
          await openUi(page, daemon);
          await page.locator('.thread-item', { hasText: '宽屏栏宽与锚点验收' }).click();
          await page.locator('.thread').waitFor();
          await page.waitForTimeout(350);

          // 1. Right side collapsed -> column widens and stays aligned with composer, clear of ruler & rail.
          const wideThread = await rect(page, '.thread');
          const wideComposer = await rect(page, '.composer-box');
          assert.ok(wideThread.width >= vp.minWide && wideThread.width <= vp.maxWide, `${vp.id}-${colorScheme}: expected wide thread in [${vp.minWide}, ${vp.maxWide}], got ${wideThread.width}`);
          assert.ok(Math.abs(wideComposer.width - wideThread.width) <= 2, `${vp.id}-${colorScheme}: composer (${wideComposer.width}) matches thread (${wideThread.width})`);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${vp.id}-${colorScheme}: no horizontal overflow`);

          if (await page.locator('.right-rail').count()) {
            const rail = await rect(page, '.right-rail');
            assert.ok(rail.left - wideThread.right >= 16, `${vp.id}-${colorScheme}: right rail clears thread (${rail.left} - ${wideThread.right})`);
          }
          if (await page.locator('.turn-ruler').isVisible()) {
            const ruler = await rect(page, '.turn-ruler');
            assert.ok(wideThread.left - ruler.right >= 6, `${vp.id}-${colorScheme}: turn ruler clears thread (${wideThread.left} - ${ruler.right})`);
          }
          if (shots) await page.screenshot({ path: join(shots, `adaptive-wide-${vp.id}-${colorScheme}.png`) });

          // 2. Scroll UP to an assistant paragraph crossing the 80px top reading line and verify zero jump across overview open/close.
          const anchorLocator = page.locator('.row.assistant .markdown p', { hasText: 'ANS-1-5' }).first();
          await page.evaluate(() => {
            const scroller = document.querySelector('.scroller');
            const p = [...document.querySelectorAll('.row.assistant .markdown p')].find((el) => el.textContent?.includes('ANS-1-5'));
            const sBox = scroller.getBoundingClientRect();
            const pBox = p.getBoundingClientRect();
            scroller.scrollTop += pBox.top - sBox.top - 65;
          });
          await page.waitForTimeout(200);
          // Dispatch a wheel tick so App registers the user scroll cleanly before measuring.
          await page.locator('.scroller').hover();
          await page.mouse.wheel(0, -10);
          await page.waitForTimeout(150);
          const beforeTop = await anchorLocator.evaluate((el) => el.getBoundingClientRect().top);

          await openOverview(page);
          const dock = page.locator('.overview-panel.overview-dock');
          await dock.waitFor();
          await page.waitForTimeout(450);

          const openThread = await rect(page, '.thread');
          const openComposer = await rect(page, '.composer-box');
          const dockBox = await rect(page, '.overview-panel.overview-dock');
          assert.ok(
            openThread.width >= vp.minOpen && openThread.width <= vp.maxOpen,
            `${vp.id}-${colorScheme}: overview thread width expected in [${vp.minOpen}, ${vp.maxOpen}], got ${openThread.width}`,
          );
          if (vp.width >= 1680) {
            assert.ok(Math.abs(openComposer.width - openThread.width) <= 2, `${vp.id}-${colorScheme}: composer (${openComposer.width}) stays full width beside overview (${openThread.width})`);
          }
          assert.ok(dockBox.left - openThread.right >= 12, `${vp.id}-${colorScheme}: overview dock gap >= 12px (${dockBox.left - openThread.right})`);
          const afterOpenTop = await anchorLocator.evaluate((el) => el.getBoundingClientRect().top);
          assert.ok(Math.abs(afterOpenTop - beforeTop) <= 3, `${vp.id}-${colorScheme}: opening overview jumped reading anchor (${beforeTop} -> ${afterOpenTop})`);
          if (shots && (vp.id === '1920' || vp.id === '1680')) await page.screenshot({ path: join(shots, `adaptive-overview-${vp.id}-${colorScheme}.png`) });

          await closeOverview(page);
          await dock.waitFor({ state: 'detached' });
          await page.waitForTimeout(450);

          const restoredThread = await rect(page, '.thread');
          assert.ok(restoredThread.width >= vp.minWide && restoredThread.width <= vp.maxWide, `${vp.id}-${colorScheme}: closing overview widens back (${restoredThread.width})`);
          const afterCloseTop = await anchorLocator.evaluate((el) => el.getBoundingClientRect().top);
          assert.ok(Math.abs(afterCloseTop - beforeTop) <= 3, `${vp.id}-${colorScheme}: closing overview jumped reading anchor (${beforeTop} -> ${afterCloseTop})`);

          // 3. Also verify expanded .row.work work-note anchor stays locked across opening & closing Files side panel.
          if (vp.id === '1920') {
            await page.locator('.work-toggle').first().click();
            const workNote = page.locator('.row.work .work-note p', { hasText: 'WORK-ANCHOR-2' }).first();
            await workNote.waitFor();
            await page.evaluate(() => {
              const scroller = document.querySelector('.scroller');
              const p = [...document.querySelectorAll('.row.work .work-note p')].find((el) => el.textContent?.includes('WORK-ANCHOR-2'));
              const sBox = scroller.getBoundingClientRect();
              const pBox = p.getBoundingClientRect();
              scroller.scrollTop += pBox.top - sBox.top - 65;
            });
            await page.waitForTimeout(150);
            await page.mouse.wheel(0, -10);
            await page.waitForTimeout(150);
            const workBefore = await workNote.evaluate((el) => el.getBoundingClientRect().top);

            await openFiles(page);
            const filesPanel = page.locator('.files-panel');
            await filesPanel.waitFor();
            await page.waitForTimeout(300);
            const filesRadii = await filesPanel.evaluate((el) => {
              const s = getComputedStyle(el);
              return { tl: s.borderTopLeftRadius, bl: s.borderBottomLeftRadius };
            });
            assert.deepEqual(filesRadii, { tl: '0px', bl: '0px' }, 'flush desktop files panel keeps straight top/bottom left edges');
            if (shots) await page.screenshot({ path: join(shots, `adaptive-files-${vp.id}-${colorScheme}.png`) });
            const withFilesThread = await rect(page, '.thread');
            assert.ok(withFilesThread.width <= 782, `files panel narrows column to <= 780px, got ${withFilesThread.width}`);
            const workAfterOpen = await workNote.evaluate((el) => el.getBoundingClientRect().top);
            assert.ok(Math.abs(workAfterOpen - workBefore) <= 3, `opening files jumped work-note anchor (${workBefore} -> ${workAfterOpen})`);

            await filesPanel.locator('.files-head .icon-btn').last().click();
            await filesPanel.waitFor({ state: 'detached' });
            await page.waitForTimeout(300);
            const afterFilesThread = await rect(page, '.thread');
            assert.ok(afterFilesThread.width >= vp.minWide, `closing files restores wide column (${afterFilesThread.width})`);
            const workAfterClose = await workNote.evaluate((el) => el.getBoundingClientRect().top);
            assert.ok(Math.abs(workAfterClose - workBefore) <= 3, `closing files jumped work-note anchor (${workBefore} -> ${workAfterClose})`);
          }

          // 4. Pinned at bottom stays pinned through overview open & close.
          await page.evaluate(() => {
            const scroller = document.querySelector('.scroller');
            scroller.scrollTop = scroller.scrollHeight;
          });
          await page.waitForTimeout(150);
          await openOverview(page);
          await dock.waitFor();
          await page.waitForTimeout(350);
          const distOpen = await page.evaluate(() => {
            const s = document.querySelector('.scroller');
            return s.scrollHeight - s.scrollTop - s.clientHeight;
          });
          assert.ok(distOpen <= 4, `${vp.id}-${colorScheme}: stays pinned at bottom on overview open (${distOpen}px)`);
          await closeOverview(page);
          await dock.waitFor({ state: 'detached' });
          await page.waitForTimeout(350);
          const distClose = await page.evaluate(() => {
            const s = document.querySelector('.scroller');
            return s.scrollHeight - s.scrollTop - s.clientHeight;
          });
          assert.ok(distClose <= 4, `${vp.id}-${colorScheme}: stays pinned at bottom on overview close (${distClose}px)`);

          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    }

    // Mobile viewports remain unaffected with zero horizontal overflow in both themes.
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme });
      await context.addInitScript((mode) => localStorage.setItem('calli.appearance', JSON.stringify({ mode, palette: 'pure' })), colorScheme);
      const page = await context.newPage();
      try {
        await openUi(page, daemon);
        await page.locator('.menu-btn').click();
        await page.locator('.thread-item', { hasText: '宽屏栏宽与锚点验收' }).click();
        await page.locator('.thread').waitFor();
        await page.waitForTimeout(400);
        const mobileThread = await rect(page, '.thread');
        assert.ok(mobileThread.left >= 0 && mobileThread.right <= 390, `phone-${colorScheme}: thread fits in viewport (${JSON.stringify(mobileThread)})`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `phone-${colorScheme}: no horizontal overflow`);
        if (shots) await page.screenshot({ path: join(shots, `adaptive-phone-${colorScheme}.png`) });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    await daemon.stop();
  }
});
