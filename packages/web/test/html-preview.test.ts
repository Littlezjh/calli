import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cspFor,
  cssImports,
  isRelativeRef,
  previewDocument,
  relativeRefs,
  resolveSiblingPath,
  rewriteCssUrls,
  sandboxFor,
  wrapImportConditions,
} from '../src/html-preview';
import { HTML_FILE } from '../src/paths';

test('HTML_FILE matches html, htm, and xhtml extensions case-insensitively', () => {
  for (const name of ['index.html', 'page.HTM', 'doc.xhtml', '/a/b/playground.HTML']) {
    assert.equal(HTML_FILE.test(name), true, name);
  }
  for (const name of ['index.html.bak', 'readme.md', 'image.svg', 'script.js']) {
    assert.equal(HTML_FILE.test(name), false, name);
  }
});

test('sandboxFor keeps an opaque origin and enables scripts/forms/modals only when asked', () => {
  const closed = sandboxFor({ scripts: false, network: false });
  assert.equal(closed, 'allow-popups allow-popups-to-escape-sandbox');
  assert.equal(closed.includes('allow-scripts'), false);
  assert.equal(closed.includes('allow-same-origin'), false);
  assert.equal(closed.includes('allow-top-navigation'), false);

  const open = sandboxFor({ scripts: true, network: true });
  assert.equal(open, 'allow-popups allow-popups-to-escape-sandbox allow-scripts allow-forms allow-modals');
  assert.equal(open.includes('allow-same-origin'), false);
  assert.equal(open.includes('allow-top-navigation'), false);
});

test('cspFor blocks network and toggles script-src independently', () => {
  const none = cspFor({ scripts: false, network: false });
  assert.match(none, /default-src 'none'/);
  assert.match(none, /script-src 'none'/);
  assert.match(none, /form-action 'none'/);

  const scriptsOnly = cspFor({ scripts: true, network: false });
  assert.match(scriptsOnly, /default-src 'none'/);
  assert.match(scriptsOnly, /script-src 'unsafe-inline' 'unsafe-eval'/);

  assert.equal(cspFor({ scripts: false, network: true }), '');
  assert.equal(cspFor({ scripts: true, network: true }), '');
});

test('previewDocument inserts CSP and base target="_blank" after XML declaration and doctype', () => {
  const html = '  <!DOCTYPE html><html><head><title>x</title></head><body>ok</body></html>';
  const out = previewDocument(html, { scripts: false, network: false });
  assert.ok(out.startsWith('  <!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="'));
  assert.ok(out.includes('"><base target="_blank"><html>'));

  const xml = '<?xml version="1.0" encoding="utf-8"?>\n<!doctype html>\n<html></html>';
  const xmlOut = previewDocument(xml, { scripts: false, network: true });
  assert.ok(xmlOut.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<!doctype html><base target="_blank">\n<html>'));
  assert.equal(xmlOut.includes('Content-Security-Policy'), false);
});

test('isRelativeRef and relativeRefs distinguish sibling files from URLs, anchors, and root paths', () => {
  assert.equal(isRelativeRef('style.css'), true);
  assert.equal(isRelativeRef('./assets/a.png?v=2'), true);
  assert.equal(isRelativeRef('../shared/base.css'), true);
  assert.equal(isRelativeRef('https://example.com/a.js'), false);
  assert.equal(isRelativeRef('data:image/png;base64,abc'), false);
  assert.equal(isRelativeRef('#section'), false);
  assert.equal(isRelativeRef('/abs/path.css'), false);
  assert.equal(isRelativeRef('//cdn.example.com/x.js'), false);

  const html = `
    <link rel="stylesheet" href="theme.css">
    <link rel="stylesheet" href="https://cdn.example/a.css">
    <img src="./img/hero.png">
    <img src="data:image/svg+xml,<svg/>">
    <style>@import "base.css"; body { background: url(bg.webp); }</style>
  `;
  assert.equal(relativeRefs(html), 4);
  assert.equal(relativeRefs('<!doctype html><html><body><h1>Inline only</h1></body></html>'), 0);
});

test('resolveSiblingPath resolves relative paths, strips query/hash, and decodes percent escapes', () => {
  assert.equal(resolveSiblingPath('/repo/docs/design', 'style.css?v=1#top'), '/repo/docs/design/style.css');
  assert.equal(resolveSiblingPath('/repo/docs/design', '../shared/chart%201.svg'), '/repo/docs/shared/chart 1.svg');
  assert.equal(resolveSiblingPath('/repo', './a/./b/../c.js'), '/repo/a/c.js');
  assert.equal(resolveSiblingPath('/', '../../etc/passwd'), '/etc/passwd');
});

test('rewriteCssUrls, cssImports, and wrapImportConditions preserve CSS structure', () => {
  const css = '@import "reset.css"; @import url(fonts/inter.css) screen; body { background: url("bg.png"); mask: url(https://x/m.png); }';
  assert.deepEqual(cssImports(css), ['reset.css', 'fonts/inter.css']);

  const rewritten = rewriteCssUrls(css, (u) => (isRelativeRef(u) ? `data:image/png;base64,${u}` : null));
  assert.ok(rewritten.includes('url("data:image/png;base64,bg.png")'));
  assert.ok(rewritten.includes('url(https://x/m.png)'));

  assert.equal(
    wrapImportConditions('h1 { color: red; }', 'layer(base) supports(display: grid) (min-width: 600px)'),
    '@media (min-width: 600px) {\n@supports (display: grid) {\n@layer base {\nh1 { color: red; }\n}\n}\n}',
  );
  assert.equal(wrapImportConditions('p {}', 'layer'), '@layer {\np {}\n}');
});
