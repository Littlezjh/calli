import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Api, Thread, TopicPendingRequest, TopicSupervisionBranch } from '../api';
import { t } from '../i18n';
import {
  BRANCH_COLLAPSE_MIN,
  topicFamilyBuckets,
  type SupervisionAnswerEntry,
  type SupervisionBranchEntry,
} from '../supervision';
export { topicFamilyBuckets };
import { clockLabel, type SupervisionAction } from '../timeline';
import { Popover } from './Popover';
import {
  IconCheck,
  IconCheckCircle,
  IconChevron,
  IconClock,
  IconCopy,
  IconExternal,
  IconFork,
  IconHand,
  IconHandover,
  IconRefresh,
  IconStop,
} from './icons';

function relativeTimeLabel(iso: string | undefined): string {
  if (!iso) return t('supervise.branchNoActivity');
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return t('supervise.branchNoActivity');
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return t('supervise.branchActiveNow');
  if (diffMin < 60) return t('supervise.branchActiveMins', diffMin);
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t('supervise.branchActiveHours', diffHr);
  return t('supervise.branchActiveDays', Math.floor(diffHr / 24));
}

function branchTagLabel(entry: { tag?: string | null; forkKind?: string | null; wake?: string }): string | null {
  if (entry.tag) return entry.tag;
  if (entry.forkKind === 'handoff' || entry.wake === 'continued') return t('supervise.tagContinue');
  if (entry.forkKind === 'fork') return t('supervise.tagFork');
  return entry.wake === 'created' ? t('supervise.tagNew') : null;
}

type LiveThreadSummary = Pick<Thread, 'id' | 'title'> & Partial<Thread>;

function branchStatusLine(thread: Partial<Thread>): { text: string; tone: 'warn' | 'done' | 'muted' } {
  if (thread.doneAt) return { text: t('supervise.statusDone'), tone: 'done' };
  if (thread.waitingReason === 'approval') return { text: t('supervise.statusApproval'), tone: 'warn' };
  if (thread.waitingReason === 'plan') return { text: t('supervise.statusPlan'), tone: 'warn' };
  if (thread.waitingReason === 'question') return { text: t('supervise.statusQuestion'), tone: 'warn' };
  if (thread.status === 'error') return { text: thread.failure?.message || t('supervise.statusError'), tone: 'warn' };
  if (thread.report?.stage === 'blocked') return { text: thread.report.note || t('supervise.statusBlocked'), tone: 'warn' };
  if (thread.status === 'running') return { text: t('supervise.statusRunning'), tone: 'muted' };
  if (thread.report?.stage === 'review') return { text: thread.report.note || t('supervise.statusReview'), tone: 'done' };
  return { text: thread.report?.note || t('supervise.statusIdle'), tone: 'muted' };
}

/**
 * Persona-style single-row live branch handoff cards inside the main conversation timeline.
 * 1–2 cards render directly; 3+ consecutive cards fold behind one compact summary pill.
 */
export function SupervisionBranchCards({
  entries,
  threads,
  onOpenThread,
}: {
  entries: SupervisionBranchEntry[];
  threads?: LiveThreadSummary[];
  onOpenThread?: (threadId: string) => void;
}) {
  const collapsible = entries.length >= BRANCH_COLLAPSE_MIN;
  const [open, setOpen] = useState(!collapsible);
  const byId = useMemo(() => new Map((threads ?? []).map((item) => [item.id, item])), [threads]);

  const renderCard = (entry: SupervisionBranchEntry) => {
    const live = byId.get(entry.targetId);
    const title = live?.title || entry.targetTitle;
    const tag = branchTagLabel({
      tag: live?.forkTag ?? entry.tag,
      forkKind: live?.forkKind ?? entry.forkKind,
      wake: entry.wake,
    });
    const st = live
      ? branchStatusLine(live)
      : { text: t('supervise.statusIdle'), tone: 'muted' as const };
    const active = live?.updatedAt ? relativeTimeLabel(live.updatedAt) : relativeTimeLabel(entry.at);
    const interactive = Boolean(onOpenThread);
    const body = (
      <>
        <span className="tsup-handoff-lead" aria-hidden="true">
          <IconHandover size={16} />
        </span>
        <span className="tsup-branch-main">
          <span className="tsup-branch-top">
            <span className="tsup-branch-title">{title}</span>
            {tag && <span className="tsup-branch-tag">{tag}</span>}
          </span>
          <span className="tsup-handoff-meta">
            <span className="tsup-handoff-time">
              <IconClock size={11} />
              <span>{active}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className={`tsup-branch-sub ${st.tone}`}>
              {st.tone === 'done' ? <IconCheckCircle size={12} filled /> : null}
              <span>{st.text}</span>
            </span>
          </span>
        </span>
        {interactive && (
          <span className="tsup-branch-open" aria-hidden="true">
            <IconExternal size={14} />
          </span>
        )}
      </>
    );

    if (!interactive) {
      return (
        <div key={entry.targetId} className="tsup-handoff-card">
          {body}
        </div>
      );
    }
    return (
      <button
        key={entry.targetId}
        type="button"
        className="tsup-handoff-card interactive"
        onClick={() => onOpenThread!(entry.targetId)}
      >
        {body}
      </button>
    );
  };

  if (collapsible && !open) {
    return (
      <div className="row tsup-row">
        <button
          type="button"
          className="tsup-pill"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          <span className="tsup-pill-icon muted">
            <IconHandover size={13} />
          </span>
          <span className="tsup-pill-text">
            <span className="tsup-pill-title">{t('supervise.branchGroupSummary', entries.length)}</span>
          </span>
          <span className="tsup-pill-chevron">
            <IconChevron size={12} open={false} />
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="row tsup-row tsup-handoff-list">
      {collapsible && (
        <button
          type="button"
          className="tsup-pill"
          aria-expanded={true}
          onClick={() => setOpen(false)}
        >
          <span className="tsup-pill-icon muted">
            <IconHandover size={13} />
          </span>
          <span className="tsup-pill-text">
            <span className="tsup-pill-title">{t('supervise.branchGroupSummary', entries.length)}</span>
          </span>
          <span className="tsup-pill-chevron">
            <IconChevron size={12} open={true} />
          </span>
        </button>
      )}
      {entries.map(renderCard)}
    </div>
  );
}

/**
 * Persona AnsweredLine-style unified expandable container:
 * collapsed = single pill (`Branch · answered N items`);
 * expanded = the same container opens into a rounded card with every Q/A & reason inside.
 * Clicking the branch name jumps straight to the branch; clicking the summary toggles details.
 */
export function SupervisionAnswerGroup({
  targetId,
  targetTitle,
  entries,
  onOpenThread,
}: {
  targetId: string;
  targetTitle: string;
  entries: SupervisionAnswerEntry[];
  onOpenThread?: (threadId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const first = entries[0];
  const anyRejected = entries.some((e) => e.allowed === false);
  const summary = entries.length === 1
    ? t('supervise.answeredOne', first.reason ? `${first.picked} · ${first.reason}` : first.picked)
    : t('supervise.answeredCount', entries.length);

  return (
    <div className="row tsup-row">
      <div className={`tsup-answer-box${open ? ' open' : ''}`}>
        <div className="tsup-answer-head">
          <span className={`tsup-pill-icon${anyRejected ? ' rejected' : ''}`} aria-hidden="true">
            {anyRejected ? <IconHand size={13} /> : <IconCheck size={13} />}
          </span>
          {onOpenThread ? (
            <button
              type="button"
              className="tsup-answer-branch"
              onClick={() => onOpenThread(targetId)}
            >
              {targetTitle}
            </button>
          ) : (
            <span className="tsup-answer-branch static">{targetTitle}</span>
          )}
          <button
            type="button"
            className="tsup-answer-toggle"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <span className="tsup-pill-text">
              {'· '}
              {summary}
            </span>
            <span className="tsup-pill-chevron">
              <IconChevron size={12} open={open} />
            </span>
          </button>
        </div>

        {open && (
          <div className="tsup-answer-body">
            {entries.map((entry, idx) => (
              <div key={`${entry.requestId || idx}-${idx}`} className="tsup-detail-item">
                {entry.question && <div className="tsup-detail-q">{entry.question}</div>}
                <div className="tsup-detail-meta">
                  {t('supervise.detailPicked', entry.picked)}
                  {entry.reason ? ` · ${t('supervise.detailReason', entry.reason)}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Collapsed instruction card sent from main chat to a sub-branch (Persona Screenshot 1 style). */
export function SupervisionInstructionCard({
  data,
  onOpenThread,
}: {
  data: Extract<SupervisionAction, { action: 'say' }>;
  onOpenThread?: (threadId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const longText = data.text.length > 150 || data.text.split('\n').length > 3;

  const copyInstruction = () => {
    void navigator.clipboard?.writeText(data.text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }).catch(() => undefined);
  };

  return (
    <div className="row tsup-row">
      <div className="tsup-say">
        <div className="tsup-say-head">
          {data.interrupted && (
            <>
              <span className="tsup-interrupt-dot" aria-hidden="true" />
              <span className="tsup-interrupt-label">{t('supervise.interrupted')}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span>{t('supervise.sentPrefix')}</span>
          {onOpenThread ? (
            <button
              type="button"
              className="tsup-target-link"
              onClick={() => onOpenThread(data.targetId)}
            >
              @{data.targetTitle}
            </button>
          ) : (
            <span className="tsup-pill-title">@{data.targetTitle}</span>
          )}
        </div>
        <div className="tsup-say-box">
          <div className={`tsup-say-text${longText && !expanded ? ' clamped' : ''}`}>
            {data.text}
          </div>
          {(longText || expanded) && (
            <div className="tsup-say-actions">
              {longText && (
                <button
                  type="button"
                  className="tsup-expand-btn"
                  aria-expanded={expanded}
                  onClick={() => setExpanded((v) => !v)}
                >
                  <span>{expanded ? t('supervise.collapse') : t('supervise.expand')}</span>
                  <span className={`tsup-down-chevron${expanded ? ' open' : ''}`} aria-hidden="true">
                    <IconChevron size={11} />
                  </span>
                </button>
              )}
              {expanded && (
                <button type="button" className="tsup-copy-btn" onClick={copyInstruction}>
                  <IconCopy size={12} />
                  <span>{copied ? t('supervise.copied') : t('supervise.copyText')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Quiet single-line mark when the main chat stops a running branch. */
export function SupervisionStopLine({
  data,
  onOpenThread,
}: {
  data: Extract<SupervisionAction, { action: 'stop' }>;
  onOpenThread?: (threadId: string) => void;
}) {
  return (
    <div className="row tsup-row">
      <div className="tsup-watch-line">
        <IconStop size={12} />
        <span>{t('supervise.stoppedBranch', data.targetTitle)}</span>
        {onOpenThread && (
          <button type="button" className="tsup-target-link" onClick={() => onOpenThread(data.targetId)}>
            {t('supervise.openBranch')}
          </button>
        )}
      </div>
    </div>
  );
}

/** Quiet single-line mark when continuous watch or recurring wakeup is armed or stopped. */
export function SupervisionWatchLine({
  data,
}: {
  data: Extract<SupervisionAction, { action: 'watch' }>;
}) {
  const label = !data.active
    ? t('supervise.watchStopped')
    : data.mode === 'loop' && data.nextAt
      ? t('supervise.loopArmed', clockLabel(data.nextAt), data.goal || t('supervise.loopDefaultGoal', data.intervalMinutes ?? 30))
      : t('supervise.watchArmed', data.goal || t('supervise.watchDefaultGoal'));

  return (
    <div className="row tsup-row">
      <div className="tsup-watch-line">
        <IconRefresh size={13} />
        <span>{label}</span>
      </div>
    </div>
  );
}

/** Whole-turn fold for background supervision turns finished with `visibility: "silent"`. */
export function SilentSupervisionTurn({
  summary,
  mode,
  at,
  answerCount,
  sayCount,
  children,
}: {
  summary: string;
  mode: 'watch' | 'loop';
  at: string;
  answerCount: number;
  sayCount: number;
  children: () => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const time = clockLabel(at);
  const counts: string[] = [];
  if (answerCount > 0) counts.push(t('supervise.shortAnswers', answerCount));
  if (sayCount > 0) counts.push(t('supervise.shortPushes', sayCount));
  const prefix = mode === 'loop' ? t('supervise.silentLoop', time) : t('supervise.silentWatch', time);

  return (
    <div className="row tsup-silent-wrap">
      <button
        type="button"
        className="tsup-pill"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="tsup-pill-icon muted">
          <IconRefresh size={13} />
        </span>
        <span className="tsup-pill-text">
          <span className="tsup-pill-title">{prefix}</span>
          {' · '}
          {summary}
          {counts.length > 0 ? ` (${counts.join(' · ')})` : ''}
        </span>
        <span className="tsup-pill-chevron">
          <IconChevron size={12} open={open} />
        </span>
      </button>
      {open && <div className="tsup-silent-body">{children()}</div>}
    </div>
  );
}

function BranchListPopover({
  heading,
  threads,
  onSelect,
}: {
  heading: string;
  threads: Thread[];
  onSelect: (id: string) => void;
}) {
  return (
    <div className="tsup-pop">
      <div className="tsup-pop-head">
        <span>{heading}</span>
        <span>{threads.length}</span>
      </div>
      {threads.length === 0 ? (
        <div className="tsup-pop-empty">{t('supervise.bucketEmpty')}</div>
      ) : (
        threads.map((branch) => {
          const st = branchStatusLine(branch);
          const tag = branchTagLabel({ tag: branch.forkTag, forkKind: branch.forkKind });
          return (
            <button
              key={branch.id}
              type="button"
              className="tsup-branch-card"
              onClick={() => onSelect(branch.id)}
            >
              <span className="tsup-branch-lead" aria-hidden="true">
                <IconFork size={13} />
              </span>
              <span className="tsup-branch-main">
                <span className="tsup-branch-top">
                  <span className="tsup-branch-title">{branch.title}</span>
                  {tag && <span className="tsup-branch-tag">{tag}</span>}
                </span>
                <span className={`tsup-branch-sub ${st.tone}`}>
                  {st.tone === 'done' ? <IconCheckCircle size={11} filled /> : <IconClock size={11} />}
                  <span>{st.text}</span>
                </span>
              </span>
              <span className="tsup-branch-open" aria-hidden="true">
                <IconExternal size={13} />
              </span>
            </button>
          );
        })
      )}
    </div>
  );
}

/**
 * In-place Needs-You popover (Persona AssistantActionBar / NeedsYouRow aesthetic):
 * lazily loads pending approvals & questions on open so the user can approve, reject, or answer
 * single-question items directly without leaving the main chat.
 */
function NeedsYouPopover({
  api,
  ownerId,
  threads,
  onSelect,
  onRefresh,
  onError,
}: {
  api: Api;
  ownerId: string;
  threads: Thread[];
  onSelect: (id: string) => void;
  onRefresh: () => unknown;
  onError: (error: unknown) => void;
}) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>(() => (threads.length ? 'loading' : 'ready'));
  const [details, setDetails] = useState<Map<string, TopicSupervisionBranch>>(new Map());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [handled, setHandled] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (!threads.length) {
      setState('ready');
      return;
    }
    let alive = true;
    setState('loading');
    void api.threadSupervision(ownerId).then(
      (snap) => {
        if (!alive) return;
        setDetails(new Map(snap.threads.map((item) => [item.id, item])));
        setState('ready');
      },
      () => {
        if (!alive) return;
        setState('error');
      },
    );
    return () => { alive = false; };
  }, [api, ownerId, threads.length]);

  const act = async (requestId: string, fn: () => Promise<void>) => {
    setBusyId(requestId);
    try {
      await fn();
      setHandled((prev) => new Set(prev).add(requestId));
      await onRefresh();
    } catch (err) {
      onError(err);
    } finally {
      setBusyId(null);
    }
  };

  const renderPending = (branch: Thread, req: TopicPendingRequest) => {
    if (handled.has(req.requestId)) {
      return (
        <div key={req.requestId} className="tsup-inline-done">
          <IconCheck size={12} />
          <span>{t('supervise.answeredInline')}</span>
        </div>
      );
    }
    const busy = busyId === req.requestId;
    if (req.kind === 'approval') {
      const allowOptions = req.options.filter((o) => o.kind.startsWith('allow'));
      const rejectOption = req.options.find((o) => o.kind.startsWith('reject'));
      return (
        <div key={req.requestId} className="tsup-inline-req">
          <div className="tsup-inline-req-head">
            <span className="tsup-inline-req-title">{req.command || req.title}</span>
            {req.risk === 'redline' && (
              <span className="tsup-inline-badge warn">{t('supervise.redlineBadge')}</span>
            )}
          </div>
          {req.riskReason && <div className="tsup-inline-reason">{req.riskReason}</div>}
          <div className="tsup-inline-actions">
            {allowOptions.map((opt) => (
              <button
                key={opt.optionId}
                type="button"
                className={`tsup-inline-btn${opt.kind === 'allow_once' ? ' primary' : ''}`}
                disabled={busy}
                onClick={() => void act(req.requestId, () => api.decide(req.requestId, { optionId: opt.optionId }))}
              >
                {opt.name}
              </button>
            ))}
            <button
              type="button"
              className="tsup-inline-btn"
              disabled={busy}
              onClick={() => void act(req.requestId, () => api.decide(req.requestId, rejectOption ? { optionId: rejectOption.optionId } : { cancel: true }))}
            >
              {rejectOption?.name || t('supervise.rejectApproval')}
            </button>
          </div>
        </div>
      );
    }

    // Single-question choice / plan confirmation can be answered directly in place.
    const single = req.questions.length === 1 && req.questions[0].options.length > 0 && !req.questions[0].multiple
      ? req.questions[0]
      : null;
    if (!single) {
      return (
        <div key={req.requestId} className="tsup-inline-req">
          <div className="tsup-inline-req-title">{req.questions[0]?.question || req.title}</div>
          <div className="tsup-inline-actions">
            <button type="button" className="tsup-inline-btn" onClick={() => onSelect(branch.id)}>
              {t('supervise.openBranchMulti')}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div key={req.requestId} className="tsup-inline-req">
        <div className="tsup-inline-req-title">{single.question || req.title}</div>
        <div className="tsup-inline-actions">
          {single.options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`tsup-inline-btn${opt.recommended ? ' primary' : ''}`}
              disabled={busy}
              onClick={() => void act(req.requestId, () => api.answerInput(req.requestId, { answers: { [single.id]: [opt.value] } }))}
            >
              <span>{opt.label}</span>
              {opt.recommended && <span className="tsup-rec-tag">{t('supervise.recommendedBadge')}</span>}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="tsup-pop">
      <div className="tsup-pop-head">
        <span>{t('supervise.bucketNeedsYou')}</span>
        <span>{threads.length}</span>
      </div>
      {threads.length === 0 ? (
        <div className="tsup-pop-empty">{t('supervise.bucketEmpty')}</div>
      ) : (
        <>
          {state === 'loading' && <div className="tsup-pop-status">{t('supervise.loadingPending')}</div>}
          {state === 'error' && <div className="tsup-pop-status warn">{t('supervise.loadPendingFailed')}</div>}
          {threads.map((branch) => {
            const st = branchStatusLine(branch);
            const tag = branchTagLabel({ tag: branch.forkTag, forkKind: branch.forkKind });
            const pending = details.get(branch.id)?.pending ?? [];
            return (
              <div key={branch.id} className="tsup-needs-wrap">
                <button
                  type="button"
                  className="tsup-branch-card"
                  onClick={() => onSelect(branch.id)}
                >
                  <span className="tsup-branch-lead" aria-hidden="true">
                    <IconFork size={13} />
                  </span>
                  <span className="tsup-branch-main">
                    <span className="tsup-branch-top">
                      <span className="tsup-branch-title">{branch.title}</span>
                      {tag && <span className="tsup-branch-tag">{tag}</span>}
                    </span>
                    <span className={`tsup-branch-sub ${st.tone}`}>
                      <IconClock size={11} />
                      <span>{st.text}</span>
                    </span>
                  </span>
                  <span className="tsup-branch-open" aria-hidden="true">
                    <IconExternal size={13} />
                  </span>
                </button>
                {pending.map((req) => renderPending(branch, req))}
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}

/**
 * Compact Persona Screenshot 1 bottom dock directly above the composer:
 * - Optional faded 1-line recurring-loop / watch strip on top showing next time + goal text.
 * - Clean 3-pill strip below (Needs you / In progress / Done).
 * Appears ONLY when the active conversation belongs to a topic with related fork branches
 * or has an active supervision watch. Derived synchronously from loaded threads (zero shift).
 */
export function TopicSupervisionDock({
  api,
  thread,
  threads,
  onOpenThread,
  onRefresh,
  onError,
}: {
  api: Api;
  thread: Thread;
  threads: Thread[];
  onOpenThread: (threadId: string) => void;
  onRefresh: () => unknown;
  onError: (error: unknown) => void;
}) {
  const [stopping, setStopping] = useState(false);
  const buckets = useMemo(() => topicFamilyBuckets(thread, threads), [thread, threads]);
  const watch = thread.supervision?.active ? thread.supervision : null;

  if (buckets.total === 0 && !watch) return null;

  const stopWatch = async (close: () => void) => {
    setStopping(true);
    try {
      await api.stopThreadSupervision(thread.id);
      await onRefresh();
      close();
    } catch (err) {
      onError(err);
    } finally {
      setStopping(false);
    }
  };

  const watchBannerText = watch
    ? (watch.mode === 'loop' && watch.nextAt
        ? t('supervise.watchBannerLoop', clockLabel(watch.nextAt), watch.goal || t('supervise.loopDefaultGoal', watch.intervalMinutes ?? 30))
        : t('supervise.watchBannerEvent', watch.goal || t('supervise.watchDefaultGoal')))
    : null;

  return (
    <div className="tsup-dock" role="region" aria-label={t('supervise.dockLabel')}>
      {watch && watchBannerText && (
        <div className="tsup-dock-watch-row">
          <Popover
            label={t('supervise.watchPillLabel')}
            placement="above"
            align="start"
            triggerClassName="tsup-dock-watch-bar"
            trigger={
              <>
                <IconRefresh size={12} />
                <span className="tsup-dock-watch-text">{watchBannerText}</span>
              </>
            }
          >
            {(close) => (
              <div className="tsup-pop">
                <div className="tsup-watch-detail">
                  <div className="tsup-watch-goal">
                    {watch.goal || (watch.mode === 'loop' ? t('supervise.loopDefaultGoal', watch.intervalMinutes ?? 30) : t('supervise.watchDefaultGoal'))}
                  </div>
                  <div className="tsup-watch-meta">
                    {watch.mode === 'loop' && watch.nextAt
                      ? t('supervise.watchMetaLoop', clockLabel(watch.nextAt), watch.attempts, watch.maxAttempts)
                      : t('supervise.watchMetaEvent', watch.attempts, watch.maxAttempts)}
                  </div>
                  <button
                    type="button"
                    className="tsup-watch-stop"
                    disabled={stopping}
                    onClick={() => void stopWatch(close)}
                  >
                    {t('supervise.stopWatch')}
                  </button>
                </div>
              </div>
            )}
          </Popover>
        </div>
      )}

      {buckets.total > 0 && (
        <div className="tsup-dock-pills">
          <Popover
            label={t('supervise.bucketNeedsYou')}
            placement="above"
            align="start"
            triggerClassName={`tsup-dock-pill${buckets.needsYou.length > 0 ? ' attention' : ''}`}
            trigger={
              <>
                {buckets.needsYou.length > 0 && <span className="tsup-dock-dot warn" aria-hidden="true" />}
                <span>
                  {buckets.needsYou.length > 0
                    ? t('supervise.pillNeedsYouCount', buckets.needsYou.length)
                    : t('supervise.pillNeedsYou')}
                </span>
              </>
            }
          >
            {(close) => (
              <NeedsYouPopover
                api={api}
                ownerId={thread.id}
                threads={buckets.needsYou}
                onSelect={(id) => { close(); onOpenThread(id); }}
                onRefresh={onRefresh}
                onError={onError}
              />
            )}
          </Popover>

          <Popover
            label={t('supervise.bucketWorking')}
            placement="above"
            align="start"
            triggerClassName="tsup-dock-pill"
            trigger={
              <>
                {buckets.working.some((b) => b.status === 'running') && (
                  <span className="tsup-dock-dot running" aria-hidden="true" />
                )}
                <span>
                  {buckets.working.length > 0
                    ? t('supervise.pillWorkingCount', buckets.working.length)
                    : t('supervise.pillWorking')}
                </span>
              </>
            }
          >
            {(close) => (
              <BranchListPopover
                heading={t('supervise.bucketWorking')}
                threads={buckets.working}
                onSelect={(id) => { close(); onOpenThread(id); }}
              />
            )}
          </Popover>

          <Popover
            label={t('supervise.bucketDone')}
            placement="above"
            align="start"
            triggerClassName="tsup-dock-pill"
            trigger={
              <>
                {buckets.done.length > 0 && <IconCheck size={12} />}
                <span>
                  {buckets.done.length > 0
                    ? t('supervise.pillDoneCount', buckets.done.length)
                    : t('supervise.pillDone')}
                </span>
              </>
            }
          >
            {(close) => (
              <BranchListPopover
                heading={t('supervise.bucketDone')}
                threads={buckets.done}
                onSelect={(id) => { close(); onOpenThread(id); }}
              />
            )}
          </Popover>
        </div>
      )}
    </div>
  );
}
