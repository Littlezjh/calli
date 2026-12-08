/**
 * Policy and pure rewriting helpers for sandboxed HTML file previews in the file viewer.
 *
 * The document runs inside an opaque-origin `srcdoc` iframe (never `allow-same-origin`) with both
 * scripts and network access turned off by default until explicitly enabled for the current view.
 */

export interface PreviewPolicy {
  scripts: boolean;
  network: boolean;
}

/** Largest HTML file read whole for sandboxed preview; bigger files stay in source view. */
export const MAX_HTML_PREVIEW_BYTES = 8 * 1024 * 1024;

/**
 * The iframe's `sandbox` attribute: links may open a new tab outside the sandbox, and scripts/forms/
 * modals are added only when enabled. `allow-same-origin` and `allow-top-navigation` are never set.
 */
export function sandboxFor(policy: PreviewPolicy): string {
  const flags = ['allow-popups', 'allow-popups-to-escape-sandbox'];
  if (policy.scripts) flags.push('allow-scripts', 'allow-forms', 'allow-modals');
  return flags.join(' ');
}

/**
 * The Content-Security-Policy injected ahead of the document: while network is off, only inline
 * styles/scripts (when enabled) and `data:`/`blob:` subresources are allowed.
 */
export function cspFor(policy: PreviewPolicy): string {
  if (policy.network) return '';
  const script = policy.scripts ? "'unsafe-inline' 'unsafe-eval'" : "'none'";
  return `default-src 'none'; img-src data: blob:; media-src data: blob:; font-src data:; style-src 'unsafe-inline' data:; script-src ${script}; form-action 'none'`;
}

/**
 * Inserts the CSP meta tag (when network is off) and `<base target="_blank">` right after any
 * leading XML declaration or doctype so the document stays in standards mode and the policy applies
 * before any element loads.
 */
export function previewDocument(html: string, policy: PreviewPolicy): string {
  const csp = cspFor(policy);
  const inject = `${csp ? `<meta http-equiv="Content-Security-Policy" content="${csp}">` : ''}<base target="_blank">`;
  const leading = /^\s*(?:<\?xml[^>]*>\s*)?(<!doctype[^>]*>)?/i.exec(html);
  const offset = leading ? leading[0].length : 0;
  return html.slice(0, offset) + inject + html.slice(offset);
}

/** Whether a reference targets a sibling file (not a scheme URL, hash anchor, or root path). */
export function isRelativeRef(url: string): boolean {
  const trimmed = url.trim();
  return trimmed !== '' && !/^(?:[a-z][a-z0-9+.-]*:|#|\/)/i.test(trimmed);
}

/** Counts sibling file references in attributes and CSS rules so pure single-file pages skip inlining. */
export function relativeRefs(html: string): number {
  let count = 0;
  for (const match of html.matchAll(/\s(?:src|href|poster)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi)) {
    const value = match[1] ?? match[2] ?? match[3] ?? '';
    if (isRelativeRef(value)) count++;
  }
  for (const match of html.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
    if (isRelativeRef(match[2] ?? '')) count++;
  }
  for (const target of cssImports(html)) {
    if (isRelativeRef(target)) count++;
  }
  return count;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Resolves a sibling reference against the directory holding the HTML or CSS file. */
export function resolveSiblingPath(dir: string, ref: string): string {
  const clean = decodeSafe(ref.trim().replace(/[?#].*$/, ''));
  const parts = dir.replace(/\/+$/, '').split('/');
  for (const segment of clean.split('/')) {
    if (segment === '..') {
      if (parts.length > 1) parts.pop();
    } else if (segment !== '.' && segment !== '') {
      parts.push(segment);
    }
  }
  return parts.join('/') || '/';
}

/** Rewrites every `url(...)` inside CSS text; returning `null` leaves that reference unchanged. */
export function rewriteCssUrls(css: string, to: (url: string) => string | null): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, _quote: string, url: string) => {
    const replacement = to(url);
    return replacement === null ? match : `url("${replacement}")`;
  });
}

/** Extracts `@import "x.css"` / `@import url(x.css)` targets from CSS text. */
export function cssImports(css: string): string[] {
  return [...css.matchAll(/@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)/gi)].map((m) => m[1] ?? '').filter(Boolean);
}

/** Preserves `@layer`, `@supports`, and `@media` conditions attached to an inlined `@import` rule. */
export function wrapImportConditions(body: string, rawCond: string): string {
  let rest = rawCond.trim();
  if (!body || !rest) return body;
  let hasLayer = false;
  let layerName = '';
  const layerFn = /^layer\(\s*([^)]*?)\s*\)\s*/i.exec(rest);
  if (layerFn) {
    hasLayer = true;
    layerName = layerFn[1].trim();
    rest = rest.slice(layerFn[0].length);
  } else {
    const bareLayer = /^layer(?![a-z0-9_-])\s*/i.exec(rest);
    if (bareLayer) {
      hasLayer = true;
      rest = rest.slice(bareLayer[0].length);
    }
  }
  let supportsCond = '';
  if (/^supports\(/i.test(rest)) {
    let depth = 0;
    let close = -1;
    for (let i = 8; i < rest.length; i++) {
      if (rest[i] === '(') depth++;
      else if (rest[i] === ')' && --depth === 0) {
        close = i;
        break;
      }
    }
    if (close > 8) {
      supportsCond = rest.slice(9, close).trim();
      rest = rest.slice(close + 1).trim();
    }
  }
  const mediaCond = rest.trim();
  let out = body;
  if (hasLayer) out = `@layer${layerName ? ` ${layerName}` : ''} {\n${out}\n}`;
  if (supportsCond) out = `@supports (${supportsCond}) {\n${out}\n}`;
  if (mediaCond) out = `@media ${mediaCond} {\n${out}\n}`;
  return out;
}
