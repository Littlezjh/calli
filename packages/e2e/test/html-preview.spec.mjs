import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchBrowser, openUi, repoRoot, startDaemon } from '../harness.mjs';

let daemon;
let browser;

const PLAYGROUND_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>Sandbox Playground</title>
  <style>
    body { margin: 0; padding: 20px; font: 15px/1.6 system-ui, sans-serif; color: #1f1e1c; background: #f8f6f1; }
    .card { padding: 14px; border: 1px solid #d6d2c8; border-radius: 10px; background: #fff; }
    button { margin-top: 10px; padding: 6px 12px; border-radius: 8px; border: 1px solid #ccc; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1 id="title">标签看板沙箱验证</h1>
    <p id="status">initial</p>
    <p id="isolation">untested</p>
    <button id="inc" type="button">count: 0</button>
  </div>
  <script>
    document.getElementById('status').textContent = 'script-ran';
    let parentBlocked = false;
    try { void window.parent.document.title; } catch { parentBlocked = true; }
    let storageBlocked = false;
    try { void window.parent.localStorage.getItem('calli.token'); } catch { storageBlocked = true; }
    document.getElementById('isolation').textContent =
      'origin=' + window.origin + '|parentBlocked=' + parentBlocked + '|storageBlocked=' + storageBlocked;
    let n = 0;
    const btn = document.getElementById('inc');
    btn.addEventListener('click', () => { n++; btn.textContent = 'count: ' + n; });
  </script>
</body>
</html>
`;

const REPORT_HTML = (heading = '离线评测报告') => `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>Static Report</title>
  <link rel="stylesheet" href="report.css">
</head>
<body>
  <h1 id="report-heading">${heading}</h1>
  <img id="chart" src="chart.svg" alt="chart">
  <img id="missing" src="does-not-exist.png" alt="missing">
  <p id="js-flag">no-script</p>
  <script src="enhance.js"></script>
</body>
</html>
`;

const BASE_CSS = `body { background-color: rgb(244, 242, 236); }`;
const REPORT_CSS = `@import "base.css";
#report-heading { color: rgb(47, 125, 91); background-image: url("dot.svg"); }
`;
const DOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3" fill="#2f7d5b"/></svg>`;
const CHART_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="60"><rect width="160" height="60" rx="8" fill="#2f7d5b"/></svg>`;
const ENHANCE_JS = `document.getElementById('js-flag').textContent = 'sibling-script-ran';`;

before(async () => {
  daemon = await startDaemon();
  browser = await launchBrowser();
  const docsDir = join(daemon.workdir, 'docs');
  mkdirSync(docsDir, { recursive: true });
  writeFileSync(join(docsDir, 'playground.html'), PLAYGROUND_HTML);
  writeFileSync(join(docsDir, 'report.html'), REPORT_HTML());
  writeFileSync(join(docsDir, 'base.css'), BASE_CSS);
  writeFileSync(join(docsDir, 'report.css'), REPORT_CSS);
  writeFileSync(join(docsDir, 'dot.svg'), DOT_SVG);
  writeFileSync(join(docsDir, 'chart.svg'), CHART_SVG);
  writeFileSync(join(docsDir, 'enhance.js'), ENHANCE_JS);
  writeFileSync(join(docsDir, 'notes.md'), '# 说明\n\n点击打开：[静态报告](report.html)\n');

  const { Store } = await import(join(repoRoot, 'daemon', 'dist', 'store.js'));
  const store = new Store(daemon.dataDir);
  try {
    const playgroundPath = join(docsDir, 'playground.html');
    const notesPath = join(docsDir, 'notes.md');
    store.createThread({
      id: 'html-sandbox-thread',
      agent: 'pi',
      cwd: daemon.workdir,
      title: 'HTML 沙箱预览验证',
      permissionMode: 'auto_edit',
      model: null,
      effort: null,
    });
    store.appendEvent('html-sandbox-thread', 't1', 'turn.started', { text: '打开 HTML 文件看看', imported: true });
    store.appendEvent('html-sandbox-thread', 't1', 'message.delta', {
      text: [
        `设计稿：[playground.html](${playgroundPath})`,
        `源码定位：[playground.html:8](${playgroundPath}:8)`,
        `说明文档：[notes.md](${notesPath})`,
      ].join('\n\n'),
    });
    store.appendEvent('html-sandbox-thread', 't1', 'turn.done', { stopReason: 'end_turn', imported: true });
  } finally {
    store.close();
  }
});

after(async () => {
  await browser?.close();
  await daemon?.stop();
});

for (const mobile of [false, true]) {
  for (const colorScheme of ['light', 'dark']) {
    test(`HTML sandbox preview works end-to-end: ${mobile ? 'phone' : 'desktop'} ${colorScheme}`, { timeout: 60_000 }, async () => {
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
        isMobile: mobile,
        hasTouch: mobile,
        colorScheme,
      });
      await context.addInitScript(() => {
        if (window.top === window) localStorage.setItem('calli_onboard_dismissed', '1');
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12_000);
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      const shots = process.env.CALLI_E2E_SHOTS_DIR;

      try {
        await openUi(page, daemon);
        await page.goto(`${daemon.base}/#/thread/html-sandbox-thread`);
        const answer = page.locator('.row.assistant .markdown');
        await answer.waitFor();

        // 1. Entry: chat file link -> opens FilesPanel directly in sandboxed Preview with scripts OFF.
        await answer.locator('a.file-link', { hasText: /^playground\.html$/ }).click();

        const panel = page.locator('.files-panel');
        await panel.waitFor();
        const iframe = panel.locator('iframe.html-preview-frame');
        await iframe.waitFor();

        const initialSandbox = await iframe.getAttribute('sandbox');
        assert.equal(initialSandbox, 'allow-popups allow-popups-to-escape-sandbox');
        const previewBtn = panel.locator('.files-seg button', { hasText: '预览' });
        const sourceBtn = panel.locator('.files-seg button', { hasText: '源码' });
        assert.equal(await previewBtn.getAttribute('aria-pressed'), 'true');
        assert.equal(await sourceBtn.getAttribute('aria-pressed'), 'false');

        const frame = panel.frameLocator('iframe.html-preview-frame');
        assert.equal(await frame.locator('#status').innerText(), 'initial', 'scripts must be blocked by default');

        // 2. Toggle Scripts ON -> fresh iframe with allow-scripts (still NO allow-same-origin), isolated from Hub.
        const scriptsBtn = panel.locator('.html-preview-chip', { hasText: '脚本' });
        assert.equal(await scriptsBtn.getAttribute('aria-pressed'), 'false');
        await scriptsBtn.click();
        await page.waitForFunction(() => {
          const f = document.querySelector('.files-panel iframe.html-preview-frame');
          return Boolean(f && (f.getAttribute('sandbox') || '').includes('allow-scripts'));
        });
        const enabledSandbox = await iframe.getAttribute('sandbox');
        assert.equal(enabledSandbox, 'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-forms allow-modals');
        assert.equal(enabledSandbox.includes('allow-same-origin'), false);
        assert.equal(enabledSandbox.includes('allow-top-navigation'), false);

        await frame.locator('#status', { hasText: 'script-ran' }).waitFor();
        assert.equal(
          await frame.locator('#isolation').innerText(),
          'origin=null|parentBlocked=true|storageBlocked=true',
          'opaque origin must block parent document and localStorage access',
        );
        await frame.locator('#inc').click();
        assert.equal(await frame.locator('#inc').innerText(), 'count: 1');

        // Verify no horizontal overflow and comfortable touch targets on phone.
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
        if (mobile) {
          const box = await scriptsBtn.boundingBox();
          assert.ok(box && box.height >= 32, `phone scripts chip should be >=32px tall, got ${box?.height}`);
        }

        if (shots) {
          mkdirSync(shots, { recursive: true });
          await page.screenshot({ animations: 'disabled', path: join(shots, `html-preview-scripts-${mobile ? 'phone' : 'desktop'}-${colorScheme}.png`) });
        }

        // 3. Switch to Source and back to Preview.
        await sourceBtn.click();
        await panel.locator('.files-code').waitFor();
        assert.equal(await panel.locator('iframe.html-preview-frame').count(), 0);
        await previewBtn.click();
        await iframe.waitFor();

        // 4. Entry: FilesPanel file tree -> open report.html; verifies scripts reset to OFF + sibling inlining.
        if (mobile) {
          await panel.locator('.files-head button[aria-label="文件的更多操作"]').click();
          await page.getByRole('menuitem', { name: '浏览文件夹', exact: true }).click();
          await panel.locator('.files-row', { hasText: 'report.html' }).click();
        } else {
          await panel.locator('.files-tree .files-row', { hasText: 'report.html' }).click();
        }
        await iframe.waitFor();

        // Scripts must reset to OFF when switching files.
        assert.equal(await panel.locator('.html-preview-chip', { hasText: '脚本' }).getAttribute('aria-pressed'), 'false');
        const statusBarText = await panel.locator('.html-preview-status').innerText();
        assert.match(statusBarText, mobile ? /内联 5/ : /已读取 5 个同目录文件/, `expected 5 loaded sibling files, got: ${statusBarText}`);
        assert.match(statusBarText, mobile ? /缺失 1/ : /1 个无法读取/, `expected 1 missing sibling file, got: ${statusBarText}`);

        const reportFrame = panel.frameLocator('iframe.html-preview-frame');
        await reportFrame.locator('#report-heading', { hasText: '离线评测报告' }).waitFor();
        const headingColor = await reportFrame.locator('#report-heading').evaluate((el) => getComputedStyle(el).color);
        const bodyBg = await reportFrame.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
        assert.equal(headingColor, 'rgb(47, 125, 91)', 'linked report.css should be inlined');
        assert.equal(bodyBg, 'rgb(244, 242, 236)', 'imported base.css should be inlined');
        const chartLoaded = await reportFrame.locator('#chart').evaluate((img) => img.src.startsWith('data:image/svg+xml') && img.naturalWidth > 0);
        assert.equal(chartLoaded, true, 'sibling chart.svg should inline as data URL');
        assert.equal(await reportFrame.locator('#js-flag').innerText(), 'no-script', 'sibling script stays blocked until enabled');

        if (shots && !mobile) {
          await page.screenshot({ animations: 'disabled', path: join(shots, `html-preview-siblings-desktop-${colorScheme}.png`) });
        }

        // Enable Scripts -> sibling enhance.js runs inside sandbox.
        await panel.locator('.html-preview-chip', { hasText: '脚本' }).click();
        await reportFrame.locator('#js-flag', { hasText: 'sibling-script-ran' }).waitFor();

        // 5. Modify report.html on disk and click Reload -> fresh content appears.
        writeFileSync(join(daemon.workdir, 'docs', 'report.html'), REPORT_HTML('离线评测报告 v2'));
        await panel.locator('button[aria-label="重新加载"]').click();
        await reportFrame.locator('#report-heading', { hasText: '离线评测报告 v2' }).waitFor();
        writeFileSync(join(daemon.workdir, 'docs', 'report.html'), REPORT_HTML('离线评测报告'));

        // 6. Entry: Markdown relative link (notes.md -> report.html).
        await panel.locator(mobile ? '.files-head button[aria-label="关闭"]' : '.files-head button[aria-label="关闭文件"]').click();
        await panel.waitFor({ state: 'detached' });
        await answer.locator('a.file-link', { hasText: /^notes\.md$/ }).click();
        await panel.locator('.files-markdown a.file-link', { hasText: '静态报告' }).click();
        await iframe.waitFor();
        await reportFrame.locator('#report-heading', { hasText: '离线评测报告' }).waitFor();

        // 7. Entry: chat link with line number -> defaults to Source and highlights line 8.
        await panel.locator(mobile ? '.files-head button[aria-label="关闭"]' : '.files-head button[aria-label="关闭文件"]').click();
        await panel.waitFor({ state: 'detached' });
        await answer.locator('a.file-link', { hasText: /^playground\.html:8$/ }).click();
        await panel.locator('.files-line.hit[data-line="8"]').waitFor();
        assert.equal(await panel.locator('.files-seg button', { hasText: '源码' }).getAttribute('aria-pressed'), 'true');

        assert.deepEqual(pageErrors, []);
      } finally {
        await context.close();
      }
    });
  }
}

test('PreviewPanel falls back to HtmlPreview sandbox when preview port is unavailable', { timeout: 30_000 }, async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  await context.addInitScript(() => {
    if (window.top === window) localStorage.setItem('calli_onboard_dismissed', '1');
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  try {
    await openUi(page, daemon);
    await page.route('**/api/threads/html-sandbox-thread/preview-link*', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'preview port unavailable' }) }),
    );
    await page.goto(`${daemon.base}/#/thread/html-sandbox-thread?preview=docs/playground.html`);
    const iframe = page.locator('.preview iframe.html-preview-frame');
    await iframe.waitFor();
    assert.equal(await iframe.getAttribute('sandbox'), 'allow-popups allow-popups-to-escape-sandbox');
    assert.equal(await page.frameLocator('.preview iframe.html-preview-frame').locator('#title').innerText(), '标签看板沙箱验证');
  } finally {
    await context.close();
  }
});
