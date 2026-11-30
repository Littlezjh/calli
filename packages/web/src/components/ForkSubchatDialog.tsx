import { useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type DragEvent as ReactDragEvent } from 'react';
import type { AgentInfo, Api, ModelOption, OutgoingImage, Thread } from '../api';
import { MAX_IMAGES, prepareImage, type PreparedImage } from '../images';
import { DialogSurface } from './Dialog';
import { Lightbox } from './Lightbox';
import { Popover } from './Popover';
import { AgentPicker, imagesBlocked, imagesNote, modelName } from './Pickers';
import { AgentMark, IconArrowRight, IconCheck, IconChevron, IconClose, IconImage } from './icons';
import { t } from '../i18n';
import './fork-subchat.css';

export interface ForkChoice {
  agent: string;
  model: string | null;
  firstMessage: string;
  images: OutgoingImage[];
  worktree: boolean;
  lightweight: boolean;
  continueFromSource: boolean;
  forkKind: 'fork' | 'handoff';
}

function clipboardFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  if (data.files?.length) return [...data.files];
  return [...(data.items ?? [])]
    .filter((item) => item.kind === 'file')
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));
}

interface Props {
  api: Api;
  agents: AgentInfo[];
  thread: Thread;
  /** `handoff`: fresh session with 0-token anchor + cross-Agent/Model switching; `fork`: native full-history copy. */
  mode: 'fork' | 'handoff';
  worktreeAvailable: boolean;
  worktreeBranch?: string | null;
  onConfirm: (opts: ForkChoice) => void;
  onCancel: () => void;
}

/**
 * Codex-style unified composer sheet serving both "Continue in new chat" (handoff) and "Fork" (native copy):
 * - Single rounded composer box holds the optional note above an embedded borderless Agent & Model toolbar.
 * - In `handoff` mode the user can switch Agent/Model freely and starts a fresh session with a silent
 *   0-token progress anchor; in `fork` mode the Agent stays locked to the source for native full-history copy.
 */
export function ForkSubchatDialog({
  api,
  agents,
  thread,
  mode,
  worktreeAvailable,
  worktreeBranch = null,
  onConfirm,
  onCancel,
}: Props) {
  const selectableAgents = useMemo(() => {
    const visible = agents.filter((a) => a.available && !a.hidden);
    if (visible.some((a) => a.id === thread.agent)) return visible;
    const current = agents.find((a) => a.id === thread.agent);
    return current ? [current, ...visible] : visible;
  }, [agents, thread.agent]);

  const isHandoff = mode === 'handoff';
  const [agent, setAgent] = useState(thread.agent);
  const [models, setModels] = useState<ModelOption[] | null>(null);
  const [modelError, setModelError] = useState('');
  const [model, setModel] = useState<string | null>(thread.model ?? null);
  const [firstMessage, setFirstMessage] = useState('');
  const [images, setImages] = useState<PreparedImage[]>([]);
  const [preparing, setPreparing] = useState(0);
  const [imageError, setImageError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [preview, setPreview] = useState<PreparedImage | null>(null);
  const [worktree, setWorktree] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const imagesRef = useRef<PreparedImage[]>([]);
  imagesRef.current = images;
  const preparingRef = useRef(0);
  preparingRef.current = preparing;

  const trimmedMsg = firstMessage.trim();
  const hasContent = trimmedMsg.length > 0 || images.length > 0;
  const activeAgent = selectableAgents.find((a) => a.id === agent);
  const hasModelCatalog = activeAgent?.capabilities.modelCatalog !== false;
  const attachBlocked = activeAgent && !activeAgent.capabilities.images
    ? t('app.noImages', activeAgent.label)
    : imagesBlocked(models ?? [], model);
  const attachNote = imagesNote(models ?? [], model);
  const submitDisabled = preparing > 0 || Boolean(images.length && attachBlocked);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.previewUrl));
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setModels(null);
    setModelError('');
    if (!agent || !hasModelCatalog) return () => { alive = false; };
    void api
      .models(agent)
      .then((list) => {
        if (!alive) return;
        setModels(list);
        setModel((cur) => {
          if (cur && list.some((m) => m.id === cur)) return cur;
          return null;
        });
      })
      .catch((e) => {
        if (alive) setModelError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [api, agent, hasModelCatalog]);

  const pickAgent = (next: string) => {
    setAgent(next);
    setModel(next === thread.agent ? (thread.model ?? null) : null);
    setImageError('');
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setImageError('');
    if (attachBlocked) {
      setImageError(attachBlocked);
      return;
    }
    const room = MAX_IMAGES - imagesRef.current.length - preparingRef.current;
    if (room <= 0) {
      setImageError(t('composer.maxImages', MAX_IMAGES));
      return;
    }
    if (files.length > room) setImageError(t('composer.maxImagesDropped', MAX_IMAGES));
    const picked = files.slice(0, room);
    setPreparing((n) => n + picked.length);
    const results = await Promise.allSettled(picked.map(prepareImage));
    if (!mountedRef.current) {
      for (const r of results) if (r.status === 'fulfilled') URL.revokeObjectURL(r.value.previewUrl);
      return;
    }
    setPreparing((n) => n - picked.length);
    const ready = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) setImageError(failed.reason instanceof Error ? failed.reason.message : t('composer.imageFailed'));
    if (ready.length) setImages((prev) => [...prev, ...ready]);
    textareaRef.current?.focus();
  };

  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;

  // Catch Cmd/Ctrl+V even right after the dialog opens (before the user clicks inside the textarea).
  useEffect(() => {
    if (preview) return;
    const onDocPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return;
      const files = clipboardFiles(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      void addFilesRef.current(files);
    };
    document.addEventListener('paste', onDocPaste);
    return () => document.removeEventListener('paste', onDocPaste);
  }, [preview]);

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((img) => img.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((img) => img.id !== id);
    });
    setImageError('');
  };

  const onComposerPaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
    const files = clipboardFiles(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    void addFiles(files);
  };

  const hasFiles = (e: ReactDragEvent) => [...e.dataTransfer.types].includes('Files');
  const onDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDragOver(false);
    void addFiles([...e.dataTransfer.files]);
  };

  const submit = () => {
    if (submitDisabled) return;
    onConfirm({
      agent: isHandoff ? agent : thread.agent,
      model: hasModelCatalog ? model : null,
      firstMessage: trimmedMsg,
      images: images.map(({ data, mimeType }) => ({ data, mimeType })),
      worktree: worktreeAvailable && worktree,
      lightweight: isHandoff,
      continueFromSource: isHandoff && !hasContent,
      forkKind: isHandoff ? 'handoff' : 'fork',
    });
  };

  const currentModelLabel = !hasModelCatalog
    ? t('auto.modelDefault')
    : models
      ? modelName(models, model)
      : model ?? t('auto.modelDefault');

  const titleLabel = isHandoff ? t('actions.handoffContinue') : t('sidebar.fork');
  const primaryLabel = hasContent
    ? (isHandoff ? t('actions.handoffAndSend') : t('actions.forkAndSend'))
    : (isHandoff ? t('actions.handoffContinue') : t('actions.forkConfirm'));
  const activeImageError = (images.length > 0 && attachBlocked) ? attachBlocked : imageError;

  return (
    <>
    <DialogSurface className="fork-subchat-dialog" labelledBy="fork-card-title" onClose={onCancel}>
      <div className="fork-card-head">
        <h2 id="fork-card-title" className="dialog-title">
          {titleLabel}
        </h2>
      </div>

      <div className="fork-card-body">
        <div
          className={`fork-composer${dragOver ? ' drag-over' : ''}`}
          onPaste={onComposerPaste}
          onDragOver={(e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
          }}
          onDrop={onDrop}
        >
          {(images.length > 0 || preparing > 0) && (
            <div className="attachments" aria-label={t('composer.attachments')}>
              {images.map((img) => (
                <div key={img.id} className="attachment">
                  <button
                    type="button"
                    className="attachment-view"
                    aria-label={t('preview.label', img.name)}
                    title={t('files.preview')}
                    onClick={() => setPreview(img)}
                  >
                    <img src={img.previewUrl} alt={img.name} />
                  </button>
                  <button
                    type="button"
                    className="attachment-remove"
                    aria-label={t('composer.remove', img.name)}
                    onClick={() => removeImage(img.id)}
                  >
                    <IconClose size={12} />
                  </button>
                </div>
              ))}
              {Array.from({ length: preparing }, (_, i) => (
                <div key={`p-${i}`} className="attachment pending" aria-label={t('composer.processing')} />
              ))}
            </div>
          )}
          <label className="fork-composer-field">
            <span className="sr-only">{t('actions.forkFirstMessageLabel')}</span>
            <textarea
              ref={textareaRef}
              rows={2}
              value={firstMessage}
              placeholder={isHandoff ? t('actions.forkPlaceholder') : t('actions.forkFullPlaceholder')}
              onChange={(e) => setFirstMessage(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </label>
          <div className="fork-composer-bar">
            {isHandoff ? (
              <AgentPicker api={api} agents={selectableAgents} value={agent} onChange={pickAgent} />
            ) : (
              <span className="fork-composer-agent-fixed">
                {activeAgent?.icon ? <AgentMark path={activeAgent.icon} size={14} /> : null}
                <span>{activeAgent?.label ?? thread.agent}</span>
              </span>
            )}
            {hasModelCatalog && (
              <>
                <span className="fork-composer-sep" aria-hidden="true">·</span>
                <Popover
                  triggerClassName="context-btn fork-composer-model"
                  label={t('actions.forkModelLabel')}
                  trigger={
                    <>
                      <span className="fork-card-model-name">{currentModelLabel}</span>
                      <IconChevron size={12} open />
                    </>
                  }
                >
                  {(close) => (
                    <div role="menu">
                      <button
                        type="button"
                        className="pop-item compact"
                        role="menuitemradio"
                        aria-checked={model === null}
                        onClick={() => {
                          setModel(null);
                          setImageError('');
                          close();
                        }}
                      >
                        <span className="pop-item-text">
                          <span className="pop-item-label">{t('auto.modelDefault')}</span>
                        </span>
                        <span className="pop-item-check">{model === null && <IconCheck size={15} />}</span>
                      </button>
                      {models
                        ?.filter((m) => m.id !== 'default')
                        .map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="pop-item compact"
                            role="menuitemradio"
                            aria-checked={model === m.id}
                            onClick={() => {
                              setModel(m.id);
                              setImageError('');
                              close();
                            }}
                          >
                            <span className="pop-item-text">
                              <span className="pop-item-label">{m.label}</span>
                            </span>
                            <span className="pop-item-check">{model === m.id && <IconCheck size={15} />}</span>
                          </button>
                        ))}
                      {!models && !modelError && <p className="fork-card-pop-note">{t('common.loading')}</p>}
                      {modelError && (
                        <p className="panel-error fork-card-pop-note" role="alert">
                          {modelError}
                        </p>
                      )}
                    </div>
                  )}
                </Popover>
              </>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                const list = [...(e.target.files ?? [])];
                e.target.value = '';
                if (list.length) void addFiles(list);
              }}
            />
            <button
              type="button"
              className="fork-attach-btn"
              aria-label={t('actions.forkAddImage')}
              title={attachBlocked ?? t('actions.forkAddImage')}
              disabled={Boolean(attachBlocked) || images.length + preparing >= MAX_IMAGES}
              onClick={() => fileInputRef.current?.click()}
            >
              <IconImage size={16} />
            </button>
          </div>
        </div>

        {activeImageError ? (
          <p className="panel-error fork-image-note" role="alert">{activeImageError}</p>
        ) : images.length > 0 && attachNote ? (
          <p className="fork-image-hint" role="status">{attachNote}</p>
        ) : null}

        {worktreeAvailable && (
          <label className="fork-check-row">
            <input type="checkbox" checked={worktree} onChange={(e) => setWorktree(e.target.checked)} />
            <span className="fork-check-label">{t('actions.forkWorktreeOption')}</span>
            {worktreeBranch && <span className="fork-check-note">{worktreeBranch}</span>}
          </label>
        )}
      </div>

      <div className="dialog-actions fork-card-actions">
        <button type="button" className="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button type="button" className="primary" disabled={submitDisabled} onClick={submit}>
          {primaryLabel}
          <IconArrowRight size={14} />
        </button>
      </div>
    </DialogSurface>
    {preview && <Lightbox url={preview.previewUrl} name={preview.name} onClose={() => setPreview(null)} />}
    </>
  );
}
