import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AgentRegistry } from '../src/agents.js';
import { AttachmentStore } from '../src/attachments.js';
import { createHttpServer } from '../src/http.js';
import { Store } from '../src/store.js';
import { ThreadManager } from '../src/threads.js';
import { Workdirs } from '../src/workdirs.js';

const fixture = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-acp.mjs');

test('handover GET assembles exact Claude instance and session coordinates without spending a turn', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calli-handover-api-'));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const accounts = [join(root, 'account-one'), join(root, 'account-two')];
  const registry = new AgentRegistry(accounts.map((dir, i) => ({
    id: `claude-${i + 1}`, adapter: 'claude', label: 'Claude Code',
    command: [process.execPath, fixture],
    env: { CLAUDE_CONFIG_DIR: dir, FAKE_SESSION_ROOT: dir, FAKE_ACP_SESSION: 'shared-session-id', ANTHROPIC_API_KEY: 'never-copy-this' },
  })), null);
  const store = new Store(join(root, 'data'));
  const manager = new ThreadManager(store, registry.adapters, new Workdirs([cwd], null), new AttachmentStore(join(root, 'data')));
  const server = createHttpServer({ manager, token: 'handover-test-token', webDir: null, version: 'test' });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const api = (path: string, body?: unknown) => fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer handover-test-token', 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    for (let i = 0; i < accounts.length; i++) {
      const created = await api('/api/threads', { agent: `claude-${i + 1}`, cwd, title: '同名 Claude 的交接' });
      const thread = await created.json() as { id: string };
      const empty = await (await api(`/api/threads/${thread.id}/handover`)).json() as { summary: string };
      assert.match(empty.summary, /# 接手/);
      assert.ok(empty.summary.includes(cwd), 'the working directory is in it');
      assert.ok(empty.summary.includes(`calli history ${thread.id}`));
      assert.equal((await api(`/api/threads/${thread.id}/turns`, { text: '继续完成测试' })).status, 202);
      let ready = false;
      for (let n = 0; n < 100; n++) {
        if (manager.getThread(thread.id).status === 'idle') { ready = true; break; }
        await new Promise((r) => setTimeout(r, 25));
      }
      assert.ok(ready);
      const eventsBefore = manager.listEventsSince(thread.id, 0);
      const session = join(accounts[i], 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), 'shared-session-id.jsonl');
      const fileBefore = readFileSync(session, 'utf8');
      const result = await (await api(`/api/threads/${thread.id}/handover`)).json() as { summary: string };
      for (const value of ['# 接手', `calli history ${thread.id}`, '继续完成测试', '## 进度（hub 从记录整理，可能不全）']) assert.ok(result.summary.includes(value), value);
      assert.doesNotMatch(result.summary, /never-copy-this|ANTHROPIC_API_KEY|FAKE_SESSION_ROOT|account-/, 'neither account\u2019s coordinates or secrets appear');
      assert.deepEqual(manager.listEventsSince(thread.id, 0), eventsBefore);
      assert.equal(readFileSync(session, 'utf8'), fileBefore);
      if (i === 1) {
        await api(`/api/threads/${thread.id}/turns`, { text: 'slow' });
        const running = await api(`/api/threads/${thread.id}/handover`);
        assert.equal(running.status, 200, 'works while the source is running');
        assert.ok((await running.json() as { summary: string }).summary.includes(`calli history ${thread.id}`));
      }
    }
    // An existing worktree may predate the hub and have no hub worktree metadata.
    const git = (args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git(['init', '-q']);
    git(['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'initial']);
    const tree = join(cwd, '.worktrees', 'existing');
    git(['worktree', 'add', '-b', 'existing', tree]);
    const subdir = join(tree, 'src');
    mkdirSync(subdir);
    const created = await api('/api/threads', { agent: 'claude-1', cwd: subdir });
    assert.equal(created.status, 201);
    const thread = await created.json() as { id: string };
    const summary = await (await api(`/api/threads/${thread.id}/handover`)).json() as { summary: string };
    assert.ok(summary.summary.includes(`工作目录 ${subdir}（worktree ${tree}，分支 existing）`), summary.summary);
    assert.match(summary.summary, /沿用它和未提交的改动/);
    assert.equal(git(['branch', '--show-current']).toString().trim() === 'existing', false, 'the main checkout was not switched');
    assert.equal((await fetch(base + '/api/threads/nope/handover')).status, 401);
    assert.equal((await api('/api/threads/nope/handover')).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await manager.shutdown();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a turn that fails because the plan ran out is marked so another agent can take over', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calli-plan-exhausted-'));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const registry = new AgentRegistry([{ id: 'claude', adapter: 'claude', label: 'Claude Code', command: [process.execPath, fixture], env: { CLAUDE_CONFIG_DIR: join(root, 'claude'), FAKE_SESSION_ROOT: join(root, 'claude') } }], null);
  const store = new Store(join(root, 'data'));
  const manager = new ThreadManager(store, registry.adapters, new Workdirs([cwd], null), new AttachmentStore(join(root, 'data')));
  try {
    const thread = await manager.createThread({ agent: 'claude', cwd });
    const ended = async () => {
      for (let n = 0; n < 200 && manager.getThread(thread.id).status === 'running'; n++) await new Promise((r) => setTimeout(r, 25));
      return manager.listEventsSince(thread.id, 0).filter((e) => e.type === 'turn.error').at(-1);
    };
    await manager.startTurn(thread.id, { text: 'out of plan' });
    const error = await ended();
    assert.equal(error?.data.code, 'plan_exhausted');
    assert.match(String(error?.data.message), /session limit/);
    assert.equal(registry.adapters.get('claude')!.planExhausted!('Internal error'), false);
  } finally {
    await manager.shutdown();
    store.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('history summary endpoint stays authenticated and readable for historical handover turns', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calli-handover-history-'));
  const store = new Store(root);
  const registry = new AgentRegistry([{ id: 'pi', adapter: 'pi', command: [process.execPath, fixture] }], null);
  const manager = new ThreadManager(store, registry.adapters, new Workdirs([root], null), new AttachmentStore(root));
  const server = createHttpServer({ manager, token: 'history-token', webDir: null, version: 'test' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = (path: string) => fetch(base + path, { headers: { Authorization: 'Bearer history-token' } });
  try {
    store.createThread({ id: 'source', agent: 'pi', cwd: root, title: 'source', agentSessionId: null, permissionMode: 'default', model: null, effort: null });
    store.appendEvent('source', 'summary-turn', 'turn.started', { text: 'summary prompt', handover: 'pi2' });
    store.appendEvent('source', 'summary-turn', 'message.delta', { text: 'summary answer' });
    store.appendEvent('source', 'summary-turn', 'turn.done', {});
    const summaryPath = '/api/threads/source/history/summary?turn=summary-turn';
    assert.equal((await fetch(base + summaryPath)).status, 401);
    assert.equal((await get('/api/threads/source/history/summary')).status, 400);
    assert.equal((await get('/api/threads/source/history/summary?turn=missing')).status, 404);
    const summary = await (await get(summaryPath)).json() as any;
    assert.equal(summary.prompt, 'summary prompt'); assert.equal(summary.text, 'summary answer');
    assert.equal((await get(summaryPath + '&cursor=-1')).status, 400);
  } finally {
    server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve()));
    await manager.shutdown(); store.close(); rmSync(root, { recursive: true, force: true });
  }
});

test('a gateway plan running out auto-forks to a separately billed model and resends the ask', async () => {
  const { modelGateway } = await import('./fixtures/model-gateway.mjs');
  const gateway = await modelGateway();
  const root = mkdtempSync(join(tmpdir(), 'calli-gateway-switch-'));
  let manager: ThreadManager | undefined;
  try {
    gateway.state.models = [
      { id: 'zcode/GLM-5.3', display_name: 'zcode/GLM-5.3' },
      { id: 'deepseek/deepseek-flash', display_name: 'deepseek/deepseek-flash' },
    ];
    const account = join(root, 'account');
    mkdirSync(account);
    writeFileSync(join(account, 'settings.json'), JSON.stringify({
      env: { ANTHROPIC_BASE_URL: gateway.url, ANTHROPIC_AUTH_TOKEN: 'gateway-test-token', CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1' },
      model: 'zcode/GLM-5.3',
    }));
    const selected = join(root, 'models-selected.log');
    const registry = new AgentRegistry([{
      id: 'magpie', adapter: 'claude', label: 'Claude Code', command: [process.execPath, fixture],
      env: {
        CLAUDE_CONFIG_DIR: account, ANTHROPIC_BASE_URL: gateway.url, CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1',
        FAKE_ACP_MODELS: 'zcode/GLM-5.3|GLM-5.3,deepseek/deepseek-flash|DeepSeek-V4.1-Flash', FAKE_ACP_MODEL_SELECTION_LOG: selected,
      },
    }], null);
    const store = new Store(join(root, 'data'));
    const cwd = join(root, 'project'); mkdirSync(cwd);
    manager = new ThreadManager(store, registry.adapters, new Workdirs([cwd], null), new AttachmentStore(join(root, 'data')), () => [{ id: 'magpie', adapter: 'claude' }]);
    const adapter = registry.adapters.get('magpie')!;
    adapter.fetchQuota = () => Promise.resolve({ windows: [], checkedAt: new Date().toISOString() });

    const thread = await manager.createThread({ agent: 'magpie', cwd, model: 'zcode/GLM-5.3' });
    store.updateThread(thread.id, { permissionMode: 'full_access' });
    manager.autoHandover.configure({ enabled: true, orders: { magpie: [{ agent: 'magpie', model: 'deepseek/deepseek-flash' }] } });
    assert.deepEqual(await manager.autoHandover.targets(thread.id), [{ agent: 'magpie', model: 'deepseek/deepseek-flash' }]);

    await manager.startTurn(thread.id, { text: 'out of plan' });
    const wait = async (check: () => unknown, timeout = 20_000) => {
      const end = Date.now() + timeout;
      while (!check()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); }
    };
    await wait(() => {
      const fork = manager!.listThreads().find((t) => t.forkedFrom === thread.id);
      return fork && manager!.threadView(fork.id).status === 'idle';
    });

    const fork = manager.listThreads().find((t) => t.forkedFrom === thread.id)!;
    assert.equal(fork.agent, 'magpie');
    assert.equal(fork.model, 'deepseek/deepseek-flash');
    assert.equal(fork.forkGroup, thread.id);
    assert.equal(manager.threadView(thread.id).autoHandover?.state, 'forked');
    assert.equal(manager.threadView(thread.id).autoHandover?.forkedThreadId, fork.id);
    assert.equal(store.listEvents(thread.id, 0, -1).filter((e) => e.type === 'turn.error').length, 1);
    const forkReply = store.listEvents(fork.id, 0, -1).filter((e) => e.type === 'message.delta').map((e) => String(e.data.text ?? '')).join('');
    assert.match(forkReply, /out of plan/);
    assert.match(forkReply, /<calli-fork-anchor>/);
    assert.deepEqual(readFileSync(selected, 'utf8').trim().split('\n'), ['zcode/GLM-5.3', 'deepseek/deepseek-flash']);
  } finally {
    await manager?.shutdown().catch(() => undefined);
    await gateway.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a fork can carry the whole conversation to another account of the same agent via forkedFrom lineage', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calli-fork-across-'));
  const store = new Store(root);
  const registry = new AgentRegistry(['claude-1', 'claude-2'].map((id, i) => ({
    id, adapter: 'claude', label: `Claude ${i + 1}`, command: [process.execPath, fixture],
    env: { CLAUDE_CONFIG_DIR: join(root, id), FAKE_SESSION_ROOT: join(root, id), FAKE_ACP_SESSION: `fork-session-${i + 1}` },
  })), null);
  const manager = new ThreadManager(store, registry.adapters, new Workdirs([root], null), new AttachmentStore(root),
    () => [{ id: 'claude-1', adapter: 'claude' }, { id: 'claude-2', adapter: 'claude' }]);
  const settle = async (id: string) => { for (let n = 0; n < 300 && manager.getThread(id).status === 'running'; n++) await new Promise((r) => setTimeout(r, 20)); };
  try {
    const original = await manager.createThread({ agent: 'claude-1', cwd: root, title: '周报统计' });
    await manager.startTurn(original.id, { text: '第一版数据' });
    await settle(original.id);
    const successor = await manager.forkThread(original.id, { agent: 'claude-2', lightweight: true });
    await manager.startTurn(successor.id, { text: '第二版接着改' });
    await settle(successor.id);

    const across = await manager.forkThread(successor.id, { agent: 'claude-1' });
    assert.equal(across.agent, 'claude-1');
    assert.ok(across.agentSessionId && across.agentSessionId !== successor.agentSessionId, 'its own session in the other account');
    assert.equal(across.forkedFrom, successor.id);
    assert.equal(across.handover ?? null, null);
    assert.deepEqual(manager.handoverChain(across).map((s) => s.id), [original.id, successor.id, across.id]);
    await assert.rejects(manager.forkThread(successor.id, { agent: 'claude-1', turnId: 'none' }), /whole conversation/);
    await assert.rejects(manager.forkThread(successor.id, { agent: 'missing' }), /cannot be copied/);

    const local = await manager.forkThread(successor.id);
    assert.equal(local.agent, 'claude-2');
    assert.equal(local.forkedFrom, successor.id);
    assert.equal(local.handover ?? null, null);
  } finally { await manager.shutdown(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
