import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { captureReadingAnchor, restoreReadingAnchor } from '../src/scroll-anchor';

interface FakeNode {
  top: number;
  height: number;
  classes: Set<string>;
  children: FakeNode[];
  attached: boolean;
  selectorMatches: Set<string>;
  classList: { contains: (name: string) => boolean };
  getBoundingClientRect: () => { top: number; bottom: number; height: number };
  querySelectorAll: (selector: string) => FakeNode[];
}

function node(opts: { top: number; height: number; classes?: string[]; matches?: string[]; children?: FakeNode[]; attached?: boolean }): FakeNode {
  const classes = new Set(opts.classes ?? []);
  const selectorMatches = new Set(opts.matches ?? []);
  const children = opts.children ?? [];
  const self: FakeNode = {
    top: opts.top,
    height: opts.height,
    classes,
    children,
    attached: opts.attached ?? true,
    selectorMatches,
    classList: { contains: (name: string) => classes.has(name) },
    getBoundingClientRect: () => ({ top: self.top, bottom: self.top + self.height, height: self.height }),
    querySelectorAll: (selector: string) => {
      const parts = selector.split(',').map((s) => s.trim());
      const out: FakeNode[] = [];
      const walk = (list: FakeNode[]) => {
        for (const item of list) {
          if (parts.some((p) => item.selectorMatches.has(p))) out.push(item);
          walk(item.children);
        }
      };
      walk(children);
      return out;
    },
  };
  return self;
}

function makeScroller(rows: FakeNode[], initial: { scrollTop: number; scrollHeight: number; clientHeight: number }) {
  let scrollTop = initial.scrollTop;
  const shift = (delta: number) => {
    const walk = (list: FakeNode[]) => {
      for (const item of list) {
        item.top -= delta;
        walk(item.children);
      }
    };
    walk(rows);
  };
  const scroller = {
    clientHeight: initial.clientHeight,
    scrollHeight: initial.scrollHeight,
    get scrollTop() { return scrollTop; },
    set scrollTop(next: number) {
      const clamped = Math.max(0, Math.min(this.scrollHeight - this.clientHeight, next));
      const diff = clamped - scrollTop;
      scrollTop = clamped;
      shift(diff);
    },
    getBoundingClientRect: () => ({ top: 0, bottom: initial.clientHeight, height: initial.clientHeight }),
    querySelectorAll: (selector: string) => {
      const parts = selector.split(',').map((s) => s.trim());
      const out: FakeNode[] = [];
      for (const row of rows) if (parts.some((p) => row.selectorMatches.has(p))) out.push(row);
      return out;
    },
    contains: (el: unknown) => Boolean((el as FakeNode | null)?.attached),
  };
  return scroller;
}

test('anchors and restores an assistant markdown paragraph across width reflow', () => {
  const placeholder = node({ top: 60, height: 120, classes: ['file-images'], matches: ['.markdown > *'] });
  const target = node({ top: 190, height: 60, matches: ['.markdown > *'] });
  const row = node({ top: 50, height: 220, matches: ['[data-message-key]'], children: [placeholder, target] });
  const scroller = makeScroller([row], { scrollTop: 500, scrollHeight: 2000, clientHeight: 600 });

  const anchor = captureReadingAnchor(scroller as unknown as HTMLElement);
  assert.ok(anchor);
  assert.equal(anchor.element, target as unknown as HTMLElement, 'skips file-images placeholder in favour of prose');
  assert.equal(anchor.offset, 190);
  assert.equal(anchor.scrollTop, 500);

  // Simulate column narrowing: content above pushes target down by 140px and scrollHeight grows.
  row.top += 140;
  placeholder.top += 140;
  target.top += 140;
  scroller.scrollHeight = 2280;

  const delta = restoreReadingAnchor(scroller as unknown as HTMLElement, anchor);
  assert.equal(delta, 140);
  assert.equal(scroller.scrollTop, 640);
  assert.equal(target.getBoundingClientRect().top, 190);
});

test('anchors an expanded work-note paragraph inside .row.work and restores across reflow', () => {
  const toggle = node({ top: -120, height: 28, matches: ['.work-toggle'] });
  const note1 = node({ top: -60, height: 110, matches: ['.markdown > *'] });
  const note2 = node({ top: 105, height: 80, matches: ['.markdown > *'] });
  const workRow = node({ top: -130, height: 420, matches: ['.row.work'], children: [toggle, note1, note2] });
  const scroller = makeScroller([workRow], { scrollTop: 900, scrollHeight: 2600, clientHeight: 600 });

  const anchor = captureReadingAnchor(scroller as unknown as HTMLElement);
  assert.ok(anchor);
  assert.equal(anchor.element, note2 as unknown as HTMLElement);
  assert.equal(anchor.offset, 105);

  // Simulate column widening: content above shrinks by 95px so note2 shifts up by 95px.
  workRow.top -= 95;
  toggle.top -= 95;
  note1.top -= 95;
  note2.top -= 95;
  scroller.scrollHeight = 2380;

  const delta = restoreReadingAnchor(scroller as unknown as HTMLElement, anchor);
  assert.equal(delta, -95);
  assert.equal(scroller.scrollTop, 805);
  assert.equal(note2.getBoundingClientRect().top, 105);
});

test('returns null when anchored element is detached', () => {
  const target = node({ top: 100, height: 40, matches: ['.markdown > *'] });
  const row = node({ top: 90, height: 120, matches: ['[data-message-key]'], children: [target] });
  const scroller = makeScroller([row], { scrollTop: 300, scrollHeight: 1600, clientHeight: 600 });
  const anchor = captureReadingAnchor(scroller as unknown as HTMLElement);
  assert.ok(anchor);
  target.attached = false;
  assert.equal(restoreReadingAnchor(scroller as unknown as HTMLElement, anchor), null);
});

test('adaptive content-width rules stay desktop-only and do not alter article writing measure', () => {
  const css = readFileSync(join(import.meta.dirname, '..', 'src', 'content-width.css'), 'utf8');
  assert.match(css, /@media\s*\(min-width:\s*900px\)/);
  assert.doesNotMatch(css, /\.files-markdown\.article/);
});

test('flush desktop right-hand side panels use straight edges without orphaned left-only corners', () => {
  const styles = readFileSync(join(import.meta.dirname, '..', 'src', 'styles.css'), 'utf8');
  for (const selector of ['.files-panel', '.agent-panel', '.chat-drawer.side', '.trace-side', '.git-panel']) {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = styles.match(new RegExp(`^${escaped}\\s*\\{[^}]*\\}`, 'm'));
    assert.ok(match, `expected rule for ${selector}`);
    assert.doesNotMatch(match[0], /border-radius:/, `${selector} should be straight-edged without left-only rounded corners`);
  }
});
