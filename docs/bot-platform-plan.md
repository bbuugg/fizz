# Bot 多智能体工作台方案

## 1. 目标

新增一套独立的 Bot 工作台：一个 Bot 是一个有身份、有配置、有独立上下文的 Agent。用户可以与单个 Bot 私聊，也可以把多个 Bot 加入群组；群消息可以由 Bot 自行判断是否响应，也可以通过 `@Bot` 明确点名。Bot 之间可以在群内交流，也可以创建有明确目标和结果的委派任务。

本方案把“独立”定义为：Bot 有自己的数据模型、持久化、API、认证会话、运行时、权限流程和前端应用，不借用 Fizz 现有会话、聊天路由、Agent 执行循环、ACP 会话管理、认证状态或 `agent-kit` UI。底层遵守仓库既有的单 Node 进程部署形态；Bot 后端以独立模块挂载到宿主进程，宿主只负责进程、网络入口和静态文件托管，不承担 Bot 业务逻辑。Bot API 路径不依赖 Fizz 的业务认证中间件，而由 Bot 模块自己的认证层保护。若以后要求连宿主进程和网络入口也完全隔离，可将此模块独立部署，但不是首期范围。

## 2. 核心原则与范围

1. **Bot 是一等实体**：Bot 配置、Bot 会话、群组、消息、运行记录和委派任务均有独立 ID 和生命周期，不把现有 Conversation 改名或包装成 Bot。
2. **统一编排，不假设执行器相同**：内置 Agent 和 ACP Agent 遵循统一的调用、流式事件、取消、完成状态接口；模型循环、工具执行和协议能力仍由各自的执行器实现。
3. **每个 Bot 配置独立**：人格、系统提示词、模型、工具白名单、MCP、技能、工作区范围和权限策略均按 Bot 隔离。
4. **群消息先判定，后执行**：Bot 的“要不要回答”阶段不加载有副作用的工具；只有被选中后才进入正式运行。
5. **消息和任务有来源**：清楚区分用户发言、Bot 群发言、点名消息、内部委派、Bot 判断和工具事件。
6. **防循环与权限收敛默认开启**：Bot 之间不会因普通消息自动无限互答；委派不继承或提升发起方权限。
7. **能力不足时明确提示**：ACP 标准不保证所有外部 Agent 都支持覆盖系统提示词、模型、技能或 MCP。UI 必须显示实际生效能力，不能静默假装配置已应用。

### 首期不做

- Telegram、Slack、Discord 等外部聊天平台接入。
- Bot 自主创建或修改其他 Bot 的配置。
- 无人值守的跨 Bot 任意工具授权。
- Bot 共享一个全局记忆或读取其他私聊的历史。
- 把 ACP 执行器强行包装成和内置 Agent 完全相同的模型、工具或提示词能力。

## 3. 总体结构

```text
独立 Bot Web 应用
  ├─ Bot 清单 / 配置
  ├─ 私聊 / 群聊 / @ 提及
  ├─ 运行状态 / 审批 / 委派任务
  └─ 独立 Bot API 客户端
          │ HTTP + SSE
          ▼
Bot API 与实时事件服务（独立业务模块）
  ├─ Bot Domain：配置、群组、消息、权限、委派
  ├─ Dispatcher：点名路由、群成员扇出、响应判定
  ├─ Run Coordinator：队列、取消、限流、重试、幂等
  ├─ Bot Runtime：统一运行协议与事件格式
  │    ├─ Built-in Runner：独立模型循环、工具调用和流式输出
  │    └─ ACP Runner：独立 ACP 连接与会话映射
  ├─ Bot Tool Host：每 Bot 工具白名单、审批、MCP 与技能挂载
  └─ Bot Store：独立 schema、迁移、事件持久化
          │
          ├─ 内置模型供应商
          └─ 外部 ACP Agent 进程
```

建议新建独立边界：`packages/bot-contracts`、`packages/bot-core`、`packages/bot-runtime`、`apps/bot-web`。Bot API 路由由 Bot 模块自己提供；不导入 `@fizz/agent`、`@fizz/acp`、`@fizz/agent-kit`、`@fizz/agent-client` 或现有聊天/会话 API。ACP Runner 可依赖公开 ACP SDK/协议，但自身管理 Bot 专属进程与会话，不复用 Fizz 当前 ACP 服务。

`apps/bot-web` 有自己的入口、状态管理、页面、样式和 API 类型，不挂进现有多标签面板，不使用 `agent-kit` / 现有会话 UI。部署时由宿主托管独立构建产物，并从单独入口打开 Bot 工作台。

## 4. 领域模型

| 实体 | 主要字段 | 用途 |
| --- | --- | --- |
| `BotProfile` | `id`、`name`、`description`、`avatar`、`runtimeKind`、`enabled`、`persona`、`systemPrompt`、`modelRef`、`toolPolicy`、`mcpRefs`、`skillRefs`、`workspacePolicy`、`responsePolicy` | Bot 的身份与执行配置；密钥只保存 secret 引用，不返回明文 |
| `BotRoom` | `id`、`kind: direct \| group`、`title`、`createdAt` | 私聊或群聊容器 |
| `RoomMember` | `roomId`、`actorKind`、`actorId`、`role`、`joinedAt` | 用户与 Bot 的群成员关系；Bot 身份引用 `BotProfile.id` |
| `BotMessage` | `id`、`roomId`、`senderKind`、`senderId`、`text`、`mentions[]`、`replyTo`、`createdAt`、`metadata` | 不可变消息记录；系统运行事件不伪装成用户或 Bot 文本 |
| `BotRun` | `id`、`botId`、`roomId`、`triggerMessageId`、`status`、`decision`、`startedAt`、`finishedAt`、`usage`、`error`、`parentRunId` | 每个 Bot 对一条触发事件的判定和执行记录 |
| `BotTask` | `id`、`sourceRunId`、`targetBotId`、`roomId`、`prompt`、`contextRefs[]`、`status`、`resultMessageId`、`deadline` | Bot 间明确的任务委派及其结果 |
| `BotApproval` | `id`、`runId`、`toolCall`、`status`、`approvedBy`、`expiresAt` | 需要人工同意的工具或权限请求 |
| `BotSession` | `botId`、`roomId`、`runtimeSessionId`、`status`、`lastUsedAt` | Bot 与执行器会话的映射；ACP session 只在本 Bot 模块内管理 |
| `BotEvent` | `id`、`kind`、`roomId`、`runId`、`causationId`、`correlationId`、`payload`、`createdAt` | 可恢复的运行事件、幂等处理和诊断 |

数据使用 Bot 专属存储与迁移，不读写 Fizz 现有会话文件。推荐 SQLite WAL，覆盖事务写入、外键、索引和升级迁移；MCP/模型密钥以独立密钥命名空间加密，消息附件放入 Bot 自己的文件目录。存储接口与运行时解耦，方便以后替换为远程数据库。

## 5. 私聊、群聊与响应判定

### 私聊

- 创建私聊时固定绑定一个用户和一个 Bot；每条用户消息直接创建该 Bot 的运行记录，不经过群内“是否响应”筛选。
- 每个 `(botId, roomId)` 有独立上下文。ACP Bot 另维护此组合对应的 ACP session；不把一个 ACP session 跨 Bot 或跨群复用。
- Bot 私聊历史不会自动暴露到群组。用户要转交上下文时，必须显式引用消息或创建任务上下文包。

### 群消息分发

群组默认启用 `auto` 响应策略：

1. 将用户消息、群成员快照和被点名的 Bot ID 原子写入 Bot Store。
2. 解析结构化 `@` 提及。UI 将展示名映射到固定 Bot ID，不在后端靠模糊文本匹配同名 Bot。
3. 对显式点名的 Bot 直接排入正式运行，确保 `@Bot` 一定得到处理；若 Bot 禁用或离线，则给出明确状态。
4. 其余启用 `auto` 的 Bot 并行进入轻量判定阶段。每个 Bot 只收到群内可见的有限上下文、自己的描述/人格摘要及待处理消息；不加载工作区工具、MCP 或有副作用的工具。
5. 判定器只返回结构化 `respond | ignore`、短理由和置信度，并有独立超时、token 上限和每群并发限制。`ignore` 同样落盘，前端可在运行详情中查看，不向群里发“我不回答”。
6. 判定为 `respond` 的 Bot 创建正式 `BotRun`；多个 Bot 可并行执行，消息按实际完成顺序追加，并显示作者和运行状态。

响应策略可选 `auto`、`mention-only`、`always`。群内每个 Bot 独立设置，`auto` 为默认；用户也可在群级禁用自动判定。正式运行期间允许用户取消单个 Bot 的运行或取消整条触发消息产生的运行批次。

如果不希望使用判定模型，可用 `mention-only`；`always` 会令每条群消息启动该 Bot，必须在 UI 提示并受并发/费用限制。

### Bot 接收 Bot 消息

- 普通 `post_to_room` 只发布群消息；默认只有用户消息会触发 `auto` 判定，Bot 发出的普通消息不会触发其他 Bot。
- Bot 明确执行 `delegate_task(targetBotId, task, contextRefs)` 时，Dispatcher 创建有目标 Bot 的任务事件，跳过群消息判定，直接启动目标 Bot 的委派运行。
- `listenToBots` 若开放，必须针对单个 Bot 显式启用，并受群成员、来源 Bot 白名单和最大跳数限制。
- 群消息和任务结果都携带 `causationId`、`correlationId`、`parentRunId`，避免把运行输出当成新的人工输入。

## 6. Bot 间协作接口

给 Bot 的协作能力提供两个不同工具，避免用模糊的“发消息”承担多种语义：

### `post_to_room`

- 在当前群组发布可见消息；收件人是所有人。
- 不会默认启动其他 Bot。
- 可以附带引用消息 ID，但不能伪造其他发送者或覆盖历史记录。

### `delegate_task`

- 必须指定目标 Bot、任务目标和最小上下文引用；可选截止时间及是否将最终摘要公开到群里。
- 返回任务 ID 和异步状态。发起 Bot 可等待结果，也可继续工作；结果通过任务记录回传，不要求把所有中间过程刷进群。
- 默认只传任务文本与明确引用的群内消息，不传发起 Bot 的私聊历史、系统提示词、工具结果中的密钥或审批令牌。
- 委派运行受目标 Bot 自己的模型、工具、工作区和权限限制；不可因为发起 Bot 权限更高而提升目标权限。

默认限制建议：每个主运行最多创建 5 个子智能体、委派链最多 3 层、同一祖先链不得重复委派相同 Bot + 相同任务指纹；每任务有总时限、最大输出量和取消传播。达到上限返回明确错误，不静默丢弃任务。

## 7. 统一运行时与执行器

定义独立的 `BotRunner` 适配协议：

```ts
interface BotRunner {
  inspectCapabilities(config: BotProfile): Promise<BotCapabilities>
  run(input: BotInvocation): BotRunHandle
}

interface BotRunHandle {
  events: AsyncIterable<BotRunEvent>
  cancel(reason?: string): Promise<void>
}
```

统一事件至少包括 `run-started`、`text-delta`、`reasoning`（默认不向其他 Bot 暴露）、`tool-start`、`tool-update`、`approval-required`、`usage`、`run-finished`、`run-failed` 和 `run-canceled`。事件均落盘后再向客户端 SSE 推送；断线重连使用独立事件游标。

### Built-in Runner

- 实现 Bot 专属的模型请求循环、工具执行、流式输出、取消、上下文裁剪与错误重试。
- 配置组合顺序建议：平台安全约束 → Bot 系统提示词 → 人格/行为偏好 → 技能说明 → 当前群/任务指令。安全约束不可由 Bot 配置覆盖。
- 工具按每 Bot 的 allowlist 创建；MCP 工具必须先连接并筛选到允许集合，工具名采用稳定命名空间以避免撞名。
- Bot 自带模型凭据引用、采样参数、上下文预算、最大步骤数和费用限制，不隐式继承现有会话模型设置。

### ACP Runner

- 为每个 ACP Bot 独立解析命令、启动/回收进程、创建 ACP session、处理流式事件、审批请求、超时及取消。
- Bot 的 ACP session key 至少包含 `(botId, roomId)`；Room 的并发 prompt 按 session 串行化，防止状态互踩。
- 按 ACP agent 实际声明的能力过滤模型、MCP、内容块、模式和权限配置。
- 系统提示词、技能、模型等只有在外部 Agent 提供可验证的配置能力时才显示为“已生效”；否则标注“不支持/仅作为本轮上下文提示”，并阻止用户误以为覆盖成功。
- 外部进程及其工具视为不可信边界，不能访问 Bot Store、其他 Bot 密钥或其他 Room 的会话数据。

“同样运行方式”落实为统一的生命周期、事件、审批、取消、路由和数据展示，而不是声称不同 Agent 的工具系统或提示词控制能力完全等价。

## 8. 权限、安全与可靠性

### 权限模型

- 新 Bot 默认 `confirm`；可单独设置 `readonly` / `confirm` / `full`，并显示对该 Bot 及其群组的影响。
- Bot 工具权限、可访问的工作区目录、MCP 工具白名单和可委派 Bot 列表均显式配置，默认最小权限。
- Bot 工具审批只能由人类用户批准。Bot 的消息、模型输出、委派结果和 ACP 请求都不能自动批准权限。
- 群审批 UI 显示 Bot、Room、运行 ID、工具名、参数摘要和影响范围；支持拒绝、超时拒绝和用户取消。
- 委派任务采用目标 Bot 权限，不继承源 Bot 的审批状态；任务携带的上下文也按目标 Bot ACL 过滤。

### 安全边界

- Bot API 的 DTO 不含明文密钥；Bot 凭据使用专用 Secret Store 和单独加密密钥。
- Bot 模块自行管理登录凭据、会话签发、过期与注销，不读取 Fizz 的登录态或用户数据；若部署时额外挂反向代理认证，只作为外层防护，不替代 Bot API 自身鉴权。
- 群内消息、被引用内容、技能文件及 MCP 返回都视为不可信输入，不能覆盖平台权限约束或注入审批结果。
- MCP 与 ACP 命令配置需有明确来源和能力检测；危险命令、网络目标、文件路径依照 Bot 自己的策略校验。
- SSE 订阅在建立时校验用户/Room 成员权限，事件推送不能只凭不可猜的 room ID。
- 消息附件首期可只支持文本；启用附件后采用 JSON + base64，单文件/单轮大小受限，按 Bot Room 授权访问。

### 可靠性

- `message.created`、Bot 判定、Bot run 入队写入使用持久事件/事务，避免“消息已显示但刷新后无人处理”。
- 所有入队任务具有幂等键；重连、浏览器重试或服务重启不能重复执行同一轮。
- 进程启动时恢复未完成任务：可安全重试的判定任务继续执行；正式运行标记为可恢复或中断，并由执行器能力决定是否恢复，不盲目重复有副作用工具。
- 单 Bot、单 Room、单群分别设置并发上限、速率限制、上下文长度和输出预算。
- 运行日志不记录密钥、Authorization、MCP 凭据或完整敏感工具参数；错误状态可诊断且对用户可见。

## 9. 独立 API 与前端

API 使用独立前缀 `/api/bot-workspace/v1`，请求/响应类型只由 `bot-contracts` 提供，不借用现有 chat DTO。

建议端点：

| 领域 | 示例 |
| --- | --- |
| Bot | `GET/POST /bots`、`GET/PATCH/DELETE /bots/:id`、`POST /bots/:id/probe` |
| Room | `GET/POST /rooms`、`GET /rooms/:id`、`POST /rooms/:id/members` |
| Message | `GET /rooms/:id/messages`、`POST /rooms/:id/messages`、`GET /rooms/:id/events`（SSE） |
| Run | `GET /runs/:id`、`POST /runs/:id/cancel`、`POST /runs/:id/approval` |
| Task | `GET /tasks`、`GET /tasks/:id`、`POST /tasks/:id/cancel` |
| 配置 | `GET/POST /bots/:id/mcp`、`GET/POST /bots/:id/skills`、`GET /bots/:id/capabilities` |

独立前端页面建议：

1. **Bot 列表**：运行类型、在线/离线、能力摘要、最近运行、创建与编辑。
2. **Bot 配置向导**：内置/ACP 类型、人格和提示词、模型、工具、MCP、技能、权限与响应策略；能力不支持时就地解释。
3. **聊天**：私聊与群组列表、消息时间线、运行状态、Bot 回复流、审批卡、取消操作。
4. **群组管理**：成员、Bot 响应策略、`@` 自动完成、Bot 互相可见规则、群级预算。
5. **任务面板**：委派来源、目标 Bot、状态、结果摘要、父子运行关系和取消。
6. **运行详情**：判定结果、输入上下文来源、工具调用和审批记录；默认隐藏内部思考文本。

## 10. 分阶段交付

### Phase 0：契约与隔离骨架

- 建立 Bot 专属 contracts、存储 schema/迁移、API 前缀和独立 Web 入口。
- Bot CRUD、密钥存储、能力 manifest、基本日志和权限边界测试。
- 验收：Bot 相关代码不依赖现有会话/Agent/ACP UI 与业务 API；独立存储可创建、升级和恢复。

### Phase 1：单 Bot 私聊

- 内置 Agent Runner、Bot 专属模型配置、工具 allowlist、流式聊天、取消、审批和历史回放。
- ACP Runner 接入与独立 session 生命周期。
- 验收：两种 Bot 可独立私聊；一个 Bot 无法读取另一个 Bot 的消息或工具配置；ACP 能力不支持时 UI 准确提示。

### Phase 2：群组与 `@`

- 群成员管理、多人群时间线、结构化提及、`auto / mention-only / always` 策略、隔离的响应判定、并行运行状态。
- 验收：点名只触发目标 Bot；auto Bot 可选择忽略；忽略结果不发群消息；一个 Bot 失败不影响其他 Bot。

### Phase 3：Bot 协作与任务委派

- 增加 `post_to_room`、`delegate_task`、任务状态/结果、父子运行关系、跳数和配额限制。
- 验收：委派结果可回传给发起 Bot；普通群发言默认不触发 Bot 链；取消和权限不会越权传播。

### Phase 4：完善运营能力

- 附件、多轮任务恢复、成本统计、Bot 运行观察、批量配置导入导出和更多 ACP 能力适配。
- 依实际反馈决定是否支持外部聊天平台或独立部署 Bot 服务。

## 11. 首期验收清单

- 创建内置 Bot 与 ACP Bot；每个 Bot 可独立配置人格、系统提示词、工具、MCP、技能和权限。
- 创建私聊及至少 3 Bot 的群组；私聊历史、运行状态和 ACP session 相互隔离。
- 普通群消息会触发每个 auto Bot 的独立判断；`@Bot` 只强制目标 Bot 处理。
- Bot 可在群内发消息，并可创建指定给另一个 Bot 的委派任务；普通 Bot 消息不构成自动递归触发。
- Bot 之间没有隐式共享私聊、密钥、审批或工作区权限。
- 事件支持断线续传；服务重启后 Room、消息、任务和审批状态可恢复或明确标记中断。
- 所有运行和判定都有速率、并发、超时、取消和可见失败状态。
- Bot Web 应用与 Bot API 使用独立类型、数据模型和业务代码，不复用现有会话前后端实现。

## 12. 关键取舍

1. **判定模型属于 Dispatcher，而不是每个执行器**：这样内置和 ACP Bot 都能使用同一群路由规则。它是一轮无工具、低预算的独立判断，不代表外部 ACP Agent 在正式运行前真的执行了自己的内部推理。
2. **提及优先于判定**：明确 `@` 是用户指令，不应被模型判成忽略；停用或不可达仍明确返回失败状态。
3. **委派和群发言分离**：群消息是对所有人的交流，任务委派是有目标、上下文边界、状态和返回值的工作流。
4. **首期不共享现有工作台资源**：先把 Bot 的消息、工具、MCP、技能、密钥、权限和工作区配置全部独立，避免耦合与隐式越权；后续如确有需要，再通过显式授权的 adapter 接入 Fizz 资源。
5. **SQLite 与单进程匹配首期**：提供事务性队列和可靠历史，不新增外部数据库服务；当并发或多实例需求出现时，可从 Store 接口迁移到独立数据库/队列。
