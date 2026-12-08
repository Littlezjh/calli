import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startDaemon, launchBrowser, openUi, api } from '../harness.mjs';

test('priority mode bubbles topics with unread forks (including done parents), peeks active branches, and expands the rest on click', { timeout: 120_000 }, async () => {
  const daemon = await startDaemon();
  const browser = await launchBrowser();
  try {
    const post = async (title) =>
      (await api(daemon, '/api/threads', { method: 'POST', body: JSON.stringify({ agent: 'pi', cwd: daemon.workdir, title }) })).json();

    const todayPlain = await post('今日普通话题');
    const oldTopic = await post('架构迁移主话题');
    const unreadFork = await post('评审意见汇总');
    const hist1 = await post('历史分支 1');
    const hist2 = await post('历史分支 2');
    const hist3 = await post('历史分支 3');
    const hist4 = await post('历史分支 4');
    const doneParent = await post('已完成父话题');
    const doneParentFork = await post('已完成父话题的未读分支');
    const teamLead = await post('协作主控');
    await api(daemon, `/api/threads/${teamLead.id}/coordination`, { method: 'POST', body: '{}' });
    const spawnDirective = Buffer.from(JSON.stringify({
      args: ['spawn', '--agent', 'pi', '--name', 'worker', '--message-file', '-', '--request-id', 'prio-team-1'],
      text: '子成员完成汇报',
    })).toString('base64');
    await api(daemon, `/api/threads/${teamLead.id}/turns`, { method: 'POST', body: JSON.stringify({ text: `CALLI_COMMAND:${spawnDirective}` }) });
    let teamMember = null;
    for (let i = 0; i < 150; i++) {
      const view = await (await api(daemon, `/api/threads/${teamLead.id}/coordination`)).json();
      if (view.members?.length) {
        const m = await (await api(daemon, `/api/threads/${view.members[0].id}`)).json();
        if (m.status === 'idle') { teamMember = m; break; }
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.ok(teamMember, 'spawned team member finished');
    for (let i = 0; i < 150; i++) {
      const leadState = await (await api(daemon, `/api/threads/${teamLead.id}`)).json();
      if (leadState.status === 'idle') break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const now = Date.now();
    const iso = (ms) => new Date(ms).toISOString();
    const daysAgo = (d) => iso(now - d * 86400_000);

    const db = new DatabaseSync(join(daemon.dataDir, 'hub.db'));
    // Age old topics into "过去 7 天", attach forks, mark unread forks & done parent.
    db.prepare('UPDATE threads SET updated_at = ?, unread = 0 WHERE id = ?').run(iso(now - 30 * 60_000), todayPlain.id);
    db.prepare('UPDATE threads SET updated_at = ?, unread = 0 WHERE id = ?').run(daysAgo(5), oldTopic.id);
    db.prepare('UPDATE threads SET forked_from = ?, fork_group = ?, fork_kind = ?, unread = 1, updated_at = ? WHERE id = ?')
      .run(oldTopic.id, oldTopic.id, 'handoff', iso(now - 60_000), unreadFork.id);
    for (const [idx, h] of [hist1, hist2, hist3, hist4].entries()) {
      db.prepare('UPDATE threads SET forked_from = ?, fork_group = ?, fork_kind = ?, unread = 0, updated_at = ? WHERE id = ?')
        .run(oldTopic.id, oldTopic.id, idx % 2 === 0 ? 'handoff' : 'fork', daysAgo(idx + 1), h.id);
    }
    db.prepare('UPDATE threads SET updated_at = ?, done_at = ?, unread = 0 WHERE id = ?').run(daysAgo(3), daysAgo(3), doneParent.id);
    db.prepare('UPDATE threads SET forked_from = ?, fork_group = ?, fork_kind = ?, unread = 1, updated_at = ? WHERE id = ?')
      .run(doneParent.id, doneParent.id, 'fork', iso(now - 120_000), doneParentFork.id);

    // Team collaboration: finished non-waiting member must NOT bubble its lead into Priority.
    db.prepare('UPDATE threads SET updated_at = ?, unread = 0 WHERE id = ?').run(daysAgo(4), teamLead.id);
    db.prepare('UPDATE threads SET updated_at = ?, unread = 1 WHERE id = ?').run(iso(now - 90_000), teamMember.id);
    db.close();

    const shotDir = process.env.CALLI_PRIORITY_FORK_SHOTS;

    for (const mobile of [false, true]) {
      for (const theme of ['light', 'dark']) {
        // Reset unread flags before each viewport/theme pass.
        const rdb = new DatabaseSync(join(daemon.dataDir, 'hub.db'));
        rdb.prepare('UPDATE threads SET unread = 1 WHERE id IN (?, ?)').run(unreadFork.id, doneParentFork.id);
        rdb.close();

        const context = await browser.newContext({
          viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 820 },
          isMobile: mobile,
          hasTouch: mobile,
          colorScheme: theme,
        });
        await context.addInitScript((mode) => {
          localStorage.setItem('calli.appearance', JSON.stringify({ mode, palette: 'paper' }));
        }, theme);
        const page = await context.newPage();
        page.setDefaultTimeout(12_000);
        const errors = [];
        page.on('pageerror', (err) => errors.push(err.message));

        await openUi(page, daemon);
        if (mobile) await page.getByRole('button', { name: '打开线程列表', exact: true }).click();

        // Turn on Priority / Activity mode (bell button).
        const bell = page.locator('.sidebar-top .activity-btn');
        await bell.waitFor();
        if ((await bell.getAttribute('aria-pressed')) !== 'true') await bell.click();

        const priorityGroup = page.locator('.thread-groups.activity .thread-group[aria-label="优先级"]');
        await priorityGroup.waitFor();

        // Both oldTopic and doneParent surface in Priority; teamLead (finished non-waiting member) does NOT.
        await priorityGroup.locator('.thread-row', { hasText: '架构迁移主话题' }).waitFor();
        await priorityGroup.locator('.thread-row', { hasText: '已完成父话题' }).waitFor();
        await priorityGroup.locator('.thread-note.parent-done', { hasText: '父话题已完成' }).waitFor();
        assert.equal(await priorityGroup.locator('.thread-row', { hasText: '协作主控' }).count(), 0, 'finished non-waiting team member must not bubble lead into priority');

        // Peek mode: unread fork is visible right away; 4 quiet branches are collapsed behind "展开其余 4 条分支".
        const oldCard = priorityGroup.locator('.handover-group', { hasText: '架构迁移主话题' });
        await oldCard.locator('.handover-member', { hasText: '评审意见汇总' }).waitFor();
        assert.equal(await oldCard.locator('.handover-member', { hasText: '历史分支 1' }).count(), 0, 'quiet history forks stay folded in peek mode');
        const peekBtn = oldCard.locator('.fork-peek-more', { hasText: '展开其余 4 条分支' });
        await peekBtn.waitFor();

        // Done parent's active fork is visible immediately too, not hidden in the done pill.
        await priorityGroup.locator('.handover-member', { hasText: '已完成父话题的未读分支' }).waitFor();

        // Check geometry: zero horizontal overflow and healthy mobile touch target height.
        const geom = await page.evaluate((isMob) => {
          const btn = document.querySelector('.fork-peek-more');
          const r = btn?.getBoundingClientRect();
          return {
            overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
            peekHeight: r ? Math.round(r.height) : 0,
            isMob,
          };
        }, mobile);
        assert.equal(geom.overflow, false, `no horizontal overflow (${mobile ? 'phone' : 'desktop'}/${theme})`);
        if (mobile) assert.ok(geom.peekHeight >= 32, `mobile peek button height should be >= 32px, got ${geom.peekHeight}`);

        if (shotDir) {
          await page.waitForTimeout(200);
          await page.screenshot({ path: join(shotDir, `priority-fork-${mobile ? 'phone' : 'desktop'}-${theme}.png`), animations: 'disabled' });
        }

        // Clicking "展开其余 4 条分支" reveals all 4 quiet branches.
        await peekBtn.click();
        await oldCard.locator('.handover-member', { hasText: '历史分支 1' }).waitFor();
        assert.equal(await oldCard.locator('.fork-peek-more').count(), 0);

        // Selecting the unread fork clears unread -> parent moves smoothly to "今天" (not back to 过去 7 天).
        await oldCard.locator('.handover-member', { hasText: '评审意见汇总' }).click();
        if (mobile) await page.getByRole('button', { name: '打开线程列表', exact: true }).click();
        const todayGroup = page.locator('.thread-groups.activity .thread-group[aria-label="今天"]');
        await todayGroup.locator('.thread-row', { hasText: '架构迁移主话题' }).waitFor();
        assert.equal(await priorityGroup.locator('.thread-row', { hasText: '架构迁移主话题' }).count(), 0);

        assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await daemon.stop();
  }
});
