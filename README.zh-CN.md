<p align="center">
  <img src="resources/app-icon.png" width="84" height="84" alt="Fizz 图标" />
</p>

<h1 align="center">Fizz</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/bbuugg/fizz/stargazers">
    <img src="https://img.shields.io/github/stars/bbuugg/fizz?style=flat&logo=github" alt="GitHub stars" />
  </a>
  <a href="https://github.com/bbuugg/fizz/releases">
    <img src="https://img.shields.io/github/v/release/bbuugg/fizz?style=flat&logo=github" alt="GitHub release" />
  </a>
</p>

<p align="center">带工作区的 Agent 运行时。自托管、单进程、全端可达。</p>

<p align="center">
  <img src="screenshots/home.png" width="100%" alt="Fizz —— 会话旁边是文件树和终端" />
</p>

Fizz 把编码 Agent 跑在你自己的机器上，每一步都实时推到浏览器、桌面端或手机。Agent 拿到的是绑定在真实工作区里的文件与命令工具——文件树、编辑器、Git、终端——而不是一个偶尔吐代码段的聊天框。

内置智能体统一使用官方 **Pi Coding Agent SDK**（`AgentSession`），在服务端进程内运行，不依赖 CLI。主会话、子智能体和容器运行时使用同一套 Pi 执行器，以及 Fizz 配置的 OpenAI、Anthropic、Google、DeepSeek 或 OpenAI 兼容端点。Claude Code、Codex 等外部 ACP Agent 继续使用自己的协议与会话。使用前请检查已安装的 Pi 扩展；下述历史格式升级需要新建会话。

官方 Pi Coding Agent SDK 在服务端进程内运行，无需安装 Pi CLI。`AgentSession` 使用 Fizz 配置的模型，准备上下文并调度工具。普通对话和自动文本压缩共用同一会话的 `pi-ai` 请求钩子。只有 Fizz 注册且当前启用的工具才能执行，仍受原有审批和沙箱约束。接入 SDK 不会改变服务商的授权规则，也不保证获得 CLI 专属访问权限。

默认提示词采用 Pi 的前言和规则，保留 Fizz 工作区与权限说明。用户上传只接受图片；DOCX、Markdown、CSV、JSON 等文档附件先提取文本再交给模型。**Fizz 管会话资产，Pi 管原生对话记录，界面历史由原生记录投影出来**：附件引用、审批和业务卡片归 Fizz；用户输入、助手消息、工具结果和扩展记录使用 Pi 的原生结构。界面不再作为第二份模型历史；续聊直接读取原生记录，保留稳定消息 ID、思考签名和工具调用批次，不再靠回复正文找回签名。Pi 私有字段不随浏览器聊天 JSON 返回。

Pi 在安全的步骤边界按 SDK 的实际用量、token 估算和 `shouldCompact` 规则判断是否压缩，默认预留 16,384 个 token，目标保留最近 20,000 个 token，小窗口按容量缩减。只运行一套调度，避免压缩中断正在执行的工具。手动和自动文本压缩共用 Pi 的保留预算、切点和摘要 API，支持合并上次摘要及轮内切分；Fizz 在接受结果前检查工具配对、落盘锚点和 token 预算。

**历史格式已变更：**新会话使用带版本的 `history.json`，会话元信息和配置仍归 Fizz。旧历史不兼容、不迁移，请新建会话；旧文件不会自动删除。ACP 消息继续作为 Fizz 领域记录保存。容器协议升级到 v8，宿主与容器镜像需要同步重新构建。详见[会话历史存储](docs/conversation-history.md)。

原生 Pi 扩展可直接放进 `~/.fizz/pi-extensions/`：支持 `.ts`/`.js`/`.mjs`/`.cjs` 文件，或带 `package.json` 的目录（在 `pi.extensions` 声明入口，缺省读取 `index.ts`/`.js`）。所有内置会话都会加载，修改后下一次请求生效。隐藏项、`node_modules`、符号链接以及越出该目录的路径会被拒绝，安全模式跳过加载。扩展在服务端进程内拥有服务端权限，只应安装可信代码。不会扫描 `~/.pi`、工作区目录，也不接受 HTTP 请求指定路径。服务端代码也可通过 `runAgent({ …, piExtensions })` 显式传入受信任的内联扩展工厂，例如拦截 `tool_call`、清洗 `tool_result`，或在原生请求中改写 `context` 和 `before_provider_request`。重试可从已完成的工具结果续跑，不重复触发原始输入钩子。上下文改写不覆盖历史；启用 Pi 输入或上下文钩子时，不支持的附件会报错，避免绕过清洗。受信任扩展可用 `appendEntry` 保存 JSON 状态，监听 `session_before_compact`、`session_compact` 和 `session_compact_failed`。请勿在扩展数据中写入密钥。安全模式跳过扩展。此接口不是沙箱，也不允许扩展替换宿主管理的历史或注册工具。

同一对话空闲时，可以在输入框的模型选择器里切换内置 Agent 与不同 ACP Agent，不必新建会话。消息保留在统一时间线，每个外部 Agent 单独记住原生 session；切回来只补交它尚未见过的上下文。交接优先使用适配器的原生历史注入能力，不支持时把有长度上限的历史资料附在下一条请求前。当前 ACP v1/v2 适配器使用文本交接；远端和容器工作区仍只支持内置 Agent。

## 你能得到什么

- **看得见的循环。** 思考、工具调用和结果以带心跳的 SSE 事件推送；断线后凭 `requestId` 接回同一轮。长会话在轮边界或步骤边界压缩，步数预算让 Agent 及时收口，而不是一直探索下去。
- **有边界的工具。** `read`、`write`、`edit`、`glob`、`grep`、`run_command` 的路径都限制在工作区根目录内。写操作过权限闸；命令可用 bubblewrap、Seatbelt 或 Windows 受限令牌关进工作区，确需越界时走一次性、带理由的提权。
- **跟着你走的权限。** `readonly` 拒绝，`confirm` 弹卡询问，`full` 直接执行。每次工具调用都现取档位，所以一轮中途切换，下一步立刻生效。「始终允许」记的是命令原文，不是工具名。
- **各司其职的子智能体。** `explorer` 和 `reviewer` 是只读委派，可单独选更便宜的模型，带空闲看门狗。它们在仓库里翻找，主会话保持干净。
- **工作区，不是附件。** 在 Monaco 里浏览和编辑文件，看逐文件 diff、暂存提交、切分支、开 worktree、跑真正的 PTY 终端，侧栏还能预览网页。
- **自启一台的容器项目。** Node、PHP、Go、Vite/React/Tailwind 与 Next.js 镜像为每个项目起独立容器。预览端口映射进界面；把预览发布到 `*.<域名>` 是显式开关，默认关。
- **远端主机，同样的工作流。** 把 SSH 主机上的目录接进来。文件走 SFTP，命令走 POSIX shell，终端走 SSH 通道，Git 在远端执行；会话与审批仍留在本机。同一个面板还管隧道（`-L` / `-R` / `-D`）和分片传输。
- **工作台的其余部分。** HTTP / WebSocket 客户端（cURL、OpenAPI 导入）、保存的脚本、cron 与一次性任务、带流式日志的后台任务、应用日志、按天统计的 token 用量，以及 zip 导入导出。
- **到处都是扩展点。** 技能就是一份 `SKILL.md`。在「设置 → 插件」中可从离线插件库、公开 Git 仓库（HTTPS，根目录含 `plugin.json`）、本地文件夹或压缩包安装插件。所有插件均需手动安装，安装后可统一启停、配置和卸载。随包插件库中存在更高版本时，已安装列表、插件详情和插件库会显示「更新」；确认后原地更新，保留设置、密钥、存储数据和启停状态，失败或取消时恢复原目录。本地文件夹、压缩包或 Git 包检测到同 ID 的更高版本时，也会在安装确认界面直接显示「更新」和版本变化，无需先报冲突再覆盖。本地代码修改会被覆盖，同版本不提示更新。插件详情的「清除数据」可分别选择设置值、密钥与凭据、插件存储数据；清理前停止该插件及其任务和连接，保留插件文件及启停状态，不清理插件自行使用的浏览器存储或外部目录。多个插件支持同一文件类型时，可在文件菜单的「打开方式…」中临时选择或设为默认；「设置 → 默认打开方式」仅列出手动设置过的类型，支持更换和清除。未设置时按插件优先级选择；停用或卸载插件会清除相关默认项。MCP 服务器和 ACP Agent 也能接。安装并启用「上下文注入」后，本地工作区每轮注入 `AGENTS.md`，子目录规则在模型读到该目录时追加。内置和第三方插件默认在独立进程运行，也可声明 `runtime: "host"` 在主进程运行。
- **插件命令也能统一搜索。** 插件可通过 `client.palette` 注册静态多级命令树或 RPC 动态数据源。根级搜索覆盖深层工具、主机、脚本和会话，进入模块后只搜索自己的后代；返回保留原搜索与位置。接入方式见[命令面板 Provider 接口](docs/plugin-palette.md)。
- **三个客户端，一个后端。** 网页、Electron 桌面端（托盘、进程内 server、局域网远程访问）、Capacitor 安卓端（托管版或整机内置运行时）。客户端声明能力位，代码按能力分支，不拿平台名比字符串。

## 快速开始

### Docker

```bash
cp .env.example .env          # 至少填上 FIZZ_JWT_SECRET
docker compose up -d --build
docker compose logs -f
```

打开 `http://<服务器IP>:7801`。第一次输入的密码就是你的密码，只保存哈希。

<details>
<summary>Compose 挂了什么，以及一个限制</summary>

- `fizz-data` → `/data`：配置、会话、加密后的 API Key、Git 身份。
- `fizz-home` → `/home/fizz/.fizz`：用户技能目录。不挂这个卷，界面里新加的技能重启就没了。
- `${FIZZ_WORKSPACE:-./workspace}` → `/workspace`：Agent 可写的目录。注册工作区时填**容器内路径** `/workspace`——文件选择器浏览的是服务端文件系统。
- `PUID` / `PGID`：填宿主机用户的 `id -u` / `id -g`，容器里新建的文件才属于你；宿主机上的工作区目录也要改成同一属主。
- 容器型项目需要 `docker run`，这里不可用：镜像里没有 Docker CLI。想用就把 server 跑在宿主机上（`npm run server`）。其他功能不受影响。

</details>

### 从源码跑

> Windows 需要装 C++ 编译工具链，终端依赖原生模块 `node-pty`。

```bash
npm install
npm run build:server
npm run build:web
npm run server       # 再构建一次 server，启动在 127.0.0.1:7801
```

server 同源托管构建好的网页，不用配 CORS。双终端开发模式：

```bash
npm run dev:stack    # 构建 server + web 并启动 server
npm run dev:web      # Vite 在 5173，/api 代理到 7801
```

### 桌面端与手机端

```bash
npm run dev:desktop    # Electron + 进程内 server
npm run pack:desktop   # 免安装目录
npm run dist:desktop   # 当前平台安装包
```

```bash
npm run add:android --workspace @fizz/mobile   # 每台机器第一次要先跑
npm run build:mobile:hosted                    # 连接你自己的服务端
npm run android:build                          # Signed release APK
```

托管版 APK 首次登录填服务端地址，同一个包可以连任意服务端。桌面端与网页版共用 `~/.fizz-server`（用 `FIZZ_DATA_DIR` 覆盖，必须是绝对路径，不展开 `~`）。`dev:desktop` 用独立的 userData，可以和安装好的客户端同时跑。

<details>
<summary>安卓：自带运行时与签名</summary>

完整 APK 把 Linux、Node 和 Fizz server 一起塞进去，在应用私有目录里于 `127.0.0.1` 启动。需要 Node.js 22、Docker Buildx、可用的 Docker daemon、Android SDK 与 JDK 21；ARM64 跨架构构建还需要 QEMU。

```bash
npm ci
npm run add:android --workspace @fizz/mobile
npm run build:mobile:runtime -- arm64-v8a  # 或 FIZZ_ANDROID_ABI=x86_64
npm run build:mobile
npm run android:build
```

不需要 root、Termux 或电脑，但模型与 API 服务仍需联网。发布包必须用**固定 keystore**——`android/` 是 `cap add android` 的生成物，默认没有签名配置。CI 读 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`；本地导出 `FIZZ_ANDROID_KEYSTORE`（路径）以及对应的密码、别名和 key 密码。应用内更新静默检查 GitHub Release，但下载与安装都需要你点。

</details>

### 第一轮对话

1. 在 **设置 → AI → 模型** 里加模型：provider、API Key、模型名；OpenAI 兼容网关还要填 baseURL。
2. 在「开始新对话」页选工作区：本地目录、Git 导入、SSH 主机、worktree 或容器项目。
3. 提一个具体的要求，比如「最近一次提交改了什么」。要写文件或跑命令时会先弹确认卡。
4. Agent 跑的时候在侧栏干活：文件、diff、终端；完了让它复核或提交。
5. 按信任程度在 `readonly` / `confirm` / `full` 之间切权限。
6. 把长期规矩写进 `AGENTS.md`，可复用流程写进 `SKILL.md`，重复任务挂成定时任务。

**会话终端保活**。在同一台 Fizz 服务上重新打开已保存的会话，可以接回侧栏终端。刷新页面、关掉会话标签或断网时，程序会继续运行。第二台设备先以只读方式接入，点「接管终端」即可输入。控制端关闭终端标签会结束该进程，删除会话会结束其全部终端。保活中的会话终端在全局状态栏「终端」徽标的「会话终端」分组里列出，点选即可跳到对应会话并展开终端。

**独立 SSH 终端**。在「主机与终端」点击主机新建连接；已有连接会在全局状态栏的「终端」徽标里列出（「主机终端」分组），点开清单选一条即可恢复。列表跨端实时更新。刷新页面会接回本页仍存活的连接，关闭标签只退出查看。要断开所有设备，请在控制端点「结束连接」。删除主机也会断开对应连接。

**本机终端配置**与 SSH 主机走同一套保活链路：点击本机终端配置新建连接，刷新 / 关闭标签只是退出查看，保活中的连接同样在状态栏「终端」徽标的主机终端分组里接回；删除本机终端配置会结束其全部连接。

每台服务的会话终端和独立 SSH 终端共用 20 条保活名额，每条保留 2000 行滚动历史。最后一个客户端离开后保留 24 小时。草稿要先发送第一条消息才能跨端恢复。终端保存在服务进程内存中，服务重启或远端 SSH 通道断开后无法恢复原进程。

## Git 工作树目录

在 **设置 → 通用 → worktree 根目录** 选择或输入服务端绝对路径并保存。留空时，新工作树默认放在 `<数据目录>/worktrees/<源工作区 ID>/<标识>`。建议选择仓库外的目录，避免测试和索引工具重复扫描。更改设置不会移动已有工作树，旧的 `.worktree/` 仍可在项目设置中管理。

## 远端 SSH 工作区

在 **主机** 里登记一台机器，在工作区下拉里选「连接远端服务器…」，填一个 POSIX 绝对路径（如 `/srv/app`）。服务端会通过 SFTP 探路，失败原因就地提示。

之后 Agent 的文件工具和命令都在那台机器上跑，终端走 SSH 通道，Git 命令也在远端执行；会话、审批和历史仍留在本机。

> 远端工作区暂不支持 worktree、ACP Agent、技能 / 插件、`AGENTS.md` 注入、浏览器工具和后台命令；全局 MCP 与子智能体照常可用。终端、SFTP、隧道、Git、远端工作区与监控首次连接未知主机时会等待指纹确认，可选择仅本次运行或永久信任；密钥变更会被拒绝，同地址但不同密钥的并发连接不能共享批准。无界面响应时超时拒绝，请先交互连接并确认。

修改主机连接参数会回收该主机及其跳板下游的连接、终端和隧道，下次使用按新参数重连；只改名称或分组不会断开连接。远端工作区文件操作会校验真实路径，允许根目录自身为符号链接和指向工作区内部的链接，拒绝沿链接访问工作区之外；删除或重命名外部链接本身仍可进行。SFTP 的路径检查不等同于抵御恶意远端进程并发换链的系统级沙箱。

## 界面一览

**文件** —— 在 Monaco 里编辑；图片、SVG、音视频、Markdown、HTML 都有预览。

![工作区文件面板](screenshots/desktop_filepanel.png)

**源码管理** —— 在浏览器里切分支、看 diff、暂存、提交、推送。

![工作区源码管理](screenshots/desktop_gitpanel.png)

**设置** —— 模型、外部 Agent、MCP、技能、插件、运行环境、用量。

**设置 → MCP → 会话历史回溯** 已取代原插件。内置 Agent 和容器沿用旧插件的启停偏好，通过单一工具 `read_handoff_history` 回查压缩前的消息、工具记录及本轮刚产生的结果。用 `action` 选择 `overview`（概况）、`search`（搜索）、`read`（分页原文）、`around`（前后文）、`tools`（工具筛选）或 `tasks`（最近成功写入的待办清单）。旧容器需重建以使用协议 6。

外部 ACP 授权默认关闭。开启后，声明支持 HTTP MCP 的外部 Agent 可在运行期间回查当前对话中本轮之前的记录，每轮最多 8 次，累计返回最多 32,000 字符。开启「仅本次交接」后，只能查询本轮交接区间的消息，连续发送且无交接时不可查。展开消息的 Checkpoint 可查看回查状态、用量并跳回原消息。自动过滤无法保证清除全部敏感内容，结果可能发给外部模型服务商。关闭回查不影响原有的自动交接。

![设置 · 插件](screenshots/setting.png)

**桌面端** —— 进程内 server、主题背景、托盘常驻。

![桌面端](screenshots/desktop.png)

**安卓端** —— 单标签、整屏内容，会话收在抽屉里。

<p>
  <img src="screenshots/mobile_home.png" alt="手机端 · 首页" width="300" />
  <img src="screenshots/mobile_conversation.png" alt="手机端 · 会话" width="300" />
</p>

## 独立开发插件

首次发布到 npm 后，使用 Node.js 24 执行 `npm create @fizz/plugin@latest my-plugin`，进入目录后依次执行 `npm install`、`npm run typecheck`、`npm run build`。无需克隆 Fizz；构建配置和宿主类型由 [插件 SDK](packages/plugin-sdk/README.md) 提供。

## 代码结构

server 是 Hono，Next 风格的 `route.ts` 文件按路径自动挂载——加接口就是加文件，不用改路由表。各包源码直接被打包，没有各自的构建步骤。

| 位置 | 职责 |
| --- | --- |
| `packages/contracts` | 领域类型与 HTTP/SSE 契约，零运行时依赖 |
| `packages/workspace` | JSON 存储、会话真源、领域逻辑 |
| `packages/agent` | 模型解析、流式循环、上下文压缩、子智能体 |
| `packages/tools` | 工作区工具，外加 MCP / ACP / 浏览器 / 项目工具集 |
| `packages/skills` `plugin` `mcp` `acp` `git` `shells` `win-sandbox` | 技能、插件、MCP、外部 Agent、worktree、shell 探测、Windows 沙箱 |
| `packages/agent-client` `agent-kit` `agent-ui` `ui` `i18n` | 宿主契约、共用外壳、业务面板、无状态原语、中英文案 |
| `apps/server` | Hono、SSE、WebSocket、同源托管网页 |
| `apps/web` `apps/desktop` `apps/mobile` `apps/extension` | 浏览器、Electron、Capacitor 安卓、Chrome 扩展壳 |

前端没有路由，也没有第二块主视图：地址栏恒为 `/`，主区域只有多标签面板。

```bash
npm run typecheck           # 所有包和端的类型检查
npm run check:boundaries    # 包边界 + 会话作用域检查，必须 0 违规
npx vitest run              # 单测全量（没有独立 npm script）
npm run build:server
npm run build:web
```

## 常见问题

**这是 Claude Code 或 Codex 的壳吗？** 不是。Fizz 有自己的 Agent 循环、工具和会话存储。ACP Agent 是可选的并列选项，内置 Agent 单靠任意受支持的模型服务就能工作。

**API Key 存在哪？** 存在数据目录里，用 `FIZZ_SECRET_KEY` 或 `secret.key` 生成的密钥做 AES-256-GCM 加密。发给浏览器的只有 `hasApiKey` / `envKeys`，没有明文。

**适合谁用？** 一个人，或者共用一台机器小团队。鉴权是单用户模型：一个密码、一枚 JWT、滑块验证码和按 IP 限流；没有账号体系，也没有用户间隔离。对外暴露前请套一层 HTTPS。

**能用手机连吗？** 可以。安卓端既能指向这个服务端，也能把整套后端跑在设备上。目前没有 iOS 版。

## 社区

关注微信公众号「**AI 实习生**」· 聚焦前沿 AI 资讯，每日精选行业动态与技术实践。

<div align="center">
  <img src="screenshots/account.png" alt="公众号：AI 实习生" width="240" />
</div>

致谢 [linux.do](https://linux.do)。
