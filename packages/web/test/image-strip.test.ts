import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  answerGridLayout,
  computeFoldTileWidth,
  countHiddenRightTiles,
  edgeMask,
  FOLD_SINGLE_HEIGHT,
  FOLD_TILE_HEIGHT,
} from '../src/components/ImageStrip.js';
import { extractWorkImagePaths } from '../src/work-images.js';
import { imagePlaces } from '../src/timeline.js';

test('computeFoldTileWidth clamps natural ratios to 1:1..1.78:1 and defaults to 4:3 before load', () => {
  assert.equal(computeFoldTileWidth(FOLD_TILE_HEIGHT), Math.round(64 * (4 / 3)));
  assert.equal(computeFoldTileWidth(FOLD_TILE_HEIGHT, 0.5), 64);
  assert.equal(computeFoldTileWidth(FOLD_TILE_HEIGHT, 16 / 9), Math.round(64 * 1.78));
  assert.equal(computeFoldTileWidth(FOLD_SINGLE_HEIGHT, 1.5), 132);
});

test('answerGridLayout computes 2-col, 3-col, 2x2 for 4, and 3x2 capped at 6 with +more', () => {
  assert.deepEqual(answerGridLayout(2), { columns: 2, shown: 2, more: 0, isFour: false });
  assert.deepEqual(answerGridLayout(3), { columns: 3, shown: 3, more: 0, isFour: false });
  assert.deepEqual(answerGridLayout(4), { columns: 2, shown: 4, more: 0, isFour: true });
  assert.deepEqual(answerGridLayout(6), { columns: 3, shown: 6, more: 0, isFour: false });
  assert.deepEqual(answerGridLayout(9), { columns: 3, shown: 6, more: 3, isFour: false });
});

test('edgeMask and countHiddenRightTiles reflect horizontal scroll overflow accurately', () => {
  assert.equal(edgeMask({ left: false, right: false }), undefined);
  assert.match(edgeMask({ left: false, right: true })!, /calc\(100% - 44px\)/);
  assert.match(edgeMask({ left: true, right: false })!, /28px/);
  assert.match(edgeMask({ left: true, right: true })!, /28px.*44px/);

  const container = { scrollLeft: 0, clientWidth: 200, scrollWidth: 460 } as HTMLElement;
  assert.equal(countHiddenRightTiles(container, [85, 85, 85, 85, 85], 8), 3);
  const scrolled = { scrollLeft: 260, clientWidth: 200, scrollWidth: 460 } as HTMLElement;
  assert.equal(countHiddenRightTiles(scrolled, [85, 85, 85, 85, 85], 8), 0);
});

test('extractWorkImagePaths deduplicates local work images and skips remote URLs and attachments', () => {
  const paths = extractWorkImagePaths(
    [
      { kind: 'note', key: 'n1', text: 'Saved /repo/docs/a.png and https://example.com/remote.png' },
      {
        kind: 'step',
        step: {
          id: 't1',
          kind: 'execute',
          title: 'screenshot /repo/docs/b.jpg',
          input: { file: 'file:///repo/docs/a.png', out: '/repo/attachments/12345678-1234-1234-1234-1234567890ab/12345678-1234-1234-1234-1234567890ab.png' },
          output: 'wrote docs/c.webp',
          diffs: [],
          status: 'completed',
        },
      },
    ],
    { roots: ['/repo'], precomputed: ['/repo/docs/pre.png'] },
  );
  assert.deepEqual(paths, ['/repo/docs/pre.png', '/repo/docs/a.png', '/repo/docs/b.jpg', 'docs/c.webp']);
});

test('imagePlaces extraction cap allows up to 16 images for multi-image +more grids', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `/tmp/shot-${i + 1}.png`).join('\n');
  assert.equal(imagePlaces(lines).length, 16);
});
