import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startDaemon, openUi, launchBrowser, repoRoot } from '../harness.mjs';

const label = '项目 Advisor / SystemOne 实验交接：换机器恢复与继续操作';
const destination = 'https://docs.example.com/docx/handover';

/** What the page paints a link, inline code, the words of a tool row and its open button with. */
const colours = (page) => page.evaluate(() => {
  const of = (selector) => document.querySelector(selector) && getComputedStyle(document.querySelector(selector)).color;
  const probe = document.createElement('span');
  probe.style.color = 'var(--link)';
  document.body.append(probe);
  const link = getComputedStyle(probe).color;
  probe.remove();
  const path = document.querySelector('.row.assistant .markdown a.file-link');
  return { link, path: of('.row.assistant .markdown a.file-link'), code: of('.row.assistant .markdown code'), title: of('.step-title'), open: of('.step-open'), underline: getComputedStyle(path).textDecorationLine };
});

test('document links open externally without file requests; literal URLs and local files still work in every viewport and theme', { timeout: 120_000 }, async () => {
  let daemon, browser;
  try {
    daemon = await startDaemon({}, { agents: [{ id: 'pi', adapter: 'pi', command: ['fake-pi'] }] });
    const { Store } = await import(join(repoRoot, 'daemon', 'dist', 'store.js'));
    const localFile = join(daemon.workdir, 'handover.md');
    writeFileSync(localFile, '# Local handover\n\nRestore the code first.\n');
    const store = new Store(daemon.dataDir);
    try {
      store.createThread({ id: 'links', agent: 'pi', cwd: daemon.workdir, title: '链接回归', permissionMode: 'auto_edit', model: null, effort: null });
      store.appendEvent('links', 'reply', 'turn.started', { text: '查看交接文档', imported: true });
      store.appendEvent('links', 'reply', 'message.delta', { text: [
        `交接文档：[${label}](${destination})。`,
        '**https://docs.example.com/run/**（进程）',
        'www.docs.example.com/help，继续。',
        `[本地文件：恢复步骤](${localFile})`,
      ].join('\n\n') });
      store.appendEvent('links', 'reply', 'turn.done', { stopReason: 'end_turn', imported: true });
    } finally { store.close(); }
    browser = await launchBrowser();
    for (const mobile of [false, true]) for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile, colorScheme });
      try {
        await context.addInitScript(() => localStorage.setItem('calli_onboard_dismissed', '1'));
        // External navigation is real, but its response is local and deterministic.
        await context.route('**://docs.example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Document opened</p>' }));
        const page = await context.newPage();
        const fileRequests = [], errors = [];
        page.on('request', request => {
          if (/\/(?:text|image)\?/.test(request.url())) fileRequests.push(new URL(request.url()).searchParams.get('path'));
        });
        page.on('pageerror', error => errors.push(error.message));
        await openUi(page, daemon);
        await page.goto(`${daemon.base}/#/thread/links`);
        const answer = page.locator('.row.assistant .markdown');
        const link = answer.getByRole('link', { name: label, exact: true });
        await link.waitFor();
        assert.equal(await link.textContent(), label);
        assert.equal(await link.getAttribute('href'), destination);
        assert.equal(await link.getAttribute('target'), '_blank');
        assert.equal(await link.getAttribute('role'), null);
        const originalPage = page.url();
        const popupPromise = page.waitForEvent('popup');
        await link.click();
        const popup = await popupPromise;
        await popup.getByText('Document opened', { exact: true }).waitFor();
        assert.equal(popup.url(), destination);
        assert.equal(await popup.evaluate(() => window.opener === null), true);
        await popup.close();
        assert.equal(page.url(), originalPage);
        assert.deepEqual(fileRequests, [], 'an external document never enters the local-file API');
        assert.equal(await page.locator('.file-link-note').count(), 0);
        assert.equal(await answer.locator('strong a').getAttribute('href'), 'https://docs.example.com/run/');
        assert.equal(await answer.getByRole('link', { name: 'www.docs.example.com/help', exact: true }).getAttribute('href'), 'http://www.docs.example.com/help');
        assert.ok((await answer.textContent()).includes('（进程）'));
        assert.ok(!(await answer.textContent()).includes('**'));
        if (process.env.CALLI_E2E_SHOTS_DIR) {
          mkdirSync(process.env.CALLI_E2E_SHOTS_DIR, { recursive: true });
          await page.screenshot({ animations: 'disabled', path: join(process.env.CALLI_E2E_SHOTS_DIR, `markdown-links-${mobile ? 'phone' : 'desktop'}-${colorScheme}.png`) });
        }
        await answer.getByRole('button', { name: '本地文件：恢复步骤', exact: true }).click();
        await page.locator('.files-panel').getByText('Restore the code first.', { exact: false }).waitFor();
        assert.ok(fileRequests.includes(localFile), 'local links still open the file viewer');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
  } finally {
    await browser?.close();
    await daemon?.stop();
  }
});

// Blue is for what opens somewhere else: a path written straight into an answer, and the button at
// the end of a tool row that read or wrote one file. Code, a folder and a relative path stay as
// they are, and the words of a tool row stay dark: they open the row's detail, not the file.
test('a path written in an answer and a tool row open button open the file; code, folders and relative paths are left alone in every viewport and theme', { timeout: 180_000 }, async () => {
  let daemon, browser;
  try {
    daemon = await startDaemon({}, { agents: [{ id: 'pi', adapter: 'pi', command: ['fake-pi'] }] });
    const { Store } = await import(join(repoRoot, 'daemon', 'dist', 'store.js'));
    const folder = join(daemon.workdir, 'notes');
    const guide = join(folder, 'guide.ts');
    const missing = join(daemon.workdir, 'nowhere', 'gone.md');
    mkdirSync(folder);
    writeFileSync(guide, `${Array.from({ length: 40 }, (_, i) => `export const line${i + 1} = ${i + 1};`).join('\n')}\n`);
    const store = new Store(daemon.dataDir);
    try {
      store.createThread({ id: 'paths', agent: 'pi', cwd: daemon.workdir, title: '路径回归', permissionMode: 'auto_edit', model: null, effort: null });
      store.appendEvent('paths', 'turn', 'turn.started', { text: '看一眼', imported: true });
      store.appendEvent('paths', 'turn', 'tool.start', { id: 'read', title: guide, kind: 'read', status: 'in_progress', input: { path: guide } });
      store.appendEvent('paths', 'turn', 'tool.end', { id: 'read', status: 'completed', output: 'line 12' });
      store.appendEvent('paths', 'turn', 'tool.start', { id: 'list', title: 'ls notes', kind: 'execute', status: 'in_progress', input: { command: 'ls notes' } });
      store.appendEvent('paths', 'turn', 'tool.end', { id: 'list', status: 'completed', output: 'guide.md' });
      store.appendEvent('paths', 'turn', 'message.delta', { text: [
        `改这里：${guide}:12`,
        `代码里不变：\`${guide}:12\`。相对路径 notes/guide.md 和文件夹 ${folder} 也不变。`,
        `不存在的文件：${missing}`,
      ].join('\n\n') });
      store.appendEvent('paths', 'turn', 'turn.done', { stopReason: 'end_turn', imported: true });
    } finally { store.close(); }
    browser = await launchBrowser();
    for (const mobile of [false, true]) for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile, colorScheme });
      try {
        await context.addInitScript(() => localStorage.setItem('calli_onboard_dismissed', '1'));
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await openUi(page, daemon);
        await page.goto(`${daemon.base}/#/thread/paths`);
        const answer = page.locator('.row.assistant .markdown');
        const path = answer.getByRole('button', { name: `${guide}:12`, exact: true });
        // The thread as a person opens it from its address. A reload starts the page at its home, and
        // going to the address of the thread already open changes nothing, so both are needed.
        const reopen = async () => { await page.reload(); await page.goto(`${daemon.base}/#/thread/paths`); await path.waitFor(); };
        await reopen();
        const paint = await colours(page);
        assert.equal(paint.path, paint.link, 'a path in a sentence is the link colour');
        assert.equal(paint.underline, 'none', 'a link is not underlined until it is hovered');
        assert.notEqual(paint.code, paint.link, 'inline code is not a link');
        assert.equal(await answer.locator('code a').count(), 0);
        assert.ok((await answer.locator('code').textContent()).includes(`${guide}:12`));
        for (const text of ['notes/guide.md', folder]) {
          assert.ok((await answer.textContent()).includes(text));
          assert.equal(await answer.getByRole('button', { name: text, exact: true }).count(), 0, `${text} is plain text`);
        }
        if (!mobile) {
          // A mouse resting on a link underlines it; a phone has no hover to test.
          const cdp = await context.newCDPSession(page);
          await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'hover', value: 'hover' }] });
          await path.hover();
          await page.waitForTimeout(200);
          assert.equal(await path.evaluate(el => getComputedStyle(el).textDecorationLine), 'underline');
          await cdp.send('Emulation.setEmulatedMedia', { features: [] });
        }
        await answer.getByRole('button', { name: missing, exact: true }).click();
        await page.locator('.file-link-note').filter({ hasText: '文件不存在' }).waitFor();
        assert.equal(await page.locator('.files-panel').count(), 0, 'a file that is not there opens no viewer');

        // The path opens the file on the line it names.
        await reopen();
        await path.click();
        await page.locator('.files-panel .files-line.hit[data-line="12"]').waitFor();

        // The tool rows: the one about a file has the way into it, the command has none.
        await reopen();
        await page.locator('button.work-toggle[aria-expanded="false"]').first().click();
        // The calls of a finished turn load when it opens; a stretch of them sits folded behind one line.
        await page.locator('.run-head, .step .step-title').first().waitFor();
        if (await page.locator('.run-head').count()) await page.locator('.run-head').click();
        const read = page.locator('.step', { hasText: '读取了' }).first();
        const open = read.locator('.step-open');
        await open.waitFor();
        assert.equal(await open.getAttribute('aria-label'), `打开文件：${guide}`);
        assert.equal(await page.locator('.step-open').count(), 1, 'a command row offers no file');
        const row = await colours(page);
        assert.equal(row.open, row.link, 'the open button is the link colour');
        assert.notEqual(row.title, row.link, 'the words of the row stay dark');
        assert.equal(await read.locator('.step-toggle').evaluate(el => getComputedStyle(el).opacity), '1');
        await read.locator('.step-toggle').click();
        await read.locator('.step-detail').waitFor();
        assert.equal(await page.locator('.files-panel').count(), 0, 'the words of a row open its detail, not the file');
        if (process.env.CALLI_E2E_SHOTS_DIR) {
          mkdirSync(process.env.CALLI_E2E_SHOTS_DIR, { recursive: true });
          await page.screenshot({ animations: 'disabled', path: join(process.env.CALLI_E2E_SHOTS_DIR, `link-color-${mobile ? 'phone' : 'desktop'}-${colorScheme}.png`) });
        }
        await open.click();
        await page.locator('.files-panel .files-line[data-line="12"]').waitFor();
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
  } finally {
    await browser?.close();
    await daemon?.stop();
  }
});
