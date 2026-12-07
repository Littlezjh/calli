import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { savePicture, savePictureAsPng } from '../images';
import { MAX_ZOOM, REST, fitted, panBy, zoomAt, type View } from '../zoom';
import { IconChevron, IconClose, IconDownload, IconMinus, IconPlus, IconQuote } from './icons';
import { t } from '../i18n';

export interface LightboxImage {
  url: string;
  /** Original path or filename, used for download and tooltip. */
  name?: string;
  /** Short display caption shown in the gallery header. */
  label?: string;
}

export interface LightboxGallery {
  index: number;
  total: number;
  onStep: (delta: -1 | 1) => void;
  failed?: boolean;
}

interface Props {
  url?: string;
  /** Trusted, themed Mermaid output. Mounted only while the viewer is open. */
  svg?: string;
  /** What the picture is called, for saving it. A path will do: its last part is used. */
  name?: string;
  /** Self-contained multi-image gallery (from ImageStrip / Fold.images). */
  images?: readonly LightboxImage[];
  /** Starting slide index when `images` is provided. */
  initialIndex?: number;
  /** Lazy-loaded multi-image gallery (from SentImages). */
  gallery?: LightboxGallery;
  /** Quotes the picture currently on screen into the active composer. */
  onQuote?: (active?: LightboxImage) => void;
  /** Whether the picture currently on screen is already quoted in the draft. */
  quoted?: boolean | ((active?: LightboxImage) => boolean);
  /** Whether to mount into document.body via createPortal (defaults to true). */
  portal?: boolean;
  onClose: () => void;
}

/** How far a pointer travels before it is dragging rather than tapping. */
const TAP_SLOP = 6;
/** One press of a zoom button, or of + and -. */
const STEP = 1.5;
/** Minimum horizontal swipe distance to step between slides at 1x zoom. */
const SWIPE_THRESHOLD = 48;

function shortName(name?: string): string {
  if (!name) return '';
  const clean = name.replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

/**
 * A picture at full size over everything. Supports both Calli's lazy-loaded `gallery` (SentImages)
 * and self-contained `images[]` multi-image galleries (ImageStrip / Fold.images) with header,
 * side navigation arrows, swipe feedback, bottom filmstrip, and image quoting.
 */
export function Lightbox({
  url = '',
  svg,
  name,
  images,
  initialIndex = 0,
  gallery,
  onQuote,
  quoted,
  portal = true,
  onClose,
}: Props) {
  const inlineGallery = !svg && images && images.length > 0 ? images : null;
  const clampIndex = useCallback(
    (raw: number) => (inlineGallery ? Math.max(0, Math.min(inlineGallery.length - 1, raw)) : 0),
    [inlineGallery],
  );
  const [slideIndex, setSlideIndex] = useState(() => clampIndex(initialIndex));
  useEffect(() => {
    setSlideIndex(clampIndex(initialIndex));
  }, [initialIndex, clampIndex]);

  const safeIndex = inlineGallery ? Math.max(0, Math.min(inlineGallery.length - 1, slideIndex)) : 0;
  const activeSlide = inlineGallery ? inlineGallery[safeIndex] : undefined;
  const activeUrl = activeSlide ? activeSlide.url : url;
  const activeName = activeSlide ? (activeSlide.name ?? name) : name;
  const activeLabel = activeSlide?.label || shortName(activeName);

  const totalSlides = inlineGallery ? inlineGallery.length : gallery ? gallery.total : 1;
  const currentIndex = inlineGallery ? safeIndex : gallery ? gallery.index : 0;
  const hasGallery = !svg && totalSlides > 1;
  const canPrev = hasGallery && currentIndex > 0;
  const canNext = hasGallery && currentIndex < totalSlides - 1;

  const [view, setView] = useState<View>(REST);
  const [swipeOffset, setSwipeOffset] = useState(0);
  /** Why the picture could not be saved, shown for a moment. */
  const [note, setNote] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const drawingRef = useRef<HTMLDivElement>(null);
  const natural = useRef({ width: 0, height: 0 });
  const isSvg = activeUrl.startsWith('data:image/svg+xml');
  const galleryRef = useRef(gallery);
  galleryRef.current = gallery;

  const goPrev = useCallback(() => {
    if (inlineGallery) {
      setSlideIndex((cur) => Math.max(0, cur - 1));
    } else if (galleryRef.current && galleryRef.current.index > 0) {
      galleryRef.current.onStep(-1);
    }
  }, [inlineGallery]);

  const goNext = useCallback(() => {
    if (inlineGallery) {
      setSlideIndex((cur) => Math.min(inlineGallery.length - 1, cur + 1));
    } else if (galleryRef.current && galleryRef.current.index < galleryRef.current.total - 1) {
      galleryRef.current.onStep(1);
    }
  }, [inlineGallery]);

  const goPrevRef = useRef(goPrev);
  goPrevRef.current = goPrev;
  const goNextRef = useRef(goNext);
  goNextRef.current = goNext;

  const [rest, setRest] = useState<{ width: number; height: number } | null>(null);
  const actualScale = rest?.width ? Math.max(1, natural.current.width / rest.width) : 1;
  const maximum = svg ? Math.max(MAX_ZOOM, actualScale * 2) : MAX_ZOOM;
  const fit = () => {
    const img = imgRef.current;
    const stage = stageRef.current;
    const vector = drawingRef.current?.querySelector('svg')?.viewBox.baseVal;
    const size = vector ? { width: vector.width, height: vector.height } : { width: img?.naturalWidth ?? 0, height: img?.naturalHeight ?? 0 };
    if (!stage || !size.width) return;
    natural.current = size;
    setRest(fitted(size, { width: stage.clientWidth, height: stage.clientHeight }, isSvg));
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;
  useLayoutEffect(() => { fitRef.current(); }, [svg]);
  useLayoutEffect(() => {
    if (svg) return;
    setView(REST);
    setSwipeOffset(0);
    setRest(null);
    if (activeUrl && imgRef.current?.complete && imgRef.current.naturalWidth) fitRef.current();
  }, [activeUrl, safeIndex, svg]);
  useEffect(() => {
    const onResize = () => {
      fitRef.current();
      setView(REST);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  /** The picture's size at rest, and where its centre rests on screen. */
  const frame = () => {
    const img = drawingRef.current ?? imgRef.current;
    const stage = stageRef.current?.getBoundingClientRect();
    if (!img || !stage) return null;
    return { size: { width: img.offsetWidth, height: img.offsetHeight }, cx: stage.left + stage.width / 2, cy: stage.top + stage.height / 2 };
  };
  /** Zooms towards a point on screen, or the middle of the picture's place when none is given. */
  const zoom = (factor: number, at?: { x: number; y: number }) => {
    const f = frame();
    if (f) setView((v) => zoomAt(v, factor, at ? { x: at.x - f.cx, y: at.y - f.cy } : { x: 0, y: 0 }, f.size, maximum));
  };
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
      else if (e.key === 'ArrowLeft' && hasGallery) { e.preventDefault(); e.stopPropagation(); goPrevRef.current(); }
      else if (e.key === 'ArrowRight' && hasGallery) { e.preventDefault(); e.stopPropagation(); goNextRef.current(); }
      else if (e.key === 'Tab') {
        const buttons = [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        e.preventDefault();
        buttons[(index + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
      else if (e.key === '+' || e.key === '=') zoomRef.current(STEP);
      else if (e.key === '-') zoomRef.current(1 / STEP);
      else if (e.key === '0') setView(REST);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose, hasGallery]);

  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    rootRef.current?.querySelector<HTMLButtonElement>('.lightbox-close')?.focus();
    return () => { document.body.style.overflow = overflow; previous?.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), { x: e.clientX, y: e.clientY });
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), 2400);
    return () => clearTimeout(timer);
  }, [note]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({ moved: false, multi: false, onPicture: false, swiping: false, startX: 0, startY: 0 });
  const lastTap = useRef<{ time: number; x: number; y: number } | null>(null);
  const onControls = (target: EventTarget) =>
    target instanceof Element &&
    target.closest('.lightbox-bar, .lightbox-close, .lightbox-nav, .lightbox-filmstrip, .lightbox-header') !== null;
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (onControls(e.target) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (pointers.current.size === 0) {
      gesture.current = {
        moved: false,
        multi: false,
        onPicture: e.target === imgRef.current || !!drawingRef.current?.contains(e.target as Node),
        swiping: false,
        startX: e.clientX,
        startY: e.clientY,
      };
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size > 1) {
      gesture.current.moved = true;
      gesture.current.multi = true;
      gesture.current.swiping = false;
      setSwipeOffset(0);
      lastTap.current = null;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const last = pointers.current.get(e.pointerId);
    if (!last) return;
    const before = pointers.current.size === 2 ? spread() : null;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const f = frame();
    if (before) {
      const now = spread();
      gesture.current.moved = true;
      if (f && before.distance > 0) {
        setView((v) => panBy(zoomAt(v, now.distance / before.distance, { x: before.x - f.cx, y: before.y - f.cy }, f.size, maximum), now.x - before.x, now.y - before.y, f.size));
      }
    } else if (pointers.current.size === 1) {
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      if (!gesture.current.moved && Math.hypot(dx, dy) < TAP_SLOP) {
        pointers.current.set(e.pointerId, last);
        return;
      }
      gesture.current.moved = true;
      if (hasGallery && view.scale === 1 && !gesture.current.multi) {
        const totalX = e.clientX - gesture.current.startX;
        const totalY = e.clientY - gesture.current.startY;
        if (!gesture.current.swiping && Math.abs(totalX) > Math.abs(totalY) * 1.1) {
          gesture.current.swiping = true;
        }
        if (gesture.current.swiping) {
          const atEdge = (totalX > 0 && !canPrev) || (totalX < 0 && !canNext);
          setSwipeOffset(totalX * (atEdge ? 0.25 : 0.65));
          return;
        }
      }
      if (f) setView((v) => panBy(v, dx, dy, f.size));
    }
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(e.pointerId) && e.type !== 'pointercancel') {
      if (svg && !gesture.current.moved) {
        const last = lastTap.current;
        if (last && Date.now() - last.time < 350 && Math.hypot(last.x - e.clientX, last.y - e.clientY) < 24) {
          if (view.scale > 1) setView(REST);
          else zoom(Math.max(2, actualScale), { x: e.clientX, y: e.clientY });
          lastTap.current = null;
        } else lastTap.current = { time: Date.now(), x: e.clientX, y: e.clientY };
      } else if (!svg && !gesture.current.multi && gesture.current.moved && view.scale === 1 && hasGallery) {
        const dx = e.clientX - gesture.current.startX;
        const dy = e.clientY - gesture.current.startY;
        if (Math.abs(dx) > SWIPE_THRESHOLD && Math.abs(dx) > Math.abs(dy) * 1.2) {
          if (dx < 0 && canNext) goNext();
          else if (dx > 0 && canPrev) goPrev();
        }
      }
    }
    if (e.type === 'pointercancel') { gesture.current.moved = true; lastTap.current = null; }
    gesture.current.swiping = false;
    setSwipeOffset(0);
    pointers.current.delete(e.pointerId);
  };
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (svg || onControls(e.target)) return;
    if (!gesture.current.moved && !(gesture.current.onPicture && view.scale > 1)) onClose();
  };

  const save = (how: (url: string, name?: string) => Promise<void>) => () => {
    how(activeUrl, activeName).catch(() => setNote(t('lightbox.saveFailed')));
  };

  const zoomed = view.scale > 1;
  const ready = Boolean(svg || activeUrl);
  const isQuoted = typeof quoted === 'function' ? quoted(activeSlide) : Boolean(quoted);
  const imgTransform = zoomed
    ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
    : swipeOffset
      ? `translate3d(${swipeOffset}px, 0, 0)`
      : undefined;

  const content = (
    <div
      ref={rootRef}
      className={`lightbox${svg ? ' lightbox-diagram' : ''}${zoomed ? ' zoomed' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={t(svg ? 'view.mermaid' : 'lightbox.image')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClick={onClick}
    >
      {!svg && (activeLabel || hasGallery) && (
        <div className="lightbox-header" data-testid="lightbox-header">
          {activeLabel && <span className="lightbox-filename" title={activeName}>{activeLabel}</span>}
          {hasGallery && (
            <span className="lightbox-counter lightbox-count" data-testid="lightbox-counter" aria-live="polite">
              {currentIndex + 1} / {totalSlides}
            </span>
          )}
        </div>
      )}
      <div className="lightbox-stage" ref={stageRef}>
        {hasGallery && (
          <button
            type="button"
            className="lightbox-nav is-prev"
            data-testid="lightbox-prev"
            aria-label={t('lightbox.prev')}
            title={t('lightbox.prevKey')}
            disabled={!canPrev}
            onClick={goPrev}
          >
            <IconChevron size={18} />
          </button>
        )}
        {svg ? <div ref={drawingRef} className="lightbox-vector"
          style={{ ...(rest ? { width: rest.width, height: rest.height } : { visibility: 'hidden' }), transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          dangerouslySetInnerHTML={{ __html: svg }} /> : activeUrl ? <img
          ref={imgRef}
          src={activeUrl}
          alt={activeLabel || t('lightbox.alt')}
          draggable={false}
          onLoad={fit}
          style={{
            ...(rest ? { width: rest.width, height: rest.height } : { visibility: 'hidden' }),
            ...(imgTransform ? { transform: imgTransform } : {}),
          }}
        /> : gallery?.failed ? (
          <div className="lightbox-status" role="status">{t('view.imageFailed')}</div>
        ) : (
          <span className="spinner lightbox-spinner" role="status" aria-label={t('view.imageLoading')} />
        )}
        {hasGallery && (
          <button
            type="button"
            className="lightbox-nav is-next"
            data-testid="lightbox-next"
            aria-label={t('lightbox.next')}
            title={t('lightbox.nextKey')}
            disabled={!canNext}
            onClick={goNext}
          >
            <IconChevron size={18} />
          </button>
        )}
      </div>
      {inlineGallery && inlineGallery.length > 1 && (
        <div className="lightbox-filmstrip" data-testid="lightbox-filmstrip" role="tablist" aria-label={t('lightbox.galleryCount', inlineGallery.length)}>
          {inlineGallery.map((item, idx) => (
            <button
              key={`${item.url}-${idx}`}
              type="button"
              role="tab"
              aria-selected={idx === safeIndex}
              className={`lightbox-film-item${idx === safeIndex ? ' is-active' : ''}`}
              aria-label={item.label || shortName(item.name) || `${idx + 1}`}
              title={item.name || item.label}
              onClick={() => setSlideIndex(idx)}
            >
              <img src={item.url} alt={item.label || shortName(item.name) || ''} />
            </button>
          ))}
        </div>
      )}
      <div className="lightbox-bar" role="toolbar" aria-label={t('lightbox.toolbar')}>
        {note && (
          <span className="lightbox-note" role="status">
            {note}
          </span>
        )}
        <button type="button" aria-label={t('lightbox.zoomOut')} title={t('lightbox.zoomOutKey')} disabled={!zoomed || !ready} onClick={() => zoom(1 / STEP)}>
          <IconMinus size={17} />
        </button>
        {svg ? <>
          <button type="button" onClick={() => setView(REST)}>{t('lightbox.fit')}</button>
          <button type="button" aria-label={t('lightbox.actual')} onClick={() => setView({ scale: actualScale, x: 0, y: 0 })}>{t('lightbox.percent', 100)}</button>
        </> : <button type="button" className="lightbox-scale" aria-label={t('lightbox.reset')} title={t('lightbox.resetKey')} disabled={!zoomed || !ready} onClick={() => setView(REST)}>
          {Math.round(view.scale * 100)}%
        </button>}
        <button type="button" aria-label={t('lightbox.zoomIn')} title={t('lightbox.zoomInKey')} disabled={view.scale >= maximum || !ready} onClick={() => zoom(STEP)}>
          <IconPlus size={17} />
        </button>
        {!svg && <>
        <span className="lightbox-sep" aria-hidden="true" />
        {isSvg ? (
          <>
            <button type="button" className="lightbox-save" aria-label={t('lightbox.svg')} title={t('lightbox.svg')} disabled={!activeUrl} onClick={save(savePicture)}>
              <IconDownload size={16} /> SVG
            </button>
            <button type="button" className="lightbox-save" aria-label={t('lightbox.png')} title={t('lightbox.png')} disabled={!activeUrl} onClick={save(savePictureAsPng)}>
              <IconDownload size={16} /> PNG
            </button>
          </>
        ) : (
          <button type="button" aria-label={t('common.download')} title={t('common.download')} disabled={!activeUrl} onClick={save(savePicture)}>
            <IconDownload size={17} />
          </button>
        )}
        {onQuote && (
          <>
            <span className="lightbox-sep" aria-hidden="true" />
            <button
              type="button"
              className={`lightbox-quote${isQuoted ? ' quoted' : ''}`}
              aria-label={t(isQuoted ? 'lightbox.quoted' : 'view.quoteImage')}
              title={t(isQuoted ? 'lightbox.quoted' : 'view.quoteImage')}
              disabled={!ready}
              onClick={() => {
                onQuote(activeSlide);
                onClose();
              }}
            >
              <IconQuote size={15} />
              <span>{t(isQuoted ? 'lightbox.quoted' : 'lightbox.quote')}</span>
            </button>
          </>
        )}
        </>}
      </div>
      <button type="button" className="lightbox-close" aria-label={t('common.close')} onClick={onClose}>
        <IconClose size={18} />
      </button>
    </div>
  );

  return portal && typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
