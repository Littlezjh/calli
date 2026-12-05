import type { Thread } from './api';
import type { Item, SupervisionAction } from './timeline';

export type SupervisionAnswerEntry = Extract<SupervisionAction, { action: 'answer' }>;
export type SupervisionBranchEntry = Extract<SupervisionAction, { action: 'branch' }>;

/** Minimum consecutive branch handoff cards before collapsing behind a summary pill (matching Persona). */
export const BRANCH_COLLAPSE_MIN = 3;

export type GroupedRenderEntry =
  | { kind: 'item'; item: Item; originalIndex: number }
  | {
      kind: 'supervision-answers';
      key: string;
      turnId: string;
      targetId: string;
      targetTitle: string;
      entries: SupervisionAnswerEntry[];
    }
  | {
      kind: 'supervision-branches';
      key: string;
      entries: SupervisionBranchEntry[];
    };

export interface SilentSupervisionMeta {
  summary: string;
  mode: 'watch' | 'loop';
  at: string;
  answerCount: number;
  sayCount: number;
}

/**
 * Collapses consecutive `supervision` auto-answer actions targeting the same child thread into one
 * expandable pill (solving Persona's 13-stacked-pills wall on mobile while preserving full audit detail).
 * Also omits bare `finish` markers from ordinary visible item flow.
 */
export function groupSupervisionItems(list: Item[]): GroupedRenderEntry[] {
  const out: GroupedRenderEntry[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item.kind === 'supervision' && item.data.action === 'finish') continue;
    if (item.kind === 'supervision' && item.data.action === 'answer') {
      const prev = out[out.length - 1];
      if (prev?.kind === 'supervision-answers' && prev.targetId === item.data.targetId && prev.turnId === item.turnId) {
        prev.entries.push(item.data);
      } else {
        out.push({
          kind: 'supervision-answers',
          key: item.key,
          turnId: item.turnId,
          targetId: item.data.targetId,
          targetTitle: item.data.targetTitle,
          entries: [item.data],
        });
      }
      continue;
    }
    if (item.kind === 'supervision' && item.data.action === 'branch') {
      const branch = item.data;
      const prev = out[out.length - 1];
      if (prev?.kind === 'supervision-branches') {
        // Deduplicate repeated handoff marks for the same branch within one consecutive run.
        if (!prev.entries.some((e) => e.targetId === branch.targetId)) prev.entries.push(branch);
      } else {
        out.push({
          kind: 'supervision-branches',
          key: item.key,
          entries: [branch],
        });
      }
      continue;
    }
    out.push({ kind: 'item', item, originalIndex: i });
  }
  return out;
}

/**
 * Returns fold metadata when a completed background supervision/loop wakeup turn explicitly finished
 * with `visibility: "silent"` and had no errors or later `visibility: "user"` promotion.
 */
export function silentSupervisionTurn(turnItems: Item[]): SilentSupervisionMeta | null {
  const first = turnItems[0];
  if (!first || first.kind !== 'user' || first.channel?.kind !== 'supervise') return null;
  if (turnItems.some((it) => it.kind === 'waiting' || it.kind === 'error' || (it.kind === 'work' && !it.done))) {
    return null;
  }
  let silentFinish: Extract<SupervisionAction, { action: 'finish' }> | null = null;
  let answerCount = 0;
  let sayCount = 0;
  for (const it of turnItems) {
    if (it.kind !== 'supervision') continue;
    if (it.data.action === 'answer') answerCount++;
    else if (it.data.action === 'say') sayCount++;
    else if (it.data.action === 'finish') {
      if (it.data.visibility === 'user') return null;
      silentFinish = it.data;
    }
  }
  if (!silentFinish) return null;
  return {
    summary: silentFinish.summary,
    mode: first.channel.mode === 'loop' ? 'loop' : 'watch',
    at: silentFinish.at,
    answerCount,
    sayCount,
  };
}

export interface TopicFamilyBuckets {
  total: number;
  needsYou: Thread[];
  working: Thread[];
  done: Thread[];
}

/**
 * Synchronously derives the current thread's local non-archived topic fork family buckets from the
 * already-loaded thread list (zero extra requests, zero layout jump).
 */
export function topicFamilyBuckets(selected: Thread | undefined, threads: Thread[]): TopicFamilyBuckets {
  if (!selected || selected.archivedAt) return { total: 0, needsYou: [], working: [], done: [] };
  const rootId = selected.forkGroup || selected.id;
  const related = threads.filter((t) => {
    if (t.id === selected.id || t.archivedAt) return false;
    return (
      t.id === rootId
      || t.forkGroup === rootId
      || t.forkedFrom === selected.id
      || selected.forkedFrom === t.id
    );
  });

  const needsYou: Thread[] = [];
  const working: Thread[] = [];
  const done: Thread[] = [];
  for (const t of related) {
    if (t.doneAt) {
      done.push(t);
    } else if (t.waiting || t.status === 'error' || t.report?.stage === 'blocked') {
      needsYou.push(t);
    } else if (t.status !== 'running' && t.report?.stage === 'review') {
      done.push(t);
    } else {
      working.push(t);
    }
  }
  return { total: related.length, needsYou, working, done };
}
