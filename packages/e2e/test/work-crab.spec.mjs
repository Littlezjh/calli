// While a turn runs, the logo crab paces in front of the line that says so, on the "working" line
// and on the line that waits for the agent's first word. When the turn ends the crab steps aside,
// and the line sits exactly where a turn that was never watched running has it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startDaemon, openUi, api, launchBrowser } from '../harness.mjs';

let daemon, browser;
const shots = process.env.CALLI_E2E_SHOTS_DIR;

// How far right the text of the line stands, in CSS pixels, while the crab is in front of it:
// the crab's lane and the line's own gap. The line is set smaller on a desktop.
const LAYOUTS = [
  { device: 'phone', mobile: true, viewport: { width: 390, height: 844 }, shift: 62, still: 29.6 },
  { device: 'desktop', mobile: false, viewport: { width: 1280, height: 900 }, shift: 56, still: 27 },
];

before(async () => {
  // The agent holds its first word back for four seconds, so the waiting line is there to be seen.
  daemon = await startDaemon({ FAKE_PI_FIRST_OUTPUT_DELAY_MS: '4000' });
  browser = await launchBrowser();
  if (shots) mkdirSync(shots, { recursive: true });
});
after(async () => { await browser?.close(); await daemon?.stop(); });

/** How the line and its crab sit, measured from the line's own left edge. */
const line = (row) => row.evaluate((el) => {
  const toggle = el.querySelector('.work-toggle');
  const label = toggle?.querySelector('.work-label');
  const crab = toggle?.querySelector('.work-crab-svg');
  const box = (node) => node.getBoundingClientRect();
  const scroller = document.querySelector('.scroller');
  return {
    text: label?.textContent ?? '',
    textX: label ? box(label).left - box(toggle).left : null,
    crab: !!crab,
    crabX: crab ? box(crab).left : null,
    crabY: crab ? box(crab).top : null,
    moving: crab ? crab.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length : 0,
    sideways: document.documentElement.scrollWidth > innerWidth || scroller.scrollWidth > scroller.clientWidth + 1,
  };
});

/** How far the crab moved between two looks a moment apart. */
async function pace(row) {
  const first = await line(row);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const later = await line(row);
  return Math.max(Math.abs(first.crabX - later.crabX), Math.abs(first.crabY - later.crabY));
}

async function openThread(page, title, mobile) {
  await openUi(page, daemon);
  // On phones the list is a drawer: it opens first.
  if (mobile) await page.locator('.menu-btn').click();
  await page.locator('.thread-item', { hasText: title }).click();
}

async function say(page, text) {
  await page.locator('.composer textarea').fill(text);
  await page.getByRole('button', { name: '发送', exact: true }).click();
}

/** The line of the turn that is running now, which is the last work line of the thread. */
const working = (page) => page.locator('.row.work').last();

const near = (value, expected, what) => assert.ok(Math.abs(value - expected) < 1, `${what}: ${value.toFixed(2)}px, expected ${expected}px`);
const backAtTheEdge = (state) => near(state.textX, 0, 'the text is back at the left edge');

for (const { device, mobile, viewport, shift } of LAYOUTS) {
  for (const colorScheme of ['light', 'dark']) {
    test(`the crab paces in front of a running line and steps aside when the turn ends (${device} ${colorScheme})`, { timeout: 120000 }, async () => {
      const title = `螃蟹 ${device} ${colorScheme}`;
      const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, colorScheme });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await api(daemon, '/api/threads', { method: 'POST', body: JSON.stringify({ agent: 'pi', cwd: daemon.workdir, title }) });
        await openThread(page, title, mobile);
        const shot = (name) => shots && page.screenshot({ path: join(shots, `crab-${device}-${colorScheme}-${name}.png`) });

        // Before the agent's first word: the waiting line carries the crab too.
        await say(page, 'wait-first 先等一等');
        const waiting = page.locator('.row.turn-waiting');
        await waiting.locator('.work-crab').waitFor();
        const held = await line(waiting);
        assert.match(held.text, /^(正在准备|等待响应) · .+$/);
        assert.ok(held.crab && held.moving > 0, 'the crab paces on the waiting line');
        near(held.textX, shift, 'the waiting text stands further right');
        await page.locator('.work-crab').waitFor({ state: 'detached', timeout: 10000 });
        assert.equal(await page.locator('.work-crab').count(), 0, 'no crab is left once the agent has answered');

        // Running: the crab is there and moves, and the text has made room for its lane.
        await say(page, 'forkflow 看螃蟹走路');
        const running = working(page);
        await running.locator('.work-toggle', { hasText: /· [1-9]\d* 步/ }).waitFor();
        const live = await line(running);
        assert.match(live.text, /^工作中 · .+$/);
        assert.ok(live.crab && live.moving > 0, 'the crab is in front of the working line, animated');
        near(live.textX, shift, 'the working text stands further right');
        assert.ok(await pace(running) > 0.5, 'the crab moves across its lane');
        assert.equal(live.sideways, false, 'the crab does not push the page sideways');
        await shot('running');

        // Done: it leaves, and the text is back at the left edge.
        await running.locator('.work-toggle', { hasText: '用时' }).waitFor({ timeout: 15000 });
        await running.locator('.work-crab').waitFor({ state: 'detached', timeout: 5000 });
        const done = await line(running);
        assert.equal(done.crab, false, 'a finished turn has no crab');
        backAtTheEdge(done);
        await shot('done');

        // Opened again, the turn was never seen running: no crab, same place.
        await page.reload();
        await openThread(page, title, mobile);
        await page.locator('.row.work .work-label').first().waitFor();
        assert.equal(await page.locator('.work-crab').count(), 0, 'a reopened, finished turn shows no crab');
        assert.equal(await page.locator('.row.work').count(), 2, 'both turns are there as work lines');
        for (const row of await page.locator('.row.work').all()) backAtTheEdge(await line(row));

        // Stopped by hand: the turn is over, so the crab leaves as well.
        await say(page, 'forkflow 中途停下');
        const stopped = working(page);
        await stopped.locator('.work-crab').waitFor();
        await page.waitForTimeout(800);
        assert.ok((await line(stopped)).crab);
        await page.getByRole('button', { name: '停止', exact: true }).click();
        await stopped.locator('.work-crab').waitFor({ state: 'detached', timeout: 5000 });
        const halted = await line(stopped);
        assert.match(halted.text, /停止/);
        assert.equal(halted.crab, false, 'a stopped turn has no crab');
        backAtTheEdge(halted);

        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }
}

for (const { device, mobile, viewport, still } of LAYOUTS) {
  test(`with less motion asked for, the crab stands still and takes only the room it needs (${device})`, { timeout: 90000 }, async () => {
    const title = `螃蟹 少动 ${device}`;
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
    try {
      const page = await context.newPage();
      await api(daemon, '/api/threads', { method: 'POST', body: JSON.stringify({ agent: 'pi', cwd: daemon.workdir, title }) });
      await openThread(page, title, mobile);
      await say(page, 'forkflow 站着不动');
      const running = working(page);
      await running.locator('.work-toggle', { hasText: /· [1-9]\d* 步/ }).waitFor();
      const calm = await line(running);
      assert.ok(calm.crab, 'the crab is there all the same');
      assert.equal(calm.moving, 0, 'nothing of it is animated');
      assert.ok(await pace(running) < 0.5, 'it stays where it is');
      near(calm.textX, still, 'the text stands only a crab\'s width further right');
      if (shots) await page.screenshot({ path: join(shots, `crab-${device}-still.png`) });
      await running.locator('.work-crab').waitFor({ state: 'detached', timeout: 15000 });
      backAtTheEdge(await line(running));
    } finally { await context.close(); }
  });
}
