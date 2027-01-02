/**
 * Agent HTTP API 契约：端点常量、共享参数校验 / 拼装助手与通用应答体。
 *
 * 各领域的具体请求 / 应答 DTO 已迁到对应包（类型真源）：
 * - ACP → `@fizz/acp`、MCP → `@fizz/mcp`、技能 → `@fizz/skills`、git → `@fizz/git`
 * - 插件 → `@fizz/plugin`、浏览器运行时 → `@fizz/tools`
 * - 工作区 / 会话 / 模型 / 用量 / SSH / SFTP / 终端 / 文件管理器 / 应用日志 → `@fizz/workspace`
 * - 对话请求 / 流式帧 / 助手 / 后台任务 / 子智能体 → `@fizz/agent`
 *
 * 这里只保留跨端共享的路径常量与运行时助手（不依赖任何领域包，保持浏览器安全）。
 */
import type { AgentMessagePart, UploadFileRef } from './types'

/** 所有接口都挂在这个前缀下（反代好配） */
export const API_PREFIX = "/api";

export const API_ROUTES = {
  health: "/api/health",
  /**
   * 修改登录密码（单用户）：POST /api/auth/password，body `ChangePasswordInput`。
   * 需要已登录（桌面端进程内直连天然满足）；只校验新密码非空，不校验旧密码。
   */
  authPassword: "/api/auth/password",
  authTotp: "/api/auth/totp",
  authSessions: "/api/auth/sessions",
  authLoginTotp: "/api/auth/login/totp",
  models: "/api/models",
  /**
   * 向模型上游要一份「可选模型清单」（设置页 →「从上游拉取」）：
   * POST /api/models/probe（body: `UpstreamModelsInput`）
   *
   * 为什么走服务端而不是浏览器直连：apiKey 不出服务端；而且部署在服务器上时，
   * 只有服务端能连到内网网关（Ollama / vLLM / one-api 这类）。
   * 各家的 /models 长什么样见 `@fizz/agent` 的 `probeUpstreamModels`。
   */
  modelsProbe: "/api/models/probe",
  workspaces: "/api/workspaces",
  /**
   * 从 Git 导入项目：POST /api/workspaces/clone（body: `WorkspaceCloneInput`）
   *
   * 服务端 `git clone` 远端仓库到 `parentDir/<目录名>` 并登记成工作区，返回新工作区。
   * 目标目录已存在时拒绝；克隆失败（网络 / 认证 / 仓库不存在）把 git 的原话带回。
   *
   * 这趟克隆同时登记成一条后台任务（id = `cloneId`），所以除了本请求，还能从
   * `backgroundTasks` 那一组接口里看进度 / 取消 / 转到后台。
   */
  workspaceClone: "/api/workspaces/clone",
  /**
   * 后台任务列表：`GET` 取列表、`DELETE` 清掉全部已结束的（body: `BackgroundTasksResult`）。
   *
   * 服务端进程内保存（`apps/server/src/server/background-tasks.ts`），刷新页面还在、
   * 重启服务即消失 —— 跑在进程里的活本来就活不过进程。
   */
  backgroundTasks: "/api/background-tasks",
  /**
   * 单条后台任务：
   * - `GET` → `BackgroundTaskDetail`（任务 + 保留的日志行；日志只在展开某一行时才拉）
   * - `DELETE` → 关掉一条已结束的任务（运行中的回 409）
   */
  backgroundTask: "/api/background-tasks/:id",
  /** 取消一条还在跑的后台任务（杀进程 + 清半成品），回包时清理已做完 */
  backgroundTaskCancel: "/api/background-tasks/:id/cancel",
  /**
   * 把一条还在跑的后台任务「转到后台」：只断开**等待方**（那条 HTTP 请求立刻回包），
   * 任务本身继续跑。与 cancel 的区别是「人不等了」vs「活别干了」。
   */
  backgroundTaskDetach: "/api/background-tasks/:id/detach",
  /**
   * 某个项目下的 worktree 集合：
   * - POST /api/workspaces/:id/worktree（body: `WorktreeInput`）＝ 新建一个
   * - GET  /api/workspaces/:id/worktree ＝ 扫描磁盘上既有的（`WorktreeScanEntry[]`）
   *
   * `:id` = 源项目（工作区）id；worktree 目录固定落在
   * `<源项目目录>/.worktree/<标识>`，分支从指定基线分支新建。
   */
  workspaceWorktree: "/api/workspaces/:id/worktree",
  /**
   * 把 `.worktree/` 下**已经存在**的目录登记成一个 worktree 项目：
   * POST /api/workspaces/:id/worktree/load（body: `WorktreeLoadInput`）
   */
  workspaceWorktreeLoad: "/api/workspaces/:id/worktree/load",
  /** 工作区目录配置（快捷功能）：GET/PUT /api/workspace-config/:workspaceId */
  workspaceConfig: "/api/workspace-config/:id",
  /**
   * 容器型项目（目录由系统分配、打开即起独立容器）。
   *
   * - `GET  /api/container-projects` —— 容器型项目快照（应答 `{ snapshot: ContainerProjectsSnapshot }`）；
   * - `POST /api/container-projects` —— 创建（body: `ContainerProjectCreateInput`，应答 201 + `AgentWorkspace`）。
   *
   * 快照里的 `available` 表示服务端是否具备该能力（docker 可用）——
   * `false` 时前端**整块不渲染**，桌面端因此天然拿到「服务端专属」。
   */
  containerProjects: "/api/container-projects",
  /** 改名 / 换镜像 / 公网访问开关：PATCH /api/container-projects/:id（body: `ContainerProjectUpdateInput`） */
  containerProjectUpdate: "/api/container-projects/:id",
  /** 确保容器在跑（幂等 + 合并并发）：POST /api/container-projects/:id/start */
  containerProjectStart: "/api/container-projects/:id/start",
  /** 停容器（不删，端口映射留着）：POST /api/container-projects/:id/stop */
  containerProjectStop: "/api/container-projects/:id/stop",
  /**
   * 强制重建容器（同镜像也重建）：停 → 删 → 起。
   * POST /api/container-projects/:id/rebuild
   *
   * 与「换镜像」的区别：换镜像走 PATCH，靠 `image` 变了触发重建；这个不依赖配置变化，
   * 用于「镜像重建后让项目真正用上新镜像」与「容器被弄脏了重置」。
   */
  containerProjectRebuild: "/api/container-projects/:id/rebuild",
  /**
   * 重新探测 docker 引擎并推一次容器项目快照：POST /api/container-projects/docker/retry
   *
   * 给「连不上 docker 引擎」那张卡片上的「重试」用：服务端会清掉探测缓存（含
   * `dockerVersion` 的成功缓存）后现问一次 daemon，用户把 Docker Desktop 起来之后
   * 立刻见效，不用等那 60s 的失败缓存过期。
   */
  containerProjectDockerRetry: "/api/container-projects/docker/retry",
  /**
   * 容器镜像状态（设置页「容器」）：
   * - `GET  /api/container-images` —— `ContainerImagesSnapshot`
   * - `POST /api/container-images/:env/build` —— 强制重建某个镜像（`:env` = 环境 id 或 `base`）
   *
   * 构建是长任务：POST **立即返回**当前快照（`building: true`），前端轮询 GET 拿进度与日志。
   */
  containerImages: "/api/container-images",
  containerImageBuild: "/api/container-images/:env/build",
  /**
   * 服务端目录选择器：GET ?path=绝对路径 列出子目录（默认从用户主目录起）；
   * POST `FsMkdirInput` 在指定目录下新建文件夹。
   */
  fsDirs: "/api/fs/dirs",
  /**
   * AI 助手(跨项目的轻量对话,**不进会话树、服务端不落盘**):
   *
   * - POST /api/assistant(body: `AssistantSendInput`)＝ 发一句话,返回 SSE
   *   (帧协议与 /api/chat 完全一致);
   * - **没有会话清单 / 新建 / 删除端点** —— 助手不需要「多会话」这个概念:
   *   每次打开面板就是一个新会话,历史由客户端随请求带上(`history`),
   *   服务端只把它当成一次无状态的对话执行(见 `assistant-turn.ts`)。
   * - 审批复用 POST /api/chat/confirm(run 与审批注册表都是共享单例)。
   */
  assistantSend: "/api/assistant",
  conversations: "/api/conversations",
  /**
   * 搜会话（标题 + 消息正文）：GET /api/conversations/search?q=关键词&limit=N
   *
   * ⚠️ 路径必须放在 `/api/conversations/:id/...` **之前**匹配 —— Next 的路由按具体度
   * 排序，`search` 会先于 `[id]` 命中；若写成 `/api/conversations/:id/search` 则多一个段。
   */
  /** GET ?q 保留旧协议；POST 确认任务登记，GET ?taskId 等待可取消搜索结果。 */
  conversationSearch: "/api/conversations/search",
  /**
   * 用量汇总：GET /api/usage?days=30&limit=20
   *
   * 放在 `/api/usage` 而不是 `/api/conversations/usage` —— 它不只统计对话，
   * 形状上也更像一个「看板」接口（按天 + 按会话），将来接任务用量时不用改名。
   */
  usage: "/api/usage",
  /**
   * 会话标题生成用哪档模型（全局一份）：GET / POST `/api/system/conversation-title`。
   *
   * GET  → `ConversationTitleModelSetting | null`（`null` = 没选，标题生成关闭）；
   * POST → body `{ configId, modelId } | { configId: null }`，返回归一化后的同一形状。
   *
   * 只有**新会话首轮自动命名**读它 —— 它是独立开关，没选就不生成标题，
   * 也不影响任何对话。
   */
  conversationTitleModel: "/api/system/conversation-title",
  /**
   * 界面语言（全局一份）：GET / POST `/api/system/language`。
   *
   * POST body: `{ language: AppLanguage }`，返回归一化后的 `{ language }`。
   * 服务端在构建工具描述 / 系统提示词前读同一份设置。
   */
  systemLanguage: "/api/system/language",
  /**
   * **客户端偏好的统一入口**（全局一份）：GET / POST `/api/prefs`。
   *
   * GET  → `PrefsResult`（服务端归一化后的**全量**一份，见 `./prefs` 的 `PREF_KEYS`）；
   * POST → body `{ prefs: PrefsPatch }`，**只提交改动的 key**（提交 1 个改 1 个、提交 10 个
   * 改 10 个，不为每个偏好单开接口）。缺的 key = 保留原值，非法值直接丢弃。
   *
   * 落盘后由 `state-ws` 的 `prefs` 域推给**所有**端，所以不只是「保存成功」，而是
   * 「任何地方打开都是同一份」。为什么不做成 WS 上行：写操作在本仓一律走 HTTP（鉴权、
   * 错误码、并发都现成），WS 只做下行推送，两条通道各管一半最省事。
   *
   * ⚠️ 设备形态相关的偏好（字号 / 快捷键 / 通知 / 亮屏 / 面板宽度）**不在**这里，
   * 理由见 `./prefs` 文件头。
   */
  prefs: "/api/prefs",
  /**
   * 语音识别服务清单：GET `/api/speech/providers` → `SpeechProvidersResult`。
   *
   * 服务端适配器由插件通过 `ctx.speech.register()` 注入（见 `./speech` 的文件头）。
   * 这个接口回答设置页与输入框的那几个问题：有哪些 provider、能力如何、配没配好、
   * 当前选的是哪个（`fizz.agent.speechProvider`）。浏览器识别是客户端内置适配器，不在列表里。
   */
  speechProviders: "/api/speech/providers",
  /**
   * 测试某个 provider 的连通性：POST `/api/speech/providers/:id/test` → `{ ok, message? }`。
   * 路径用 `speechProviderPath(id, 'test')` 拼。
   */
  speechProviderTest: "/api/speech/providers/:id/test",
  /**
   * 语音合成服务清单：GET `/api/tts/providers` → `TtsProvidersResult`。
   * 服务端适配器由插件通过 `ctx.tts.register()` 注入。
   */
  ttsProviders: "/api/tts/providers",
  /** 测试某个 TTS provider 的连通性：POST `/api/tts/providers/:id/test` → `{ ok, message? }` */
  ttsProviderTest: "/api/tts/providers/:id/test",
  /** 合成一段语音：POST `/api/tts/synthesize`（body: `TtsSynthesizeInput`）→ `TtsSynthesizeResult` */
  ttsSynthesize: "/api/tts/synthesize",
  /**
   * 容器型项目的公网访问域名：GET / POST `/api/system/container-public`。
   *
   * GET 应答 `{ domains, wildcards, target, enabled }`（`domains` = 设置页里填的清单，
   * 空数组 = 关闭；`enabled` = 服务端公网入口端口是否真在监听）；
   * POST body `{ domain }`（不传 = 保留）。落盘后**立刻生效、不用重启**。
   */
  containerPublicSettings: "/api/system/container-public",
  /**
   * Docker 连接方式：GET / POST `/api/system/docker-connection`。
   *
   * GET  → `DockerConnectionView`（设置 + `envOverride` + 实际在用的 `endpoint`）；
   * POST → body `Partial<DockerConnectionSettings>`（缺字段 = 保留），**保存即重连**：
   * 服务端会清掉 docker 探测缓存并现问一次 daemon。
   *
   * `DOCKER_HOST` 环境变量优先于这里的设置（`envOverride: true`）。
   */
  dockerConnection: "/api/system/docker-connection",
  conversationsMessages: "/api/conversations/:id/messages",
  /** 重命名会话：PATCH /api/conversations/:id（body: { title }） */
  conversationRename: "/api/conversations/:id",
  /**
   * 设置 / 清除会话记住的模型：PATCH /api/conversations/:id/target
   * （body: { backend, configId }；显式 null = 清除，回到默认）。
   * 每个会话可以选不同的模型并持久化 —— 刷新 / 重开都还在，除非该模型被删除。
   */
  conversationTarget: "/api/conversations/:id/target",
  /**
   * 归档 / 取消归档会话：PATCH /api/conversations/:id/archive（body: { archived: boolean }）。
   * 归档不删数据，只把它从项目树收进侧栏的「已归档」区，随时可取回。
   */
  conversationArchive: "/api/conversations/:id/archive",
  /**
   * 置顶 / 取消置顶会话：PATCH /api/conversations/:id/pin（body: { pinned: boolean }）。
   * 置顶只是一枚时间戳（`pinnedAt`），侧栏按「先置顶时间倒序、再更新时间倒序」排。
   */
  conversationPin: "/api/conversations/:id/pin",
  /**
   * 清除**这一个会话**的网站数据：DELETE /api/conversations/:id/browser-data。
   *
   * 内置浏览器给每个会话一份持久化 profile（Cookie / 登录态 / localStorage / HTTP 缓存），
   * 这份就是「这个会话的浏览器」。删除 = 关掉它的浏览器进程 + 删目录，**会话与历史消息
   * 不受影响**，下次启动浏览器需要重新登录。返回 204（没有响应体）。
   *
   * 与 `browserData`（全局：所有会话）不是同一条路：用户想清的是「我这个会话登错号了」，
   * 全局那条只给设置页的兜底动作。
   */
  conversationBrowserData: "/api/conversations/:id/browser-data",
  /**
   * 把会话标记成「已看过」：POST /api/conversations/:id/seen（无 body）。
   *
   * 只有一个来源会用到：定时任务触发的会话（`AgentConversation.unseen`），用户点开即清。
   * 应答回整份会话清单，与归档 / 重命名同一个用法。
   */
  conversationSeen: "/api/conversations/:id/seen",
  /** 待发送队列及自动续发状态：GET 读取，POST 提交原子操作。 */
  conversationQueue: "/api/conversations/:id/queue",
  conversationQueuePump: "/api/conversations/:id/queue/pump",
  /**
   * 会话分叉（「从此签出」）：POST /api/conversations/:id/fork
   *
   * body `ForkInput`。以 `upToMessageId`（含该条）为终点复制出一个新会话，
   * 原会话不动 —— 之后各自独立，类似 `git checkout -b`。返回 `ForkResult`
   * （新会话的 Summary，客户端随后自己 loadMessages）。会话运行中拒绝（409）；
   * 内置与 ACP 共用统一时间线，新分支不复用原生执行上下文。
   */
  conversationFork: "/api/conversations/:id/fork",
  /**
   * 某个外部 Agent（ACP）**自己**能选哪些模型：GET /api/acp/agents/:id/models
   *
   * ACP 没有独立的「列模型」方法：清单来自 agent 在 `session/new` 里广告的
   * `configOptions`（category=model）。所以这个 GET 会**拉起 agent 进程问一次**
   * （一次性探针会话，问完就把进程收掉），设置页用它列出候选，让用户挑几个
   * 放进会话下拉（存 `AcpAgentConfig.models`）。返回 `AcpModelChoices`。
   */
  acpAgentModels: "/api/acp/agents/:id/models",
  /**
   * 检测这个外部 Agent 是否能正常启动并完成 ACP 握手：
   * POST /api/acp/agents/:id/check → `AcpAgentCheckResult`
   *
   * 与 `/models` 共用同一次探针：成功时顺带刷新模型缓存（`AcpAgentConfig.models`）。
   * **检测结果本身也落盘**（`AcpAgentConfig.health`），所以换页面 / 换客户端都能看到
   * 上一次结论；失败仍返回 200（「检测完成且失败」不是接口错误）。
   */
  acpAgentCheck: "/api/acp/agents/:id/check",
  /**
   * 这个外部 Agent 的**完整能力快照**（模型清单 + 模式 / 思考档）：
   * GET /api/acp/agents/:id/capabilities
   *
   * 与 `/models` 是同一次探针（起一次进程、问一句、收掉），多带回来的那一半是档位。
   * 「开始新对话」页选中 ACP agent 时调它 —— 还没有会话，而模式 pill 的数据本来只存在
   * 会话配置里，所以必须建会话之前先问一次。返回 `AcpProbeResult`。
   */
  acpAgentCapabilities: "/api/acp/agents/:id/capabilities",
  /**
   * 拉这个 agent 侧的既有会话清单（「导入会话」用）：GET /api/acp/agents/:id/sessions?cwd=
   *
   * 走 ACP 的 session/list（可选能力）：agent 没广告 `sessionCapabilities.list` 时
   * 返回 `{ supported: false, sessions: [] }`，界面据此隐藏导入入口。
   */
  acpAgentSessions: "/api/acp/agents/:id/sessions",
  /**
   * ACP configOptions 的 `mode`，GET 查询已激活的会话（?conversationId=），
   * POST 切换（body: { conversationId, modeId }）。未提供该项时 GET 返回 `{ supported: false }`。
   */
  acpAgentMode: "/api/acp/agents/:id/mode",
  /**
   * acp 会话的**思考档**（ACP configOptions 的 `thought_level`，`pi` 用它）：
   * POST /api/acp/agents/:id/thought-level（body: `{ conversationId, value }`）。
   * 与 `acpAgentMode` 同形：只操作已激活的会话，成功后把用户选的档持久化到会话配置。
   */
  acpAgentThoughtLevel: "/api/acp/agents/:id/thought-level",
  /**
   * acp 会话的**其它 configOptions**（`permission_mode` / `sandbox` / `multitask` 这类
   * agent 自定义语义的项）：POST /api/acp/agents/:id/config-option
   * （body: `{ conversationId, configId, value }`）。
   *
   * 与 `acpAgentThoughtLevel` 同形：只操作已激活的会话，成功后把用户选的值持久化到
   * 会话配置（`acpOptions`），下一轮发送前按它下发。
   */
  acpAgentConfigOption: "/api/acp/agents/:id/config-option",
  /**
   * 打开 acp 会话时的视图恢复：GET /api/acp/agents/:id/transcript?conversationId=&sessionId=&cwd=
   *
   * 服务端 session/load 该会话并把历史回放转成 AgentStreamEvent 一次性返回；
   * 客户端折进一条临时助手消息渲染（消息本体仍在 agent 侧）。
   */
  acpAgentTranscript: "/api/acp/agents/:id/transcript",
  /**
   * 分叉 agent 侧会话：POST /api/acp/agents/:id/fork（body: `{ sessionId, workspacePath? }`）
   * → `{ sessionId }`。分叉出来的新会话 id 拿去建一条本地 ACP 会话即可。
   * agent 不支持 `session/fork` 时返回接口错误（前端据此提示）。
   */
  acpAgentFork: "/api/acp/agents/:id/fork",
  /** 关闭 agent 侧会话（不删除数据）：POST /api/acp/agents/:id/close（body: `{ sessionId }`） */
  acpAgentClose: "/api/acp/agents/:id/close",
  /**
   * 外部 Agent 的登录：POST /api/acp/agents/:id/auth（body: `{ methodId }`）登录；
   * DELETE 退出登录（仅支持 `auth/logout` 的 v2 agent）。
   */
  acpAgentAuth: "/api/acp/agents/:id/auth",
  /** 常驻 ACP 进程快照（诊断）：GET /api/acp/sessions → `{ sessions: AcpProcessInfo[] }` */
  acpProcesses: "/api/acp/sessions",
  /** 清空会话（删掉全部消息）：DELETE /api/conversations/:id/messages */
  conversationClear: "/api/conversations/:id/messages",
  /** 删除会话里单条消息：DELETE /api/conversations/:id/messages/:messageId */
  conversationMessage: "/api/conversations/:id/messages/:messageId",
  /** 列工作区目录：GET /api/workspaces/:id/files?dir=相对路径 */
  workspaceFiles: "/api/workspaces/:id/files",
  /**
   * 按文件名搜索工作区里的文件：GET /api/workspaces/:id/files/search?q=&limit=
   *
   * 输入区 `@` 点名用的那条：**文件名子串匹配（不区分大小写）**，忽略规则与文件树一致
   * （`.gitignore` + 默认黑名单），所以 `node_modules` 里那几万个文件不会把结果挤满。
   * 不是全文检索 —— 正文检索走下面的 `workspaceFileContentSearch`。
   */
  workspaceFileSearch: "/api/workspaces/:id/files/search",
  /**
   * 按文件**正文**搜索工作区：GET /api/workspaces/:id/files/content-search?q=&path=&limit=
   *
   * 文件面板的内容搜索用：查的是文件里有没有这段文字（字面量、不区分大小写），
   * 返回按文件分组的命中行。底层复用 `WorkspaceBackend.search`，本地 / 远端工作区
   * 同一套、忽略规则与文件树一致。`path` = 搜索起点（相对工作区根，缺省整个工作区）。
   */
  workspaceFileContentSearch: "/api/workspaces/:id/files/content-search",
  /** 读取工作区文件（文本，编辑器用）：GET /api/workspaces/:id/files/read?path=相对路径 */
  workspaceFileRead: "/api/workspaces/:id/files/read",
  /**
   * 上传文件到工作区目录：POST /api/workspaces/:id/files/upload body: FsUploadInput
   *
   * ⚠️ 与 `workspaceFileRead` 的 POST（写文件）**不是一回事**：那条路只收 UTF-8
   * 文本（服务端 `fs.writeFile(abs, content, 'utf8')`），图片 / 压缩包经它落盘会被
   * 编码破坏。上传走 JSON + base64，服务端解码成字节后**不带编码**落盘。
   */
  workspaceFileUpload: "/api/workspaces/:id/files/upload",
  /**
   * 分片上传工作区文件（大文件）：POST /api/workspaces/:id/files/upload/chunk
   * body: FsUploadChunkInput。客户端按 index 串行发；服务端无状态地按 index 0 截断创建、
   * 其余追加，最后一片按 totalBytes 核对大小。
   */
  workspaceFileUploadChunk: "/api/workspaces/:id/files/upload/chunk",
  /** 媒体流式预览（图片/视频/音频，支持 Range）：GET /api/workspaces/:id/media?path=相对路径 */
  workspaceMedia: "/api/workspaces/:id/media",
  /** 删除工作区里的文件或目录（递归）：DELETE /api/workspaces/:id/files/delete?path=相对路径 */
  workspaceFileDelete: "/api/workspaces/:id/files/delete",
  /**
   * 复制工作区里的文件或文件夹：POST /api/workspaces/:id/files/copy body: { path, dest }
   *
   * `dest` = 目标**父目录**（相对路径，空串 = 工作区根目录）。同名不覆盖：服务端
   * 自动加「副本」后缀（`a.txt` → `a 副本.txt`），所以**原地粘贴**也合法 ——
   * 「复制完当场粘一下」是最常用手势，不能为它报错。返回新条目的相对路径。
   */
  workspaceFileCopy: "/api/workspaces/:id/files/copy",
  /**
   * 移动 / 重命名工作区里的文件或文件夹：POST /api/workspaces/:id/files/move body: { path, dest }
   *
   * `dest` = 目标**父目录**（相对路径，空串 = 工作区根目录），目标名保持源名。
   * 与复制不同，移动**不自动改名**：目标已存在同名条目时服务端返回 409（移动是有损操作，
   * 静默覆盖会毁数据）。返回新条目的相对路径。
   */
  workspaceFileMove: "/api/workspaces/:id/files/move",
  /**
   * 在工作区里**新建文件夹**：POST /api/workspaces/:id/files/mkdir
   * body: `FsMkdirInput`（`parent` = 相对父目录，空串 = 根；`name` = 单层目录名）
   * → `FsMkdirResult`（新目录的相对路径）。
   *
   * 不能复用 `/api/fs/dirs`：那条路把 `parent` 当**服务端本机路径**，远端工作区
   * （目录在另一台机器上）会落空。这条和其余 files 路由一样按工作区定位，本地 / 远端
   * 各走自己的 backend。
   */
  workspaceFileMkdir: "/api/workspaces/:id/files/mkdir",
  /**
   * 脚手架：给工作区**新建一份模板文件**：POST /api/workspaces/:id/scaffold
   * body: `FsScaffoldInput` → `FsScaffoldResult`
   *
   * 斜线命令 `/create-skill` 与 `/init` 都已移除，目前**没有界面入口**；这条路由作为
   * 服务端能力保留（要一份能立刻落盘的空骨架时仍有用）。
   * 之所以要有这条独立路由而不是复用 `writeWorkspaceFile`：那条路只 `fs.writeFile`、
   * **不 mkdir**，而技能要落在 `.fizz/skills/<名字>/SKILL.md`（中间两层目录可能不存在）。
   * 「已存在一律 409，绝不覆盖」也在这条路里兜住。
   */
  workspaceScaffold: "/api/workspaces/:id/scaffold",
  /* ---------- 源代码管理（git）----------
   * 全部按工作区定位仓库：服务端先 `rev-parse --show-toplevel` 拿仓库根，之后
   * 都以仓库根为 cwd 执行（工作区可能是仓库的子目录，见 `GitStatusResult.root`）。 */
  /** 仓库状态（分支 / ahead-behind / 暂存·未暂存·未跟踪）：GET → `GitStatusResult` */
  workspaceGitStatus: "/api/workspaces/:id/git/status",
  workspaceGitRepositories: "/api/workspaces/:id/git/repositories",
  /** 单文件 diff（unified 文本）：GET ?path=&staged=1 → `GitDiffResult` */
  workspaceGitDiff: "/api/workspaces/:id/git/diff",
  /** 分支清单（本地 + 远端，检出用）：GET → `GitBranchesResult` */
  workspaceGitBranches: "/api/workspaces/:id/git/branches",
  /** 提交历史：GET ?limit= → `GitLogResult` */
  workspaceGitLog: "/api/workspaces/:id/git/log",
  /** 一次提交的元信息 + 文件清单 + unified 文本：GET ?hash= → `GitCommitDiffResult` */
  workspaceGitCommit: "/api/workspaces/:id/git/commit",
  /** 只读暂存区，由指定的内置模型生成一行提交信息。 */
  workspaceGitCommitMessage: "/api/workspaces/:id/git/commit-message",
  /** 写操作（暂存 / 取消暂存 / 提交 / 检出 / 推送）：POST body: `GitActionInput` */
  workspaceGitAction: "/api/workspaces/:id/git/action",
  /** Git 设置：GET → `GitConfigResult`；POST body: `GitConfigSaveInput` → 保存后的 `GitConfigResult` */
  workspaceGitConfig: "/api/workspaces/:id/git/config",
  workspaceGitWorkbench: "/api/workspaces/:id/git/workbench",
  skills: "/api/skills",
  /**
   * 单个技能的 SKILL.md（已解析）：GET ?id=<技能 id> → `SkillDocResult`。
   *
   * id 就是 SKILL.md 的绝对路径，但服务端**只认自己扫出来的那份**（请求里的路径不当
   * 路径用），扫不到一律 404 —— 否则这条路等于开放任意文件读取。
   */
  skillsContent: "/api/skills/content",
  /**
   * 子智能体（subagent）偏好：GET / POST /api/subagents，body
   * `{ enabled?: SubagentId[]; modelConfigId?: string | null; modelId?: string | null }`
   * （POST 缺字段 = 保留原样；模型两项传 `null` = 清空）。**默认全关**，见 `SubagentSettings`。
   */
  subagents: "/api/subagents",
  /**
   * 自带浏览器（Playwright headless shell）的安装状态：
   * - `GET` → `BrowserRuntimeResult`（状态 + 最近一次安装任务）
   * - `DELETE` → 卸载（先关掉所有浏览器会话再删目录）
   *
   * 这是「这台机器上到底有没有那套浏览器」的唯一数据源：`runtime.installed` 同时决定
   * 输入框上方显不显示那颗开关、`web_fetch` / `screenshot` 要不要直接回绝。
   *
   * 「Agent 用不用浏览器」是**会话级**偏好（`AgentConversation.browserSettings`，走
   * `conversationTarget`），默认关 —— 没有全局那份。
   *
   * ⚠️ 与 `/api/browser`（screencast 的 **WS** 端点）不是同一个东西：那条是画面通道，
   * 升级请求在走到 HTTP 路由之前就被拦下了，这里只是普通 JSON 接口。
   */
  browserRuntime: "/api/browser/runtime",
  /**
   * 安装自带浏览器：`POST` → 立刻返回 `BrowserRuntimeResult`（`task` 是刚登记的后台任务）。
   *
   * 下载约 150MB，必须登记成后台任务：关掉设置页不会中断，进度与日志从任务详情里取。
   */
  browserRuntimeInstall: "/api/browser/runtime/install",
  /**
   * 内置浏览器的**网站数据**（每个会话一份 profile：Cookie / 登录态 / localStorage / 缓存）：
   * - `GET`    → `BrowserProfileUsage`（几个目录、共占多少）
   * - `DELETE` → 清掉**所有会话**的网站数据（先关掉所有浏览器会话，再删目录），
   *              回清完之后的 `BrowserProfileUsage`
   *
   * 为什么不是「清缓存 / 清 Cookie」两颗按钮：内置浏览器没有全局池子，一个会话一份
   * 持久化 profile，而 profile 就是登录态本身 —— 拆开清只会让人以为「清了缓存但还登着」。
   * 日常场景（这个会话登错号了）走 `conversationBrowserData`，这条只做兜底。
   */
  browserData: "/api/browser/data",
  /**
   * 这台机器上可用的终端（shell）清单：GET /api/terminal/shells → `ShellDetectResult`
   *
   * 给终端面板的「选择终端」下拉用。web 端回答的是**服务端**机器上有哪些 shell，
   * 桌面端走的是同一份路由（进程内直连），回答的自然是本机 —— 与终端本身跑在哪一致。
   */
  terminalShells: "/api/terminal/shells",
  /**
   * SSH 主机配置 CRUD：
   * - GET    /api/ssh/hosts         → `SshHostConfig[]`（脱敏，不含明文凭据）
   * - POST   /api/ssh/hosts         body `SshHostInput`（带 id 更新 / 不带新建）→ 列表
   * - DELETE /api/ssh/hosts/:id     → 列表
   */
  sshHosts: "/api/ssh/hosts",
  /**
   * 已信任的 SSH 主机密钥（明文，指纹是公钥派生数据）：
   * - GET    /api/ssh/host-keys             → `TrustedHostKeyView[]`
   * - POST   /api/ssh/host-keys             body `TrustedHostKeyInput`（按 host:port upsert）→ 列表
   * - DELETE /api/ssh/host-keys?host=&port= → 列表
   */
  sshHostKeys: "/api/ssh/host-keys",
  /**
   * 主机密钥确认的答复：POST `/api/ssh/host-key-check` body `HostKeyCheckReplyInput`。
   * 与上面的管理接口不同，这条是**一次性答复**在途的 TOFU 待决请求，不落盘。
   */
  sshHostKeyCheck: "/api/ssh/host-key-check",
  /**
   * 主机分组（主机 / 终端共用的归类树，**多级**）：
   * - GET    /api/ssh/hosts/groups          → `HostGroup[]`
   * - POST   /api/ssh/hosts/groups          body `HostGroupInput`（带 id 更新）→ 分组树
   * - DELETE /api/ssh/hosts/groups/:id[?deleteHosts=1] → `HostGroupsAndHosts`
   *          （`deleteHosts` 勾上就连组内及子分组的主机一起删，否则只删分组、主机移回未分组）
   *
   * ⚠️ 路径是 `/api/ssh/hosts/groups`，与 `/api/ssh/hosts/:id` 同级：静态段优先于动态段
   * （见 `app/next-route.ts`），`groups` 不会被当成某个主机的 id。
   */
  hostGroups: "/api/ssh/hosts/groups",
  /** 单个主机分组：目前只有 DELETE（带 `deleteHosts` 查询参数） */
  hostGroup: "/api/ssh/hosts/groups/:id",
  /**
   * 主机树拖拽重排 / 移动到分组：POST `/api/ssh/hosts/arrange` body `HostArrangeInput`
   * → `HostGroupsAndHosts`。
   *
   * 一次请求同时提交「分组的新层级」与「每台主机的归属」：两者在拖拽里是一起变的，
   * 拆成两个接口会出现「分组挪了、主机还在旧分组」的中间态。
   */
  hostArrange: "/api/ssh/hosts/arrange",
  /**
   * 某一台 SSH 主机的性能监控快照：
   * - GET /api/ssh/hosts/:id/metrics[?interval=2000] → `HostMetrics`
   *
   * `interval` 是**这台主机**的采集间隔（毫秒，服务端收敛到 [100, 60000]）；不传沿用
   * 缺省 2s。它是「本次请求希望服务端按什么节奏采」而不是持久化设置 —— 服务端按
   * 「最近还有人在看」决定要不要继续采（空闲回收，见 `ssh/monitor.ts`），前端换挡
   * 只要换个参数轮询即可，不必再开一条写接口。
   */
  sshHostMetrics: "/api/ssh/hosts/:id/metrics",
  /**
   * SSH 隧道（本地转发 -L / 远程转发 -R / SOCKS5 动态代理 -D）的 CRUD 与启停：
   * - GET    /api/ssh/tunnels                → `SshTunnelsSnapshot`（配置 + 运行态）
   * - POST   /api/ssh/tunnels  body `SshTunnelInput`（带 id 更新 / 不带新建）→ 快照
   * - DELETE /api/ssh/tunnels/:id            → 快照
   * - POST   /api/ssh/tunnels/:id/start      → 快照
   * - POST   /api/ssh/tunnels/:id/stop       → 快照
   *
   * ⚠️ 监听端口绑在**跑 server 的那台机器**上（桌面端 = 你本机，VPS 部署 = VPS 自己），
   * 这就是 `ssh -L/-R/-D` 的标准语义 —— 理由见 `@fizz/contracts/types` 的 `SshTunnel`。
   *
   * 运行态（`runtimes`）也在同一份快照里：它只存在内存（连接数 / 起停时间会一直变），
   * 由 state-ws 的 `sshTunnels` 快照域持续推送，启停接口只是「立刻拿到结果」的同步返回。
   */
  sshTunnels: "/api/ssh/tunnels",
  /**
   * 某个项目的终端命令历史（`<项目>/.fizz/terminal-history.json`）：
   * - GET    /api/workspaces/:id/terminal-history            → `{ entries }`（最新在前）
   * - POST   /api/workspaces/:id/terminal-history  { cmd }   → 记录一条（去重置顶）
   * - DELETE /api/workspaces/:id/terminal-history[?cmd=...]  → 删单条（带 cmd）/ 清空（不带）
   *
   * 历史跟着项目走（随目录复制 / 备份），命令预测与终端面板的历史管理共用这一份。
   */
  terminalHistory: "/api/workspaces/:id/terminal-history",
  /**
   * SSH 主机终端的命令历史：**不挂任何项目**，全局一份，落服务端数据目录
   * （`<FIZZ_DATA_DIR>/ssh-terminal-history.json`）：
   * - GET    /api/terminal/ssh-history            → `{ entries }`（最新在前）
   * - POST   /api/terminal/ssh-history  { cmd }   → 记录一条（去重置顶）
   * - DELETE /api/terminal/ssh-history[?cmd=...]  → 删单条（带 cmd）/ 清空（不带）
   *
   * 为什么和项目历史分开：SSH 过去的是**另一台机器**，它的命令与本地项目不是一回事
   * （把本地项目历史套上去预测远程命令只会互相带偏）。它属于「主机终端」而不是某个
   * 项目，所以既不落项目 `.fizz/`、也不随项目复制 / 备份走 —— 只在服务端存一份，
   * 所有 SSH 终端共享。
   */
  terminalSshHistory: "/api/terminal/ssh-history",
  /**
   * **宿主本机终端**（「主机与终端」里配的那条）的命令历史：**不挂任何项目**，全局一份，
   * 落服务端数据目录（`<FIZZ_DATA_DIR>/local-terminal-history.json`）：
   * - GET    /api/terminal/local-history            → `{ entries }`（最新在前）
   * - POST   /api/terminal/local-history  { cmd }   → 记录一条（去重置顶）
   * - DELETE /api/terminal/local-history[?cmd=...]  → 删单条（带 cmd）/ 清空（不带）
   *
   * 为什么和项目历史分开：「主机与终端」是**独立功能**，它开出来的终端与当前是哪个项目
   * 无关（也可能压根没开项目）—— 把历史塞进某个项目的 `.fizz/` 等于给一条与项目无关的
   * 终端绑了个隐形归属，换个项目历史就没了。
   * 为什么和 SSH 那份也分开：一份是「连过去的那台机器」，一份是「本机 shell」，混在一起
   * 预测会互相带偏。
   */
  terminalLocalHistory: "/api/terminal/local-history",
  /**
   * 主机终端的 SFTP 分片传输（把本地文件拖进 SSH 终端、或文件面板上传 / 下载时走这里）。
   *
   * - POST /api/sftp/realpath       { hostId, path? } → `{ path }`
   *     解析远端绝对路径（`path` 缺省或 `.` = 远端家目录）。拖拽上传拿它当目标目录的初值：
   *     **shell 的当前工作目录拿不到**（默认不发 OSC 7、解析提示符不可靠），只能先给家目录，
   *     再让用户在确认条里改。
   * - POST /api/sftp/upload/chunk   { hostId, dir, name, index, dataBase64, transferId? }
   *                                 → `{ ok, canceled? }`
   *     把**一个分片**写到 `dir/name`：`index === 0` 以 `'w'` 打开（截断创建 + 逐层建目录），
   *     其余以 `'a'` 追加。同名文件直接覆盖（拖拽是用户显式动作，再弹一次「要不要覆盖」
   *     收益很低；要保留旧的请改名）—— 那个「覆盖」语义就落在 `index === 0` 的 `'w'` 上。
   *     ⚠️ 同一文件的分片请求**必须串行**：服务端是无状态的、校验不了顺序，并发写同一个
   *     追加流会**静默**损坏文件内容（不报错，只是文件坏了）。
   * - POST /api/sftp/download/chunk { hostId, path, offset, length } → `{ dataBase64, eof }`
   *     读 `[offset, offset + length)` 这一段。`eof` = 读到的字节数少于请求的 —— 调用方据此
   *     决定还拉不拉下一段。**下载不需要 transferId、也不需要 abort**：不拉了就是取消。
   * - POST /api/sftp/abort          { hostId, dir, name, transferId } → 204
   *     取消一笔进行中的上传：销毁在途写流**并删除已写入的半份文件**。分片之后，传了一半的
   *     文件是真实存在且内容完整的，只停流会留下一个「看起来成功」的坏文件。
   *
   * **为什么服务端不持有会话**（没有 begin/chunk/finish 三件套）：无状态 = 没有 TTL 回收、
   * 没有会话泄漏、重启与多实例都不影响在途传输。代价是拿不到断点续传。
   *
   * **为什么是 base64 + JSON 而不是 multipart**：desktop 的 IPC 桥 body 只支持字符串，
   * `FormData` 会被静默丢掉 —— 与 `/api/uploads`、`/api/workspaces/:id/files/upload`
   * 同一条协议（那两处的注释有更细的说明）。分片是把它切成多条，不是换协议。
   */
  sftpRealpath: "/api/sftp/realpath",
  sftpUploadChunk: "/api/sftp/upload/chunk",
  sftpAbort: "/api/sftp/abort",
  /**
   * SFTP 文件管理（主机右键 →「SFTP 文件管理」标签）：列目录 / 建目录 / 重命名 /
   * 删除 / 复制 / 移动 / 下载。上传复用上面的 `sftpUploadChunk` / `sftpAbort`。
   */
  sftpFileList: "/api/sftp/list",
  sftpFileMkdir: "/api/sftp/mkdir",
  sftpFileRename: "/api/sftp/rename",
  sftpFileRemove: "/api/sftp/remove",
  sftpFileCopy: "/api/sftp/copy",
  sftpFileMove: "/api/sftp/move",
  sftpFileDownloadChunk: "/api/sftp/download/chunk",
  /** 外部 ACP agent 配置（后端为 acp 的会话用它） */
  acpAgents: "/api/acp/agents",
  /** 设为默认 ACP agent：POST /api/acp/agents/:id/default */
  acpAgentsDefault: "/api/acp/agents/:id/default",
  /* 扫 PATH 上已装的 ACP agent（只读探测，给设置页「一键添加」用） */
  acpDetect: "/api/acp/detect",
  cliAgents: "/api/terminal/agents",
  /** 内置历史 MCP 的本地与外部授权，GET / PATCH。 */
  historyMcp: "/api/mcp/history",
  /** MCP server 配置 CRUD */
  mcpServers: "/api/mcp/servers",
  /** 某个 MCP server 的 OAuth 状态（GET）/ 注销（DELETE）：GET|DELETE /api/mcp/servers/:id/oauth */
  mcpServerOAuth: "/api/mcp/servers/:id/oauth",
  /** 发起 OAuth 授权：POST /api/mcp/servers/:id/oauth/start → McpOAuthStartResult */
  mcpServerOAuthStart: "/api/mcp/servers/:id/oauth/start",
  /** 取消等待中的 OAuth 授权（清掉待办 state）：POST /api/mcp/servers/:id/oauth/cancel */
  mcpServerOAuthCancel: "/api/mcp/servers/:id/oauth/cancel",
  /** 构建 MCP 工具集并返回工具信息 / 连接错误（设置页预览用）：GET /api/mcp/tools */
  mcpTools: "/api/mcp/tools",
  /**
   * **某一个** MCP server 自己的工具清单：GET /api/mcp/servers/:id/tools
   *
   * 与 `mcpTools` 的区别：那个是把**全部启用项**合成一个工具集（工具名冲突还会加
   * server 名前缀），用来预览「Agent 到底拿到了什么」；这个是单个 server 的，
   * 用来回答「这个 server 到底提供了哪些工具」—— 连上、列完、立刻把进程收掉。
   */
  mcpServerTools: "/api/mcp/servers/:id/tools",
  /**
   * 上传对话附件（图片 / 文档）：POST /api/uploads
   *
   * body `UploadInput`（JSON + base64，**不是 multipart**——desktop 的 IPC 桥 body 只支持
   * 字符串，两端走同一条协议），响应 `UploadResult`。返回的相对 `url` 只作本地预览
   * 和历史引用，交给模型时统一读回字节并内联 base64。
   */
  upload: "/api/uploads",
  /** 发一轮对话，响应是 SSE 流 */
  chat: "/api/chat",
  /** 压缩上下文（SSE，帧协议与 chat 相同）：POST /api/chat/compact */
  chatCompact: "/api/chat/compact",
  /**
   * 中止一轮对话：POST /api/chat/abort
   *
   * body 传 `{ requestId }`（用户点「停止」）或 `{ conversationId }`（找到该会话
   * 正在跑的 run 就停，没有则 no-op）。两种都会等这一轮真正收尾（部分产出落盘、
   * 挂起的审批 / 提问解开）后才返回。
   */
  chatAbort: "/api/chat/abort",
  /**
   * 运行中插话（steer）：POST /api/chat/steer
   *
   * body `SteerInput`。把一句话递给该会话**正在跑的 run**，agent 在下一个工具步骤
   * 边界把它作为 user 消息注入当前轮（spike 结论：步骤边界回调 里
   * push `ctx.messages` + `continue: true`）。只有 内置会话支持（ACP 400）；
   * 没有活跃 run 时回 **409**，客户端据此回落普通发送 —— 插话在空闲时语义上等价于发送。
   */
  chatSteer: "/api/chat/steer",
  /**
   * 重新订阅一条进行中的对话（SSE）：GET /api/chat/stream?requestId=
   *
   * 刷新 / 重载 / 断线后恢复现场用：服务端先从帧日志**头部回放**（完整现场），
   * 再转直播。同一条 run 可以被多个标签页同时 attach。
   */
  chatStream: "/api/chat/stream",
  /** 查某会话有没有正在跑的对话：GET /api/chat/active?conversationId=（run: null = 没在跑） */
  chatActive: "/api/chat/active",
  /**
   * 答复一次命令执行审批（confirm 模式）。
   *
   * ⚠️ 这是**另开的一条 HTTP 请求**，不是 SSE 流的反向通道：SSE 只有下行，
   * 而审批要的是「服务端暂停等用户点一下」。所以流程是：
   * 服务端在流里推 `confirm` 帧 → 客户端 POST 到这里 → 服务端解开 await → 流继续。
   */
  chatConfirm: "/api/chat/confirm",
  /**
    * 单条命令停止（run_command 执行期间）：POST /api/chat/command/stop
   *
   * body `CommandStopInput`（requestId + toolCallId）。与 confirm 同款「另开的
   * 一条 HTTP 请求」：SSE 只有下行，停一条在跑的命令要一条并行上行。命中就杀
   * 该命令的进程树（工具结果收尾成「（已中止）」），Agent 同一回合据此收场。
   * 命令已结束 / run 已结束 = 幂等空成功（`{ stopped: false }`）。
   */
  chatCommandStop: "/api/chat/command/stop",
  /**
   * 把一条正在前台等待的命令转到后台（不杀进程）：POST /api/chat/command/detach
   *
   * body `CommandDetachInput`（requestId + toolCallId）。只在本地工作区、且权限档不是
   * `confirm` 时可用；命中就登记成一条后台任务并让当前 tool-call 立刻拿到任务 id。
   * 幂等：命令不在了 / 不允许转后台 = `{ detached: false }`。
   */
  chatCommandDetach: "/api/chat/command/detach",
  /**
   * 运行中切换权限档：POST /api/chat/permission
   *
   * body `PermissionSetInput`（requestId + permissionMode）。工具集是**一轮建一次**的，
   * 权限档会被快照死在整轮里 —— 用户在运行中用输入框那颗 pill 切档时，靠这条请求把
   * 该 run 的**活档**改掉，闸门在**下一次工具调用**立刻按新档裁决（不必等下一轮）。
   * 与 command/stop 同款「另开的一条 HTTP 请求」。只影响内置 Agent 那条路
   * （ACP 是另一套 `acpPermissionMode`）。run 不存在 / 已结束 = 幂等空成功
   * （`{ updated: false }`）。
   */
  chatPermission: "/api/chat/permission",
  /**
   * 运行中改上下文窗口：POST /api/chat/context-window
   *
   * body `ContextWindowSetInput`（requestId + contextWindow）。滑块松手时写会话配置供
   * 下一轮使用；若这一轮还在跑，另发这条请求改 run 上的活值 —— `runAgent` 在每个步骤
   * 边界现取，下一次压缩判定与 `context-usage.size` 就按新窗口走。
   * 按模型上限 clamp；run 不存在 / 已结束 = 幂等空成功（`{ updated: false }`）。
   * 只对内置 Agent 有意义（ACP 的上下文由 agent 自己管）。
   */
  chatContextWindow: "/api/chat/context-window",
  /**
   * 答复一次 ask 提问（同 confirm 的反向通道约定）。
   *
   * 服务端在流里推 `ask-followup` 帧 → 客户端 POST 到这里（带上答案）→
   * 服务端解开 await，把答案作为工具结果回给模型，**同一个回合继续往下跑**。
   */
  chatFollowup: "/api/chat/followup",
  /** 客户端执行助手工具后的结果回填。 */
  chatClientToolResult: "/api/chat/client-tool-result",
  /** GET /api/chat/context：返回默认上下文窗口（模型没单独配窗口时前端圆环的分母）。 */
  chatContext: "/api/chat/context",

  // ---------- 定时任务 ----------
  /** 定时任务 CRUD：GET（?workspaceId=）/ POST（带 id 即为更新）/api/task-triggers */
  taskTriggers: "/api/task-triggers",
  /** 单个定时任务：GET / PATCH（开关）/ DELETE /api/task-triggers/:id */
  taskTriggerDetail: "/api/task-triggers/:id",
  /** 工作区内永久命令 / 脚本历史，独立于规则，故删除规则后仍可检索。 */
  triggerRuns: "/api/workspaces/:id/trigger-runs",

  // ---------- 主机脚本（scripts）----------
  //
  // 可在主机上一键执行的命令文本。**全局一份**（不按项目），集合 / 分组落服务端
  // 数据目录，经 state-ws 全量快照推给渲染端。
  /** 脚本集合：GET（列表）/ POST（带 id 更新 / 不带新建，返回列表） */
  scripts: "/api/scripts",
  /** 删除一条脚本：DELETE /api/scripts/:id → 列表 */
  script: "/api/scripts/:id",
  /** 拖拽重排（分组顺序 + 脚本归属）：POST /api/scripts/arrange */
  scriptArrange: "/api/scripts/arrange",
  /** 脚本分组 CRUD：GET / POST /api/scripts/groups */
  scriptGroups: "/api/scripts/groups",
  /** 删除一个分组：DELETE /api/scripts/groups/:id[?deleteScripts=1] → `ScriptsAndGroups` */
  scriptGroup: "/api/scripts/groups/:id",
  // ---------- 数据导入 / 导出（左下角菜单）----------
  //
  // 两类数据（主机 / 脚本）打包带走或导回。**内容一律走 base64 JSON**，
  // 不是二进制流：desktop 的 IPC 桥 body 只支持字符串，`FormData` / 裸字节会被静默丢掉
  // （同 `uploadFile` 的理由），两端必须同一条协议。
  //
  // 分成三步而不是一步，是为了**先看摘要再写库**（dogi 的 pick → apply 两段式）：
  // 导入包内容留在客户端，服务端不缓存会话，所以 apply 时要把同一份内容再传一次。
  /** 导出：POST /api/transfer/export（body `{ kinds, format }`）→ `TransferExportResult` */
  transferExport: "/api/transfer/export",
  /** 解析导入包看摘要（不写库）：POST /api/transfer/inspect（body `{ dataBase64 }`）→ `TransferInspectResult` */
  transferInspect: "/api/transfer/inspect",
  /** 真正写库：POST /api/transfer/apply（body `{ dataBase64, kinds }`）→ `TransferImportResult` */
  transferApply: "/api/transfer/apply",
  // ---------- 应用日志（titleBar 入口 → 日志面板）----------
  //
  // 全 App 的业务事件日志，按「命名空间」分组（ssh / terminal / tunnel / plugin …）。
  // 命名空间由各功能模块运行时注册（`registerNamespace`），前端从应答里的 `namespaces`
  // 读 Tab 列表，**不写死**。数据源在 server（`@fizz/workspace` 的 `appLog`）——
  // 桌面端只是进程内直连同一个 server，所以 web 与 desktop 走同一份实现。
  /** 全量拉取：GET /api/app-log → `AppLogResult` */
  appLog: "/api/app-log",
  /** 清空（内存 + 落盘）：DELETE /api/app-log → `AppLogResult` */
  appLogClear: "/api/app-log/clear",
  /** 增量推送：GET /api/app-log/stream?since=<seq> → SSE `AppLogFrame` */
  appLogStream: "/api/app-log/stream",
} as const;

/**
 * 插件级 WebSocket 端点前缀：`/api/plugins/ws/<pluginId>`。
 *
 * 插件服务端半用 `ctx.ws.handle(handler)` 注册处理器；鉴权走 `?token=`（与其它 WS 同款）。
 * desktop 经 IPC 桥建立，web / mobile 由 web-host 兜底拼地址。
 */
export const PLUGIN_WS_PATH = "/api/plugins/ws";

/** 拼某个插件的 WS 路径（不带 token；调用方按宿主能力补鉴权） */
export function pluginWsPath(pluginId: string): string {
  return `${PLUGIN_WS_PATH}/${encodeURIComponent(pluginId)}`;
}

/**
 * 终端 WebSocket 端点：
 * `ws(s)://<host>/api/terminal?token=<token>&cwd=<工作区绝对路径>&cols=&rows=[&shell=<id>]`。
 *
 * 对话走 SSE（单向流就够），终端必须双向（输入要往回写），所以这里用 WS。
 * token 放查询参数是 WS 的现实约束：浏览器端 `WebSocket` 带不了自定义请求头。
 *
 * `shell` 是 `ShellProfile.id`（清单见 `/api/terminal/shells`）；不传 = 平台默认。
 * 服务端**认不出这个 id 时回落到默认**而不是拒连 —— 客户端存的选择可能对应一个
 * 已经卸载的 shell，那时开一条默认终端比弹「找不到 pwsh」有用。
 */
export const TERMINAL_WS_PATH = "/api/terminal";

/**
 * SSH 终端 WebSocket 地址：`/api/ssh/terminal`。
 *
 * 协议与 `/api/terminal` **逐条相同**（客户端 → JSON 控制帧 input / resize / ping；
 * 服务端 → 二进制输出帧 + JSON `exit` / `pong`），只有定位方式不同：这里用
 * `?hostId=` 指定服务端存的一台 SSH 主机（凭据不回传渲染端，由服务端解密后连接），
 * 而不是 `?cwd=` 起一条本机 shell。
 *
 * `?token=` 同为查询参数（浏览器 `WebSocket` 带不了自定义请求头，见 `TERMINAL_WS_PATH`）。
 */
export const SSH_TERMINAL_WS_PATH = "/api/ssh/terminal";

/**
 * 拼一条 SSH 终端 WS 的路径 + 查询串（不含 token，由各宿主自行补）。
 * 路径拼装收在这里，web 兜底与 desktop 桥两处共用一份，免得写歪。
 */
export function sshTerminalWsPath(options: {
  hostId: string;
  cols: number;
  rows: number;
  /** 打开后要切到的目录（远端 POSIX 绝对路径）；缺省 = 登录目录 */
  cwd?: string;
}): string {
  const cwd = options.cwd ? `&cwd=${encodeURIComponent(options.cwd)}` : "";
  return (
    `${SSH_TERMINAL_WS_PATH}?hostId=${encodeURIComponent(options.hostId)}` +
    `&cols=${options.cols}&rows=${options.rows}${cwd}`
  );
}

/**
 * 拼一个语音 provider 的 REST 路径（id 形如 `plugin:<pluginId>:<id>`，必须整段编码）。
 *
 * 调用点共用这一份（web 端 api / 设置页 / 服务端路由），免得哪一处忘了 encode
 * 就把 id 里的 `:` 拆成多段路径。
 *
 * @param suffix 追加的子路径（`'test'` → `…/providers/<id>/test`）
 */
export function speechProviderPath(id: string, suffix?: string): string {
  const base = `/api/speech/providers/${encodeURIComponent(id)}`;
  return suffix ? `${base}/${suffix}` : base;
}

/** 拼一个语音合成 provider 的 REST 路径（与 `speechProviderPath` 同款） */
export function ttsProviderPath(id: string, suffix?: string): string {
  const base = `/api/tts/providers/${encodeURIComponent(id)}`;
  return suffix ? `${base}/${suffix}` : base;
}

/** 统一的错误体（HTTP 状态码 + 这条消息） */
export interface ApiErrorBody {
  error: string;
}

export interface HealthInfo {
  name: string;
  version: string;
  /** 是否已配置任何模型（web/cli 用来提示「先配模型」） */
  hasModels: boolean;
  workspaceCount: number;
  conversationCount: number;
  /** 技能目录扫到几个（顺便当自检） */
  skillCount: number;
}

/**
 * worktree 标识：单层目录名，首字符必须是字母或数字，其余允许 `-` `_` `.`。
 * **前后端共用同一份**（新建弹窗的即时校验与服务端兜底必须是同一个规则）。
 */
export const WORKTREE_IDENTIFIER_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** 模型请求失败后的自动重试次数缺省值 */
export const DEFAULT_MAX_RETRIES = 2;

/** 「不限次数」的重试设置值：设置里填 0 = 一直重试 */
export const UNLIMITED_RETRIES = 0;

/**
 * 取生效的「模型请求重试次数上限」。
 *
 * `0 = 不限制`（返回 `Infinity`，一直重试）；其余按非负整数四舍五入。
 * 缺省 = `DEFAULT_MAX_RETRIES`。只对**可重试的请求错误**（网络中断 / 上游空响应）生效，见 @fizz/agent。
 */
export function resolveMaxRetries(override?: number): number {
  const n = override ?? DEFAULT_MAX_RETRIES;
  const rounded = Math.max(0, Math.round(n));
  return rounded === UNLIMITED_RETRIES ? Number.POSITIVE_INFINITY : rounded;
}

/** 同一批 tool-call 最多同时执行几个的缺省值（也是设置页的初始值） */
export const DEFAULT_TOOL_CALL_CONCURRENCY = 3;

/** 下限：1 = 同一批工具调用完全串行 */
export const MIN_TOOL_CALL_CONCURRENCY = 1;

/** 上限：引擎自己的默认并发就是 10，再高没有收益、只会更容易压垮工具 */
export const MAX_TOOL_CALL_CONCURRENCY = 10;

/**
 * 收敛「工具调用并发数」：非数字 / 越界一律夹到 [1, 10]，缺省 = 3。
 *
 * 这是**每步**的上限，不是一轮对话的总工具数：模型一步返回 20 个 tool-call 时，
 * 服务端也只会同时跑这么多个，其余排队。
 */
export function resolveToolCallConcurrency(override?: number): number {
  const n =
    typeof override === "number" && Number.isFinite(override)
      ? Math.round(override)
      : DEFAULT_TOOL_CALL_CONCURRENCY;
  return Math.min(
    MAX_TOOL_CALL_CONCURRENCY,
    Math.max(MIN_TOOL_CALL_CONCURRENCY, n),
  );
}

/**
 * 一轮对话里最多跑多少步的缺省值（1 步 = 一次模型请求 + 一轮工具执行）。
 *
 * 取 80：正常任务（读几个文件 → 改 → 验证）十几步就够，80 留了充足余量；
 * 而 500 是「几乎不设限」—— 一旦模型陷入反复重试，就能把整个窗口烧掉
 * （每步都要重发全量上下文，第 N 步的成本是第 1 步的 N 倍）。
 *
 * 它是**缺省值**、不是硬上限：设置 → AI → 偏好里可以按自己的任务调（见 `resolveMaxSteps`）。
 * 常量放在契约里，是因为设置页（浏览器）与 agent 运行时（服务端）要读同一个数 ——
 * 客户端不能 import `@fizz/agent`（会把整个运行时拖进包里）。
 */
export const DEFAULT_MAX_STEPS = 80;

/** 下限：至少 1 步（0 步 = 这一轮什么都不做） */
export const MIN_MAX_STEPS = 1;

/** 上限：再高与「不设限」无异，只是把烧窗口的时间拖长 */
export const MAX_MAX_STEPS = 1000;

/**
 * 收敛「工具步数上限」：非数字 / 越界一律夹到 [1, 1000]，缺省 = `DEFAULT_MAX_STEPS`。
 *
 * ⚠️ 这是**一轮**的上限，不是整个会话：用户追问一句就是新的一轮、预算重新开始。
 */
export function resolveMaxSteps(override?: number): number {
  const n =
    typeof override === "number" && Number.isFinite(override)
      ? Math.round(override)
      : DEFAULT_MAX_STEPS;
  return Math.min(MAX_MAX_STEPS, Math.max(MIN_MAX_STEPS, n));
}

/**
 * 运行中插话把一轮助手回复切成多段时，**后继各段**的落盘 id。
 *
 * 以「那条插话 user 消息的 id」为键、而不是用序号，是刻意的：插话消息的 id 两端本来就
 * 共享 —— 服务端在 `POST /api/chat/steer` 里生成，客户端从响应体与随后的 `user-injected`
 * 事件里各拿到一次。用序号的话两端还得对「哪些边界产出了非空段」达成一致（服务端遇到
 * 空段会跳过不落盘），一次错位后面全错；用 id 作键则每段各算各的，天然对齐。
 *
 * ⚠️ **两端必须调同一个函数**（服务端落盘 = `chat-turn.ts` 的 persistAssistant，
 * 客户端建占位 = `conversation.ts` 的 `user-injected` 分支），否则插话轮次照样重挂载。
 */
export function assistantSliceId(
  baseId: string,
  steerMessageId: string,
): string {
  return `${baseId}-s@${steerMessageId}`;
}

/**
 * ACP agent 的身份判据：**命令 + 参数**。
 *
 * 名称只是给人看的，不参与判重（改个名还是同一个 agent）；命令或参数任一不同就是
 * 另一个 agent（比如同一个 CLI 带不同 `--profile`）。
 *
 * 服务端「不让重复添加」与设置页的「已添加」标记共用这一个函数 —— 两边各写一套
 * 迟早会跑偏（一边判重一边不认，用户看到的就是「点不动但也没提示」）。
 */
export function acpAgentKey(agent: {
  command: string;
  args?: string[];
}): string {
  return JSON.stringify([agent.command.trim(), ...(agent.args ?? [])]);
}


/** 单个附件的大小上限：10MB（base64 解码后按字节判） */
export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/**
 * 允许上传的 MIME **精确集合**（不是 `image/*` 前缀）：刻意排除 `image/svg+xml` ——
 * SVG 可以内嵌 `<script>`，而 GET 路由在公开白名单里（`<img>` 带不了鉴权头），
 * 直出 SVG 等于自己开 XSS 面。
 */
export const UPLOAD_EXT_BY_MIME: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/plain": "txt",
  "text/markdown": "md",
  "text/csv": "csv",
  "application/json": "json",
};

export const UPLOAD_ALLOWED_MIME: ReadonlySet<string> = new Set(Object.keys(UPLOAD_EXT_BY_MIME));

export const UPLOAD_IMAGE_ACCEPT = ".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif";

export const UPLOAD_DOCUMENT_ACCEPT = ".docx,.txt,.md,.markdown,.csv,.json,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown,text/csv,application/json";

/** 浏览器可能不给 MIME，或把 DOCX / CSV 标成 ZIP / Excel；只按已知扩展名兜底。 */
export function normalizeUploadMediaType(name: string, mediaType: unknown): string | null {
  const mime = typeof mediaType === "string" ? mediaType.split(";")[0].trim().toLowerCase() : "";
  const dot = name.lastIndexOf(".");
  const ext = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  const byExtension = ext === "jpeg" ? "image/jpeg" : ext === "markdown" ? "text/markdown"
    : Object.entries(UPLOAD_EXT_BY_MIME).find(([, value]) => value === ext)?.[0];
  if (mime === "text/x-markdown" && (ext === "md" || ext === "markdown")) return "text/markdown";
  if (mime === "application/vnd.ms-excel" && ext === "csv") return "text/csv";
  if ((!mime || mime === "application/octet-stream" || (mime === "application/zip" && ext === "docx")) && byExtension) return byExtension;
  if (mime === "text/plain" && byExtension && ["text/markdown", "text/csv", "application/json"].includes(byExtension)) return byExtension;
  return isUploadAllowedMime(mime) ? mime : null;
}

/** 这些文档先提取文字；图片以外的二进制文件不再接受上传。 */
export function isTextDocumentMime(mediaType: string): boolean {
  return ["text/plain", "text/markdown", "text/csv", "application/json",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(mediaType);
}

export function isUploadAllowedMime(mediaType: string): boolean {
  return UPLOAD_ALLOWED_MIME.has(mediaType);
}

/**
 * 单次上传到工作区的文件大小上限：20MB（base64 解码后按字节判）。
 *
 * 比对话附件的 10MB 宽：这里的用途是「把本机的文件搬进工作区」（截图 / 素材 / 压缩包），
 * 不是喂给模型。base64 会让请求体大 1/3，20MB → ~27MB JSON 体，一次性传输。
 */
export const FS_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;

/**
 * 工作区文件分片上传的单片字节数（原始字节）。超过 `FS_UPLOAD_MAX_BYTES` 的文件
 * 客户端自动改走 `workspaceFileUploadChunk`，单片 base64 后约 5.3 MiB。
 */
export const FS_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * 单次分片请求携带的字节数（上传一片、下载一段都是它）。
 *
 * ⚠️ 它是**分片粒度**，不是大小上限 —— 文件多大都能传。旧有的 `SFTP_UPLOAD_MAX_BYTES`
 * （100MB）已经删除：那条线是被「一条请求传整份 + JSON + base64」逼出来的，
 * 分片之后它就没有存在理由了。
 *
 * 4MB 的取法：base64 后约 5.3MB 的请求体，两端峰值内存各只多这一片的量级；
 * 再大则单请求的编解码停顿开始能被看见，再小则往返次数白涨。
 *
 * 服务端只按它校验**单片**上限（挡畸形请求），不限制总量。
 */
export const SFTP_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * 用户消息的 parts 拼装：**file parts 在前、text part 在后**（附件展示在文本上方，
 * 与 ainav 交互一致；模型 content 顺序同理）。客户端乐观消息与服务端落盘共用这一份，
 * `text` 为空串也照放 text part —— 落盘形状稳定（file-only 轮次不会凭空少一个 part）。
 */
export function buildUserParts(
  text: string,
  files?: UploadFileRef[],
): AgentMessagePart[] {
  return [
    ...(files ?? []).map((f) => ({
      type: "file" as const,
      url: f.url,
      mediaType: f.mediaType,
      name: f.name,
    })),
    { type: "text" as const, text },
  ];
}

/**
 * 文件管理器分片上传的**单片字节数**。
 *
 * 一次性把整个文件 base64 塞进 JSON 只在小文件上成立：700MB 的文件会变成近 1GB 的
 * 单个字符串，超过 V8 的字符串上限（约 5 亿字符），`FileReader` / `JSON.stringify`
 * 直接失败；就算勉强发出去，服务端也要把整份内容读进内存。所以大文件一律切片。
 */
export const FM_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * 一次性上传（`/api/files/upload`）的字节上限：超过它客户端改走分片（`uploadChunk`），
 * 服务端也按这个数拒绝 —— 否则一个误传的 GB 级文件会让两边各咬出一块大内存。
 */
export const FM_UPLOAD_INLINE_MAX_BYTES = 8 * 1024 * 1024;

/** 文件管理器的 HTTP 入口（路径常量集中在这里，避免前后端各拼一份） */
export const FILES_API = {
  /** GET `?path=<abs>` → `FmListResult`（`path` 缺省 = 主目录） */
  list: '/api/files/list',
  /** GET → `FmRootsResult`（主目录 / 盘符 / 常用位置） */
  roots: '/api/files/roots',
  /** GET `?path=` → `FmEntry`（单条属性，属性弹窗用） */
  stat: '/api/files/stat',
  /** GET `?path=` → `FmReadResult`（文本按 utf8，二进制给 base64） */
  read: '/api/files/read',
  /** GET `?path=` → 原始字节（图片 / 视频 / PDF 预览，支持 Range） */
  content: '/api/files/content',
  /** GET `?path=` → 附件下载（文件原样吐，目录现场打 zip） */
  download: '/api/files/download',
  /** POST `FmOpInput` → `FmOpResult`；或 `FmOperationTaskInput` → `FmOperationTaskResult`（202，整批后台执行） */
  op: '/api/files/op',
  /** POST `FmUploadInput` → `FmOpResult`（**JSON + base64**，禁止 multipart，见 AGENTS.md） */
  upload: '/api/files/upload',
  /** POST `FmUploadChunkInput` → `FmOpResult`（分片上传：客户端串行发，单片上限 `FM_UPLOAD_CHUNK_BYTES`） */
  uploadChunk: '/api/files/upload/chunk',
  /** POST `FmDownloadUrlInput` → `FmDownloadUrlResult`（服务端按链接下载到指定目录） */
  downloadUrl: '/api/files/download-url',
  /** GET → `FmTrashResult`（回收站清单） */
  trash: '/api/files/trash',
  /** GET `?path=` → `FmArchiveResult`（压缩包内的条目清单） */
  archive: '/api/files/archive',
} as const
