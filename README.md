<p align="center">
  <img src="packages/web/public/calli-icon.png" alt="Calli 标志：浅蓝背景上举着大小双钳的蓝色小螃蟹" width="128" />
</p>

<h1 align="center">Calli</h1>

<p align="center"><strong>随时叫上你的 AI 伙伴。</strong></p>

<p align="center">
  开源、自托管的多 Agent 工作台。把 Claude Code、Codex、TRAE CLI、pi、Antigravity、ZCode、DeepSeek Harness 与 Doubao CLI 放进同一个干净的界面，等你的排最前，电脑与手机随时接手。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="https://maxliux5.github.io/calli/">在线体验</a> ·
  <a href="#已支持的-agent">已支持 Agent</a> ·
  <a href="#常见问题">常见问题</a> ·
  <a href="docs/VISION.md">设计愿景</a> ·
  <a href="LICENSE">MIT 许可</a>
</p>

<p align="center">
  <sub>Linux 与 macOS 主机自托管 · 电脑与手机浏览器直连 · 多机 Relay · 不改 Agent 目录、配置与原生会话</sub>
</p>

---

## 你的编程 Agent，读起来就像对话

你的编程 Agent 照常在各自的主机和原目录里运行，Calli 不改它们的配置、目录和原生会话。打开浏览器，每一个会话都呈现为干净的对话：谁在等你一目了然，电脑和手机随时都能回复。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-desktop-dark.png" />
    <img src="docs/screenshots/readme-desktop-light.png" alt="Calli 桌面端工作台：等你处理的线程自动置顶，带步骤折叠、命令审批卡片与底部输入框" />
  </picture>
</p>

### 等你的，排最前

在等你回答问题、批准命令或确认计划的线程会自动浮到顶部，子分叉与协作成员的待办事项也会一起冒泡。需要你或执行出错时，可经飞书机器人发来直达线程的提醒。

### 看对话，不翻终端

8 家国内外编程 Agent 统一成干净的对话视图：思考过程与工具步骤自动折叠，代码、文件差异、LaTeX 公式与 Mermaid 图直接排版，衍生分叉和协作成员一键展开。

### 点一下就能回复

选择题直接点选、命令与改文件一键批准、运行中把下一条消息排队，或者发送图片、视频与上下文引用；发错了可以就地编辑并重跑，也可以从任意一轮一键分叉。

### 终端一直都在

随时在浏览器里打开主机上的真实终端，或者切回各家 CLI 的原生会话继续；点开「+」就能在白名单目录里新建线程、切换项目目录或拉起独立 Git Worktree。

---

## 把整张书桌，装进口袋

Agent 留在各自的主机上持续工作，出门后用手机或另一台电脑打开浏览器就能看进展、点选回复和审批命令，甚至在对话旁边直接查看并操控 Linux 主机桌面。多台机器通过节点主动连到主 hub，节点无需开放入站端口。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-mobile-dark.png" />
    <img src="docs/screenshots/readme-mobile-light.png" alt="Calli 手机端三联图：侧栏协作与待审批列表、命令审批操作卡、方案与提问审阅" />
  </picture>
</p>

### 所有机器，同时在线

多台主机上的 Agent 汇入同一个工作台，各自标明机器来源。线程、代码与 CLI 都留在各自机器上，断线后自动重连，你的回复自动发回对应的主机。

### 需要你时会叫你

接入飞书机器人后，仅在等你批准、等你回答、计划待确认或任务出错时发送极简提醒与直达链接，不向外部发送命令和对话正文；也可以在飞书私聊里直接发起和续聊线程。

### 边聊边看远程桌面与终端

Linux 主机配置 VNC 后，可在桌面端对话右侧并排打开远程桌面，边聊边看 Agent 操作有界面浏览器，随时一键切换「控制」接管键鼠；手机端支持触控、双指缩放与完整键盘输入。真实终端同样随时可开。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-remote-desktop-dark.png" />
    <img src="docs/screenshots/readme-remote-desktop-light.png" alt="Calli 对话与远程桌面并排视图：左侧与 Agent 对话，右侧实时查看并控制 Linux 桌面与浏览器" />
  </picture>
</p>

### 电脑与手机，同一份状态

未读状态、草稿、排队消息与进行中的任务保存在服务端。手机上看过或批准过，回到电脑立刻同步；在 Chrome 中也可以直接将 Calli 安装为桌面应用。

---

## 不止套个壳，工作台本身也很强

除了把各家命令行 Agent 变成顺手的聊天窗口，Calli 还把多 Agent 日常协作中最费神的几个环节做成了原生工作流。

### 分叉、接力与额度自动续跑

点击回复底部的分叉图标即可一键复制完整或截断到该轮的对话，并可选独立 Git Worktree 并行探索。需要换 Agent、换模型或遇到套餐额度耗尽时，接力继续会用本地生成的进度锚点启动新会话并支持按需回查原历史，不额外消耗摘要模型调用；协作主控与成员耗尽时也会自动迁移席位继续执行。

### 多 Agent 团队协作

把不同特长的 Agent 组成团队并保存分工。主 Agent 拆解任务、派给不同成员并行实现与独立审查，每个成员的会话过程全程可见，结果汇总回主会话等你验收。

### 文件浏览、Git 与产物预览

按只读原则浏览线程、项目与家目录下的文件及代码改动，不把工作台做成臃肿的 IDE。侧栏内置 Git 面板，查看分支状态、提交历史并执行安全的快进拉取；Agent 生成的 HTML 产物支持边预览边划选批注。

### 多账号、用量与诊断

同一款 Agent 可挂载多个独立账号与实例。内置用量与诊断页汇总多 Agent 的 Token 消耗、TPM 走势、费用估算和各实例的套餐额度窗口，哪家快见底一眼看清。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-usage-dark.png" />
    <img src="docs/screenshots/readme-usage-light.png" alt="Calli 机器用量页：合计与输出 Token、缓存命中率、吞吐走势及按模型与启动器分布" />
  </picture>
</p>

### 写作模式、多 Agent 协作与实时语音

从「+」开启写作模式后，你口述观点，Agent 按初稿、二稿、三稿、配图与润色一稿稿推进；正文读写在同一张纸上，划选一句即可加批注并沉淀个人写作习惯，详见 [写作模式设计](docs/writing-design.md)。安装实时语音扩展后，可借主机已登录的 Codex 原生语音在任意支持协作的线程里低延迟双向对话，把任务交给当前 Agent 后台执行，详见 [实时语音设计](docs/voice-design.md)。工作台同时内置 Cron 定时任务与汇总待办动态的个人助理。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/readme-workflows-dark.png" />
    <img src="docs/screenshots/readme-workflows-light.png" alt="Calli 写作模式：左侧协作线程列表、中间写作对话与阶段切换、右侧 Markdown 正文排版与 Mermaid 流程图" />
  </picture>
</p>

### Skills、MCP 与按需扩展

在独立资源页集中管理各家兼容 Agent 的 Skills 与 MCP 服务，按各家原生机制生效。在「配置 → 扩展」按需安装外围能力，不启用就不占界面：

- **线程看板**：按进行中、等你、待验收和已完成排列线程，Agent 每轮结束报告进度，完成由你勾选。
- **自动取名**：新线程第一轮结束后，由你指定的 Agent 按规则起一个简短标题，手动改过的标题不会被覆盖。
- **Memory 记忆看板**：只读浏览 Codex 已有的记忆文档，方便检索与核对原文。
- **实时语音**：基于主机已登录的 Codex 原生语音进行双向交流，浏览器开麦需要 HTTPS 或 `localhost`。
- **LoopX**：安装并配置 LoopX 后，把目标关联到线程与看板，随时查看目标、待办与待决定事项。

---

## 已支持的 Agent

| Agent | 接入方式 | 审批 | 发图片 | 历史导入 | 原生分叉 |
| --- | --- | --- | --- | --- | --- |
| **Claude Code** | ACP，`@agentclientprotocol/claude-agent-acp` | 有 | 有 | 有 | 整段、按轮与独立 worktree |
| **Codex** | `codex app-server` | 有，含原生自动审批 | 有 | 有 | 整段、按轮与独立 worktree |
| **pi** | `pi --mode rpc` | 无 | 有，纯文本模型需 `pi-aux-vision` | 有 | 整段与按轮 |
| **Antigravity** | ACP，`agy acp` | 有 | 有 | 无 | 整段与独立 worktree |
| **TRAE CLI** | `traex app-server` 与 ACP 元数据 | 有 | 有 | 有 | 整段、按轮与独立 worktree |
| **ZCode** | `zcode app-server` | 有 | 按模型能力 | 无 | 无 |
| **DeepSeek Harness** | ACP，`dsh --profile acp` | 有，逐次允许或拒绝 | 按模型路由 | 无 | 无 |
| **Doubao CLI** | `doubao -p` 与 `--resume`，可选原生流式 | 无 | 无 | 无 | 无 |

各家 Agent CLI 需先在主机上安装并完成登录或鉴权，Calli 自动发现并沿用各家原生能力；未安装的 Agent 在界面中显示为不可用。各协议细节见 [架构说明](docs/PLAN.md)，Doubao CLI 的 `CALLI_DOUBAO_BIN`、`CALLI_DOUBAO_STREAM=1` 与流式接入说明见 [Doubao CLI 接入](docs/doubao-cli-design.md)。

---

## 常见问题

### Calli 会改动我原来的 Agent 配置或会话吗？

不会。Calli 不修改各家 Agent 的目录、配置文件和原生会话，也不往 Agent 的工具循环里硬塞额外提示词。工作台自己的线程索引与设置单独保存在你主机上的 SQLite 数据库中。

### 需要重新配置 API Key 或中转代理吗？

不需要。Calli 直接驱动这台主机上你已经安装并登录好的官方 CLI，沿用它们原有的账号、登录态、环境变量与模型目录。同一款 Agent 也可以挂载多个独立账号或不同命令行入口。

### 能在手机上回复，或者同时管理多台机器吗？

可以。电脑与手机浏览器共用同一套界面，所有待办、审批和回复实时同步。管理多台机器时，浏览器只需连主 hub，其他机器上的 daemon 通过 relay 主动接入，无需在节点开放入站端口。

### 数据存在哪里，安全边界是什么？

全部自托管在你自己的主机上。HTTP 服务默认只监听 `127.0.0.1`，所有接口除 `/api/health` 外都校验 Bearer Token，工作目录受 `CALLI_WORKDIRS` 白名单限制。只有在你主动启用飞书推送或飞书私聊时，才会经 Lark CLI 与飞书通信。

### Calli 扩展和 Skills、MCP 有什么区别？如何参与贡献？

Skills 与 MCP 属于各家 Agent 自己的原生资源，在对应资源页管理；Calli 扩展运行在工作台界面层，用于接入看板、记忆视图、语音和外部工作数据源。欢迎反馈真实问题、改进交互或接入新数据源，起步请看 [参与和插件指南](docs/contributing-extensions.md)。

---

## 快速开始

需要 Linux 或 macOS、git 和 Node.js 22 及以上版本，并在主机上先装好并登录至少一个 Agent CLI。

```bash
curl -fsSL https://raw.githubusercontent.com/maxliux5/calli/main/install.sh | bash
```

1. 脚本会把代码装到 `~/.local/share/calli` 并构建，生成 `~/.config/calli/.env` 与随机访问 token，数据保存在 `~/.local/state/calli`。在 Linux 上会自动装成 systemd 用户服务并打印访问地址与 token。
2. 在浏览器打开打印的地址，点击「连接 hub」粘贴 token 即可开始使用；未连接前会显示一套本地示例数据，方便先点开看。
3. 常用选项：`… | bash -s -- --dry-run` 预览操作；再次运行脚本即可原地更新并等待正在跑的线程结束后重启；`--no-service` 跳过服务安装并打印手动启动命令；`--uninstall` 卸载服务与代码并保留配置和数据。

### 让 Agent 帮你装

直接把下面这句话发给主机上现有的 Claude Code、Codex 等 Agent：

```text
按 https://raw.githubusercontent.com/maxliux5/calli/main/docs/install-agent.md 在这台机器上安装 Calli
```

它会先预览、再安装、确认服务运行，最后告诉你地址与 token；涉及安装 Node.js 或编译工具等改动系统环境的操作会先征求你的同意。

### 先在线体验

不想先安装？直接打开 [Calli 产品官网与引导体验](https://maxliux5.github.io/calli/)，在浏览器本地回放任务、审批、协作、看板与记忆等真实界面流程，不连接后端也不调用真实 Agent。

### 远程访问

- 默认只监听 `127.0.0.1`。
- 远程使用时请通过 VPN 访问，把 `CALLI_HOST` 设为 VPN 网卡地址，不要设为 `0.0.0.0`。
- daemon 等同于远程 shell，只应暴露在可信网络中。所有 HTTP 接口除 `/api/health` 外均要求 `Authorization: Bearer <CALLI_TOKEN>`；本机私有 Unix socket 由系统用户文件权限保护；工作目录必须在 `CALLI_WORKDIRS` 白名单内。
- 通过 `http://<IP>` 访问时不属于浏览器安全上下文，PWA 离线缓存与「添加到主屏幕」不可用，网页拷贝按钮会自动降级，实时语音开麦也需要 HTTPS 或 `localhost`。

### 管理另一台机器

浏览器只连主 hub，其他机器上的 daemon 通过 relay 主动连接 hub。线程、文件和 Agent 留在各自机器上，节点无需开放入站端口。

1. **浏览器**：打开「配置 → 机器 → 添加机器」，填写名称并生成接入配置。
2. **节点**：安装 Calli，把 `CALLI_HUB_URL` 和 `CALLI_HUB_TOKEN` 写进 `~/.config/calli/.env`，保持 `CALLI_SOCKET` 开启，安装服务用 `scripts/install-service.sh`，已有服务重启用 `scripts/restart.sh`。
3. **上线**：节点自动接入并在线程列表顶部切换，断线后自动重连。接入令牌只显示一次，hub 仅保存哈希；丢失后移除再重新添加。

| 配置 | 用途 |
| --- | --- |
| `CALLI_HUB_URL` | 节点可访问的 hub 地址，建议 HTTPS |
| `CALLI_HUB_TOKEN` | hub 为此节点生成的接入令牌，与浏览器登录 token 分开 |
| `CALLI_SOCKET` | 本机私有 socket，默认 `~/.local/state/calli/daemon.sock`，接入节点不可设为 `off` |

跨机更新可使用 `scripts/update-hosts.sh [机器ID] [--check]` 经 relay 构建快照、等待空闲后切换并在失败时回滚，细节见 [多机管理设计](docs/multi-host-design.md)。

### 从源码开发与运维

```bash
npm install
npm run setup                                       # 生成仓库根目录的 .env 和随机 CALLI_TOKEN
npm run build
CALLI_ENV_FILE=../../.env npm start -w @calli/daemon # 默认监听 127.0.0.1:8787
```

编辑 `.env` 中的 `CALLI_WORKDIRS` 可配置允许 Agent 工作的目录。前后端分开开发：

```bash
CALLI_ENV_FILE=../../.env npm run dev:daemon        # 后端
npm run dev:web                                     # Vite，http://127.0.0.1:5173，/api 代理到后端
```

常用开发、自启与检查命令：

```bash
scripts/init.sh                                     # 装依赖、构建并用假 Agent 跑冒烟测试，加 --check 跑完即停
scripts/demo.sh                                     # 起一个浏览器可打开的假 Agent 体验 hub，stop 子命令清理
npm run typecheck && npm test                       # 全量类型检查、单元测试与 API 测试，无需真实模型账号
npm run test:e2e                                    # 统一构建一次并运行浏览器 E2E
npm run check:publish                               # 发布前隐私与敏感信息扫描
scripts/install-service.sh                          # 安装并启动 systemd 用户服务，加 --remove 移除
scripts/restart.sh                                  # 先构建，等所有线程跑完当前轮后平滑重启
```

不登录也要开机自启时，在 Linux 执行一次 `loginctl enable-linger $USER`。服务通过登录 shell 启动，以便读取 shell 配置中的环境变量；查看日志运行 `journalctl --user -u calli -f`。在 hub 线程内由 Agent 调用 `scripts/restart.sh` 时，脚本会在后台等所有线程空闲后再重启，日志写在 `~/.local/state/calli/restart.log`；加 `--force` 会立即中断正在运行的轮次。

`npm run check:publish` 会扫描即将发布的文件中的用户名、主机名、家目录路径、内网 IP、长密钥与邮箱地址，并读取仓库外的 `~/.config/calli/publish-denylist` 一并检查。

### 目录结构

```text
packages/daemon        网关：HTTP/SSE API、鉴权、SQLite 存储、relay 与各 Agent 适配器
packages/web           界面：React + Vite，电脑与手机共用一套组件
packages/ext-*         内置按需扩展：看板、自动取名、只读记忆、实时语音、LoopX 数据源
packages/site          独立产品官网与浏览器本地交互体验
packages/e2e           Playwright 浏览器端到端测试与截图脚本
docs/                  愿景、架构、功能设计与界面参考
```

<details>
<summary>产品官网构建与部署</summary>

```bash
npm run dev:site       # 开发官网，默认端口 5174
npm run build:site     # 输出静态站点到 packages/site/dist
npm run preview:site   # 本机预览构建后的静态站点
npm run test:site      # 构建并运行官网浏览器测试
```

`packages/site/dist` 可部署到任意静态托管服务，支持根目录与子目录；首页为 `index.html`，独立体验入口为 `demo/index.html`。推送到 `main` 后，`.github/workflows/pages.yml` 会自动检查、构建并发布到 GitHub Pages。官网与 hub 独立构建，不由 `scripts/restart.sh` 部署。

</details>

<details>
<summary>E2E 浏览器测试参数与复用构建说明</summary>

E2E 需要本机装有 Playwright Chromium 或系统 Chrome。`npm run test:e2e` 与 `npm test -w @calli/e2e` 共用入口，构建一次后最多并行 2 个测试文件。只跑部分用例时，路径相对于 `packages/e2e`，Node 测试参数放在路径前并使用 `--参数=值`：

```bash
npm run test:e2e -- test/smoke.spec.mjs test/appearance.spec.mjs
npm test -w @calli/e2e -- --test-concurrency=1 test/smoke.spec.mjs
```

复用已有构建产物时，先运行 `npm run build`，再执行 `node --test --test-concurrency=2 packages/e2e/test/*.spec.mjs`。截图脚本 `packages/e2e/shots.mjs` 与 `packages/e2e/overview-shots.mjs` 同样需要先完成构建，不要同时启动多条 E2E 命令。

</details>

<details>
<summary>安装为 Chrome 桌面应用</summary>

在 Chrome 中打开 Calli 后，可通过浏览器菜单安装为桌面应用，应用名为 Calli，图标为蓝白配色的小螃蟹。若此前安装的旧应用仍显示 Limi、AgentHub 或旧图标，先关闭所有应用窗口重新打开并接受更新；仍未生效时可卸载旧应用后重新安装，卸载时不要勾选清除网站数据，以保留本机登录和偏好。

</details>

<details>
<summary>从 Limi 或 remote-agent-hub 升级迁移</summary>

Calli 原名 Limi，更早叫 remote-agent-hub。旧命令 `limi`、旧环境变量 `RAH_*` 与 `LIMI_*`、以及旧数据目录 `~/.local/state/remote-agent-hub` 与 `~/.limi` 仍保持兼容，浏览器本地保存的 token、草稿与偏好会在首次打开新版时自动迁移。

如需将系统服务与配置目录一并切到新名字，可运行迁移脚本，30 秒内健康检查不通过会自动回滚并保留备份在 `~/.local/state/remote-agent-hub/migrate-backup`：

```bash
scripts/migrate-name.sh --dry-run   # 预览改动
scripts/migrate-name.sh             # 构建并在线程空闲后切换
```

</details>

---

## 相关文档与许可

- [愿景与设计思路](docs/VISION.md) · [架构与技术决定](docs/PLAN.md) · [开发进度 TODO](docs/TODO.md)
- [分叉与接力继续](docs/fork-design.md) · [多机管理设计](docs/multi-host-design.md) · [扩展机制设计](docs/extensions-design.md)
- [参与和插件指南](docs/contributing-extensions.md) · [写作模式设计](docs/writing-design.md) · [实时语音设计](docs/voice-design.md)

基于 [MIT](LICENSE) 许可证开源。
