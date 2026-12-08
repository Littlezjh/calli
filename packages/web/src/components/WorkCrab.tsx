import { useEffect, useState } from 'react';

/**
 * How long the crab takes to step aside once the turn ends: a little more than its longest transition,
 * the width of its room, which starts 0.1s after the crab begins to fade (see work-crab.css).
 */
const LEAVING_MS = 420;

/**
 * The logo crab, waiting in front of the "working" line for as long as the turn runs: it walks a little
 * way, stands, and walks back. It is calli.svg's drawing with the legs, the claws and the eyes taken
 * apart so that each can move, and without the pupils, as the favicon draws it at this size.
 * docs/design/work-crab-playground.html shows the choice.
 */
export function WorkCrab({ live = true }: { live?: boolean }) {
  // It stays a moment after the turn ends, to step aside rather than vanish.
  const [left, setLeft] = useState(!live);
  useEffect(() => {
    if (live) { setLeft(false); return; }
    const timer = window.setTimeout(() => setLeft(true), LEAVING_MS);
    return () => window.clearTimeout(timer);
  }, [live]);
  if (left) return null;
  return (
    <span className={live ? 'work-crab' : 'work-crab is-leaving'} aria-hidden="true">
      <span className="work-crab-move"><span className="work-crab-bob">
        <svg className="work-crab-svg" viewBox="0 0 736 686" focusable="false">
          <g className="work-crab-legs">
            <path strokeWidth={56} d="M150 484 L56 510" />
            <path strokeWidth={56} d="M168 534 L86 596" />
            <path strokeWidth={56} d="M220 574 L162 652" />
            <path strokeWidth={56} d="M450 586 L490 656" />
            <path strokeWidth={56} d="M500 546 L566 594" />
          </g>
          <g className="work-crab-claw-big">
            <path strokeWidth={80} d="M450 414 C510 374 550 314 562 254" />
            <path className="work-crab-fill" strokeWidth={45} d="M590.1 156.9 L563.9 26.4 A127.5 127.5 0 1 1 466.2 108.4 Z" />
          </g>
          <g className="work-crab-claw-small">
            <path strokeWidth={50} d="M170 434 C120 414 90 382 78 346" />
            <path className="work-crab-fill" strokeWidth={21} d="M70.5 306.6 L125.9 278.9 A59.5 59.5 0 1 1 66.8 244.7 Z" />
          </g>
          <path className="work-crab-body" d="M300 314 C440 314 526 394 526 484 C526 574 434 620 300 620 C166 620 106 562 106 478 C106 390 168 314 300 314 Z" />
          <g className="work-crab-eyes">
            <path strokeWidth={42} d="M254 334 L230 244" /><circle cx="230" cy="244" r="44" />
            <path strokeWidth={42} d="M356 334 L370 242" /><circle cx="370" cy="242" r="44" />
          </g>
        </svg>
      </span></span>
    </span>
  );
}
