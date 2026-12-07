import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startDaemon, launchBrowser, openUi, api } from '../harness.mjs';

/** Builds a realistic 120-bar long turn trace (like a heavy agy run) to verify timeline capping. */
function makeLongTrace(threadId, cwd) {
  const origin = Date.parse('2026-12-04T14:03:38.000Z');
  const steps = [
    {
      kind: 'user',
      ts: new Date(origin).toISOString(),
      text: '帮我看看我最近做的哪些工作，可以整理成一份清晰的进展总结。',
    },
  ];
  const segments = [];
  for (let i = 0; i < 40; i++) {
    const segStart = origin + i * 25_000 + 500;
    const firstOut = segStart + 1_200;
    const segEnd = segStart + 5_000;
    const reqStepIdx = steps.length + 1;
    steps.push({
      kind: 'request',
      ts: new Date(segStart).toISOString(),
      endTs: new Date(segEnd).toISOString(),
      model: 'gemini-4-neon',
      tokens: { input: 240_000, output: 2_000 },
    });
    segments.push({
      start: new Date(segStart).toISOString(),
      firstOutput: new Date(firstOut).toISOString(),
      end: new Date(segEnd).toISOString(),
      source: 'native',
      outputTokens: 2_000,
      steps: [reqStepIdx],
    });
    for (let j = 0; j < 2; j++) {
      const toolStart = segEnd + j * 4_000 + 300;
      const toolEnd = toolStart + 2_500;
      steps.push({
        kind: 'tool',
        ts: new Date(toolStart).toISOString(),
        endTs: new Date(toolEnd).toISOString(),
        tool: 'read_file',
        title: `read_file #${i * 2 + j + 1}`,
        input: `{"path": "docs/note-${i}-${j}.md"}`,
        output: 'ok',
        status: 'completed',
      });
    }
  }
  const endedAt = new Date(origin + 40 * 25_000 + 12_000).toISOString();
  steps.push({
    kind: 'assistant',
    ts: endedAt,
    text: '整理完成，以上是近期工作汇总。',
  });
  return {
    threadId,
    turnId: 'turn-long-2',
    title: '帮我看看我最近做的哪些工作，可以整理成一份清晰的进展总结。',
    agent: 'claude',
    cwd,
    models: ['gemini-4-neon'],
    status: 'done',
    startedAt: new Date(origin).toISOString(),
    endedAt,
    steps,
    segments,
    totals: { tools: 80, mcp: 0, requests: 40, input: 9_600_000, output: 80_000 },
    turns: [
      { turnId: 'turn-long-1', ts: new Date(origin - 60_000).toISOString() },
      { turnId: 'turn-long-2', ts: new Date(origin).toISOString() },
    ],
  };
}

test('bell pressed state, mobile vertical nav, capped long trace timeline, and default-collapsed right rail', { timeout: 120000 }, async () => {
  const daemon = await startDaemon();
  const browser = await launchBrowser();
  try {
    const made = await (await api(daemon, '/api/threads', {
      method: 'POST',
      body: JSON.stringify({ agent: 'claude', cwd: daemon.workdir, title: '长轨迹与交互验证' }),
    })).json();
    const finished = await (await api(daemon, '/api/threads', {
      method: 'POST',
      body: JSON.stringify({ agent: 'claude', cwd: daemon.workdir, title: '已完成示例话题' }),
    })).json();
    await api(daemon, `/api/threads/${finished.id}`, { method: 'PATCH', body: JSON.stringify({ done: true }) });
    const longTrace = makeLongTrace(made.id, daemon.workdir);
    const shotsDir = process.env.CALLI_E2E_SHOTS_DIR || '';
    if (shotsDir) mkdirSync(shotsDir, { recursive: true });
    const shot = async (page, name) => {
      if (shotsDir) await page.screenshot({ animations: 'disabled', path: join(shotsDir, name) });
    };

    for (const mobile of [false, true]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        isMobile: mobile,
        hasTouch: mobile,
        colorScheme: theme,
      });
      await context.addInitScript((mode) => {
        localStorage.setItem('calli.appearance', JSON.stringify({ mode, palette: 'graphite' }));
        // Simulate a previously collapsed file tree so we prove opening directory never renders blank!
        localStorage.setItem('calli.files.tree', '0');
      }, theme);
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      await page.route(`**/api/threads/${made.id}/trace*`, (route) => route.fulfill({ json: longTrace }));
      await page.route(`**/api/threads/${made.id}/system-prompt*`, (route) => route.fulfill({
        json: { text: 'You are a helpful coding assistant.', source: 'claude transcript' },
      }));

      await openUi(page, daemon);
      if (mobile) await page.getByRole('button', { name: '打开线程列表', exact: true }).click();

      // 1. Mobile keeps vertical top nav + bottom float (no bottom tab dock).
      if (mobile) {
        await page.locator('.sidebar-scroll .side-nav').waitFor();
        assert.equal(await page.locator('.mobile-dock').count(), 0, 'mobile dock removed');
        await page.locator('.sidebar-float .new-thread').waitFor();
        await page.locator('.sidebar-float .round-btn[aria-label="配置"]').waitFor();
      }

      // 2. Activity bell shows unmistakable pressed-in state on desktop & mobile, light & dark.
      const bell = page.locator('.sidebar-top-actions .activity-btn');
      await bell.waitFor();
      if ((await bell.getAttribute('aria-pressed')) === 'true') await bell.click();
      const offStyle = await bell.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, shadow: s.boxShadow };
      });
      await shot(page, `sidebar-bell-off-${mobile ? 'phone' : 'desktop'}-${theme}.png`);
      await bell.click();
      assert.equal(await bell.getAttribute('aria-pressed'), 'true');
      const onStyle = await bell.evaluate((el) => {
        const s = getComputedStyle(el);
        return { bg: s.backgroundColor, shadow: s.boxShadow };
      });
      assert.notEqual(onStyle.bg, offStyle.bg, `bell active bg should visibly change (${mobile ? 'phone' : 'desktop'}/${theme})`);
      assert.match(onStyle.shadow, /inset/, `bell active state should render recessed inset shadow (${mobile ? 'phone' : 'desktop'}/${theme})`);
      await shot(page, `sidebar-bell-on-${mobile ? 'phone' : 'desktop'}-${theme}.png`);
      // Restore off state so thread list is standard.
      await bell.click();

      // Open our thread.
      await page.locator('.thread-row', { hasText: '长轨迹与交互验证' }).click();

      // 3. Desktop RightRail is expanded directly (no collapse toggle), owns Overview (removed from topbar),
      //    opens populated directory even when calli.files.tree==='0', and opens trace.
      if (!mobile) {
        assert.equal(await page.locator('.topbar-overview').count(), 0, 'overview button moved out of wide desktop topbar');
        const rail = page.locator('.right-rail');
        await rail.waitFor();
        assert.equal(await page.locator('.right-rail-toggle').count(), 0, 'right rail has no collapse toggle');
        await page.locator('.right-rail-overview').waitFor();
        await shot(page, `right-rail-desktop-${theme}.png`);

        // Open Overview from RightRail and close it with its own close button.
        await page.locator('.right-rail-overview').click();
        const ovDock = page.locator('.overview-panel.overview-dock');
        await ovDock.waitFor();
        await ovDock.locator('.thread-overview[data-ready="true"]').waitFor();
        await shot(page, `overview-dock-desktop-${theme}.png`);
        await ovDock.locator('.overview-close').click();
        await ovDock.waitFor({ state: 'detached' });
        await rail.waitFor();

        // Open folder browser while calli.files.tree==='0': must show populated tree, never blank!
        await page.locator('.right-rail button[aria-label="浏览文件夹"]').click();
        const filesPanel = page.locator('.files-panel');
        await filesPanel.waitFor();
        await filesPanel.locator('.files-tree').waitFor();
        assert.equal(await filesPanel.locator('.files-actions button[aria-label="文件树"]').count(), 0, 'tree cannot be collapsed into blank pane when no file is open');
        await shot(page, `files-dir-desktop-${theme}.png`);
        await filesPanel.locator('button[aria-label="关闭文件"]').click();
        await filesPanel.waitFor({ state: 'detached' });

        await page.locator('.right-rail button[aria-label="轨迹"]').click();
      } else {
        await page.locator('.topbar-overview').click();
        await page.locator('.overview-panel .overview-trace').click();
        await page.locator('.overview-details-page .overview-trace').click();
      }

      // 4. Long-turn TracePanel (120 bars) keeps .ov-plot capped and shows filters + prompt immediately.
      await page.locator('.ov-plot.scrollable').waitFor();
      await page.locator('.trace-step.user .trace-text').waitFor();
      const traceGeom = await page.evaluate(() => {
        const scroll = document.querySelector('.trace-scroll');
        const ovWrap = document.querySelector('.ov-wrap');
        const plot = document.querySelector('.ov-plot');
        const tools = document.querySelector('.trace-tools');
        const promptText = document.querySelector('.trace-step.user .trace-text');
        const sr = scroll.getBoundingClientRect();
        const wr = ovWrap.getBoundingClientRect();
        const pr = plot.getBoundingClientRect();
        const tr = tools.getBoundingClientRect();
        const ur = promptText.getBoundingClientRect();
        return {
          plotHeight: pr.height,
          plotScrolls: plot.scrollHeight > plot.clientHeight + 50,
          ovCoversLessThanHalf: wr.height < sr.height * 0.65,
          toolsVisible: tr.top >= wr.bottom - 1 && tr.bottom <= sr.bottom + 1,
          promptVisible: ur.top >= wr.bottom - 1 && ur.top < sr.bottom,
          promptHasText: promptText.textContent.includes('帮我看看我最近做的哪些工作'),
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      });
      assert.ok(traceGeom.plotHeight <= (mobile ? 132 : 172), `ov-plot capped (${traceGeom.plotHeight}px)`);
      assert.equal(traceGeom.plotScrolls, true, '120-bar timeline scrolls inside .ov-plot');
      assert.equal(traceGeom.ovCoversLessThanHalf, true, 'sticky .ov-wrap leaves room for steps');
      assert.equal(traceGeom.toolsVisible, true, 'filter bar visible immediately under timeline');
      assert.equal(traceGeom.promptVisible, true, 'user prompt content visible immediately without scrolling');
      assert.equal(traceGeom.promptHasText, true, 'user prompt text rendered');
      assert.equal(traceGeom.overflow, false, 'no horizontal overflow in trace panel');

      // System prompt row also expands cleanly when supported.
      const sysBtn = page.locator('.trace-step.system .trace-step-head');
      await sysBtn.waitFor();
      await shot(page, `trace-long-${mobile ? 'phone' : 'desktop'}-${theme}.png`);
      await sysBtn.click();
      await page.locator('.trace-step.system .trace-text', { hasText: 'You are a helpful coding assistant.' }).waitFor();

      assert.deepEqual(errors, [], `no pageerror (${mobile ? 'phone' : 'desktop'}/${theme})`);
      await context.close();
    }
  } finally {
    await browser.close();
    await daemon.stop();
  }
});
