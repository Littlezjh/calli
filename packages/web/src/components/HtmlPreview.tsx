import { useEffect, useMemo, useRef, useState } from 'react';
import type { Api } from '../api';
import { sizeLabel } from '../files';
import { inlineSiblings, SIBLING_READ_TIMEOUT_MS, type InlineResult } from '../html-inline';
import { MAX_HTML_PREVIEW_BYTES, previewDocument, relativeRefs, sandboxFor } from '../html-preview';
import { t } from '../i18n';
import { IconRefresh } from './icons';

export interface HtmlPreviewProps {
  api: Api;
  threadId: string;
  path: string;
  /** Initial HTML text already loaded by the caller, or null to fetch on mount. */
  initialHtml: string | null;
  /** True when `initialHtml` was truncated and full bytes must be read before previewing. */
  truncated?: boolean;
  /** Uses compact toolbar wording and touch-friendly controls on narrow screens. */
  phone?: boolean;
  /** Receives updated HTML text when an explicit reload reads newer contents from disk. */
  onRefreshText?: (text: string) => void;
}

/**
 * Renders an HTML file inside an opaque-origin `srcdoc` iframe with scripts and network access
 * disabled by default. Either permission can be toggled independently for the current opening,
 * recreating the iframe with a fresh browsing context; sibling relative assets are read through
 * the authenticated Hub API and inlined ahead of rendering.
 */
export function HtmlPreview({
  api,
  threadId,
  path,
  initialHtml,
  truncated = false,
  phone = false,
  onRefreshText,
}: HtmlPreviewProps) {
  const [scripts, setScripts] = useState(false);
  const [network, setNetwork] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [inlined, setInlined] = useState<InlineResult | null>(null);
  const [loadingRefs, setLoadingRefs] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const initialRef = useRef({ html: initialHtml, truncated });
  const refreshTextRef = useRef(onRefreshText);
  refreshTextRef.current = onRefreshText;

  useEffect(() => {
    let live = true;
    const closed = new AbortController();

    const readBlob = async (targetPath: string): Promise<Blob | null> => {
      if (closed.signal.aborted) return null;
      const one = new AbortController();
      const abort = () => one.abort();
      closed.signal.addEventListener('abort', abort, { once: true });
      const timer = window.setTimeout(abort, SIBLING_READ_TIMEOUT_MS);
      try {
        return await api.threadDownload(threadId, targetPath, one.signal);
      } catch {
        return null;
      } finally {
        window.clearTimeout(timer);
        closed.signal.removeEventListener('abort', abort);
      }
    };

    const load = async () => {
      setError(null);
      setInlined(null);
      setLoadingRefs(0);

      let raw = reloads === 0 && !initialRef.current.truncated ? initialRef.current.html : null;
      if (raw === null) {
        const blob = await readBlob(path);
        if (!live || closed.signal.aborted) return;
        if (blob) {
          if (blob.size > MAX_HTML_PREVIEW_BYTES) {
            setError(t('htmlPreview.tooLarge', sizeLabel(MAX_HTML_PREVIEW_BYTES)));
            return;
          }
          raw = await blob.text();
        } else {
          // Fallback to threadText (e.g. demo mode where download blobs are not served).
          try {
            const file = await api.threadText(threadId, path);
            if (!live || closed.signal.aborted) return;
            if (file.text === null) {
              setError(t('htmlPreview.loadFailed'));
              return;
            }
            raw = file.text;
          } catch {
            if (live) setError(t('htmlPreview.loadFailed'));
            return;
          }
        }
        if (!live || closed.signal.aborted) return;
        if (reloads > 0) refreshTextRef.current?.(raw);
      }

      const refs = relativeRefs(raw);
      if (refs === 0) {
        if (live) setInlined({ html: raw, loaded: 0, missing: 0 });
        return;
      }

      setLoadingRefs(refs);
      try {
        const result = await inlineSiblings(raw, path, readBlob);
        if (live) setInlined(result);
      } catch {
        if (live) setInlined({ html: raw, loaded: 0, missing: refs });
      }
    };

    void load();
    return () => {
      live = false;
      closed.abort();
    };
  }, [api, threadId, path, reloads]);

  const policy = { scripts, network };
  const srcDoc = useMemo(() => (inlined ? previewDocument(inlined.html, policy) : ''), [inlined, scripts, network]);
  // Changing either sandbox flag requires a fresh iframe browsing context before scripts run.
  const frameKey = `${reloads}:${scripts ? 1 : 0}:${network ? 1 : 0}`;
  const name = path.split('/').pop() || path;

  const stateText = phone
    ? scripts && network
      ? t('htmlPreview.stateBothShort')
      : scripts
        ? t('htmlPreview.stateScriptsShort')
        : network
          ? t('htmlPreview.stateNetworkShort')
          : t('htmlPreview.stateNoneShort')
    : scripts && network
      ? t('htmlPreview.stateBoth')
      : scripts
        ? t('htmlPreview.stateScripts')
        : network
          ? t('htmlPreview.stateNetwork')
          : t('htmlPreview.stateNone');

  const hasLocal = Boolean(inlined && (inlined.loaded > 0 || inlined.missing > 0));
  const statusSummary = [
    stateText,
    inlined && inlined.loaded > 0 ? (phone ? t('htmlPreview.loadedShort', inlined.loaded) : t('htmlPreview.loaded', inlined.loaded)) : '',
    inlined && inlined.missing > 0 ? (phone ? t('htmlPreview.missingShort', inlined.missing) : t('htmlPreview.missing', inlined.missing)) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className={`html-preview${phone ? ' phone' : ''}`}>
      <div className="html-preview-bar">
        <span className="html-preview-status" title={hasLocal ? t('htmlPreview.localHint') : undefined}>
          {statusSummary}
        </span>
        <button
          type="button"
          className="html-preview-chip"
          aria-pressed={scripts}
          onClick={() => setScripts((v) => !v)}
        >
          {t('htmlPreview.scripts')}
        </button>
        <button
          type="button"
          className="html-preview-chip"
          aria-pressed={network}
          onClick={() => setNetwork((v) => !v)}
        >
          {t('htmlPreview.network')}
        </button>
        <button
          type="button"
          className="icon-btn html-preview-reload"
          aria-label={t('htmlPreview.reload')}
          title={t('htmlPreview.reload')}
          onClick={() => setReloads((n) => n + 1)}
        >
          <IconRefresh size={14} />
        </button>
      </div>
      {error ? (
        <div className="html-preview-empty">
          <span>{error}</span>
          <button type="button" className="btn-secondary" onClick={() => setReloads((n) => n + 1)}>
            {t('common.retry')}
          </button>
        </div>
      ) : !inlined ? (
        <div className="html-preview-empty">
          {loadingRefs > 0 ? t('htmlPreview.loadingLocal', loadingRefs) : t('common.loading')}
        </div>
      ) : (
        <iframe
          key={frameKey}
          className="html-preview-frame"
          title={t('preview.label', name)}
          sandbox={sandboxFor(policy)}
          srcDoc={srcDoc}
        />
      )}
    </div>
  );
}
