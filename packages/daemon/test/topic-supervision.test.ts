import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { AddressInfo } from 'node:net';
import type {
  AgentAdapter,
  AgentCapabilities,
  AgentSession,
  ApprovalDecision,
  ApprovalRequest,
  StartOptions,
  TurnHooks,
  TurnInput,
  TurnResult,
  UserInputAnswer,
  UserInputRequest,
} from '../src/adapters/types.js';
import { AttachmentStore } from '../src/attachments.js';
import { BorrowingService } from '../src/borrowing.js';
import { borrowingServer } from '../src/borrowing-server.js';
import { CoordinationManager, coordinationServer } from '../src/coordination.js';
import { createHttpServer, listenPrivate } from '../src/http.js';
import { Store } from '../src/store.js';
import { ThreadManager } from '../src/threads.js';
import {
  classifyApprovalRisk,
  classifyTextRedline,
  isRecommendedOption,
  pickRecommendedAnswers,
  TopicSupervision,
} from '../src/topic-supervision.js';
import { askedText } from '../src/util.js';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const calliBin = join(here, '../bin/calli');

const CAPS: AgentCapabilities = {
  resume: true,
  approvals: true,
  permissionModes: ['ask', 'auto_edit'],
  defaultPermissionMode: 'ask',
  effortLevels: [],
  models: false,
  images: false,
  coordination: true,
};

interface ScriptedHooks {
  onTurn?: (sessionId: string, input: TurnInput, hooks: TurnHooks, signal: AbortSignal) => Promise<TurnResult>;
}

function makeScriptedAdapter(id: string, script: ScriptedHooks): AgentAdapter {
  let nextSeq = 0;
  return {
    id,
    label: id,
    capabilities: CAPS,
    async isAvailable() { return true; },
    async start(opts: StartOptions): Promise<AgentSession> {
      const agentSessionId = opts.resumeSessionId ?? `sess-${++nextSeq}`;
      let activeAbort: AbortController | null = null;
      return {
        agentSessionId,
        async prompt(input: TurnInput, hooks: TurnHooks): Promise<TurnResult> {
          activeAbort = new AbortController();
          try {
            if (script.onTurn) return await script.onTurn(agentSessionId, input, hooks, activeAbort.signal);
            hooks.emit({ type: 'message.delta', data: { text: `ok: ${input.text.slice(0, 60)}` } });
            return { stopReason: 'end_turn' };
          } finally {
            activeAbort = null;
          }
        },
        async cancel() {
          activeAbort?.abort();
        },
        async close() {
          activeAbort?.abort();
        },
      };
    },
    resumeCommand(sessionId: string) { return `fake --resume ${sessionId}`; },
  };
}

async function waitFor<T>(fn: () => T | Promise<T>, timeoutMs = 6000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val as NonNullable<T>;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out waiting for condition');
}

async function setupHarness(script: ScriptedHooks) {
  const dir = mkdtempSync(join(tmpdir(), 'calli-topic-sup-'));
  const adapters = new Map<string, AgentAdapter>([['fake', makeScriptedAdapter('fake', script)]]);
  const store = new Store(join(dir, 'data'));
  const manager = new ThreadManager(store, adapters, [dir], new AttachmentStore(dir));
  const toolsSock = join(dir, 'tools.sock');
  const borrowing = new BorrowingService(store, manager, adapters, join(dir, 'data'), toolsSock);
  const toolsIpc = borrowingServer(borrowing);
  await listenPrivate(toolsIpc, toolsSock);
  const coordSock = join(dir, 'coord.sock');
  const coordination = new CoordinationManager(store, manager, coordSock);
  const coordIpc = coordinationServer(coordination);
  await listenPrivate(coordIpc, coordSock);
  const server = createHttpServer({ manager, token: 'sup-token', webDir: null, version: 'test' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const req = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        Authorization: 'Bearer sup-token',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, ok: res.ok, json: () => res.json() as Promise<any> };
  };

  const runCli = async (args: string[], env: Record<string, string>, stdinText?: string) => {
    const child = execFileAsync(process.execPath, [calliBin, ...args], {
      env: { ...process.env, ...env },
    });
    if (stdinText !== undefined) {
      child.child.stdin?.write(stdinText);
      child.child.stdin?.end();
    }
    try {
      const { stdout } = await child;
      return JSON.parse(stdout);
    } catch (err: any) {
      throw new Error(`${err.message}\n${err.stdout ?? ''}\n${err.stderr ?? ''}`);
    }
  };

  const close = async () => {
    coordination.dispose();
    await borrowing.dispose();
    await manager.shutdown();
    server.closeAllConnections?.();
    toolsIpc.closeAllConnections?.();
    coordIpc.closeAllConnections?.();
    await new Promise<void>((r) => server.close(() => r()));
    await new Promise<void>((r) => toolsIpc.close(() => r()));
    await new Promise<void>((r) => coordIpc.close(() => r()));
    store.close();
    rmSync(dir, { recursive: true, force: true });
  };

  return { dir, store, manager, borrowing, coordination, req, runCli, close };
}

test('recommendation and red-line classifiers separate safe choices, negations, file edits, and risky actions', () => {
  assert.equal(isRecommendedOption({ label: '(Recommended) 方案 A' }), true);
  assert.equal(isRecommendedOption({ label: '方案 B（推荐）' }), true);
  assert.equal(isRecommendedOption({ label: '方案 C', description: '推荐做法，改动最小' }), true);
  assert.equal(isRecommendedOption({ label: '方案 D', description: '不推荐用于生产' }), false);
  assert.equal(isRecommendedOption({ label: '方案 E' }), false);

  // Red-line catches destructive / outward / publish / payment / escalation commands.
  assert.equal(classifyTextRedline('git push origin main')?.category, 'remote_publish');
  assert.equal(classifyTextRedline('rm -rf ./dist')?.category, 'deletion');
  assert.equal(classifyTextRedline('给老板发飞书消息通知上线')?.category, 'outward_message');
  assert.equal(classifyTextRedline('立即付款购买套餐')?.category, 'payment');
  assert.equal(classifyTextRedline('sudo chmod 777 /var/data')?.category, 'permission_escalation');

  // Clear negations are safe declining options.
  assert.equal(classifyTextRedline('不要删除旧分支'), null);
  assert.equal(classifyTextRedline("Don't push yet"), null);
  assert.equal(classifyTextRedline('暂不发布，继续本地测试'), null);

  // Local file edit tools never false-positive on file contents; shell commands inspect rawInput.command.
  assert.equal(
    classifyApprovalRisk({ title: 'Run tests', toolCall: { name: 'Bash', rawInput: { command: 'npm test' } } }).risk,
    'safe',
  );
  assert.equal(
    classifyApprovalRisk({ title: 'Push branch', toolCall: { name: 'Bash', rawInput: { command: 'git push origin main' } } }).risk,
    'redline',
  );
  assert.equal(
    classifyApprovalRisk({
      title: 'Edit docs/notes.md',
      toolCall: { kind: 'edit', name: 'Edit', rawInput: { new_string: 'Never run git push --force or rm -rf' } },
    }).risk,
    'safe',
  );
  assert.equal(
    classifyApprovalRisk({
      title: 'Send message',
      toolCall: { name: 'lark_message_send', rawInput: { chat_id: 'oc_123', text: 'hi' } },
    }).risk,
    'redline',
  );

  // pickRecommendedAnswers selects marked options and refuses missing or redline ones.
  const ok = pickRecommendedAnswers({
    title: '选择方案',
    kind: 'question',
    questions: [{
      id: 'q1',
      question: '数据库索引采用哪种方式？',
      options: [
        { value: 'a', label: '(Recommended) 复合索引' },
        { value: 'b', label: '单列索引' },
      ],
    }],
  });
  assert.ok('answers' in ok);
  assert.deepEqual(ok.answers, { q1: ['a'] });

  const red = pickRecommendedAnswers({
    title: '是否推送',
    kind: 'question',
    questions: [{
      id: 'q1',
      question: '测试过了，是否直接推送远端？',
      options: [
        { value: 'push', label: '立即 git push（推荐）' },
        { value: 'hold', label: '暂不推送' },
      ],
    }],
  });
  assert.ok('error' in red && red.redline === true);

  const ambiguous = pickRecommendedAnswers({
    title: '选择颜色',
    kind: 'question',
    questions: [{
      id: 'q1',
      question: '选哪个主题？',
      options: [
        { value: 'light', label: '浅色' },
        { value: 'dark', label: '深色' },
      ],
    }],
  });
  assert.ok('error' in ambiguous && !ambiguous.redline);
});

test('calli related enriches branches, auto-answers recommended questions & safe approvals, blocks redlines, and leaves dual audit trails', async () => {
  const questionAnswers: UserInputAnswer[] = [];
  const approvalDecisions: ApprovalDecision[] = [];
  let releaseRunning: (() => void) | null = null;

  const h = await setupHarness({
    async onTurn(_sessionId, input, hooks, signal) {
      if (input.text.includes('ASK_RECOMMENDED')) {
        const req: UserInputRequest = {
          title: '选择实现路径',
          kind: 'question',
          questions: [{
            id: 'approach',
            header: '方案',
            question: '缓存策略选哪种？',
            options: [
              { value: 'lru', label: '(Recommended) LRU 内存缓存', description: '简单无外部依赖' },
              { value: 'redis', label: '独立 Redis', description: '需额外运维' },
            ],
          }],
        };
        const ans = await hooks.requestInput!(req);
        questionAnswers.push(ans);
        hooks.emit({ type: 'message.delta', data: { text: `已按选择继续：${JSON.stringify(ans)}\n[进度] 待验收：缓存已落地` } });
        return { stopReason: 'end_turn' };
      }
      if (input.text.includes('ASK_SAFE_APPROVAL')) {
        const req: ApprovalRequest = {
          title: '运行本地单测',
          options: [
            { optionId: 'once', name: '允许本次', kind: 'allow_once' },
            { optionId: 'always', name: '始终允许', kind: 'allow_always' },
            { optionId: 'deny', name: '拒绝', kind: 'reject_once' },
          ],
          toolCall: { name: 'Bash', rawInput: { command: 'npm test' } },
        };
        const dec = await hooks.requestApproval(req);
        approvalDecisions.push(dec);
        hooks.emit({ type: 'message.delta', data: { text: '单测全部通过\n[进度] 待验收：单测已通过' } });
        return { stopReason: 'end_turn' };
      }
      if (input.text.includes('ASK_REDLINE_APPROVAL')) {
        const req: ApprovalRequest = {
          title: '推送到远端仓库',
          options: [
            { optionId: 'once', name: '允许本次', kind: 'allow_once' },
            { optionId: 'deny', name: '拒绝', kind: 'reject_once' },
          ],
          toolCall: { name: 'Bash', rawInput: { command: 'git push origin main' } },
        };
        const dec = await hooks.requestApproval(req);
        approvalDecisions.push(dec);
        hooks.emit({ type: 'message.delta', data: { text: '已按拒绝停下' } });
        return { stopReason: 'end_turn' };
      }
      if (input.text.includes('STAY_RUNNING')) {
        await new Promise<void>((resolve) => {
          releaseRunning = resolve;
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        if (signal.aborted) return { stopReason: 'cancelled' };
        hooks.emit({ type: 'message.delta', data: { text: '自然完成' } });
        return { stopReason: 'end_turn' };
      }
      hooks.emit({ type: 'message.delta', data: { text: `收到推进：${input.text.slice(0, 40)}\n[进度] 待验收：已处理` } });
      return { stopReason: 'end_turn' };
    },
  });

  try {
    const main = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '主线话题' });
    const branchQ = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '分支 · 缓存选型', forkGroup: main.id, forkKind: 'fork', forkTag: '分析' });
    const branchA = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '分支 · 跑单测', forkGroup: main.id, forkKind: 'handoff', forkTag: '测试' });
    const branchRed = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '分支 · 推代码', forkGroup: main.id, forkKind: 'fork', forkTag: '发布' });
    const branchRun = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '分支 · 慢构建', forkGroup: main.id, forkKind: 'fork' });
    const outsider = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '外部无关会话' });

    await h.manager.startTurn(branchQ.id, { text: 'ASK_RECOMMENDED', fromUser: true });
    await h.manager.startTurn(branchA.id, { text: 'ASK_SAFE_APPROVAL', fromUser: true });
    await h.manager.startTurn(branchRed.id, { text: 'ASK_REDLINE_APPROVAL', fromUser: true });
    await h.manager.startTurn(branchRun.id, { text: 'STAY_RUNNING', fromUser: true });

    await waitFor(() => h.manager.pendingInputs(branchQ.id).length === 1);
    await waitFor(() => h.manager.pendingApprovals(branchA.id).length === 1);
    await waitFor(() => h.manager.pendingApprovals(branchRed.id).length === 1);
    await waitFor(() => h.manager.getThread(branchRun.id).status === 'running');

    const envTools = h.borrowing.environment(main.id)!;
    const handoverOnlyEnv = {
      ...h.coordination.handovers.environment(main.id)!,
      CALLI_TOOLS_SOCKET: '',
      CALLI_TOOLS_KEY: '',
    };

    // 1. `calli related` returns identical enriched payloads via BOTH CALLI_TOOLS_SOCKET and CALLI_HANDOVER_SOCKET.
    const listed = await h.runCli(['related'], envTools);
    const listedHandover = await h.runCli(['related'], handoverOnlyEnv);
    assert.deepEqual(listedHandover, listed);
    const qRow = listed.threads.find((t: any) => t.id === branchQ.id);
    assert.equal(qRow.canSupervise, true);
    assert.equal(qRow.waiting, 'question');
    assert.equal(qRow.pending[0].questions[0].options[0].recommended, true);

    const aRow = listed.threads.find((t: any) => t.id === branchA.id);
    assert.equal(aRow.waiting, 'approval');
    assert.equal(aRow.pending[0].risk, 'safe');

    const redRow = listed.threads.find((t: any) => t.id === branchRed.id);
    assert.equal(redRow.pending[0].risk, 'redline');
    assert.match(redRow.pending[0].riskReason, /推送远端/);

    // 2. Auto-answer recommended question via CLI -> resolves child & logs audit on both threads.
    const qReqId = qRow.pending[0].requestId;
    const qRes = await h.runCli(
      ['related', 'answer', branchQ.id, '--request-id', qReqId, '--recommended', '--reason', '符合轻量无外部依赖原则'],
      envTools,
    );
    assert.equal(qRes.resolved, true);
    assert.deepEqual(qRes.answers, { approach: ['lru'] });
    await waitFor(() => h.manager.getThread(branchQ.id).status !== 'running');

    const childInputResolved = h.store.listEventsOfType(branchQ.id, 'input.resolved').at(-1)!;
    assert.equal((childInputResolved.data.answeredBy as any)?.kind, 'supervisor');
    assert.equal((childInputResolved.data.answeredBy as any)?.threadId, main.id);
    assert.match((childInputResolved.data.answeredBy as any)?.reason, /轻量/);

    // Re-answering the same already-resolved request is idempotent (resolved: false).
    const repeatRes = await h.runCli(['related', 'answer', branchQ.id, '--request-id', qReqId, '--recommended'], envTools);
    assert.equal(repeatRes.resolved, false);

    // 3. Safe approval: refuse allow_always, allow --recommended (allow_once).
    const aReqId = aRow.pending[0].requestId;
    await assert.rejects(
      h.runCli(['related', 'answer', branchA.id, '--request-id', aReqId, '--option-id', 'always'], envTools),
      /allow_always/,
    );
    const aRes = await h.runCli(
      ['related', 'answer', branchA.id, '--request-id', aReqId, '--recommended', '--reason', '只跑本地单测'],
      envTools,
    );
    assert.equal(aRes.resolved, true);
    assert.equal(aRes.optionId, 'once');
    await waitFor(() => h.manager.getThread(branchA.id).status !== 'running');
    const childApprovalResolved = h.store.listEventsOfType(branchA.id, 'approval.resolved').at(-1)!;
    assert.equal((childApprovalResolved.data.answeredBy as any)?.kind, 'supervisor');

    // 4. Red-line approval: refuse allowing `git push`, allow explicit rejection.
    const redReqId = redRow.pending[0].requestId;
    await assert.rejects(
      h.runCli(['related', 'answer', branchRed.id, '--request-id', redReqId, '--recommended'], envTools),
      /红线/,
    );
    const denyRes = await h.runCli(
      ['related', 'answer', branchRed.id, '--request-id', redReqId, '--option-id', 'deny', '--reason', '未获推送授权'],
      envTools,
    );
    assert.equal(denyRes.resolved, true);
    assert.equal(denyRes.allowed, false);
    await waitFor(() => h.manager.getThread(branchRed.id).status !== 'running');

    // 5. Scope isolation: outsider thread cannot be answered, nudged, or stopped.
    await assert.rejects(
      h.runCli(['related', 'say', outsider.id, '--text-file', '-'], envTools, '越权测试'),
      /outside this topic fork family/,
    );

    // 6. Interrupting a running branch with `--interrupt` works via CALLI_HANDOVER_SOCKET alone too.
    const sayRes = await h.runCli(
      ['related', 'say', branchRun.id, '--text-file', '-', '--interrupt'],
      handoverOnlyEnv,
      '改用增量构建并跳过无关目录',
    );
    assert.equal(sayRes.interrupted, true);
    await waitFor(() => h.manager.getThread(branchRun.id).status !== 'running');

    // 7. Verify grouped fork emits inline `branch` handoff mark + structured `supervision.action` events & zero leak in <calli-forks>.
    const forkedChild = await h.manager.forkThread(main.id, { grouped: true, lightweight: true, forkTag: '续接' });
    const actions = h.store.listEventsOfType(main.id, 'supervision.action').map((e) => e.data);
    assert.ok(actions.some((a) => a.action === 'branch' && a.targetId === forkedChild.id && a.tag === '续接'));
    assert.equal(actions.filter((a) => a.action === 'answer').length, 3);
    const sayAction = actions.find((a) => a.action === 'say')!;
    assert.equal(sayAction.interrupted, true);
    assert.equal(sayAction.targetId, branchRun.id);

    await h.manager.startTurn(main.id, { text: '帮我汇总', fromUser: true });
    await waitFor(() => h.manager.getThread(main.id).status !== 'running');
    const mainPrompt = String(h.store.listEventsOfType(main.id, 'turn.started').at(-1)!.data.text);
    assert.match(mainPrompt, /<calli-forks>[\s\S]*calli related answer[\s\S]*<\/calli-forks>/);
    assert.equal(askedText(mainPrompt), '帮我汇总');
  } finally {
    releaseRunning?.();
    await h.close();
  }
});

test('continuous watch wakes main thread on branch block, deduplicates, supports recurring loop across restart, and auto-retires on completion', async () => {
  const mainWakeups: string[] = [];
  const h = await setupHarness({
    async onTurn(_sessionId, input, hooks) {
      if (input.text.includes('<calli-supervision-wake>')) {
        mainWakeups.push(input.text);
        hooks.emit({ type: 'message.delta', data: { text: '已巡检处理' } });
        return { stopReason: 'end_turn' };
      }
      if (input.text.includes('BLOCK_ME')) {
        hooks.emit({ type: 'message.delta', data: { text: '卡在方案选择\n[进度] 需要你：请选方案 A 或 B' } });
        return { stopReason: 'end_turn' };
      }
      hooks.emit({ type: 'message.delta', data: { text: '全部改好\n[进度] 待验收：测试通过' } });
      return { stopReason: 'end_turn' };
    },
  });

  try {
    const main = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '主线' });
    const branch = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '子分支', forkGroup: main.id, forkKind: 'fork' });
    const envTools = h.borrowing.environment(main.id)!;

    // 1. Arm event-driven watch via CLI & inspect via HTTP GET /api/threads/:id/supervision.
    const armed = await h.runCli(['related', 'watch', 'on', '--goal', '盯着子分支把修复做完'], envTools);
    assert.equal(armed.watch.active, true);
    assert.equal(armed.watch.mode, 'watch');
    const getRes = await h.req('GET', `/api/threads/${main.id}/supervision`);
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.equal(getBody.watch.active, true);
    assert.equal(getBody.threads[0].id, branch.id);

    // 2. Branch settles blocked -> checkWatch wakes main once; second call with unchanged state deduplicates.
    await h.manager.startTurn(branch.id, { text: 'BLOCK_ME', fromUser: true });
    await waitFor(() => h.manager.getThread(branch.id).status !== 'running');
    const woke1 = await h.manager.topicSupervision.checkWatch(main.id, 'event');
    assert.equal(woke1, true);
    await waitFor(() => h.manager.getThread(main.id).status !== 'running');
    assert.equal(mainWakeups.length, 1);

    const wokeDup = await h.manager.topicSupervision.checkWatch(main.id, 'event');
    assert.equal(wokeDup, false);

    // 3. Branch finishes (`review` / `done`) -> watch auto-retires and sends one final wrap-up wake.
    await h.manager.startTurn(branch.id, { text: 'FINISH_NOW', fromUser: true });
    await waitFor(() => h.manager.getThread(branch.id).status !== 'running');
    const wokeFinal = await h.manager.topicSupervision.checkWatch(main.id, 'event');
    assert.equal(wokeFinal, true);
    await waitFor(() => h.manager.getThread(main.id).status !== 'running');
    assert.equal(h.manager.topicSupervision.view(main.id), null);

    // 4. Recurring loop via HTTP PUT, persisted across a simulated daemon restart (new TopicSupervision instance).
    const putRes = await h.req('PUT', `/api/threads/${main.id}/supervision`, {
      intervalMinutes: 10,
      goal: '每 10 分钟检查 PR 状态',
      maxAttempts: 4,
    });
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.watch.mode, 'loop');
    assert.equal(putBody.watch.intervalMinutes, 10);

    // Force due in persisted settings and verify a freshly constructed TopicSupervision picks it up.
    const saved = h.store.hubSetting<Record<string, any>>('topicSupervision.watches', {});
    saved[main.id].nextAt = new Date(Date.now() - 1000).toISOString();
    h.store.saveHubSetting('topicSupervision.watches', saved);

    const restarted = new TopicSupervision(h.store, h.manager, 60_000, 50, 60_000);
    await restarted.tick();
    await waitFor(() => h.manager.getThread(main.id).status !== 'running');
    assert.equal(restarted.view(main.id)?.attempts, 1);
    restarted.dispose();

    // 5. Silent finish action records visibility: 'silent' cleanly.
    const finRes = await h.runCli(
      ['related', 'finish', '--visibility', 'silent', '--summary', '本轮已代答 1 项并推进子分支'],
      envTools,
    );
    assert.equal(finRes.visibility, 'silent');

    // 6. HTTP DELETE stops watch cleanly.
    const delRes = await h.req('DELETE', `/api/threads/${main.id}/supervision`);
    assert.equal(delRes.status, 200);
    assert.equal(h.manager.topicSupervision.view(main.id), null);
  } finally {
    await h.close();
  }
});

test('calli related spawn & takeover enable sub-agent delegation, child-to-root isolation, and zero-bloat fresh supervision prompts', async () => {
  let releaseStuck: (() => void) | null = null;
  const h = await setupHarness({
    async onTurn(_sessionId, input, hooks, signal) {
      if (askedText(input.text).includes('STUCK_TASK')) {
        await new Promise<void>((resolve) => {
          releaseStuck = resolve;
          signal.addEventListener('abort', () => resolve(), { once: true });
        });
        if (signal.aborted) return { stopReason: 'cancelled' };
        hooks.emit({ type: 'message.delta', data: { text: '自然结束' } });
        return { stopReason: 'end_turn' };
      }
      hooks.emit({ type: 'message.delta', data: { text: `已接手执行：${input.text.slice(0, 60)}\n[进度] 待验收：已完成` } });
      return { stopReason: 'end_turn' };
    },
  });

  try {
    const main = await h.manager.createThread({ agent: 'fake', cwd: h.dir, title: '全新主对话' });

    // 1. Fresh thread with 0 branches: ordinary chat gets ZERO <calli-forks> tokens.
    await h.manager.startTurn(main.id, { text: '今天天气不错，随便聊聊架构', fromUser: true });
    await waitFor(() => h.manager.getThread(main.id).status !== 'running');
    const plainPrompt = String(h.store.listEventsOfType(main.id, 'turn.started').at(-1)!.data.text);
    assert.doesNotMatch(plainPrompt, /<calli-forks>/);

    // 2. Fresh thread with explicit supervision prompt DOES receive spawn/takeover capability hint cleanly.
    const supAsk = '帮我督办这件事：需要时可拆出接力分支或派子分支推进并盯完';
    await h.manager.startTurn(main.id, { text: supAsk, fromUser: true });
    await waitFor(() => h.manager.getThread(main.id).status !== 'running');
    const supPrompt = String(h.store.listEventsOfType(main.id, 'turn.started').at(-1)!.data.text);
    assert.match(supPrompt, /<calli-forks>[\s\S]*calli related spawn[\s\S]*<\/calli-forks>/);
    assert.equal(askedText(supPrompt), supAsk);

    // 3. Main chat spawns a worker branch (stuck) and a delegated supervisor sub-branch via real CLI.
    const mainEnv = h.borrowing.environment(main.id)!;
    const worker = await h.runCli(
      ['related', 'spawn', '--tag', '排查', '--text', 'STUCK_TASK 排查内存泄漏'],
      mainEnv,
    );
    assert.equal(worker.action, 'spawn');
    assert.equal(worker.tag, '排查');
    await waitFor(() => h.manager.getThread(worker.id).status === 'running');

    const subSup = await h.runCli(
      ['related', 'spawn', '--tag', '督办', '--text-file', '-'],
      mainEnv,
      '由你盯住同话题的排查分支并在必要时推进',
    );
    assert.equal(subSup.action, 'spawn');
    assert.equal(subSup.tag, '督办');
    await waitFor(() => h.manager.getThread(subSup.id).status !== 'running');

    // 4. Delegated sub-agent sees sibling worker as supervisable, NEVER root main thread!
    const subEnv = h.borrowing.environment(subSup.id)!;
    const subListing = await h.runCli(['related'], subEnv);
    const rootEntry = subListing.threads.find((t: any) => t.id === main.id);
    const siblingEntry = subListing.threads.find((t: any) => t.id === worker.id);
    assert.equal(rootEntry.canSupervise, false);
    assert.equal(siblingEntry.canSupervise, true);

    await assert.rejects(
      () => h.runCli(['related', 'say', main.id, '--text-file', '-'], subEnv, '试图反向指挥主对话'),
      /子分支不能反向干预主对话/,
    );
    await assert.rejects(
      () => h.runCli(['related', 'takeover', main.id], subEnv),
      /子分支不能反向干预主对话/,
    );

    // 5. Taking over a running branch requires --interrupt; with --interrupt it stops source and hands off cleanly.
    await assert.rejects(
      () => h.runCli(['related', 'takeover', worker.id, '--text', '直接接手'], mainEnv),
      /--interrupt/,
    );
    const taken = await h.runCli(
      ['related', 'takeover', worker.id, '--tag', '接手', '--interrupt', '--text-file', '-'],
      mainEnv,
      '跳过阻塞步骤，直接补齐回归单测',
    );
    assert.equal(taken.action, 'takeover');
    assert.equal(taken.fromId, worker.id);
    assert.equal(taken.interrupted, true);
    await waitFor(() => h.manager.getThread(taken.id).status !== 'running');
    assert.equal(h.manager.getThread(taken.id).forkGroup, main.id, 'takeover stays flat under topic root');

    // Main thread recorded all 3 inline branch handoff actions (2 spawns + 1 takeover).
    const branchActions = h.store.listEventsOfType(main.id, 'supervision.action')
      .map((e) => e.data)
      .filter((d) => d.action === 'branch');
    assert.equal(branchActions.length, 3);
    assert.ok(branchActions.some((a) => a.targetId === taken.id && a.wake === 'continued'));
  } finally {
    releaseStuck?.();
    await h.close();
  }
});
