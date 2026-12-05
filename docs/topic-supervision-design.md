# 同话题主对话督办设计（Topic Supervision）

2026-12-04 · 设计稿。

## 目标

让 Calli 里每一个有接力分支的话题主会话，都默认拥有类似 Persona 主对话的督办体验：

1. **按需查看与操控同族接力分支**：主会话通过 `calli related` 直接看到同话题下所有接力分支的实时状态、`[进度]`、最后回答预览以及当前阻塞的待答问题/审批（含完整选项与推荐项），并可直接代答、推进、打断纠偏或叫停，不再强依赖老协作模式或全局唯一的「助手」线程。
2. **不回显刷屏**：子会话的过程与正文留在各自会话里；主对话时间线只保留紧凑状态卡、3 行折叠指令条、自动合并的代答胶囊（连续多次代答收成一条 `已代答 N 项`）以及后台巡检折叠行。
3. **平时安静，按需盯梢与循环唤醒**：平时用户说一次推一轮；用户要求「盯着做完 / 定时看」时，通过 `calli related watch` 挂上事件驱动持续督办或定时循环唤醒，持久化到 `hub_settings`，支持随时停止并在全部分支完成后自动退休。
4. **服务端硬守卫安全边界**：选择题、计划确认及非红线单次工具审批允许主会话代点，并在子会话与主会话双端留审计记录（标注「主对话代答/代批 + 理由」）；`allow_always`、删除/覆盖、推远端/合并发布、对外发消息、花钱、权限升级一律拒绝自动执行，由主对话汇总选项与推荐后请用户拍板。

## 参考与取舍

- **Persona**（`docs/assistant/assistant.md`、`docs/assistant/unified-entry.md`、`server/internal/transcript/fold_supervision.go`）：借鉴「工具拉取状态（`agents_list` 带待答选项）+ `interaction_answer` 代答 + 发送指令折叠成浅灰块 + `supervision_finish(silent)` 整轮折叠 + 输入框上方状态胶囊」；相比 Persona 将 13 次连续代批竖排铺屏，Calli 把相邻同目标的连续代答自动折叠为单条可展开胶囊。
- **Codex / Claude Code**：输入框上方仅在当前话题存在接力分支时展示一行紧凑状态胶囊（零首屏噪音、零异步跳动），点开 `Popover` 查看单行状态卡并直达分支。

## 命令与接口

### CLI（复用 `CALLI_HANDOVER_SOCKET` / `CALLI_TOOLS_SOCKET` 会话范围凭证）

- `calli related`：列出同话题关联会话，本地非归档分支附带 `progress`、`lastError`、`waiting`、`pending`（问题选项带 `recommended` 标记，审批带 `risk: 'safe' | 'redline'`）、`lastReplyPreview`、`canSupervise`，顶层附 `watch` 状态。
- `calli related answer <THREAD_ID> --request-id <ID> (--option-id <OPT> | --recommended | --answers-file FILE|-) [--reason TEXT]`：在同族范围内代答问题/计划/非红线单次审批；触发红线或越界返回 403。
- `calli related say <THREAD_ID> --text-file FILE|- [--interrupt]`：向同族分支发推进消息；带 `--interrupt` 时先取消对方运行中轮次再发送。
- `calli related stop <THREAD_ID>`：停止同族分支当前轮次。
- `calli related watch on|off|status [--interval MINUTES] [--goal TEXT | --goal-file FILE|-] [--max N]`：开启/关闭/查询持续督办或定时循环唤醒。
- `calli related finish --visibility silent|user --summary TEXT`：标记当前后台督办轮次静默折叠或对外展示。

### HTTP 接口

- `GET /api/threads/:id/supervision`：返回当前线程的督办 watch 状态与同族分支汇总。
- `PUT /api/threads/:id/supervision`：开启或更新持续督办 / 循环唤醒配置。
- `DELETE /api/threads/:id/supervision`：停止当前线程的持续督办 / 循环唤醒。

## 事件与时间线同构

- 新增 `supervision.action` 事件（落在主对话事件流），携带 `action: 'answer' | 'say' | 'stop' | 'watch' | 'finish'` 及结构化字段；`HistoryStore.record` / `partitionHistory` / `buildTimeline` / `/history/work` 四路径保持同构，不打断 `work` 块。
- 子会话的 `input.resolved` 与 `approval.resolved` 增加可选 `answeredBy: { kind: 'supervisor', threadId, title, reason }`，子会话 `TraceLine` 清晰标出由主对话代答/代批，不冒充用户手点。
- 后台督办/循环唤醒轮次在 `turn.started` 上携带 `channel: { kind: 'supervise', count, mode, label }`；当该轮成功执行 `finish --visibility silent` 且未出错时，时间线将整轮折叠为一行可展开的后台督办摘要。

## 验收

- 单测：`packages/daemon/test/topic-supervision.test.ts` 覆盖同族鉴权、红线拦截（含否定词豁免）、推荐项代选、打断纠偏、事件与定时唤醒、去重与重启恢复、自动退休及真实 CLI 进程调用。
- 前端与同构单测：`packages/web/test/history.test.ts` 覆盖四路径同构；`packages/web/test/supervision-feed.test.ts` 覆盖连续代答合并、静默督办折行与胶囊统计；`ui-budget.test.ts` 零超标。
- 端到端与视觉：`packages/e2e/test/topic-supervision.spec.mjs` 在桌面 1440 与手机 390、亮/暗双主题下验证主对话督办全链路交互与截图。
