/**
 * Inlines sibling assets referenced by a previewed HTML file (images, stylesheets with nested
 * `@import` and `url()` fonts/images, scripts, icons, media) as `data:` URLs and inline `<style>`/
 * `<script>` blocks. The sandboxed `srcdoc` iframe has an opaque origin and no network access, so
 * sibling reads happen through the authenticated Hub API while `DOMParser` parses the HTML inertly
 * (nothing loads or executes during parsing).
 */
import { isRelativeRef, resolveSiblingPath, rewriteCssUrls, wrapImportConditions } from './html-preview';

export type ReadSiblingFile = (path: string) => Promise<Blob | null>;

export const INLINE_LIMITS = {
  files: 150,
  fileBytes: 10 << 20,
  totalBytes: 40 << 20,
};

/** Per-file read timeout so a stalled host never blocks the preview indefinitely. */
export const SIBLING_READ_TIMEOUT_MS = 15_000;

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  avif: 'image/avif',
  bmp: 'image/bmp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
const escapeStyleText = (css: string) => css.replace(/<\/style/gi, '<\\/style');
const escapeScriptText = (js: string) => js.replace(/<\/script/gi, '<\\/script');
const IMPORT_RULE = /@import\s+(?:url\(\s*(?:(['"])([^'"]+)\1|([^'")\s]+))\s*\)|(['"])([^'"]+)\4)([^;]*);/gi;

function blobToDataUrl(blob: Blob, path: string): Promise<string> {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const wantType = MIME_BY_EXT[ext];
  const typed = wantType && blob.type !== wantType ? new Blob([blob], { type: wantType }) : blob;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(typed);
  });
}

export interface InlineResult {
  html: string;
  loaded: number;
  missing: number;
}

/** Returns the HTML with reachable sibling files embedded, plus counts of loaded and missing files. */
export async function inlineSiblings(html: string, pagePath: string, read: ReadSiblingFile): Promise<InlineResult> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const cache = new Map<string, Promise<Blob | null>>();
  let total = 0;
  let loaded = 0;
  let missing = 0;

  const fetchOnce = (path: string): Promise<Blob | null> => {
    let pending = cache.get(path);
    if (!pending) {
      pending =
        cache.size >= INLINE_LIMITS.files
          ? Promise.resolve(null)
          : read(path).then(
              (blob) => {
                if (!blob || blob.size > INLINE_LIMITS.fileBytes || total + blob.size > INLINE_LIMITS.totalBytes) return null;
                total += blob.size;
                return blob;
              },
              () => null,
            );
      cache.set(path, pending);
      void pending.then((blob) => {
        if (blob) loaded++;
        else missing++;
      });
    }
    return pending;
  };

  const asData = async (path: string) => {
    const blob = await fetchOnce(path);
    return blob ? blobToDataUrl(blob, path) : null;
  };

  const asText = async (path: string) => (await fetchOnce(path))?.text() ?? null;

  const inlineSheet = async (css: string, dir: string, depth = 0): Promise<string> => {
    if (depth < 3) {
      const matches = [...css.matchAll(IMPORT_RULE)];
      if (matches.length) {
        let rebuilt = '';
        let cursor = 0;
        for (const match of matches) {
          const target = match[2] ?? match[3] ?? match[5] ?? '';
          if (!isRelativeRef(target)) continue;
          rebuilt += css.slice(cursor, match.index!);
          const resolved = resolveSiblingPath(dir, target);
          const text = await asText(resolved);
          const body = text === null ? '' : wrapImportConditions(await inlineSheet(text, dirOf(resolved), depth + 1), match[6] ?? '');
          rebuilt += body;
          cursor = match.index! + match[0].length;
        }
        rebuilt += css.slice(cursor);
        css = rebuilt;
      }
    }
    const urls = [...css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)]
      .map((match) => match[2] ?? '')
      .filter(isRelativeRef);
    const resolvedUrls = new Map<string, string | null>();
    await Promise.all(urls.map(async (u) => resolvedUrls.set(u, await asData(resolveSiblingPath(dir, u)))));
    return rewriteCssUrls(css, (u) => (isRelativeRef(u) ? (resolvedUrls.get(u) ?? null) : null));
  };

  const dir = dirOf(pagePath);
  const jobs: Promise<unknown>[] = [];

  const inlineAttr = (selector: string, attrName: string) => {
    for (const el of doc.querySelectorAll(selector)) {
      const value = el.getAttribute(attrName);
      if (!value || !isRelativeRef(value)) continue;
      jobs.push(
        asData(resolveSiblingPath(dir, value)).then((data) => {
          if (data) el.setAttribute(attrName, data);
        }),
      );
    }
  };

  inlineAttr('img[src]', 'src');
  inlineAttr('source[src]', 'src');
  inlineAttr('video[src]', 'src');
  inlineAttr('audio[src]', 'src');
  inlineAttr('video[poster]', 'poster');
  inlineAttr('input[type=image][src]', 'src');
  inlineAttr('link[rel~=icon][href]', 'href');
  inlineAttr('image[href]', 'href');

  for (const el of doc.querySelectorAll('img[srcset], source[srcset]')) {
    const srcset = el.getAttribute('srcset') ?? '';
    if (srcset.split(',').some((candidate) => isRelativeRef(candidate.trim().split(/\s+/)[0] ?? ''))) {
      el.removeAttribute('srcset');
    }
  }

  for (const link of doc.querySelectorAll('link[rel~=stylesheet][href]')) {
    const href = link.getAttribute('href') ?? '';
    if (!isRelativeRef(href)) continue;
    const resolved = resolveSiblingPath(dir, href);
    jobs.push(
      asText(resolved).then(async (text) => {
        if (text === null) return;
        const style = doc.createElement('style');
        const media = link.getAttribute('media');
        if (media) style.setAttribute('media', media);
        style.textContent = escapeStyleText(await inlineSheet(text, dirOf(resolved)));
        link.replaceWith(style);
      }),
    );
  }

  for (const style of doc.querySelectorAll('style')) {
    jobs.push(
      inlineSheet(style.textContent ?? '', dir).then((css) => {
        style.textContent = escapeStyleText(css);
      }),
    );
  }

  for (const el of doc.querySelectorAll("[style*='url(']")) {
    const inlineStyle = el.getAttribute('style') ?? '';
    jobs.push(
      inlineSheet(inlineStyle, dir).then((css) => {
        el.setAttribute('style', css);
      }),
    );
  }

  for (const script of doc.querySelectorAll('script[src]')) {
    const src = script.getAttribute('src') ?? '';
    if (!isRelativeRef(src)) continue;
    jobs.push(
      asText(resolveSiblingPath(dir, src)).then((text) => {
        if (text === null) return;
        script.removeAttribute('src');
        script.textContent = escapeScriptText(text);
      }),
    );
  }

  await Promise.all(jobs);
  await Promise.all(cache.values());

  const doctype = /^\s*(?:<\?xml[^>]*>\s*)?<!doctype/i.test(html) ? '<!DOCTYPE html>' : '';
  return { html: doctype + doc.documentElement.outerHTML, loaded, missing };
}
