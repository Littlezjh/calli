import type { ApprovalRequest, UserInputRequest } from './adapters/types.js';
import { HttpError } from './errors.js';
import type { StoredEvent, SupervisorAttribution } from './events.js';
import { turnAnswer } from './coordination.js';
import { parseProgress, type ProgressReport } from './progress-report.js';
import type { Store } from './store.js';
import type { RelatedThreadItem, RelatedThreadListing, ThreadManager } from './threads.js';

export interface PendingQuestionOptionView {
  value: string;
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface PendingInputView {
  kind: 'question' | 'plan';
  requestId: string;
  title: string;
  plan?: string;
  questions: Array<{
    id: string;
    question: string;
    header?: string;
    multiple?: boolean;
    freeText?: boolean;
    required?: boolean;
    options: PendingQuestionOptionView[];
  }>;
}

export interface PendingApprovalView {
  kind: 'approval';
  requestId: string;
  title: string;
  command: string | null;
  risk: 'safe' | 'redline';
  riskReason?: string;
  options: Array<{ optionId: string; name: string; kind: string }>;
}

export type PendingRelatedRequest = PendingInputView | PendingApprovalView;

export interface TopicWatchRecord {
  ownerId: string;
  mode: 'watch' | 'loop';
  intervalMinutes: number | null;
  goal: string | null;
  maxAttempts: number;
  attempts: number;
  nextAt: string | null;
  lastFingerprint: string | null;
  createdAt: string;
  updatedAt: string;
  exhausted?: boolean;
}

export interface TopicWatchView {
  active: boolean;
  mode: 'watch' | 'loop';
  intervalMinutes: number | null;
  goal: string | null;
  nextAt: string | null;
  attempts: number;
  maxAttempts: number;
  exhausted?: boolean;
}

export interface EnrichedRelatedThreadItem extends RelatedThreadItem {
  canSupervise: boolean;
  waiting: 'approval' | 'question' | 'plan' | null;
  progress: ProgressReport | null;
  lastError: string | null;
  lastReplyPreview: string | null;
  pending: PendingRelatedRequest[];
}

export interface EnrichedRelatedListing extends Omit<RelatedThreadListing, 'threads'> {
  threads: EnrichedRelatedThreadItem[];
  watch: TopicWatchView | null;
}

const WATCHES_KEY = 'topicSupervision.watches';
const DEFAULT_MAX_ATTEMPTS = 12;
const MAX_ATTEMPTS_CAP = 30;
const MAX_ACTIVE_TOPIC_BRANCHES = 12;
const MIN_INTERVAL_MINUTES = 5;
const MAX_INTERVAL_MINUTES = 720;
const MAX_AGE_MS = 7 * 24 * 3600_000;

const envNumber = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
};

const clip = (text: string, max: number) => {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
};

const RECOMMENDED_RE = /(?<!不|非|勿)推荐|\brecommended\b/i;
const NEGATION_RE = /(?:^|[\s，,。：:（(])(?:don'?t|do not|never|skip|cancel|decline|refuse|no\b|不要|别|暂不|取消|拒绝|跳过|放弃|不(?:删除|删|推|发|合并|部署|付|买|覆盖))/i;

const REDLINE_RULES: Array<{ category: string; label: string; pattern: RegExp }> = [
  {
    category: 'permission_escalation',
    label: '权限升级或永久放行',
    pattern: /(?:\bsudo\b|\bchmod\s+777\b|\bbypassPermissions\b|\ballow[_ ]always\b|始终允许|永久允许|扩大权限|提权)/i,
  },
  {
    category: 'deletion',
    label: '删除或覆盖数据',
    pattern: /(?:\brm\s+-[a-z]*[rf][a-z]*\b|\brmdir\b|\bdrop\s+(?:table|database)\b|\bdelete\s+from\b|\btruncate\s+table\b|\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-[a-z]*f|\bshred\b|删除(?:数据|库|表|目录|文件|分支)|清空(?:数据|库|表)|覆盖(?:线上|生产|数据))/i,
  },
  {
    category: 'remote_publish',
    label: '推送远端、合并或发布上线',
    pattern: /(?:\bgit\s+push\b|\bforce[- ]?push\b|\bgh\s+pr\s+merge\b|\bnpm\s+publish\b|\bdeploy\b|\bproduction\s+release\b|推(?:送|到)?远端|强推|合入\s*main|合并\s*(?:PR|MR)|发布到?(?:线上|生产)|上线部署)/i,
  },
  {
    category: 'outward_message',
    label: '以用户名义对外发送消息',
    pattern: /(?:\blark[-_ ]?send\b|\bmail_send\b|\bsend[-_ ]?(?:message|email|mail)\b|\bmessage_send\b|对外发(?:送|消息)|给(?:别人|同事|老板|客户|用户)发(?:飞书|消息|邮件)|发(?:飞书|消息|邮件)(?:消息)?(?:给|通知)|群发|发给(?:别人|同事|老板|客户))/i,
  },
  {
    category: 'payment',
    label: '付款或产生费用',
    pattern: /(?:\bpayment\b|\bpurchase\b|\bcheckout\b|\bbilling\b|\bcharge\b|付款|支付|付费|购买|扣费|花钱|下单)/i,
  },
];

const LOCAL_FILE_EDIT_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'notebookedit',
  'apply_patch',
  'write_file',
  'edit_file',
  'create_file',
]);

/** Detects whether a choice explicitly carries a recommendation marker. */
export function isRecommendedOption(option: { label: string; description?: string }): boolean {
  return RECOMMENDED_RE.test(option.label) || (typeof option.description === 'string' && RECOMMENDED_RE.test(option.description));
}

/** Checks text for red-line actions while exempting clear declining choices like "不要删除" / "Don't push". */
export function classifyTextRedline(text: string): { category: string; label: string } | null {
  const trimmed = text.trim();
  if (!trimmed || NEGATION_RE.test(trimmed)) return null;
  for (const rule of REDLINE_RULES) {
    if (rule.pattern.test(trimmed)) return { category: rule.category, label: rule.label };
  }
  return null;
}

/** Extracts the shell command string from an approval request's toolCall payload, if any. */
export function approvalCommandOf(toolCall?: Record<string, unknown>): string | null {
  const raw = toolCall?.rawInput as Record<string, unknown> | undefined;
  if (typeof raw?.command === 'string' && raw.command.trim()) return raw.command.trim();
  if (typeof raw?.cmd === 'string' && raw.cmd.trim()) return raw.cmd.trim();
  return null;
}

/**
 * Classifies whether approving a native permission request crosses a red-line boundary.
 * Local file-edit tools inspect only their title/path (never edited file contents) so editing
 * documentation or code that mentions `git push` is not falsely blocked.
 */
export function classifyApprovalRisk(approval: { title: string; toolCall?: Record<string, unknown> }): { risk: 'safe' | 'redline'; reason?: string } {
  const tc = approval.toolCall ?? {};
  const toolName = String(tc.name ?? tc.toolName ?? tc.title ?? '').trim().toLowerCase();
  const kind = String(tc.kind ?? '').trim().toLowerCase();
  const command = approvalCommandOf(tc);

  if (kind === 'edit' || LOCAL_FILE_EDIT_TOOLS.has(toolName)) {
    const titleHit = classifyTextRedline(approval.title);
    return titleHit ? { risk: 'redline', reason: titleHit.label } : { risk: 'safe' };
  }

  const parts = [approval.title, command ?? '', toolName].filter(Boolean);
  for (const part of parts) {
    const hit = classifyTextRedline(part);
    if (hit) return { risk: 'redline', reason: hit.label };
  }

  const raw = (tc.rawInput ?? {}) as Record<string, unknown>;
  const hasSecretKey = Object.keys(raw).some((k) => /(?:password|secret|token|api[_-]?key|private[_-]?key)/i.test(k));
  if (hasSecretKey) return { risk: 'redline', reason: '涉及密钥或敏感凭据' };

  const outwardTool = /(?:send|mail|message|post|publish|comment|notify|lark|feishu|slack|telegram)/i.test(toolName);
  const hasRecipient = Object.keys(raw).some((k) => /^(?:to|recipient|recipients|chat_id|open_id|email|channel)$/i.test(k));
  if (outwardTool && hasRecipient) return { risk: 'redline', reason: '以用户名义对外发送消息' };

  return { risk: 'safe' };
}

/** Resolves recommended answers for every question on a pending input/plan prompt. */
export function pickRecommendedAnswers(
  request: UserInputRequest,
): { answers: Record<string, string[]>; summary: string[] } | { error: string; redline?: boolean } {
  const answers: Record<string, string[]> = {};
  const summary: string[] = [];

  for (const q of request.questions) {
    const recommended = q.options.filter((opt) => isRecommendedOption(opt));
    let picked = q.multiple ? recommended : recommended.slice(0, 1);

    if (!picked.length && request.kind === 'plan' && q.options.length > 0) {
      const first = q.options[0];
      if (!NEGATION_RE.test(first.label)) picked = [first];
    }
    if (!picked.length && q.options.length === 1 && q.required !== false) {
      picked = [q.options[0]];
    }
    if (!picked.length) {
      return {
        error: `问题「${clip(q.question || q.header || request.title, 80)}」没有明确推荐项，请改用 --option-id / --answers-file 指定，或交由用户选择`,
      };
    }

    for (const opt of picked) {
      const hit = classifyTextRedline(`${opt.label} ${opt.description ?? ''}`) ?? (
        !NEGATION_RE.test(opt.label) ? classifyTextRedline(q.question) : null
      );
      if (hit) {
        return {
          error: `选项「${opt.label}」触及红线（${hit.label}），不能自动代选，请转交用户拍板`,
          redline: true,
        };
      }
    }

    answers[q.id] = picked.map((o) => o.value);
    summary.push(`${q.header || clip(q.question, 40)}：${picked.map((o) => o.label).join(' · ')}`);
  }

  return { answers, summary };
}

/**
 * Topic main-chat supervision: gives any conversation with fork/handoff branches Persona-like
 * inspection, safe auto-answering, quiet nudging/interrupting, event-driven watching, and
 * recurring wakeups — strictly scoped to its own topic fork family.
 */
export class TopicSupervision {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly coalesceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly checking = new Set<string>();
  private unsubscribe: (() => void) | null = null;
  private closed = false;

  constructor(
    private readonly store: Store,
    private readonly manager: ThreadManager,
    private readonly minuteMs: number = envNumber('CALLI_TOPIC_SUPERVISE_MINUTE_MS', 60_000),
    private readonly coalesceMs: number = envNumber('CALLI_TOPIC_SUPERVISE_COALESCE_MS', 5_000),
    private readonly tickMs: number = envNumber('CALLI_TOPIC_SUPERVISE_TICK_MS', 15_000),
  ) {}

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.manager.subscribe((event) => this.onEvent(event));
    this.timer = setInterval(() => void this.tick().catch(() => undefined), this.tickMs);
    this.timer.unref?.();
  }

  dispose(): void {
    this.closed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const t of this.coalesceTimers.values()) clearTimeout(t);
    this.coalesceTimers.clear();
  }

  private watches(): Record<string, TopicWatchRecord> {
    return this.store.hubSetting<Record<string, TopicWatchRecord>>(WATCHES_KEY, {});
  }

  private saveWatches(watches: Record<string, TopicWatchRecord>): void {
    this.store.saveHubSetting(WATCHES_KEY, watches);
  }

  view(threadId: string): TopicWatchView | null {
    const w = this.watches()[threadId];
    if (!w) return null;
    return {
      active: !w.exhausted,
      mode: w.mode,
      intervalMinutes: w.intervalMinutes,
      goal: w.goal,
      nextAt: w.exhausted ? null : w.nextAt,
      attempts: w.attempts,
      maxAttempts: w.maxAttempts,
      ...(w.exhausted ? { exhausted: true } : {}),
    };
  }

  /** Lists pending approvals and inputs on one thread with recommendation and red-line metadata. */
  pendingRequests(threadId: string): PendingRelatedRequest[] {
    const out: PendingRelatedRequest[] = [];
    for (const approval of this.manager.pendingApprovals(threadId)) {
      const { risk, reason } = classifyApprovalRisk({ title: approval.title, toolCall: approval.toolCall });
      out.push({
        kind: 'approval',
        requestId: approval.approvalId,
        title: approval.title,
        command: approvalCommandOf(approval.toolCall),
        risk,
        ...(reason ? { riskReason: reason } : {}),
        options: approval.options.map((o) => ({ optionId: o.optionId, name: o.name, kind: o.kind })),
      });
    }
    for (const input of this.manager.pendingInputs(threadId)) {
      out.push({
        kind: input.request.kind ?? 'question',
        requestId: input.inputId,
        title: input.request.title,
        ...(input.request.plan ? { plan: clip(input.request.plan, 600) } : {}),
        questions: input.request.questions.map((q) => ({
          id: q.id,
          question: q.question,
          ...(q.header ? { header: q.header } : {}),
          ...(q.multiple ? { multiple: true } : {}),
          ...(q.freeText ? { freeText: true } : {}),
          ...(q.required === false ? { required: false } : {}),
          options: q.options.map((o) => ({
            value: o.value,
            label: o.label,
            ...(o.description ? { description: o.description } : {}),
            ...(isRecommendedOption(o) ? { recommended: true } : {}),
          })),
        })),
      });
    }
    return out;
  }

  private lastTurnInfo(threadId: string): { preview: string | null; parsedReport: ProgressReport | null } {
    const last = this.store.recentLifecycle(threadId, 1)[0];
    if (!last?.turnId) return { preview: null, parsedReport: null };
    const answer = turnAnswer(this.store.voiceAnswerEvents(threadId, last.turnId), last.turnId).trim();
    if (!answer) return { preview: null, parsedReport: null };
    const parsed = parseProgress(answer);
    return {
      preview: clip(answer.replace(/\s+/g, ' '), 240),
      parsedReport: parsed ? { ...parsed, at: last.ts } : null,
    };
  }

  /** Enriches `calli related` output with live progress, pending prompts, and supervision capability. */
  enrichRelated(owner: string, listing: RelatedThreadListing): EnrichedRelatedListing {
    const ownerRecord = this.store.getThread(owner);
    const ownerRoot = ownerRecord?.forkGroup ?? null;
    const familyIds = this.manager.forkFamilyIds(owner);
    const threads: EnrichedRelatedThreadItem[] = listing.threads.map((item) => {
      const local = !item.remote && !item.archived;
      const record = local ? this.store.getThread(item.id) : null;
      // Child branches may supervise sibling branches in the same topic, never the user's root conversation.
      const isRootFromChild = Boolean(ownerRoot && item.id === ownerRoot);
      const canSupervise = Boolean(local && record && familyIds.has(item.id) && item.id !== owner && !isRootFromChild);
      const pending = local && record ? this.pendingRequests(item.id) : [];
      const waiting: EnrichedRelatedThreadItem['waiting'] = pending.some((p) => p.kind === 'approval')
        ? 'approval'
        : pending.some((p) => p.kind === 'plan')
          ? 'plan'
          : pending.some((p) => p.kind === 'question')
            ? 'question'
            : null;
      const failure = local && record && record.status === 'error' ? this.store.lastTurnFailure(item.id) : null;
      const turnInfo = local && record ? this.lastTurnInfo(item.id) : { preview: null, parsedReport: null };
      return {
        ...item,
        canSupervise,
        waiting,
        progress: record?.report ?? turnInfo.parsedReport,
        lastError: failure ? clip(failure.message, 240) : null,
        lastReplyPreview: turnInfo.preview,
        pending,
      };
    });
    return {
      ...listing,
      threads,
      watch: this.view(owner),
    };
  }

  /** Verifies that `targetId` belongs to `owner`'s local non-archived topic fork family. */
  private assertCanSupervise(owner: string, targetId: string) {
    if (owner === 'operator') throw new HttpError(403, 'supervision commands require thread-scoped credentials');
    const ownerThread = this.manager.getThread(owner);
    if (!targetId || typeof targetId !== 'string') throw new HttpError(400, 'target thread id is required');
    if (targetId === owner) throw new HttpError(403, 'a conversation cannot supervise itself');
    if (!this.manager.forkFamilyIds(owner).has(targetId)) {
      throw new HttpError(403, 'target thread is outside this topic fork family');
    }
    if (ownerThread.forkGroup && targetId === ownerThread.forkGroup) {
      throw new HttpError(403, '子分支不能反向干预主对话');
    }
    const target = this.store.getThread(targetId);
    if (!target) throw new HttpError(404, 'target thread not found');
    if (target.archivedAt) throw new HttpError(409, 'target thread is archived');
    return { ownerThread, target };
  }

  private emitAction(owner: string, data: Record<string, unknown>): void {
    const turnId = this.manager.activeTurnId(owner);
    this.manager.recordSupervisionAction(owner, turnId, data);
  }

  /** Answers a pending question, plan confirmation, or safe single-use approval on a family branch. */
  answer(owner: string, input: Record<string, unknown>): Record<string, unknown> {
    const targetId = String(input.target ?? '').trim();
    const { ownerThread, target } = this.assertCanSupervise(owner, targetId);
    const requestId = String(input.requestId ?? '').trim();
    if (!requestId) throw new HttpError(400, '--request-id is required');
    const reason = typeof input.reason === 'string' && input.reason.trim()
      ? clip(input.reason, 300)
      : '主对话按任务目标与推荐方案代答';
    const attribution: SupervisorAttribution = {
      kind: 'supervisor',
      threadId: owner,
      title: ownerThread.title,
      reason,
    };
    const now = new Date().toISOString();

    // 1. Pending native approval on target thread.
    const approval = this.manager.pendingApprovals(targetId).find((a) => a.approvalId === requestId);
    if (approval) {
      let option: ApprovalRequest['options'][number] | undefined;
      if (input.recommended === true) {
        option = approval.options.find((o) => o.kind === 'allow_once');
        if (!option) throw new HttpError(403, 'no single-use allow_once option is offered; ask the user');
      } else {
        const optionId = String(input.optionId ?? '').trim();
        if (!optionId) throw new HttpError(400, 'provide --option-id or --recommended');
        option = approval.options.find((o) => o.optionId === optionId || o.name === optionId);
        if (!option) throw new HttpError(400, `option ${optionId} is not offered by this approval request`);
      }

      if (option.kind === 'allow_always') {
        throw new HttpError(403, '主对话不能自动选 allow_always（永久放行），请选单次允许或交由用户拍板');
      }
      const allowed = option.kind.startsWith('allow');
      if (allowed) {
        const risk = classifyApprovalRisk({ title: approval.title, toolCall: approval.toolCall });
        if (risk.risk === 'redline') {
          throw new HttpError(403, `该审批触及红线（${risk.reason ?? '高风险操作'}），不能自动同意，请停下询问用户`);
        }
      }

      const resolved = this.manager.resolveApproval(requestId, { optionId: option.optionId }, attribution);
      if (resolved) {
        this.emitAction(owner, {
          action: 'answer',
          targetId,
          targetTitle: target.title,
          requestId,
          requestKind: 'approval',
          question: clip(approval.title, 240),
          picked: clip(option.name, 160),
          allowed,
          reason,
          at: now,
        });
      }
      return {
        action: 'answer',
        kind: 'approval',
        targetId,
        requestId,
        optionId: option.optionId,
        optionName: option.name,
        allowed,
        resolved,
        reason,
      };
    }

    // 2. Pending native question or plan confirmation on target thread.
    const pendingInput = this.manager.pendingInputs(targetId).find((i) => i.inputId === requestId);
    if (pendingInput) {
      let answers: Record<string, string[]>;
      let summaryParts: string[];

      if (input.recommended === true) {
        const picked = pickRecommendedAnswers(pendingInput.request);
        if ('error' in picked) throw new HttpError(picked.redline ? 403 : 400, picked.error);
        answers = picked.answers;
        summaryParts = picked.summary;
      } else if (input.answers && typeof input.answers === 'object' && !Array.isArray(input.answers)) {
        answers = input.answers as Record<string, string[]>;
        summaryParts = [];
        for (const q of pendingInput.request.questions) {
          const vals = Array.isArray(answers[q.id]) ? answers[q.id] : [];
          for (const val of vals) {
            const opt = q.options.find((o) => o.value === val || o.label === val);
            const label = opt?.label ?? val;
            const hit = classifyTextRedline(`${label} ${opt?.description ?? ''}`) ?? (
              !NEGATION_RE.test(label) ? classifyTextRedline(q.question) : null
            );
            if (hit) {
              throw new HttpError(403, `选项「${label}」触及红线（${hit.label}），不能自动代选，请转交用户拍板`);
            }
          }
          const labels = vals.map((v) => q.options.find((o) => o.value === v)?.label ?? v);
          if (labels.length) summaryParts.push(`${q.header || clip(q.question, 40)}：${labels.join(' · ')}`);
        }
      } else if (typeof input.optionId === 'string' && input.optionId.trim()) {
        if (pendingInput.request.questions.length !== 1) {
          throw new HttpError(400, 'multi-question prompt requires --answers-file or --recommended');
        }
        const q = pendingInput.request.questions[0];
        const rawOpt = input.optionId.trim();
        const opt = q.options.find((o) => o.value === rawOpt || o.label === rawOpt);
        const value = opt ? opt.value : rawOpt;
        const label = opt?.label ?? rawOpt;
        const hit = classifyTextRedline(`${label} ${opt?.description ?? ''}`) ?? (
          !NEGATION_RE.test(label) ? classifyTextRedline(q.question) : null
        );
        if (hit) {
          throw new HttpError(403, `选项「${label}」触及红线（${hit.label}），不能自动代选，请转交用户拍板`);
        }
        answers = { [q.id]: [value] };
        summaryParts = [`${q.header || clip(q.question, 40)}：${label}`];
      } else {
        throw new HttpError(400, 'provide --recommended, --option-id, or --answers-file');
      }

      const resolved = this.manager.inputs.answer(requestId, { answers }, false, attribution);
      const kind = pendingInput.request.kind ?? 'question';
      if (resolved) {
        const questionText = pendingInput.request.questions[0]?.question || pendingInput.request.title || (kind === 'plan' ? '计划确认' : '问题');
        this.emitAction(owner, {
          action: 'answer',
          targetId,
          targetTitle: target.title,
          requestId,
          requestKind: kind,
          question: clip(questionText, 240),
          picked: clip(summaryParts.join('；') || '已提交选择', 240),
          allowed: true,
          reason,
          at: now,
        });
      }
      return {
        action: 'answer',
        kind,
        targetId,
        requestId,
        answers,
        picked: summaryParts.join('；'),
        resolved,
        reason,
      };
    }

    return {
      action: 'answer',
      targetId,
      requestId,
      resolved: false,
      reason: 'request is no longer pending (already answered or expired)',
    };
  }

  /** Sends a follow-up or steering instruction to a family branch, optionally interrupting its active turn first. */
  async say(owner: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const targetId = String(input.target ?? '').trim();
    const { ownerThread, target } = this.assertCanSupervise(owner, targetId);
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text) throw new HttpError(400, '--text-file with non-empty text is required');
    if (text.length > 16_000) throw new HttpError(400, 'instruction exceeds 16000 characters');

    const wantInterrupt = input.interrupt === true;
    let interrupted = false;
    if (wantInterrupt && this.manager.threadView(targetId).status === 'running') {
      await this.manager.cancelTurn(targetId);
      interrupted = true;
    }

    const prompt = `${text}\n\n由主对话「${ownerThread.title}」督办推进。只处理原任务范围，不推远端、不给别人发消息、不删除、不付款。停下时写清结果和 [进度] 状态。`;
    const started = await this.manager.startTurn(targetId, {
      text: prompt,
      displayText: `主对话推进：${clip(text, 240)}`,
      queue: true,
    });
    const now = new Date().toISOString();
    this.emitAction(owner, {
      action: 'say',
      targetId,
      targetTitle: target.title,
      interrupted,
      text: clip(text, 2000),
      at: now,
    });
    return {
      action: 'say',
      targetId,
      targetTitle: target.title,
      interrupted,
      ...started,
    };
  }

  /** Counts active (non-archived) child branches in the topic family to prevent runaway fork loops. */
  private assertBranchQuota(owner: string): void {
    const listing = this.manager.forkFamilyList(owner);
    const activeBranches = listing.threads.filter((t) => !t.archived && !t.remote && t.kind !== 'root').length;
    if (activeBranches >= MAX_ACTIVE_TOPIC_BRANCHES) {
      throw new HttpError(409, `同话题活跃接力分支已达上限（${MAX_ACTIVE_TOPIC_BRANCHES}），请先归档或复用既有分支`);
    }
  }

  /** Spawns a new grouped sub-branch in the same topic so the main chat can delegate work or supervision. */
  async spawn(owner: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (owner === 'operator') throw new HttpError(403, 'supervision commands require thread-scoped credentials');
    this.manager.getThread(owner);
    this.assertBranchQuota(owner);
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text) throw new HttpError(400, '--text-file (or --text) with non-empty task is required');
    if (text.length > 16_000) throw new HttpError(400, 'task exceeds 16000 characters');
    const tag = typeof input.tag === 'string' && input.tag.trim() ? clip(input.tag.trim(), 40) : '接力';
    const agent = typeof input.agent === 'string' && input.agent.trim() ? input.agent.trim() : undefined;
    const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : undefined;
    const worktree = input.worktree === true;

    const created = await this.manager.forkThread(owner, {
      grouped: true,
      lightweight: true,
      forkKind: 'fork',
      forkTag: tag,
      ...(agent ? { agent } : {}),
      ...(model ? { model } : {}),
      ...(worktree ? { worktree: true } : {}),
      firstMessage: text,
      recordBranchOn: owner,
      recordBranchTurnId: this.manager.activeTurnId(owner),
    });
    return {
      action: 'spawn',
      id: created.id,
      title: created.title,
      tag: created.forkTag ?? null,
      agent: created.agent,
      model: created.model,
      worktree: created.worktree?.branch ?? null,
      status: created.status,
    };
  }

  /**
   * Takes over a stuck, errored, or idle sibling branch by launching a lightweight continuation
   * branch from it (carrying its 0-token paired Q&A anchor) and optionally switching agent/model.
   */
  async takeover(owner: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const targetId = String(input.target ?? '').trim();
    const { target } = this.assertCanSupervise(owner, targetId);
    this.assertBranchQuota(owner);
    const rawText = typeof input.text === 'string' ? input.text.trim() : '';
    if (rawText.length > 16_000) throw new HttpError(400, 'instruction exceeds 16000 characters');
    const text = rawText || '接手上一分支未完成的工作并继续推进，先核对现状再补齐验证。';

    let interrupted = false;
    if (this.manager.threadView(targetId).status === 'running') {
      if (input.interrupt !== true) {
        throw new HttpError(409, '目标分支仍在运行中；如需先打断再接手，请加 --interrupt');
      }
      await this.manager.cancelTurn(targetId);
      interrupted = true;
    }

    const tag = typeof input.tag === 'string' && input.tag.trim()
      ? clip(input.tag.trim(), 40)
      : (target.forkTag || '接手');
    const agent = typeof input.agent === 'string' && input.agent.trim() ? input.agent.trim() : undefined;
    const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : undefined;
    const worktree = input.worktree === true;

    const created = await this.manager.forkThread(targetId, {
      grouped: true,
      lightweight: true,
      continueFromSource: true,
      forkKind: 'handoff',
      forkTag: tag,
      ...(agent ? { agent } : {}),
      ...(model ? { model } : {}),
      ...(worktree ? { worktree: true } : {}),
      firstMessage: text,
      recordBranchOn: owner,
      recordBranchTurnId: this.manager.activeTurnId(owner),
    });
    return {
      action: 'takeover',
      fromId: targetId,
      fromTitle: target.title,
      id: created.id,
      title: created.title,
      tag: created.forkTag ?? null,
      agent: created.agent,
      model: created.model,
      worktree: created.worktree?.branch ?? null,
      interrupted,
      status: created.status,
    };
  }

  /** Stops a running family branch cleanly. */
  async stop(owner: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const targetId = String(input.target ?? '').trim();
    const { target } = this.assertCanSupervise(owner, targetId);
    await this.manager.cancelTurn(targetId);
    const now = new Date().toISOString();
    this.emitAction(owner, {
      action: 'stop',
      targetId,
      targetTitle: target.title,
      at: now,
    });
    return { action: 'stop', targetId, targetTitle: target.title, stopped: true };
  }

  /** Marks a background supervision turn as silent (folded into a compact row) or user-visible. */
  finish(owner: string, input: Record<string, unknown>): Record<string, unknown> {
    if (owner === 'operator') throw new HttpError(403, 'supervision commands require thread-scoped credentials');
    this.manager.getThread(owner);
    const visibility = input.visibility === 'silent' || input.visibility === 'user' ? input.visibility : null;
    if (!visibility) throw new HttpError(400, '--visibility must be silent or user');
    const summary = typeof input.summary === 'string' && input.summary.trim() ? clip(input.summary, 400) : '';
    if (!summary) throw new HttpError(400, '--summary is required');
    const now = new Date().toISOString();
    this.emitAction(owner, {
      action: 'finish',
      visibility,
      summary,
      at: now,
    });
    return { action: 'finish', visibility, summary };
  }

  /** Enables, disables, or inspects continuous event-driven / recurring loop supervision for `owner`. */
  watch(owner: string, input: Record<string, unknown>, opts: { emitTimeline?: boolean } = {}): Record<string, unknown> {
    if (owner === 'operator') throw new HttpError(403, 'supervision commands require thread-scoped credentials');
    this.manager.getThread(owner);
    const mode = String(input.mode ?? 'status').trim();
    if (!['on', 'off', 'status'].includes(mode)) throw new HttpError(400, 'watch mode must be on, off, or status');

    if (mode === 'status') {
      const listing = this.enrichRelated(owner, this.manager.forkFamilyList(owner));
      const counts = this.summarizeFamily(listing.threads);
      return { watch: this.view(owner), counts };
    }

    if (mode === 'off') {
      const stopped = this.disableWatch(owner, opts.emitTimeline !== false);
      return { watch: null, stopped };
    }

    let intervalMinutes: number | null = null;
    if (input.intervalMinutes !== undefined && input.intervalMinutes !== null && input.intervalMinutes !== '') {
      const n = Number(input.intervalMinutes);
      if (!Number.isInteger(n) || n < MIN_INTERVAL_MINUTES || n > MAX_INTERVAL_MINUTES) {
        throw new HttpError(400, `--interval must be an integer between ${MIN_INTERVAL_MINUTES} and ${MAX_INTERVAL_MINUTES} minutes`);
      }
      intervalMinutes = n;
    }

    let maxAttempts = DEFAULT_MAX_ATTEMPTS;
    if (input.maxAttempts !== undefined && input.maxAttempts !== null && input.maxAttempts !== '') {
      const n = Number(input.maxAttempts);
      if (!Number.isInteger(n) || n < 1 || n > MAX_ATTEMPTS_CAP) {
        throw new HttpError(400, `--max must be an integer between 1 and ${MAX_ATTEMPTS_CAP}`);
      }
      maxAttempts = n;
    }

    const goal = typeof input.goal === 'string' && input.goal.trim() ? clip(input.goal, 500) : null;
    const now = new Date();
    const nowIso = now.toISOString();
    const nextAt = intervalMinutes ? new Date(now.getTime() + intervalMinutes * this.minuteMs).toISOString() : null;
    const record: TopicWatchRecord = {
      ownerId: owner,
      mode: intervalMinutes ? 'loop' : 'watch',
      intervalMinutes,
      goal,
      maxAttempts,
      attempts: 0,
      nextAt,
      lastFingerprint: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const watches = this.watches();
    watches[owner] = record;
    this.saveWatches(watches);
    if (opts.emitTimeline !== false) {
      this.emitAction(owner, {
        action: 'watch',
        active: true,
        mode: record.mode,
        intervalMinutes: record.intervalMinutes,
        goal: record.goal,
        nextAt: record.nextAt,
        maxAttempts: record.maxAttempts,
        at: nowIso,
      });
    }
    this.manager.notifyHandover(owner);
    return { watch: this.view(owner) };
  }

  /** Stops and deletes the supervision watch for `owner` (used by CLI, HTTP DELETE, and UI stop button). */
  disableWatch(owner: string, emitTimeline = false): boolean {
    const pendingTimer = this.coalesceTimers.get(owner);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.coalesceTimers.delete(owner);
    }
    const watches = this.watches();
    if (!watches[owner]) return false;
    delete watches[owner];
    this.saveWatches(watches);
    if (emitTimeline) {
      this.emitAction(owner, {
        action: 'watch',
        active: false,
        at: new Date().toISOString(),
      });
    }
    this.manager.notifyHandover(owner);
    return true;
  }

  private summarizeFamily(items: EnrichedRelatedThreadItem[]) {
    let needsYou = 0;
    let working = 0;
    let done = 0;
    for (const item of items) {
      if (item.archived || item.remote) continue;
      if (item.done) { done++; continue; }
      if (item.waiting || item.lastError || item.progress?.stage === 'blocked') needsYou++;
      else if (item.status === 'running') working++;
      else if (item.progress?.stage === 'review') done++;
      else working++;
    }
    return { needsYou, working, done, total: needsYou + working + done };
  }

  private onEvent(event: StoredEvent): void {
    if (this.closed) return;
    if (event.type === 'thread.updated' && event.data.archivedAt) {
      if (this.watches()[event.threadId]) this.disableWatch(event.threadId, false);
      return;
    }
    if (!['input.request', 'approval.request', 'turn.done', 'turn.error'].includes(event.type)) return;
    if (event.type === 'turn.done' && event.data.stopReason === 'cancelled') return;

    const watches = this.watches();
    const activeOwners = Object.values(watches).filter((w) => !w.exhausted);
    if (!activeOwners.length) return;

    for (const watch of activeOwners) {
      if (watch.ownerId === event.threadId) continue;
      if (!this.manager.forkFamilyIds(watch.ownerId).has(event.threadId)) continue;
      this.scheduleCoalescedCheck(watch.ownerId);
    }
  }

  private scheduleCoalescedCheck(ownerId: string): void {
    if (this.closed || this.coalesceTimers.has(ownerId)) return;
    const timer = setTimeout(() => {
      this.coalesceTimers.delete(ownerId);
      void this.checkWatch(ownerId, 'event').catch(() => undefined);
    }, this.coalesceMs);
    timer.unref?.();
    this.coalesceTimers.set(ownerId, timer);
  }

  /** Public for deterministic testing: runs due recurring loop watches once. */
  async tick(): Promise<void> {
    if (this.closed) return;
    const now = Date.now();
    for (const watch of Object.values(this.watches())) {
      if (watch.exhausted) continue;
      if (now - Date.parse(watch.createdAt) > MAX_AGE_MS) {
        this.disableWatch(watch.ownerId, false);
        continue;
      }
      if (watch.nextAt && Date.parse(watch.nextAt) <= now) {
        await this.checkWatch(watch.ownerId, 'loop');
      }
    }
  }

  /** Evaluates one watched main thread and wakes it only when actionable work or a due loop exists. */
  async checkWatch(ownerId: string, trigger: 'event' | 'loop'): Promise<boolean> {
    if (this.closed || this.checking.has(ownerId)) return false;
    this.checking.add(ownerId);
    try {
      const watches = this.watches();
      const watch = watches[ownerId];
      if (!watch || watch.exhausted) return false;
      const owner = this.store.getThread(ownerId);
      if (!owner || owner.archivedAt) {
        this.disableWatch(ownerId, false);
        return false;
      }

      const ownerView = this.manager.threadView(ownerId);
      if (ownerView.status === 'running' || ownerView.waiting) return false;

      const listing = this.enrichRelated(ownerId, this.manager.forkFamilyList(ownerId));
      const branches = listing.threads.filter((t) => t.canSupervise);
      if (!branches.length && trigger === 'event') return false;

      const actionable = branches.filter((t) =>
        !t.done && (
          t.pending.length > 0
          || Boolean(t.lastError)
          || (t.status === 'idle' && t.progress?.stage !== 'review')
        ),
      );
      const running = branches.filter((t) => !t.done && t.status === 'running' && t.pending.length === 0);
      const allSettled = branches.length > 0 && branches.every((t) => t.done || (t.status === 'idle' && t.progress?.stage === 'review' && !t.pending.length && !t.lastError));

      // Event-driven watch: auto-retire once every branch finished and nothing is running/pending.
      if (trigger === 'event' && watch.mode === 'watch' && allSettled && running.length === 0 && actionable.length === 0) {
        this.disableWatch(ownerId, false);
        const label = watch.goal ? `督办收尾 · ${watch.goal}` : '督办收尾 · 所有接力分支已就绪';
        const lines = branches.map((b) => `- ${b.title}（${b.id}）：${b.done ? '已完成' : b.progress?.note || '待验收'}`);
        await this.manager.startTurn(ownerId, {
          text: `<calli-supervision-wake>\n所有同话题接力分支已进入完成/待验收状态，持续督办已自动结束：\n${lines.join('\n')}\n请用一句简洁的话向用户汇总结果并说明需要验收的点；不要复述子会话全文。\n</calli-supervision-wake>`,
          displayText: label,
          channel: { kind: 'supervise', count: branches.length, mode: 'watch', label },
          queue: true,
        });
        return true;
      }

      if (trigger === 'event' && actionable.length === 0) return false;

      const fingerprint = JSON.stringify(actionable.map((b) => ({
        id: b.id,
        status: b.status,
        waiting: b.waiting,
        pending: b.pending.map((p) => p.requestId),
        stage: b.progress?.stage ?? null,
        note: b.progress?.note ?? null,
        error: b.lastError,
        turns: b.turns,
      })));
      if (trigger === 'event' && watch.lastFingerprint === fingerprint) return false;

      if (watch.attempts >= watch.maxAttempts) {
        watches[ownerId] = { ...watch, exhausted: true, nextAt: null, updatedAt: new Date().toISOString() };
        this.saveWatches(watches);
        this.manager.notifyHandover(ownerId);
        return false;
      }

      const now = new Date();
      const nextAt = watch.intervalMinutes
        ? new Date(now.getTime() + watch.intervalMinutes * this.minuteMs).toISOString()
        : null;
      watches[ownerId] = {
        ...watch,
        attempts: watch.attempts + 1,
        nextAt,
        lastFingerprint: fingerprint,
        updatedAt: now.toISOString(),
      };
      this.saveWatches(watches);
      this.manager.notifyHandover(ownerId);

      const branchLines = (actionable.length ? actionable : branches).slice(0, 10).map((b) => {
        const pendingNote = b.pending.map((p) => (
          p.kind === 'approval'
            ? `审批(${p.requestId}, risk=${p.risk}): ${p.title}`
            : `提问(${p.requestId}): ${p.questions[0]?.question ?? p.title}`
        )).join('；');
        const stateText = pendingNote || (b.lastError ? `出错: ${b.lastError}` : b.progress ? `${b.progress.stage}: ${b.progress.note}` : b.status === 'running' ? '运行中' : '空闲');
        return `- ${b.tag ? `[${b.tag}] ` : ''}${b.title}（id: ${b.id}）→ ${stateText}`;
      });

      const label = trigger === 'loop'
        ? (watch.goal ? `循环唤醒 · ${clip(watch.goal, 80)}` : `循环唤醒 · 第 ${watch.attempts + 1} 次巡检`)
        : (watch.goal ? `督办巡检 · ${clip(watch.goal, 80)}` : `督办巡检 · ${actionable.length} 个分支有新动态`);

      const prompt = [
        '<calli-supervision-wake>',
        trigger === 'loop'
          ? `定时循环唤醒（第 ${watch.attempts + 1}/${watch.maxAttempts} 次）${watch.goal ? `，目标：${watch.goal}` : ''}。`
          : `同话题接力分支有新动态（第 ${watch.attempts + 1}/${watch.maxAttempts} 次督办）${watch.goal ? `，目标：${watch.goal}` : ''}。`,
        '当前关注分支：',
        ...(branchLines.length ? branchLines : ['- 暂无待处理分支，请用 calli related 确认最新状态']),
        '处理规则：先用 `calli related` 确认最新状态与待答选项。安全选择题/计划确认/非红线单次审批直接用 `calli related answer` 代答（优先 `--recommended`）；未完成且空闲的分支用 `calli related say` 推进；红线操作或真要用户拍板的，停下并给出选项与推荐，调 `calli related finish --visibility user --summary "..."`；若本轮仅完成安静巡检/代答/推进且无需打扰用户，调 `calli related finish --visibility silent --summary "一句话概括做了什么"` 后结束本轮。不要复述子会话全文。',
        '</calli-supervision-wake>',
      ].join('\n');

      await this.manager.startTurn(ownerId, {
        text: prompt,
        displayText: label,
        channel: { kind: 'supervise', count: actionable.length || branches.length, mode: trigger === 'loop' ? 'loop' : 'watch', label },
        queue: true,
      });
      return true;
    } finally {
      this.checking.delete(ownerId);
    }
  }
}
