import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startDaemon, launchBrowser, openUi, api } from '../harness.mjs';

test('sidebar done fold sits as a same-row glass pill beside settings and opens an upward popover', { timeout: 90000 }, async () => {
  const daemon = await startDaemon();
  const browser = await launchBrowser();
  try {
    const active = await (await api(daemon, '/api/threads', { method: 'POST', body: JSON.stringify({ agent: 'pi', cwd: daemon.workdir, title: '进行中对话' }) })).json();
    const finished = await (await api(daemon, '/api/threads', { method: 'POST', body: JSON.stringify({ agent: 'pi', cwd: daemon.workdir, title: '已归档历史任务' }) })).json();
    await api(daemon, `/api/threads/${finished.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
    assert.ok(active.id && finished.id);

    for (const mobile of [false, true]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 820 }, isMobile: mobile, hasTouch: mobile, colorScheme: theme });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      const errors = []; page.on('pageerror', err => errors.push(err.message));
      await openUi(page, daemon);
      if (mobile) await page.getByRole('button', { name: '打开线程列表', exact: true }).click();

      if (mobile) {
        await page.locator('.sidebar-float .mobile-dock').waitFor();
        assert.equal(await page.locator('.done-fold-popover').count(), 0, 'done popover starts closed');
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
        assert.equal(overflow, false, 'no horizontal overflow');

        await page.locator('.mobile-dock-more').click();
        await page.getByRole('menuitem', { name: /已完成/ }).click();
        const pop = page.locator('.done-fold-popover');
        await pop.waitFor();
        await pop.locator('.thread-item', { hasText: '已归档历史任务' }).waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await pop.count(), 0, 'Escape dismisses done popover');

        await page.locator('.mobile-dock-more').click();
        await page.getByRole('menuitem', { name: /已完成/ }).click();
        await pop.locator('.thread-item', { hasText: '已归档历史任务' }).click();
        assert.equal(await pop.count(), 0, 'selecting a done thread closes popover');
        assert.deepEqual(errors, []);
        await context.close();
        continue;
      }

      const pill = page.locator('.sidebar-float .done-fold-pill');
      await pill.waitFor();
      assert.equal(await page.locator('.done-fold-popover').count(), 0, 'done popover starts closed');

      const geom = await page.evaluate(() => {
        const p = document.querySelector('.sidebar-float .done-fold-pill').getBoundingClientRect();
        const s = document.querySelector('.sidebar-float .round-btn').getBoundingClientRect();
        const sb = document.querySelector('.sidebar-inner').getBoundingClientRect();
        return {
          pillBottom: sb.bottom - p.bottom,
          settingsBottom: sb.bottom - s.bottom,
          centerDelta: Math.abs((p.top + p.height / 2) - (s.top + s.height / 2)),
          overlap: p.right > s.left + 1,
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      });
      assert.ok(geom.centerDelta <= 2, `done pill aligns on the same row as settings, delta=${geom.centerDelta}`);
      assert.ok(geom.pillBottom < 40, `done pill sits near bottom edge with no dead gap, bottom=${geom.pillBottom}`);
      assert.equal(geom.overlap, false, 'done pill never overlaps settings button');
      assert.equal(geom.overflow, false, 'no horizontal overflow');

      // Open popover, check done item is visible, dismiss with Escape, reopen and select it.
      await pill.click();
      const pop = page.locator('.done-fold-popover');
      await pop.waitFor();
      await pop.locator('.thread-item', { hasText: '已归档历史任务' }).waitFor();
      await page.keyboard.press('Escape');
      assert.equal(await pop.count(), 0, 'Escape dismisses done popover');

      await pill.click();
      await pop.locator('.thread-item', { hasText: '已归档历史任务' }).click();
      assert.equal(await pop.count(), 0, 'selecting a done thread closes popover');
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally {
    await browser.close();
    await daemon.stop();
  }
});

test('scrolled agent stack chips stay behind the floating done pill on desktop and phone', { timeout: 90000 }, async () => {
  const daemon = await startDaemon();
  const browser = await launchBrowser();
  try {
    const threads = [];
    for (let i = 0; i < 26; i++) {
      threads.push(await (await api(daemon, '/api/threads', { method: 'POST', body: JSON.stringify({ agent: 'agy', cwd: daemon.workdir, title: `列表话题 ${i + 1}` }) })).json());
    }
    const finished = await (await api(daemon, '/api/threads', { method: 'POST', body: JSON.stringify({ agent: 'agy', cwd: daemon.workdir, title: '已完成归档' }) })).json();
    await api(daemon, `/api/threads/${finished.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });

    const db = new DatabaseSync(join(daemon.dataDir, 'hub.db'));
    db.prepare('UPDATE threads SET forked_from = ?, fork_group = ?, fork_kind = ? WHERE id = ?').run(threads[4].id, threads[4].id, 'fork', threads[5].id);
    db.close();

    for (const mobile of [false, true]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 820 }, isMobile: mobile, hasTouch: mobile, colorScheme: theme });
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      await openUi(page, daemon);
      if (mobile) await page.getByRole('button', { name: '打开线程列表', exact: true }).click();

      await page.locator(mobile ? '.sidebar-float .mobile-dock' : '.sidebar-float .done-fold-pill').waitFor();
      await page.locator('.stack-chip').first().waitFor();

      const hit = await page.evaluate(async (isMobile) => {
        const scroll = document.querySelector('.sidebar-scroll');
        const pill = document.querySelector(isMobile ? '.sidebar-float .mobile-dock' : '.sidebar-float .done-fold-pill');
        const chip = document.querySelector('.stack-chip');
        const pillRect = pill.getBoundingClientRect();
        const chipRect0 = chip.getBoundingClientRect();
        scroll.scrollTop += (chipRect0.top + chipRect0.height / 2) - (pillRect.top + pillRect.height / 2);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const chipRect = chip.getBoundingClientRect();
        const cx = chipRect.left + chipRect.width / 2;
        const cy = chipRect.top + chipRect.height / 2;
        const top = document.elementFromPoint(cx, cy);
        return {
          overlapsVertically: chipRect.top < pillRect.bottom && chipRect.bottom > pillRect.top,
          topInsideFloat: Boolean(top?.closest('.sidebar-float')),
          topInsidePill: Boolean(top?.closest('.done-fold-pill, .mobile-dock')),
          topInsideChip: Boolean(top?.closest('.stack-chip')),
          topClass: top?.className || top?.tagName || '',
        };
      }, mobile);
      assert.equal(hit.overlapsVertically, true, `chip should align vertically with floating bar (${mobile ? 'phone' : 'desktop'}/${theme})`);
      assert.equal(hit.topInsideFloat, true, `floating sidebar bar must paint above scrolled stack-chip, got ${hit.topClass}`);
      if (!mobile) assert.equal(hit.topInsidePill, true, `desktop done pill must paint above scrolled stack-chip, got ${hit.topClass}`);
      assert.equal(hit.topInsideChip, false, `stack-chip must not paint on top of floating sidebar bar`);
      await context.close();
    }
  } finally {
    await browser.close();
    await daemon.stop();
  }
});
