# AGENTS.md

Fizz 是自托管的 AI Agent 工作台：**核心服务跑在一个 Node 进程里**（HTTP + SSE + WebSocket + 网页托管 + PTY + SSH 同源，一个端口），三端（web / Electron 桌面 / Capacitor 安卓）共用 `packages/agent-kit` 的外壳层。`process` 模式插件（含 `speech-local`）在受监督的独立子进程执行，不另开 HTTP 端口。

本文件**每轮全文进系统提示词**，只写「不知道就会写错」的约束。用法与配置细节看 `README.md`。

---

## 验证纪律

- **不要自行发起运行时验证**：起隔离 Electron 实例、CDP 截图驱动 UI、跑 `scripts/verify-*.mjs`。会拉额外进程、占调试端口、往用户数据目录造脏数据。
- 默认只做**静态自检**：`npm run typecheck`、对应端的 `vite build`、读 lint 诊断。改了 Tailwind 任意值类名就去产物 CSS 里 grep 确认生成了。
- 只有用户明确要求（「跑一下」「截图看看」）或让你排查 bug 时才做运行时验证。交付时如实说「未做运行时验证」，**别拿静态自检冒充已实测**。
- 永远不要 kill 用户正在用的 `Fizz.exe` / electron 进程，也不要占用他正在用的调试端口。

## 架构对号入座

**新增代码前先定位置，别造新路径。** `packages/*` 按能力拆分（源码直接被打包，无独立构建），`apps/*` 是各个端：

| 位置 | 职责 | 硬约束 |
| --- | --- | --- |
| `packages/workspace` | 存储（JsonStore）、会话真源、领域逻辑与领域类型（消息 / 会话 / 工作区 / 模型设置等），含 git worktree 与 shell 探测 | 零 Electron、零 agent 运行时依赖 |
| `packages/agent` | `resolveModel`、agent 循环（`engine.ts`）、对话编排 | 零 Electron |
| `packages/tools` | Agent 工具集 + 项目级工具 | `project-tools` 只准挂给项目管理助手 |
| `packages/skills` `plugin` `mcp` `acp` | 技能 / 插件 / MCP / 外部 agent | 零 Electron |
| `packages/win-sandbox` | Windows 写受限沙箱（受限令牌 + capability SID）与 runner 产物 | 零 Electron；koffi 懒加载，非 win32 不碰原生层；**runner 必须独立进程**（崩了不能拖主进程） |
| `packages/agent-client` | 能力层：api / host 契约 / 宿主兜底 + 前后端共用 HTTP 端点契约（`api-contract.ts`） | **零 React、零 JSX**；不得反向依赖 kit / ui / host / apps |
| `packages/agent-kit` | `src/shell`（web+desktop 外壳）+ `src/features`（业务面板） | 不得依赖 `apps`；包内**没有 `@/*` 别名**，用 `@fizz/agent-kit/...` 互引 |
| `packages/ui` `i18n` | 无业务原语、设计令牌（`src/styles`）、中英文案 | `ui` 只吃 props 与令牌，不发请求、不读领域状态 |
| `apps/server` | Hono + SSE + WS，同源托管 web 产物 | 只做 Agent 能力 |
| `apps/web` `apps/desktop` `apps/mobile` | 浏览器 / Electron 壳 / 安卓壳 | desktop 经 `apps/desktop/src/host` 进程内直连同一 server，**没有第二条对话链路** |
| `docker/` | 随包分发的容器资产（非 workspace 包） | 容器内行为改这里，别在 `apps/server` 长第二份运行时 |

- `npm run check:boundaries` **必须保持 0 违规**。加新规则前先跑基线，否则一上线就红的检查会被习惯性忽略。
- 前端**没有路由，也没有第二块主视图**：地址栏恒为 `/`，主区域只有多标签面板。不要再引入 URL / 路由库。
- 判「这个能力有没有」看 `host.capabilities`，不要拿 `platform` 比字符串。

## 硬约束

### 协议与数据

- **上传只有 JSON+base64 一条路，禁止 multipart/FormData**：desktop 的 IPC 桥 body 只支持字符串，FormData 会被静默丢成空 body。
- **SFTP 分片必须串行**（同一文件每片 `await` 到底）：服务端无状态、校验不了顺序，并发写同一个流会**静默损坏文件**，不报错直到用户打开。
- **`.env` 是我们自己读的**（`packages/workspace/src/env.ts`），解析一律用 `dotenv`；真实环境变量优先于文件。包新增子路径导出时（`exports["./*"]`）要保证 `apps/server` 的打包解析一致。
- 对话走 SSE，**必须有应用层心跳**（15s），否则空闲会被掐断。
- **API key 绝不进 git**；落盘走 `SecretBox`（AES-256-GCM）。发往浏览器的视图不含明文（`hasApiKey` / `envKeys`），别为了「编辑好回填」把明文加回去。
- **插件配置只认设置页（系统配置），不读环境变量**：一个凭据两个真源时，排查「为什么发不出去 / 传不上去」永远得先问「你到底配在哪」（`FIZZ_CONTAINER_DOMAIN` 也是同一条理由移除的）。容器 / 无界面部署用的是同一个设置页。
- **远端工作区（`AgentWorkspace.remote`）**：`path` 是远端 POSIX 绝对路径，Agent 的文件 / 命令一律经 `WorkspaceBackend`（本地实现在 `packages/tools`，远端实现在 `apps/server/src/server/ssh`）；`packages/tools` **不得引入 ssh2**。会话文件、审批、历史仍留本机（`<数据目录>/conversations/remote/<id>`），不要按远端路径解析。

### 耗时任务

- **一律登记成后台任务**：`POST /api/...` 带渲染端生成的 id → `background-tasks.ts` → `POST /api/background-tasks/:id/{cancel,detach}`。desktop 的 IPC 桥**不转发 `AbortSignal`**，所以「关页面 / 断连接」既停不住进程、也和「用户点取消」区分不开——**别再把断连接当取消**（会杀掉用户跑了十分钟的活）。取消回包要等清理做完再返回。
- **必须写日志**（`run(signal, log)` 的第二个参数）：关键节点 + 外部命令原文，逐行输出用 `git({ onLine })` / `cloneRepo({ onLog })` 接。日志是「还活着吗 / 为什么失败」的唯一解释。上限 400 行 / 单行 2k、进度行原地覆盖、日志不进列表轮询、敏感串先 `maskRepoUrl`。

### Agent 与模型

- **修改插件后必须提高插件版本号**：改动 `plugins/<id>/` 的功能、修复、界面、文案、依赖或清单时，同步递增 `plugin.json` 的 `version`（遵循 semver，普通修复至少升 patch）；存在 `package.json` / lockfile 的插件也要同步其中的自身版本，前端改动重新构建随包产物。内置插件库只有版本**严格高于**已安装版本才显示「更新」，只改代码不升版本会让用户收不到更新。

- **插件标识与操作图标分开**：`plugins/<id>/icon.svg` 参考同类内置插件（如 `video-player`、`music-player`、`system-monitor`），用透明画布上的彩色实物轮廓或功能符号，优先 `viewBox="0 0 24 24"`，四周留 1–2 单位。用简洁色块、圆角和少量同色系渐变区分层次，不要统一套圆角底板、直接拿单色 Lucide 当标识或堆文字、细纹、重阴影。16–24px 下浅色和深色背景都要能辨认，近似功能用不同轮廓区分。SVG 自带配色，不依赖宿主 CSS、字体或外链；界面操作按钮仍用 Lucide。
- **插件运行模式由 manifest 声明**：内置和第三方插件均可声明 `runtime: "host"` 在主进程执行（支持同步 hook），缺省 `process`。业务路径统一经 `loadPluginDescriptor` 加载，不直调 `loadPluginModule`。`ctx.plugin(...).ready` 必须等待。runner 独立构建并 `asarUnpack`，依赖闭包也在真实磁盘；`--safe-mode` / `FIZZ_SAFE_MODE=1` 禁止执行插件代码。详情见 `docs/plugin-isolation.md`。

- 历史消息里的工具过程**必须用原生 `tool-call` / `tool-result`**，压成文本摘要会让模型开始照抄假调用。
- `reasoning-delta` 的增量在 **`part.text`**（不是 `delta`）；不存在 `type: 'reasoning'` 这种 part。**字段名写错一律静默失效**——本项目最常见的坑。
- 落盘的工具结果挂在 `tool-call` 的 `output` 上，**没有独立 `tool-result` part**；任何读历史的地方两种形状都要认。
- `historyLimit` 在**转换前**按条数截断，不能在模型消息上 `slice`（会把 `tool` 与它的 `tool-call` 拆开）。
- 悬空 tool-call 要补占位结果、孤儿 tool-result 要丢弃。
- 后台任务的 `permissionMode` 必须是 `full`：`confirm` 档没有审批通道，会被按「拒绝」处理，任务「什么都没干也没报错」。
- **改任何字段的默认值都要 `DATA_VERSION` +1 并在 `load()` 补迁移**：老数据文件里写着的是旧默认值，`normalize*` 只补缺失字段。
- **TPS 的分母只累计「有输出增量」的时间片**（`agent.ts` 的 `TurnGenClock`：相邻增量间隔 > 1s 算空窗，整段丢弃）：**不许改回「首字 → 结束」的墙钟**，多步工具轮里光工具耗时几十秒，速度会被压到个位数，跨轮次完全不可比。分子是上游上报的整轮 `outputTokens`（含思考与工具入参，拿不到更细的拆分）。
- **时间与步数感知归插件，步数硬闸归宿主**：主 Agent 在 `step:context` 提供整轮步数与墙钟测量，`plugins/agent-enhancements/src/modules/time-awareness` 每步报告上一步 / 各工具 / 整轮耗时，**仅临近上限**才附加预算提醒（15%，夹进 3–8 步）。`applyStepContext` 按 `STEP_CONTEXT_MARKER` 原地替换尾部状态，合成 user 消息不能作压缩轮边界；动态数字绝不能进系统提示词（破坏前缀缓存）。独立子智能体仍只用常量 `stepBudgetHint`。关闭插件不取消 `stepCountIs` 或最后一步 `toolChoice: 'none'`：别让用户只拿到「工具跑完没下文」的空回复。撞上限仍是 `finishReason: 'done'` + `stopReason: 'max-steps'`（**不进模型上下文**）。并行同名工具按调用 ID 独立计时，不把耗时相加当步骤耗时，也不改 TPS 口径。
- **上下文压缩的切点落在安全边界，落盘锚点有两个**：切点只落在轮边界（用户消息）或步骤边界（assistant 消息之前），所以长任务自己占满窗口时也能压进当前这一轮；一轮里可以压多次（上一次压回触发线以下之后又涨上去才允许下一次）。摘要 part 上 `retainedFrom` 是整轮压缩的锚点，`compactedThrough` 是轮内压缩的锚点（覆盖到哪条 tool-call），重建在 `model-messages.ts` 的 `toModelMessageGroups`。**只改切分、不给落盘加锚点 = 刷新后压掉的过程被原样重建回来**。压缩进行中消息底部**不显示**「正在思考…」（`waiting-indicator.ts`），摘要请求一发出就先推一帧空的 `compaction-delta`（带 `before`）把摘要块立起来。
- **项目规则（`AGENTS.md`）的注入与读取全归内置插件**（`plugins/agent-enhancements` 的 `src/modules/context-injection`，显示名「Agent 增强 → 上下文注入」；读取实现在该模块的 `project-doc.ts`）：宿主只提供 `ctx.workspace`（含 `remote` 标记）与 `ctx.locale`，插件用 `prompt.section` 的**函数段**在渲染时现读（`apply` 是同步的，别在里面读盘）。子目录规则由插件挂 **`tool:result`**（异步 waterfall，带 `input`）追加，**不要再往文件工具上长出 `nestedDocs` 之类的旁路**。容器项目没有插件加载器，由宿主只渲染统一插件 `containerPrompt` 白名单中的上下文段，再拼进 `systemPrompt`（`container-projects/prompt.ts`）；容器内另装配工具意图、时间感知与待办模块，避免重复注入。远端工作区的统一插件只启用时间感知，边界须按调用期工作区判断，不能捕获全局 runtime 挂载时的状态。

### 权限与审批

- **普通工作区工具**用 `guardWrite`、**项目 / 模型 / MCP / ACP 配置工具**用 `guardMutation`：**两者的三档语义必须一致**（`readonly` 拒绝 / `confirm` 弹卡 / `full` 放行），档位每次都现取，输入框那颗 pill 对助手的所有工具生效。没有确认通道时**按拒绝**处理，绝不静默放行。
- **`project-tools` 只挂给项目管理助手**，普通会话不挂：这组工具作用域在工作区之外，挂进去等于让 agent 从侧门绕开 `resolveInside`。
- **权限档能在一轮中途改，必须现取**（`getPermissionMode?: () => AiPermissionMode`），别当静态值闭包捕获。系统提示词是快照——闸是权威，提示词只是引导。
- **「始终允许」的键是命令原文，不是工具名**（按工具名记 = 点一次放行该工具的一切调用）；落盘 `approvedCommands`，每次审批前现读盘。「始终拒绝」只记内存。
- 一批审批走 **`ConfirmQueue`**（一屏一项 + 批量答复），不能一条一张卡地摞——会把输入框顶出屏幕。
- 同一终端上的客户端工具调用必须串行（`SERIALIZED_TOOLS` + `serializeOn`）：模型一批 tool-call 是并行下发的。
- **Windows 沙箱下命令只能用 PowerShell**：MSYS2 / Git Bash 在限制性令牌里**必然**启动失败（cygheap 改自己令牌的 `DefaultDacl` 被拒 → `couldn't create signal pipe, Win32 error 5`），cmd / pwsh 同沙箱正常。所以 `resolveShellSpawn(command, { sandboxed })` 在 win32 + 沙箱时换 PowerShell，`shellNote` 必须同步换成 PowerShell 语法（否则模型照旧写 `ls | grep` 一条条失败）；`sandboxed` 由 `opts.sandbox !== undefined` 得来，前台与后台两处都要传。

### 前端

- 组件库统一 **shadcn/ui + `cn()`**、lucide 图标、`sonner` 通知。**禁止原生 `window.confirm` / `alert`**。新原语写进 `packages/ui/src`（手工抄 shadcn 源，不走 `shadcn add`）。
- **页面 / 弹窗里的状态与错误提示一律用 `sonner` toast，不要内联成一行文案**（如「部分插件库读取失败，更新列表可能不完整」）：内联提示容易被当成正文忽略，弹窗关掉也看不到。字段级校验错误与空状态说明除外。
- **输入框 / Select 没有明确设计要求时一律用 `muted` 变体**：复用公共 `Input` / `SelectTrigger` 并显式传 `variant="muted"`，不要裸写 input 或自行拼背景、描边来仿造；有明确特殊样式要求才例外。
- **手机端 UI 是 `apps/mobile/src/ui` 下的独立副本**，与 `packages/ui` 不自动同步，改公共原语时按需同步手机副本，别以为改了一边另一边会自动生效；手机端 shadcn 配置见 `apps/mobile/components.json`（`npm run ui:add:mobile`）。Chrome 扩展**整棵复用手机版源码**（`apps/extension` 的 `@` 别名指向 `apps/mobile/src`，不再有独立 UI 快照），只保留 `host.ts` / `bootstrap.ts` / `server-url.ts` / `runtime/remote-connection.ts` 这些扩展胶水与 alias 精确覆盖。
- **设置页有共享与手机/扩展两份源码**：共享在 `packages/agent-kit/src/features/settings`，手机/扩展在 `apps/mobile/src/features/settings`（扩展别名复用手机源码，不单独维护）。**改任意一端的设置页 / 设置项 / 文案 / 交互时，必须同时检查并修改另一端**，并按对方的 UI 适配布局（手机/扩展保留移动端形态，但功能、文案与行为逻辑保持一致；平台独有的设置项用 `capabilities` / `platform` 条件隐藏）。无平台差异的组件优先精确别名共用共享实现，避免新增副本。
- **灰色只有一档**：次要文字一律 `text-muted-foreground`，不要再叠 `/70` 这类半透明（对比度会掉到 3:1 以下、整屏发虚）。行内主标题用 `text-foreground`。
- **`app` 对象每次渲染都是新的，绝不写进 `useEffect` 依赖数组**：流式期间每来一个 token 就重渲染，effect 每帧重跑（曾把接口刷屏）。`useCallback` / `useMemo` 依赖里放 `app` 是对的，别一起改。
- 可拖拽宽度有现成三份实现，**别起第四份**：宽度与开合同作用域用 `panel-width.ts`，全局一份用 `files-pane-width.ts` / `terminal-assistant-width.ts`；一律复用 `ResizeHandle.tsx`。
- 表单弹窗一律 `sm:max-w-md`，别为摊两列而加宽；手机（<640px）表单行上下排。
- 开外链只有一条路：`openExternal`（`@fizz/agent-client`），**别裸调 `window.open`**；协议白名单只在 `apps/desktop/src/host/external-link.ts` 一份。
- **`IconTip` 不能直接套自带 `data-state` 的 Radix 原语**（`Switch` / `Checkbox` / `Toggle`）：`TooltipTrigger asChild` 会注 `data-state="closed"`，而这些原语把外部 props 排在自带 `data-state` 之后 → `checked` 被盖掉、`data-checked:` 规则全失效，控件整个透明只剩 tooltip（2026-11-01 定时任务那颗启停开关就是这么「消失」的）。包一层 `<span className="inline-flex">` 再套。
- 往终端写多行输入，行分隔符必须是裸回车 `\r`（用 `toTerminalInput()`）：PowerShell 的 LF 会把行插到上方，顺序整个反过来。
- **标签 key 是身份，不是地址**：每颗主区域标签的 key 终生不变；对话标签是不透明的 `chat:<n>`，指向哪条会话记在 `panel-store` 的指向表（草稿 = `null`）。**别写 `openTab(会话 id)`**，对话标签只走 `openChatTab` / `openDraftTab` / `alignConversationTab`；「会话 id ↔ 标签 key」只用 `conversationOfTab` / `tabOfConversation` 互查。草稿发出第一条消息只改指向、不改 key，所以落位缓存 / 刷新代号 / 守卫 / 面板现场 / 终端登记表**一张都不需要迁移**——需要「交接」就说明哪里又把地址编进了身份。新对话从打开起就有永久 UUID (`app.sessionId`)，首次发送只持久化，不迁移面板宽度、输入正文或浏览器现场。标签现场按 tabKey，持久偏好按 sessionId；`activeConversationId` 用于已绑定的服务端操作。`sessionIdsByTab` 只保存本地标签到 UUID 的映射；按 UUID 读 `sessionById`，未绑定时取 `localSessions`，绑定后从正式清单派生，不另存全局待定配置。常规配置走 `scopedSettingsOf` / `updateSettings`，不得自行实现草稿交接。ACP 控件用 `app.acpFor()` 操作当前回合，模型选择器用 `app.acpFor(agentId)` 编辑下一轮；不要在组件里判断落库状态或直调草稿写入方法。
- **面板现场 / 终端开合有两份手抄实现**：`packages/agent-kit/src/shell/app-provider.tsx`（web / desktop）与 `apps/mobile/src/app/app-provider.tsx`（手机壳），不是共享 hook。`panelSessions`（按标签 key 存）/ `openTerminalTabOf` / 回收补算这类逻辑**两边一起改**，可复用的判断抽到 `shared/lib/panel-session.ts`（如 `resolveTerminalCwd`）与 `panel-store.ts`（`alignConversationTab` / `staleConversationTabs`，两份 `PanelView` 的同步 effect 都只调它们）。只改一份的后果就是「刷新后点终端打不开」修了三天还在（手机端一直跑旧逻辑）。
- 主题必须在首帧前定好（preload + `index.html` 内联脚本），**回落规则在 6 处，改一处必须六处同步**。
- 文案**中文为源**，英文缺失自动回落，新增文案两边都补。

### 测试

- **只用 vitest**（根 `devDependencies` 里的 `vitest`），不要引入 jest / mocha。命令：`npx vitest run`（**没有** npm script）；单文件 `npx vitest run packages/agent/src/estimate-tokens.test.ts`；watch 直接 `npx vitest`。若某次 `npx` 试图拉别的版本（会改 `package.json` / lock），改用 `./node_modules/.bin/vitest run`。
- **位置与命名**：与被测模块**同目录**的 `xxx.test.ts`（`src/foo.ts` → `src/foo.test.ts`）。不建 `__tests__/`，也不在根上另起 `tests/`。
- **显式导入**：`import { describe, expect, it, vi } from 'vitest'` —— 仓库**没开 globals**，不导入直接写 `describe(...)` 会 `ReferenceError`。断言用 `it`，不用 `test`。
- **只有 node 环境**：没有 jsdom / @testing-library。要测的 UI 逻辑**先抽成纯函数再测**（`useColorTheme.test.ts` 测的是 `clampThemeNumber` / `buildStyle`，不渲染 hook）。真要 DOM 环境得先加依赖与 setup 并说清代价，**别偷偷塞 `@vitest-environment jsdom`**。
- **测试文件进 typecheck**：各包 tsconfig 的 `include` 是 `src/**/*`，测试里的类型错误会让 `npm run typecheck` 直接红。
- **mock 口径**：`vi.mock('./x', () => ({...}))`；只替一部分时 `vi.mock('ai', async (importOriginal) => ({ ...(await importOriginal<typeof import('ai')>()), streamText: vi.fn() }))`；有状态的假实现（假 SSE 流 / 假 fetch）在 `beforeEach` 里重建，别跨用例复用。
- **边界**：不起服务器、不连真实网关、不 spawn 真实进程、不写用户目录 —— 一律 mock。
- **按风险保留最小有效覆盖**：优先测试输入输出、状态转换与异常路径；不要为类名、文案、变量名、JSX 排列或某段源码是否存在单独写字符串断言。权限、数据安全、进程隔离等无法用行为测试表达的关键接线检查可保留，并注明原因；不要把多个用例塞进循环来虚降计数。
- **按影响范围验证**：日常先跑相关测试文件，或 `npx vitest related <源码路径> --run`；修改公共契约 / 共享运行时 / 测试配置、批量清理测试或发版前再跑全量。不能靠 `skip`、扩大 `exclude` 或降低断言强度来消除失败。
- **修 bug 先写用例**：先落一条能复现的（红），再修到绿，最后按影响范围验证。文件头注释写清「这条测试在防什么回归」，与本仓其它文档同一风格。

### 打包与发版

- **Windows 沙箱是我们自己的代码，一个 `@deepseek-ai/*` 包都不引**：`packages/win-sandbox` 移植自 deepseek-harness（MIT），唯一第三方依赖是 `koffi`（FFI，要 dlopen 同目录的原生 `.node`，所以只能 external + `asarUnpack`，内联会破坏它的路径探测）。
- **runner 是独立构建产物，不是被主 bundle 内联的模块**：`packages/win-sandbox/build.mjs` 把它打成单文件 `win-sandbox/runner.mjs`，`build:server` / `build:desktop` 末尾各自产出（server → `dist/win-sandbox/`，desktop → `out/win-sandbox/`）。它必须以 `ELECTRON_RUN_AS_NODE=1` 的**纯 node** 进程跑，因此不读 asar；`resolveWindowsRunner()` 按固定候选定位，asar 内路径**先换** `app.asar.unpacked` 镜像（asar 内 `existsSync` 也为真是坑）。忘了构建的表现是「未找到 windows-acl runner」，不是缺模块报错。
- **版本号只有 `apps/desktop/package.json` 那一份算数**（`app.getVersion()`、`latest.yml`、产物名同源于它）；根 `package.json` 的 version 不参与打包。升版本用 `npm run version:set -- v0.1.3` 一次改齐，**别手改一处漏一处**（`apps/server/src/app.ts` 的 `VERSION` 是第三处硬编码）。
- **tag 名不参与版本比较**：改 tag 不改 version = 用户永远收不到更新。
- 打包脚本一律带 `--publish never`（发布只由 Action 做）；产物落在 **`apps/desktop/release/`**（`directories.output` 相对 project 目录）；Release 的 `files` 里**必须含 `latest*.yml`**，漏了表现为「永远收不到更新」。
- **静默只检查，下载与安装都必须用户点**（`autoDownload = false`）。装之前必须先置 `quitting`，否则「关闭收起到托盘」会把安装拦住。
- 各端渲染 vite 一律 `emptyOutDir: true`，整目录清干净：带哈希的旧产物（含 `public/` 拷来的 monaco-editor 旧版本）一旦滞留，会被桌面端整棵收进安装包，逐版本累积成死重。
- vite 的包子路径 alias **不能写 `@fizz/x/*` 通配**（带斜杠的 find 永不命中），用 `moduleAliases()` 扫目录逐条展开；`outDir` 一律 `resolve(import.meta.dirname, ...)`。

## 常用命令

```bash
npm run dev:stack      # 构建 server + web 并启动（7801）
npm run dev:web        # 另开终端：vite（5173，/api 已代理到 7801，不需要 CORS）
npm run build:server   # 只构建服务端
npm run build:web      # 只构建网页（改完前端要重跑，server 同源托管 dist）
npm run build:mobile:hosted  # 构建手机版（别用 build:mobile，那个会连 cap sync）
npm run typecheck      # 全量类型检查（提交前必跑）
npm run check:boundaries  # 包边界 + 会话作用域检查，必须 0 违规
npm run check:scope    # 只跑会话作用域检查（store 里不许「读焦点当默认目标」）
npx vitest run         # 单测全量（无独立 npm script；单文件在后面接路径）
```

## 环境速查

- Windows ConPTY 下 `pty.spawn()` 返回的 `pid` **恒为 0**，判存活以 `onExit` 为准。
- npm 12 会拦 postinstall：新装原生依赖后 `npm install-scripts approve <包> && npm rebuild`。
- Git Bash 下 `taskkill //F //IM x.exe`（双斜杠）或加 `MSYS_NO_PATHCONV=1`；PowerShell 里用**单**斜杠。
- **构建编排是自建三配置 vite，不要引入 electron-vite**（用户明确不信任）。preload 输出 `.cjs`（沙箱只支持 CJS）。
- npm workspace 包参与主进程打包时，`rollupOptions.external` 要显式放行 `!id.startsWith('@fizz')`（external 判定先于 alias 解析）。
