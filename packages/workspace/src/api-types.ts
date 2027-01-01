/**
 * 工作区 / 会话 / 模型 / 用量 / 认证 / SSH / SFTP / 终端 / 文件管理器 / 应用日志的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用（编译期擦除，不拖入 Node 实现）。
 */
import type { AcpConfigOptionsState, AcpModesState, AcpPermissionMode, AcpThoughtLevelState } from '@fizz/acp/session-types'
import type { AgentBackend, AiApiStyle, AiModelConfig, AiModelEntry, AiProviderKind, AiReasoningEffort } from './model-settings'
import type { ModelAuthMode } from './model-oauth'
import type { AgentChatMessage, AgentFsEntry, AgentFsFile, FileLinkInfo, LocalLinkMetadata, QueuedMessage } from './message-types'
import type { AgentConversation } from './conversation-types'
import type { AgentWorkspace, RemoteWorkspaceRef } from './workspace-types'
import type { BrowserSettings } from './browser-types'
import type { ContainerProjectConfig } from './container-types'
import type { FmExtractOptions } from './archive'
import type { AppLogEntry, AppLogNamespace, AppLogScope } from './app-log'

/** 密码验证成功后，启用双重验证的服务器只签发短期登录挑战。 */
export type LoginResult = { token: string } | { challenge: string };

export interface TotpStatus {
  available: boolean;
  hasPassword: boolean;
  enabled: boolean;
  recoveryRemaining: number;
  /** 刚通过恢复码登录的当前会话，可在核对密码后换绑。 */
  canReplace: boolean;
}

export type TotpAction = 'bind' | 'regenerate' | 'disable';

export type TotpInput =
  | { action: TotpAction; password: string; code?: string }
  | { action: 'confirm'; id: string; code?: string };

export interface TotpDraft {
  id: string;
  recoveryCodes: string[];
  /** 仅在绑定时返回，二维码由客户端本地生成。 */
  uri?: string;
}

export type TotpResult = TotpDraft | { ok: true };

/** 每次登录一条，时间戳为毫秒。共享该登录的标签页一起退出。 */
export interface LoginSession {
  id: string
  client: string
  ip: string
  createdAt: number
  lastActiveAt: number
  expiresAt: number
}

export interface LoginSessionsResult {
  sessions: LoginSession[]
  current?: string
}

export type RevokeLoginInput = { action: 'one'; id: string } | { action: 'others' | 'all' | 'current' }

/** `POST /api/auth/password` 的请求体 */
export interface ChangePasswordInput {
  /**
   * 新密码（不能为空）。
   *
   * 刻意**不带旧密码**：单用户系统里「调用方已登录」就足够证明身份（web 带 JWT，
   * 桌面端走进程内直连），再要一次旧密码只会把忘了密码的用户卡死。
   */
  newPassword: string;
  /** 已开启双重验证时必须提供。 */
  code?: string;
}

/** `POST /api/auth/password` 的成功应答 */
export interface ChangePasswordResult {
  ok: true;
}

/**
 * 创建 / 更新模型配置。`apiKey` 只在写入时传；读回来一律是掩码，
 * 只是想改别的字段时不要传它（服务端会保留原 key）。
 */
export interface ModelInput {
  id?: string;
  name: string;
  kind: AiProviderKind;
  /** 认证方式；缺省 = apiKey（编辑时缺省 = 保留原方式） */
  authMode?: ModelAuthMode;
  /** OAuth 厂商 id（authMode === 'oauth' 时必填） */
  oauthProvider?: string;
  /**
   * 该配置下的模型清单（**多个**）：同一网关 + 同一 key 的多个模型共用一个配置。
   * 每个条目带自己的 `contextWindow` / `settings`，整份替换语义（不传 = 清空）。
   *
   * **字段本身必传，但可以为空数组**：允许「先把网关 / key 建好、模型之后再补」，
   * 也允许把模型全删光。空清单的配置不能用于对话。
   */
  models: AiModelEntry[];
  baseURL?: string;
  apiStyle?: AiApiStyle;
  apiKey?: string;
  temperature?: number;
  maxTokens?: number;
  contextMessages?: number;
}

/** 返回给客户端的模型配置：**永远不含明文 apiKey / OAuth 凭据** */
export type ModelView = Omit<AiModelConfig, "apiKey" | "oauthStore"> & {
  hasApiKey: boolean;
  /** OAuth 配置：该厂商当前是否已登录（凭据仍在服务端） */
  oauthSignedIn?: boolean;
  /**
   * 插件注册的模型配置：
   * - `readOnly` = 设置页里不能编辑 / 删除 / 增删模型（真源在插件，改插件才会变）；
   * - `sourceName` = 插件显示名（设置页标「来自插件」）；
   * - `pluginId` = 插件清单 id（设置页据此直达该插件的设置详情页）。
   */
  readOnly?: boolean;
  source?: "plugin";
  sourceName?: string;
  pluginId?: string;
};

/**
 * 「从上游拉模型」的入参：草稿配置，或带配置 id 的编辑草稿。
 *
 * `apiKey` 可空 —— 本地网关（Ollama / vLLM）大多不校验；真需要 key 的上游会回 401，
 * 那时如实把上游的状态码与消息透出来，别吞成「拉取失败」。
 */
export interface UpstreamModelsInput {
  /** 已保存的配置 id；apiKey 留空时由服务端读取原密钥，不返回给客户端 */
  id?: string;
  kind: AiProviderKind;
  baseURL?: string;
  apiKey?: string;
}

/** 上游模型清单（已排序去重）。拉不到就是抛错，不用空数组假装成功。 */
export interface UpstreamModelsResult {
  models: string[];
}

export interface WorkspaceInput {
  id?: string;
  name?: string;
  /** 项目图标 data URL；`null` = 清除 */
  iconData?: string | null;
  /** 服务端可见的绝对路径（服务端只允许访问显式登记过的目录） */
  path: string;
  /** 工作区默认后端（会话未显式指定时使用）；桌面端桥接时透传 */
  backend?: AgentBackend;
  /** 标记为 worktree 项目（由创建 worktree 的流程置位，侧栏据此嵌套展示） */
  isWorktree?: boolean;
  /** worktree 项目的父项目（源工作区）id */
  parentWorkspaceId?: string;
  /**
   * 容器型项目配置（有这个字段就是容器型项目）。
   *
   * ⚠️ `addWorkspace` 是**逐字段重建整条记录**，重命名 / 重新登记都走它；
   * 那边必须把这个字段原样带过去，否则容器型项目会静默降级成普通项目。
   */
  container?: ContainerProjectConfig;
  /**
   * 远端工作区：目录在指定 SSH 主机上，`path` 是远端 POSIX 绝对路径。
   * 与本机的 worktree / 容器互斥。
   */
  remote?: RemoteWorkspaceRef;
}

/** 重命名工作区（PATCH /api/workspaces/:id） */
export interface WorkspaceRenameInput {
  name: string;
}

/**
 * 更新工作区设置（PATCH /api/workspaces/:id）：改名与改图标共用这一个端点。
 * 两者至少给一个；`iconData` 传 `null` / 空串表示清除图标。
 */
export interface WorkspaceUpdateInput {
  name?: string;
  iconData?: string | null;
}

/**
 * 移除工作区的入参（DELETE /api/workspaces/:id，可空 body）。
 *
 * 默认**只摘记录**：工作区及其全部会话从列表里清掉，磁盘上的目录一个字节都不动。
 * 对 worktree 项目可以额外勾选「同时删除 git worktree」——服务端会用
 * `git worktree remove --force` 连带删掉 `<项目>/.worktree/<标识>` 目录（分支保留，
 * 改动的提交还找得回来）。
 */
export interface WorkspaceDeleteInput {
  /** 连磁盘上的 worktree 目录一起删；只对 worktree 项目有效，别的项目忽略这个字段 */
  deleteWorktree?: boolean;
}

/**
 * 「从 Git 导入」项目：服务端把远端仓库克隆到指定目录并登记成工作区。
 *
 * 克隆是服务端行为（跑 Agent 那台机器上执行 `git clone`），目录名缺省从 URL 推导
 * （取最后一段、去 `.git`），目标已存在时拒绝。
 *
 * 这趟克隆在服务端**同时是一条后台任务**（见 `BackgroundTaskView`）：渲染端可以边等边看，
 * 也可以中途「转到后台」——任务照跑，进度落到状态栏的任务列表里。
 */
export interface WorkspaceCloneInput {
  /** 仓库地址（https / ssh / git@…；服务端拒绝以 `-` 开头或含换行的串） */
  url: string;
  /** 克隆到的**父目录**（服务端可见的绝对路径），仓库目录建在它下面 */
  parentDir: string;
  /** 目标目录名（也是项目展示名）；缺省从 URL 推导 */
  name?: string;
  /**
   * 后台任务的 id：渲染端生成（`crypto.randomUUID()`）后，这一个 id 就是三件事的句柄 ——
   * 取消（`POST /api/background-tasks/:id/cancel`）、转到后台
   * （`POST /api/background-tasks/:id/detach`）、以及状态栏里那一行。
   *
   * 为什么不靠断连接来取消：desktop 的 IPC 桥**不转发 `AbortSignal`**（只有 SSE 有），
   * 连接断开与「用户点了取消」不可区分。显式 id 是两端唯一可靠的通道。
   */
  cloneId?: string;
  /** 一开始就只登记成后台任务、立刻回包（不等克隆）。缺省 false = 请求方在这条请求上等结果 */
  background?: boolean;
}

/**
 * 「从 Git 导入」的结果。三种都是**正常结局**，服务端一律回 200 —— 调用方按形状分流，
 * 不必靠状态码猜（取消不该被当成错误弹红条）。
 */
export type WorkspaceCloneResult =
  | AgentWorkspace
  | { canceled: true }
  | { detached: true; taskId: string };

/**
 * 一个目录项（服务端目录浏览用；只列目录，不含文件）。
 * `path` 一律是服务端上的**绝对路径**。
 */
export interface FsDirEntry {
  name: string;
  path: string;
}

/**
 * `GET /api/fs/dirs` 应答：当前目录 + 上级 + 可跳转的根 + 子目录。
 *
 * 给 web 端「选一个服务端上的目录当工作区」用 —— 浏览器碰不到服务端的文件系统，
 * 只能让 server 列给我们看（见 `apps/server/src/routes/fs.ts`）。
 */
export interface FsDirsResult {
  /** 当前目录的绝对路径 */
  path: string;
  /** 上级目录；null = 已经在根（如 `C:\` 或 `/`） */
  parent: string | null;
  /** 可跳转的根：Windows 是各盘符，POSIX 是 `/` */
  roots: FsDirEntry[];
  /** 当前目录下的子目录 */
  entries: FsDirEntry[];
}

/**
 * `POST /api/fs/dirs` 请求体：在 `parent` 下建一个名叫 `name` 的文件夹。
 *
 * `name` 只允许**单层目录名**（不含 `/` `\` `:` 与 NUL，不能是 `.` / `..`）——
 * 服务端会再校验一遍，别指望前端拦得住。
 */
export interface FsMkdirInput {
  /** 父目录绝对路径（就是 `FsDirsResult.path`） */
  parent: string;
  /** 新文件夹名字（单层，不带路径） */
  name: string;
}

/** `POST /api/fs/dirs` 应答：新建出来的绝对路径（前端建完直接进去） */
export interface FsMkdirResult {
  path: string;
}

/**
 * `POST /api/workspaces/:id/files/mkdir` 请求体：在**工作区内**建一个文件夹。
 *
 * 与 `FsMkdirInput`（服务端本机绝对路径）分开：远端工作区的目录在另一台机器上，
 * 这条路由只认相对工作区根的路径。应答 `{ path }` 也是相对路径。
 */
export interface FsWorkspaceMkdirInput {
  /** 父目录的**工作区相对路径**（空串 / 缺省 = 工作区根目录） */
  parent?: string;
  /** 新文件夹名字（单层，不带路径） */
  name: string;
}

/** GET /api/workspaces/:id/files?dir=... 应答：目录项列表 */
export interface FsListResult {
  entries: AgentFsEntry[];
  /**
   * 单目录条目数超过服务端上限、只返回了前一批。
   *
   * **必须透给界面**：悄悄少列一半，用户只会以为「我的文件不见了」—— 这种缺失没有
   * 任何报错、也没法自证，只能靠这面旗子说一句「目录太大，没列全」。
   */
  truncated?: boolean;
}

/** GET /api/workspaces/:id/files/read?path=... 应答：文件内容 */
export interface FsReadResult extends AgentFsFile {}

/**
 * 文件搜索的一条命中（`@` 点名浮层用）。
 *
 * `path` 是**相对工作区根**的路径（'/' 分隔），与文件面板里文件标签用的路径同一套语义 ——
 * 点名片点一下就能直接 `openFileTabOf(panelKey, path)`，不需要再拼根目录。
 */
export interface FsSearchHit {
  path: string
  /** 最后一段（文件名 / 目录名）：列表与点名片上显示的就是它 */
  name: string
  /**
   * 文件还是目录。
   *
   * `@` 浮层同时列两者（敲 `@src` 要能点到文件夹），图标按它区分：
   * 目录画文件夹，文件按扩展名。路径本身不带尾斜杠，只能靠这个字段判。
   */
  kind: 'file' | 'dir'
}

/** GET /api/workspaces/:id/files/search?q=... 应答 */
export interface FsSearchResult {
  entries: FsSearchHit[]
  /** 索引本身不完整；即使没有命中，也不能断言工作区里没有。 */
  indexTruncated?: boolean
  /**
   * 还有命中没返回（结果数到顶 / 遍历条目数到顶）。
   *
   * 与 `FsListResult.truncated` 同一条理由：静默截断等于「我明明有这个文件，搜不到」，
   * 必须透给界面说一句「只显示了前 N 个」。
   */
  truncated?: boolean
}

/** 正文搜索的一条命中行（`line` 从 1 开始；`text` 已 trimEnd、可能被截断） */
export interface FsContentSearchHit {
  line: number
  text: string
}

/** 正文搜索里一个命中的文件；`path` 是相对工作区根的路径（'/' 分隔） */
export interface FsContentSearchFile {
  path: string
  hits: FsContentSearchHit[]
}

/** GET /api/workspaces/:id/files/content-search?q=... 应答 */
export interface FsContentSearchResult {
  files: FsContentSearchFile[]
  /**
   * 命中总数到上限、只返回了前一批。
   *
   * 与 `FsSearchResult.truncated` 同一语义：静默截断会让用户以为「就这么多」，
   * 界面要明确说「结果较多，仅显示前 N 处」。
   */
  truncated?: boolean
}

/**
 * POST /api/workspaces/:id/files/upload 的请求体。
 *
 * 与写文件（`{ path, content }`）分开是必须的：content 是字符串、服务端按 utf8 落盘，
 * 二进制会坏掉；这里按 base64 收字节。协议与 `/api/uploads` 一致（JSON + base64，
 * 不用 multipart），前端两端同一套代码。
 */
/**
 * `POST /api/workspaces/:id/scaffold` 的请求体：**按 kind 造一份模板文件**。
 *
 * 与写文件的区别（都是刻意的，不是重复）：
 * - 写文件是「给已知路径写已知内容」，本接口是「按类型生成骨架」—— 内容由服务端出，
 *   前端不传正文（传了也会被忽略，避免两种真相）；
 * - 本接口会 `mkdir` 中间目录，且**已存在一律 409、绝不覆盖**（覆盖是破坏性的，
 *   那种操作应该由用户在编辑器里明确做，而不是敲个斜线命令就没了）。
 */
export interface FsScaffoldInput {
  kind: "skill" | "agents";
  /**
   * 技能名（`kind: 'skill'` 必填）：小写字母 / 数字 / `-` / `_`，同时是**目录名**。
   *
   * 校验在服务端（`skillDirName`）：目录名非法会让技能**扫不出来**（扫描按目录名推导
   * 名称），所以宁可在这里拒掉，也不要生成一个静默失效的技能。
   */
  name?: string;
  /** 一句话说明（`kind: 'skill'`）：写进 SKILL.md 的 `description`，模型据此决定要不要用它 */
  description?: string;
}

/** `POST /api/workspaces/:id/scaffold` 的应答 */
export interface FsScaffoldResult {
  /** 相对工作区根的落点（`.fizz/skills/x/SKILL.md` / `AGENTS.md`） */
  path: string;
  /** 绝对路径（提示语里要给用户看绝对路径，他要在文件系统里找） */
  abs: string;
  /** 人话提示：落成之后该知道什么（如「下一轮对话生效」） */
  note: string;
}

export interface FsUploadInput {
  /** 目标路径（相对工作区根，**含文件名**）：`docs/a.png`、`a.png` */
  path: string;
  /** 文件字节的 base64 */
  dataBase64: string;
  /**
   * 目标已存在时是否覆盖。缺省 false —— 服务端回 **409**，把「要不要覆盖」交给用户
   * 拍板（面板据此弹确认框），绝不静默盖掉同名文件。
   */
  overwrite?: boolean;
}

export interface FsUploadChunkInput {
  /** 目标路径（相对工作区根，**含文件名**） */
  path: string;
  /** 分片序号，从 0 起连续递增；0 = 截断创建，其余 = 追加 */
  index: number;
  /** 这一片字节的 base64（单片不超过 FS_UPLOAD_CHUNK_BYTES；0 字节文件首片为空串） */
  dataBase64: string;
  /** 文件总字节数：最后一片落地后按它核对大小 */
  totalBytes: number;
  /** 是否最后一片 */
  last: boolean;
  /** 同名文件已存在时是否覆盖（只在 index 0 判，缺省 false -> 409） */
  overwrite?: boolean;
}

export interface ConversationInput {
  id?: string;
  workspaceId: string;
  title?: string;
  backend?: "builtin" | "acp";
  configId?: string;
  /** `builtin` 后端下选中的上游模型（`AiModelConfig.models` 的一项） */
  modelId?: string;
  /** 内置 Agent 会话单独设置的上下文窗口；缺省 = 跟随模型窗口上限。 */
  contextWindow?: number;
  /** 内置 Agent 的思考强度（Pi thinking level，缺省 = off）；ACP 会话忽略 */
  reasoningEffort?: AiReasoningEffort;
  /**
   * ACP 会话绑定：导入 agent 侧既有会话（`session/list` 里的一项）时带上它的
   * sessionId。创建后由服务端在 `session/new` 时回填，客户端不用管。
   */
  acpSessionId?: string;
  /**
   * 创建 ACP 会话时一并落下的运行态快照（服务端 `session/new` 的产物）。
   * 普通 web 创建不用传 —— 服务端会自己 `session/new` 后写入；导入既有会话时可带。
   */
  acpModes?: AcpModesState;
  acpThoughtLevel?: AcpThoughtLevelState;
  /** 导入既有会话时可带上的通用配置项快照（`session/new` / `load` 的产物） */
  acpOptions?: AcpConfigOptionsState;
  /** ACP 会话的权限答复策略（缺省 `confirm`）；见 `AcpPermissionMode` */
  acpPermissionMode?: AcpPermissionMode;
  /**
   * 创建时就定下这个会话允许使用哪些 MCP server（`McpServerConfig.id`）。
   * 缺省 / 空 = 全不选（存量会话天然落在这里）。之后由 `ConversationTargetInput` 改选。
   */
  mcpServerIds?: string[];
  /**
   * 创建时就定下这个会话的浏览器偏好（总开关 + 来源）。缺省 = 用全局默认
   * （新会话的默认值）。之后由 `ConversationTargetInput` 改选。
   */
  browserSettings?: BrowserSettings;
  /** 协作开关（按会话）：打开后允许把任务派给终端 CLI agent worker；缺省关闭 */
  collaborationEnabled?: boolean;
  /**
   * 一次性覆盖消息（桌面端桥接用「渲染端为真值」的整体保存）。
   * 不传 = 沿用已有消息；传了 = 整体替换。普通 web/cli 创建会话时不要传。
   * ACP 时间线由服务端维护；客户端传入的 messages 被忽略，避免覆盖多 Agent 历史。
   */
  messages?: AgentChatMessage[];
  /**
   * 「跑完了还没被点开」标记（见 `AgentConversation.unseen`）。
   *
   * 只有定时任务那条链路会传 `true`；**不传 = 沿用已有**（`saveConversation` 是整体重建
   * 对象，不带这个字段就会在「改标题 / 存消息」时把红点弄丢），清标记请走
   * `POST /api/conversations/:id/seen`，不要靠传 `false`。
   */
  unseen?: boolean;
}

/** 视图历史同步；游标校验已下载窗口，编辑或删除会使窗口失效。 */
export interface ConversationHistorySync {
  cursor: string;
  start: number;
  total: number;
  mode: "reset" | "append" | "prepend";
}

export type ConversationHistoryResult = AgentConversation & { historySync?: ConversationHistorySync };

/** 会话列表不带消息体（消息可能很大，列表只要元信息） */
export type ConversationSummary = Omit<AgentConversation, "messages"> & {
  messageCount: number;
};

/** 渲染端指定任务身份；取消走既有后台任务接口，不依赖 HTTP / IPC 连接断开。 */
export interface ConversationSearchInput {
  id: string;
  keyword: string;
  limit?: number;
}

export interface ConversationSearchStarted {
  taskId: string;
}

/**
 * 一条会话搜索结果。
 * 刻意只回摘要与命中片段，不回整条消息，供用户识别并定位会话。
 */
export type ConversationSearchHit =
  | {
      conversationId: string;
      title: string;
      workspaceId: string;
      messageCount: number;
      updatedAt: number;
      /**
       * 是否已归档。**搜索照旧能搜到归档会话** —— 归档是「收起来」不是「消失」，
       * 而用户找回旧会话时最指望的就是搜索；UI 据此给结果打个标记。
       */
      archived?: boolean;
      /** 标题命中：没有具体的消息可定位 */
      where: "title";
    }
  | {
      conversationId: string;
      title: string;
      workspaceId: string;
      messageCount: number;
      updatedAt: number;
      archived?: boolean;
      where: "message";
      /** 命中的那条消息 id（跳过去并定位到它） */
      messageId: string;
      role: "user" | "assistant";
      /** 命中处的文本片段（已截断并居中到命中点） */
      snippet: string;
    };

export interface ConversationDetail extends AgentConversation {}

/** 删除单条消息（DELETE /api/conversations/:id/messages/:messageId）后返回的会话 */
export type MessageDeleteResult = ConversationDetail;

/** 重命名会话（PATCH /api/conversations/:id） */
export interface ConversationRenameInput {
  title: string;
}

/** 会话分叉（POST /api/conversations/:id/fork）：以该条消息（含）为终点签出新会话 */
export interface ForkInput {
  /** 含该条；不传 = 完整历史（侧栏签出）。 */
  upToMessageId?: string;
  /**
   * 分叉出的新会话挂在**哪个工作区**下；缺省 = 原会话的工作区。
   *
   * 给「签出 + 新建 worktree」用：客户端先 `POST /api/workspaces/:id/worktree`
   * 建好 worktree 项目，再把它的 id 带进来 —— 新会话从此在新工作树里干活，
   * 原工作区一行代码不动。
   */
  workspaceId?: string;
}

/** 分叉成功：返回新会话的 Summary（消息体客户端随后自己 loadMessages） */
export interface ForkResult {
  conversation: ConversationSummary;
}

/**
 * 归档 / 取消归档会话（PATCH /api/conversations/:id/archive）。
 *
 * `archived: true` 落一个 `archivedAt` 时间戳；`false` 清掉它（回到项目树）。
 */
export interface ConversationArchiveInput {
  archived: boolean;
}

/**
 * 置顶 / 取消置顶会话（PATCH /api/conversations/:id/pin）。
 *
 * `pinned: true` 落一个 `pinnedAt` 时间戳；`false` 清掉它（回到按更新时间排队的位置）。
 * 重复置顶会**刷新**时间戳（与终端历史「去重置顶」同一口径）：再点一次 = 钉到最前。
 */
export interface ConversationPinInput {
  pinned: boolean;
}

/**
 * 设置 / 清除会话记住的目标（PATCH /api/conversations/:id/target）。
 * 字段显式传 `null` = 清除该项绑定（界面需要重新选择）；`undefined` = 不动该项。
 * 不存在「回到默认」—— 清除后就是未绑定，服务端会拒绝无绑定的对话轮。
 *
 * ⚠️ 只有 `mcpServerIds` 是**列表**语义：它是全量覆盖（传 `[]` = 一个都不用），
 * 不是「加一个 / 减一个」—— 前端拼好整个新清单再发。
 */
export interface ConversationTargetInput {
  backend?: AgentBackend | null;
  configId?: string | null;
  /** 内置后端：这份配置里选中的上游模型（`AiModelConfig.models` 的一项） */
  modelId?: string | null;
  /** 内置 Agent 会话的实际上下文窗口；`null` = 恢复跟随模型上限。 */
  contextWindow?: number | null;
  /**
   * 内置 Agent 的思考强度。`undefined` = 不动；`null` = 清除（按 Pi 的 off）。
   * ACP 会话忽略本字段。
   */
  reasoningEffort?: AiReasoningEffort | null;
  /**
   * ACP 会话的权限答复策略（`confirm` = 逐次问用户 / `allow` = 应用层自动放行）。
   * 传 `null` = 回到缺省 `confirm`。
   */
  acpPermissionMode?: AcpPermissionMode | null;
  /** 这个会话允许使用的 MCP server id 清单（全量覆盖；`[]` = 全不选） */
  mcpServerIds?: string[] | null;
  /**
   * 这个会话的浏览器偏好（总开关 + 来源）。传 `null` = 清除该项绑定（回落到全局默认）；
   * 注意它是**整体对象**语义（enabled / channel 一起给），不是逐字段 patch。
   */
  browserSettings?: BrowserSettings | null;
  /**
   * 会话协作开关（内置 Agent 挂 worker_* 工具 / ACP 注入 fizz-workers MCP）。
   * `undefined` = 不动；`true` = 开；`false` / `null` = 关。
   */
  collaborationEnabled?: boolean | null;
}

/** ACP 空闲换模型后的完整会话档位；null 明确清除，缺省表示本次未同步。 */
export interface ConversationTargetResult {
  /** 切换 Agent 后的权威目标与运行态；同模型调参时可省略。 */
  conversation?: AgentConversation;
  acpSessionState?: {
    modes: AcpModesState | null;
    thoughtLevel: AcpThoughtLevelState | null;
    /** 通用 configOptions（permission mode / sandbox / multitask 这类） */
    options?: AcpConfigOptionsState | null;
  };
}

/** 队列状态从服务端读取；自动发送与暂停状态不依赖某个浏览器实例。 */
export interface ConversationQueueState {
  items: QueuedMessage[];
  paused: boolean;
  pausedReason: 'failed' | null;
}

/** 单条 / 排序变更均按意图提交。 */
export type ConversationQueueOperation =
  | { type: 'enqueue'; item: QueuedMessage }
  | { type: 'remove'; id: string }
  | { type: 'update'; item: QueuedMessage }
  | { type: 'reorder'; ids: string[] }
  | { type: 'clear' }
  | { type: 'pause'; paused: boolean };

export interface ConversationQueueMutationInput {
  operations: ConversationQueueOperation[];
}

export interface ConversationQueuePumpInput {
  /** 显式发某条队列消息；省略时按队首续发。 */
  id?: string;
  /** 用户主动点「继续 / 发送」时可越过暂停标记。 */
  force?: boolean;
}

export interface ConversationQueuePumpResult {
  started: boolean;
}

/** 一段用量（分组后的小计；字段与 `ConversationUsage` 同构，便于直接相加） */
export interface UsageBucket {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
}

/** 按天分组的一行：`day` 是本地日期 `YYYY-MM-DD` */
export interface UsageByDay extends UsageBucket {
  /** 本地日期 `YYYY-MM-DD`（不是 ISO/UTC —— 晚上跑的活不能算到第二天） */
  day: string;
  /** 这一天有产生用量的会话数 */
  conversations: number;
}

/** 按会话分组的一行 */
export interface UsageByConversation extends UsageBucket {
  conversationId: string;
  title: string;
  workspaceId: string;
  /** 该会话最后一次产生用量的时间（排序键） */
  updatedAt: number;
}

/**
 * 用量汇总结果。
 *
 * ## 为什么只有 token、没有金额
 *
 * 金额折算需要一张**按模型分档的单价表**，而模型配置里没有这个字段。凭模型名猜单价
 * 会得到一个会骗人的数字（用户看到的花费与实际账单对不上，比不显示更糟）。所以这里
 * 只汇总 token —— 它是模型自己上报的客观数字，不依赖任何外部假设。
 * 真要做金额，应该让用户在模型配置里显式填单价（甚至填每百万 token 的价格），
 * 由服务端负责算，而不是内置一张会过期的价目表。
 *
 * ## 数据来源
 *
 * 全部来自会话消息上的 `usage`（每轮结束随消息落盘），因此**只有跑完的轮次会被计入**：
 * 被中止的一轮、上游没上报 usage 的 ACP 会话都不在统计里。这是口径上的已知缺口，
 * 不是 bug —— 与会话头部那个累计条数保持一致才重要（两处数字对不上会让人怀疑）。
 */
export interface UsageSummary {
  /** 全部会话的合计 */
  total: UsageBucket;
  /** 按天（降序，新的在前）；受 `days` 限制 */
  byDay: UsageByDay[];
  /** token 最多的会话（降序）；受 `limit` 限制 */
  byConversation: UsageByConversation[];
  /** 覆盖到的会话总数（含没有任何用量的会话）——分母，用于算「多少会话真的在用」 */
  conversationCount: number;
}

/** 一条已信任的主机密钥（可管理的视图，指纹是公钥派生数据、明文展示） */
export interface TrustedHostKeyView {
  host: string;
  port: number;
  fingerprint: string;
  algorithm: string;
  createdAt: number;
  updatedAt: number;
}

/** 预置 / 更新一条信任：DELETE 时用 host+port 定位；POST 时额外带指纹与算法 */
export interface TrustedHostKeyInput {
  host: string;
  port?: number;
  fingerprint: string;
  algorithm: string;
}

/**
 * 主机密钥确认的答复体：POST `/api/ssh/host-key-check`。
 *
 * 对应服务端 `SshHostKeyCheckEvent.id`；赞成时把信任持久化交给服务端做，
 * 这里只表态，不回传指纹（比对真源永远在服务端）。
 * `remember` 仅 `approved: true` 时有意义：`false` = 仅本次服务运行期有效（不落盘），
 * 缺省 / `true` = 永久信任并保存；旧客户端不传该字段时按永久处理。
 */
export interface HostKeyCheckReplyInput {
  id: string;
  approved: boolean;
  remember?: boolean;
}

/**
 * SSH 建连阶段（客户端据此渲染「连接进度」浮层，参考 dogi 的 `SshConnectCard`）。
 *
 * 单跳序列：`resolving → handshake → authenticating → opening-shell → ready`；
 * 多跳（跳板链）时前四步逐跳重放，`SshConnectProgress.detail` 标注当前在第几跳。
 */
export type SshConnectStage =
  "resolving" | "handshake" | "authenticating" | "opening-shell" | "ready";

/** SSH 连接进度：WS 上以 JSON `progress` 帧下发（不进二进制通道） */
export interface SshConnectProgress {
  stage: SshConnectStage;
  /** 补充说明（跳板链时是「第 N/M 跳：user@host」） */
  detail?: string;
}

/** 远端一个挂载点的磁盘占用（`df -P -B1` 的一行） */
export interface HostDiskUsage {
  /** 挂载点（`/`、`/data`…） */
  mount: string;
  /** 已用（字节） */
  used: number;
  /** 总容量（字节）= 已用 + 可用 */
  total: number;
  /** 已用占比 0–100（取 `df` 自己的 Capacity 列） */
  percent: number;
}

/**
 * 远端主机的一次采样快照。
 *
 * 除 `at` 之外全部来自一条 SSH exec 命令的输出（见服务端 `ssh/host-metrics.ts` 的
 * `COLLECT_CMD`），**没有任何跨平台兜底**：读不到的字段就是 0 / null，不做假数据。
 */
export interface HostMetricsSnapshot {
  /** 采样时间（Date.now()，取的是**服务端**的钟） */
  at: number;
  /**
   * CPU 占用百分比 0–100。
   *
   * ⚠️ **首帧为 null**：占用是「两次采样之间的 CPU 时间差」算出来的，第一次采样没有
   * 基准。长间隔后重连（空闲回收 → 重新连上）同样回到 null，理由见服务端
   * `parseHostMetrics` 的 gap 说明。
   */
  cpuPercent: number | null;
  /** 逻辑核心数（由 `/proc/stat` 的 `cpuN` 行数得出） */
  cores: number;
  /** CPU 型号（`/proc/cpuinfo` 的 `model name`，读不到为空串） */
  cpuBrand: string;

  memTotal: number;
  memUsed: number;
  /** 内存已用百分比 0–100 */
  memPercent: number;
  swapTotal: number;
  swapUsed: number;
  swapPercent: number;

  /** 1 / 5 / 15 分钟平均负载（`/proc/loadavg`） */
  load1: number;
  load5: number;
  load15: number;

  /** 全部非回环网卡合计下行速率（字节/秒，自算） */
  netRxPerSec: number;
  /** 全部非回环网卡合计上行速率（字节/秒，自算） */
  netTxPerSec: number;

  /** 各挂载点占用（已滤掉 tmpfs / overlay 这类伪文件系统） */
  disk: HostDiskUsage[];
  /** 已运行秒数（`/proc/uptime`） */
  uptime: number;

  // ---- 静态（首次采样时随采集命令一起取回，之后不变）----
  hostname: string;
  /** 发行版名（`/etc/os-release` 的 `PRETTY_NAME`，读不到为空串） */
  distro: string;
  /** 内核版本（`uname -r`） */
  release: string;
  /** 架构（`uname -m`） */
  arch: string;
}

/** SSH 主机历史曲线上的一个采样点 */
export interface HostMetricsSample {
  at: number;
  /** 该帧的 CPU 占用（首帧为 0，因为当时算不出来） */
  cpuPercent: number;
  memPercent: number;
  netRxPerSec: number;
  netTxPerSec: number;
}

/**
 * 「这台主机不支持监控」的原因（终态：服务端已停止采集，不会再翻回来）。
 *
 * - `windows`：远端是 Windows（本地终端那边 `platform` 就是这么叫的）；
 * - `other`：远端平台识别出来了但不是 Linux（BSD / macOS…）；
 * - `unavailable`：平台未知且连续多轮采不到有效数据（没有 `/proc`，或 `/proc` 被裁剪）。
 *
 * ⚠️ 前端**不展示**这个原因：状态栏那颗主机监控徽标收到 `unsupported` 后整个撤掉
 * （见 `HostMonitorBadge` 的文件头），不在右下角留一句话。原因留在协议里是因为
 * 排查「这台机器为什么没有监控」时要看的就是它 —— 别以为没人用就删了。
 */
export type HostMonitorUnsupportedReason = "windows" | "other" | "unavailable";

/** `GET /api/ssh/hosts/:id/metrics` 的应答体 */
export interface HostMetrics {
  /**
   * 当前快照。**首帧为 null**（还没采到）—— 远端要现连 SSH + 跑一条命令，第一次轮询
   * 通常来不及，前端显示「读取中…」即可，不必让这个请求阻塞到连上为止。
   */
  snapshot: HostMetricsSnapshot | null;
  /** 近期采样点（升序，旧的在前），用于画曲线 */
  history: HostMetricsSample[];
  /** 采样间隔（毫秒），前端轮询与曲线 x 轴对齐用 */
  sampleIntervalMs: number;
  /** 非 null = 这台主机不支持监控（终态，采集已停） */
  unsupported: HostMonitorUnsupportedReason | null;
  /**
   * 最近一次采集失败的原因（**非终态**，下一帧会重试）。与 `unsupported` 互斥：
   * 有 `unsupported` 时这里是 null。
   */
  error: string | null;
}

/**
 * 终端命令历史的一条记录：用户在终端里按回车提交的那一行。
 *
 * 只记「人敲的命令」—— 落盘分**三份**（三种终端互不相干）：
 * - 会话侧栏里的本机项目终端 → `<项目>/.fizz/terminal-history.json`（每项目一份，随项目走）；
 * - SSH 主机终端 → 数据目录 `ssh-terminal-history.json`（不挂项目，全局一份）；
 * - 「主机与终端」里配的**宿主本机终端** → 数据目录 `local-terminal-history.json`
 *   （不挂项目，全局一份；它是独立功能开出来的终端，与当前项目无关）。
 * 命令预测与终端面板的历史管理都读它。`ts` 是最后一次执行时间（重复执行刷新并置顶）。
 */
export interface CommandHistoryEntry {
  /** 提交的命令行（trim 过，超长截断） */
  cmd: string;
  /** 最后一次执行的时间戳（ms） */
  ts: number;
}

/** 终端命令历史的响应（`/api/workspaces/:id/terminal-history` 与 `/api/terminal/ssh-history` 共用） */
export interface TerminalHistoryData {
  entries: CommandHistoryEntry[];
}

/**
 * 终端 WS 上的 JSON 控制帧（客户端 → 服务端）。
 *
 * 输出**不走 JSON**：PTY 原始字节用 WS 二进制帧直传（保真 + 免 base64），
 * 客户端按 `typeof event.data === 'string'` 区分控制帧与输出。
 *
 * ⚠️ **上行也有二进制帧**：`Uint8Array` 直发（WS 二进制帧）表示「原始输入字节」，
 * 服务端按字节喂给会话 —— 只有 ZMODEM（rz/sz）走这条路（协议帧不能过 UTF-8 编码，
 * 塞进 JSON 还要 base64 膨胀 1/3）。控制帧与它的先后顺序由 WS 保证。
 */
export type TerminalClientMessage =
  | { type: "takeover" | "kill" }
  | { type: "bind"; conversationId: string }
  | { type: "input"; data: string }
  | { type: "resize"; cols: number; rows: number }
  /** 心跳探活：客户端每 10s 发一次，服务端回 `pong`（应用层，撑过代理空闲超时） */
  | { type: "ping" };

/** 终端 WS 上的 JSON 控制帧（服务端 → 客户端）；输出同样是裸二进制帧 */
export interface ConversationTerminal {
  id: string
  cwd: string
  shellId: string | null
  containerWorkspaceId?: string
  containerShell?: string
  sshHostId?: string
  /** 独立本机终端：对应 `kind: 'local'` 的主机配置 id（与 `sshHostId` 互斥） */
  localHostId?: string
  /** CLI agent 终端：对应的 `CliAgentCatalogEntry.id`（在终端里自动启动它） */
  agentId?: string
}

/**
 * 全局保活终端索引项（state-ws 的 `terminalSessions` 快照域）。
 *
 * 所有服务端保活终端（SSH 主机 / 本机终端配置 / 会话侧栏）都是同一种东西，
 * 只是归属不同；状态栏统一面板按 `kind` 分组、按 `ownerId` 找回对应主机或会话。
 */
export interface TerminalSessionSummary {
  id: string
  kind: "ssh" | "local" | "conversation"
  /** 归属 id：ssh / local 是 hostId，conversation 是 conversationId */
  ownerId: string
}

export interface TerminalSessionList {
  limit: number
  used: number
  sessions: TerminalSessionDetail[]
}

export interface TerminalSessionDetail {
  id: string
  label?: string
  startedAt: number
  clients: number
  cwd: string
  shellId: string | null
}

export type TerminalServerMessage =
  | { type: "grid"; cols: number; rows: number }
  | { type: "snapshot"; screen: string; cols: number; rows: number }
  | { type: "control"; writable: boolean; clients: number }
  | { type: "failure"; reason: string }
  | { type: "exit"; exitCode: number }
  /** 对客户端 `ping` 的应答（见 `TerminalClientMessage` 的 `ping`） */
  | { type: "pong" }
  /**
   * SSH 建连进度；保活本机 PTY 也会在就绪和接回时发 ready。
   * 渲染端把它转成 `SshConnectProgress` 回调，连上后浮层收起。
   */
  | ({ type: "progress" } & SshConnectProgress);

/** `POST /api/sftp/realpath` 的请求体：把远端路径解析成绝对路径 */
export interface SftpRealpathInput {
  /** 服务端存的一台 SSH 主机（凭据由服务端解密后建连，明文不下发渲染端） */
  hostId: string;
  /** 待解析的路径；缺省或 `.` = 远端默认工作目录（通常是家目录） */
  path?: string;
}

export interface SftpRealpathResult {
  /** 解析后的绝对路径 */
  path: string;
}

/** `POST /api/sftp/upload/chunk` 的请求体：写一个分片到远端目录 */
export interface SftpUploadChunkInput {
  hostId: string;
  /** 目标目录（绝对路径）；`index === 0` 时服务端逐层创建 */
  dir: string;
  /** 文件名（不含路径分隔符） */
  name: string;
  /**
   * 分片序号，从 0 起、连续递增。
   *
   * `0` = 以 `'w'` 打开（截断创建），其余 = 以 `'a'` 追加。
   * **「同名文件直接覆盖」这条语义就落在 `index === 0` 的 `'w'` 上** ——
   * 若所有分片都用 `'a'`，覆盖会退化成「新内容接在旧尾巴上」。
   *
   * ⚠️ 同一文件的分片请求**必须串行**（见 `API_ROUTES.sftpUploadChunk` 的说明）。
   */
  index: number;
  /**
   * 本片的字节 base64。
   *
   * `index > 0` 时不得为空；零字节文件靠 `index === 0` 的那一片空片把远端文件建出来。
   */
  dataBase64: string;
  /**
   * 本次传输的标识，供 `POST /api/sftp/abort` 取消。
   *
   * 由渲染端生成并随每片一起送，**不能靠「HTTP 请求断了」来推断取消** ——
   * desktop 那条 IPC 桥断开时不一定有信号传回来，而且一次拖入的多个文件要能各自取消。
   */
  transferId?: string;
}

/**
 * `POST /api/sftp/abort` 的请求体：取消一笔进行中的上传。
 *
 * 除 `transferId`（定位在途写流）外还要 `hostId` / `dir` / `name` —— 服务端据此
 * **删掉已写入的半份文件**。分片之后，传了一半的文件是真实存在且内容完整的，
 * 只停流会留下一个「看起来成功」的坏文件。
 */
export interface SftpAbortInput {
  hostId: string;
  dir: string;
  name: string;
  transferId: string;
}

/**
 * `POST /api/sftp/upload/chunk` 的应答。
 *
 * 成功与「被取消」都是 **200**，靠 `ok` / `canceled` 区分 —— 取消不是错误，
 * 用 4xx / 5xx 表达会让客户端得从状态码里反推语义（而且取消常常是客户端先 abort，
 * 服务端的应答它压根读不到，见 `SftpUploadChunkInput.transferId` 的说明）。
 */
export interface SftpUploadChunkResult {
  ok: boolean;
  canceled?: boolean;
}

/**
 * SFTP 文件管理（右击主机 →「SFTP 文件管理」）里的一条远端目录项。
 *
 * 与 dogi 的 `SftpEntry` 同名字段，直接从主进程那份移植过来 —— 渲染端的文件列表
 * 只认这几个字段，换一层运送方式（IPC → HTTP）不必改形状。
 */
export interface SftpEntry {
  /** 文件名（不含上级目录） */
  name: string;
  /** 远端绝对路径（父目录已归一化，可直接喂回 list / remove / rename） */
  path: string;
  isDir: boolean;
  /**
   * lstat 结果是符号链接（`isDir` 此时按 lstat 也是 false，即使链接指向目录）。
   *
   * 文件树用它决定要不要再 `stat` 一次跟随链接问出真实类型；其余消费方可以忽略。
   */
  isSymlink?: boolean;
  /** 仅浏览视图使用，不改变递归操作所依据的 lstat 类型。 */
  linkInfo?: FileLinkInfo;
  /**
   * lstat 的 `st_mode`（含文件类型位）。列表视图用它画 `drwxr-xr-x`；
   * 老服务端可能不带 —— 缺省时界面不显示权限列。
   */
  mode?: number;
  /** 属主 uid（数字；解析成用户名要额外查 /etc/passwd，暂不做） */
  uid?: number;
  /** 属组 gid（同上） */
  gid?: number;
  /** 目录恒为 0；文件取 lstat 的字节数 */
  size: number;
  /** 最后修改时间（毫秒时间戳；取不到时为 0） */
  mtime: number;
}

/**
 * `POST /api/sftp/list` 的请求体：列一个远端目录。
 *
 * ⚠️ 与上传那条路（`SftpUploadChunkInput`）不同，这里**不带 transferId** ——
 * 列目录 / 建目录 / 重命名 / 删除都是「一问一答」的短操作，没有可取消的传输过程。
 * 复制 / 移动会传字节，但它们**不接取消**：这是刻意的收敛，
 * 见 `SftpCopyInput` 的说明。
 */
export interface SftpListInput {
  hostId: string;
  /** 目录绝对路径；服务端会归一化（`//data`、`/data/` 都认） */
  path: string;
}

export interface SftpListResult {
  /** 归一化后的目录路径（渲染端拿它回填路径栏） */
  path: string;
  /** 目录项：目录在前、各自按名排序（排序在服务端做，两端一致） */
  entries: SftpEntry[];
}

/** `POST /api/sftp/mkdir` 的请求体：新建一个目录（**不**递归建中间层） */
export interface SftpMkdirInput {
  hostId: string;
  /** 待创建的目录绝对路径 */
  path: string;
}

/**
 * `POST /api/sftp/rename` 的请求体：重命名 / 移动（同一操作，`to` 带目录就是移动）。
 *
 * `from` / `to` 都是远端绝对路径，服务端归一化后直通 SFTP 的 rename。
 * 跨文件系统的移动由**渲染端**决定先试 rename、失败再走「复制 + 删除」，
 * 不走这里 —— 服务端保持「rename 就是 rename」这一条纯粹的语义。
 */
export interface SftpRenameInput {
  hostId: string;
  from: string;
  to: string;
}

/** `POST /api/sftp/remove` 的请求体：删除文件或目录（目录递归，等价 `rm -rf`） */
export interface SftpRemoveInput {
  hostId: string;
  path: string;
}

/**
 * `POST /api/sftp/copy` 的请求体：远端复制（目录递归；ssh2 原生无 copy，服务端自读自写）。
 */
export interface SftpCopyInput {
  hostId: string;
  from: string;
  to: string;
}

/**
 * `POST /api/sftp/move` 的请求体：远端移动。
 *
 * 服务端优先用 SFTP 原生 rename（同一文件系统内瞬时完成），失败（跨文件系统）时
 * 回退为「复制 + 删除源」。移动**不支持中途取消**：它要么是一次瞬时的 rename，
 * 要么是一段没有用户可感知进度的复制 —— 为它再搭一套 transferId / abort 通道，
 * 复杂度远大于收益（上传那条路带取消，是因为大文件真的会卡在那里传很久）。
 */
export interface SftpMoveInput {
  hostId: string;
  from: string;
  to: string;
}

/** 上述四个「改远端」操作的统一应答：成功即 `{ ok: true }`，失败走 HTTP 错误体 */
export interface SftpMutationResult {
  ok: boolean;
}

/**
 * `POST /api/sftp/download/chunk` 的请求体：读一个远端文件的一段。
 *
 * 返回的是 **base64 字节**（`SftpDownloadChunkResult.dataBase64`），不是流 ——
 * 与上传同一条协议（JSON + base64），渲染端两端同一套代码。
 *
 * **不带 `transferId`、也不需要 abort**：下载是「客户端拉」，不拉了就是取消，
 * 服务端这边没有在途状态要收拾。这是无状态白拿的一处简化。
 *
 * ⚠️ 这里**没有**「下载到某个本地路径」的概念：服务端很可能跟浏览器不在同一台机器上
 * （web 部署形态），它看不见用户的本地磁盘。字节回到渲染端后由渲染端落盘
 * （见 `shared/lib/file-transfer/sink.ts`）。
 */
export interface SftpDownloadChunkInput {
  hostId: string;
  /** 远端文件绝对路径 */
  path: string;
  /** 起始偏移（从 0 起） */
  offset: number;
  /** 要读的字节数（正整数，不超过 `SFTP_CHUNK_BYTES`） */
  length: number;
}

export interface SftpDownloadChunkResult {
  /** 这一段的字节 base64 */
  dataBase64: string;
  /**
   * 是否已到文件末尾：**读到的字节数少于请求的 `length`**。
   *
   * 调用方据此决定还拉不拉下一段。⚠️ 别改成「`dataBase64` 为空」——
   * `offset` 恰好落在文件末尾时会读到 0 字节，那也是 eof；而「0 字节且非 eof」
   * 是异常（正常不会发生），调用方要按失败收场，否则会死循环。
   */
  eof: boolean;
}

/** 文件管理器里的一条目录项（**绝对路径**） */
export interface FmEntry extends LocalLinkMetadata {
  /** 文件名（不含上级目录） */
  name: string;
  /** 绝对路径（已归一化，可直接喂回 list / stat / op） */
  path: string;
  isDir: boolean;
  /** 符号链接 / Windows 目录联接（界面上加一个小箭头标记） */
  isLink: boolean;
  linkInfo?: FileLinkInfo;
  /** 目录恒为 0；文件取 lstat 的字节数 */
  size: number;
  /** 最后修改时间（毫秒时间戳；取不到时为 0） */
  mtime: number;
  /** 以 `.` 开头 —— 界面上「显示隐藏文件」关着时藏掉 */
  hidden: boolean;
}

/** `GET /api/files/list` 的应答 */
export interface FmListResult {
  /** 实际列出的目录（`~` 之类的输入已在服务端展开） */
  path: string;
  /** 上级目录；null = 已经在根（`/` 或 `C:/`） */
  parent: string | null;
  entries: FmEntry[];
  /**
   * 条目过多被截断（上限 5000 条）。
   *
   * 静默少列等于「文件不见了」，所以一定带上这个标记，界面要明说。
   */
  truncated?: boolean;
}

/** 一个可跳转的位置（盘符 / 常用目录） */
export interface FmPlace {
  /** 稳定 id（`home` / `drive:C` / `desktop` …），只用于 React key */
  id: string;
  /** 展示名（`本地磁盘 (C:)` / `下载` …） */
  label: string;
  /** 绝对路径 */
  path: string;
}

/** `GET /api/files/roots` 的应答 */
export interface FmRootsResult {
  /** 服务端用户的 home 目录（打开文件管理器时的默认位置） */
  home: string;
  /** `process.platform`：界面据此决定要不要显示「盘符」这一组 */
  platform: string;
  /** 根：Windows 是各盘符，POSIX 只有 `/` */
  drives: FmPlace[];
  /** 常用位置：桌面 / 文档 / 下载 / 图片 / 音乐 / 视频（不存在的不返回） */
  places: FmPlace[];
  /** 回收站根目录（只用于提示，界面上按「回收站」模式浏览，不直接列它） */
  trash: string;
}

/** `GET /api/files/read` 的应答 */
export interface FmReadResult {
  path: string;
  /** 文本内容；`encoding === 'base64'` 时是原始字节的 base64 */
  content: string;
  encoding: 'utf8' | 'base64';
  /** 字节数 */
  size: number;
  /** 超过读取上限被截断（只可能是 utf8 文本） */
  truncated: boolean;
}

/**
 * 改动动作的总线（`POST /api/files/op`）。
 *
 * 为什么合成一条而不是十几个路由：这些都是「改一下磁盘」的同族动作，错误语义、返回值
 * 形状（`FmOpResult`）完全一致；拆开只会让前端多十几个薄封装。**读**动作才单独开路由
 * （它们各有各的应答类型与 Range / 流式需求）。
 */
export type FmOpInput =
  /** 新建文件夹（`name` 单层，父目录必须存在） */
  | { op: 'mkdir'; parent: string; name: string }
  /** 新建空文件（已存在则报错，不静默覆盖） */
  | { op: 'create'; parent: string; name: string }
  /** 重命名（同目录内改名，`name` 单层） */
  | { op: 'rename'; path: string; name: string }
  /** 批量重命名：`base (1).ext`、`base (2).ext`…（保留各自的扩展名） */
  | { op: 'batchRename'; paths: string[]; base: string }
  /** 复制到目录 `to`（重名报错；跨盘走同一套递归实现） */
  | { op: 'copy'; path: string; to: string }
  /** 移动到目录 `to`（同盘 rename，跨盘回退成复制 + 删除） */
  | { op: 'move'; path: string; to: string }
  /** 移到回收站（可还原） */
  | { op: 'trash'; path: string }
  /** 彻底删除（不进回收站，弹窗里要二次确认） */
  | { op: 'delete'; path: string }
  /** 从回收站还原（`id` 是 `FmTrashItem.id`） */
  | { op: 'restore'; id: string }
  /** 把回收站里的**某一项**彻底删掉（回收站模式下删的就是它，与 `delete` 分开：那条的
   *  `path` 是用户文件路径，不允许指进回收站内部） */
  | { op: 'deleteTrash'; id: string }
  /** 清空回收站（彻底删掉里面所有东西） */
  | { op: 'emptyTrash' }
  /** 覆盖写一个文本文件（预览里就地编辑） */
  | { op: 'write'; path: string; content: string }
  /** 按目标扩展名打包（zip / tar / tar.gz / tar.xz / gz / xz） */
  | { op: 'compress'; paths: string[]; to: string }
  /** 解压，可选择包内文件或目录；xz / bz2 依赖服务端对应命令。 */
  | ({ op: 'extract'; path: string; to: string } & FmExtractOptions);

/** 耗时文件动作：沿用 op 总线，整批由服务端后台任务托管。 */
export type FmTaskOperation = Exclude<FmOpInput, { op: 'mkdir' | 'create' | 'rename' | 'write' }>;

/** POST /api/files/op：与单条 FmOpInput 互斥的后台任务请求。 */
export interface FmOperationTaskInput {
  /** 渲染端生成的永久任务句柄，用于状态栏取消与查看日志。 */
  taskId: string;
  operations: FmTaskOperation[];
}

export interface FmOperationTaskResult {
  taskId: string;
}

/** 所有改动动作的应答 */
export interface FmOpResult {
  /** 受影响的绝对路径（新建出来的 / 改名后的 / 解压出来的目录），界面据此刷新并选中 */
  paths?: string[];
  /** 因过大 / 数量超限被跳过的条目数（压缩时会有） */
  skipped?: number;
  /** 人话补充（如「跨盘移动较慢」），没有就不带 */
  message?: string;
}

/** `POST /api/files/upload` 的请求体：一个文件一次（客户端按文件循环，进度才有意义） */
export interface FmUploadInput {
  /** 目标**目录**绝对路径 */
  dir: string;
  /** 文件名（单层；上传文件夹时由客户端先建好目录再逐个传） */
  name: string;
  /** 文件字节的 base64 */
  dataBase64: string;
  /**
   * 目标已存在时是否覆盖。缺省 false —— 服务端回 **409**，把「要不要覆盖」交给用户，
   * 绝不静默盖掉同名文件（与工作区上传同一条口径）。
   */
  overwrite?: boolean;
}

/**
 * `POST /api/files/upload/chunk` 的请求体：**一个分片一次**，客户端串行发。
 *
 * 为什么大文件必须走这条：整文件 base64 在 700MB 这种量级上根本拼不出字符串（见
 * `FM_UPLOAD_CHUNK_BYTES` 的说明），失败方式还是「先写了个 0 字节文件再报成功」。
 *
 * 语义与 `/api/sftp/upload/chunk` 一致：`index === 0` 截断创建、其余追加 —— 服务端
 * **无状态**，所以客户端必须串行（并发追加会静默乱序）。
 */
export interface FmUploadChunkInput {
  /** 目标**目录**绝对路径 */
  dir: string;
  /** 文件名（单层） */
  name: string;
  /**
   * 分片序号，从 0 起连续递增。
   * `index > 0` 时服务端会确认目标文件已经存在（前一片没到就追加 = 中间留个洞）。
   */
  index: number;
  /** 这一片字节的 base64（单片不超过 `FM_UPLOAD_CHUNK_BYTES`） */
  dataBase64: string;
  /** 文件总字节数：最后一片落地后按它核对，不符就删掉写坏的文件并报错 */
  totalBytes: number;
  /** 这是不是最后一片（服务端据此做大小核对） */
  last: boolean;
  /** 目标已存在时是否覆盖（只在 `index === 0` 时判） */
  overwrite?: boolean;
}

/**
 * `POST /api/files/download-url` 的请求体：让**服务端**按链接下载到指定目录。
 *
 * 和浏览器「另存为」的区别：文件直接落在服务端那台机器上（远程工作区 / 容器宿主
 * 场景下这才是用户要的位置），大文件也不经过渲染进程内存。
 *
 * ⚠️ 这是一条后台任务（`startBackgroundTask`）：大文件可能下几分钟，连接断了不能
 * 把它打断。取消 / 转到后台一律走 `backgroundTaskCancel` / `backgroundTaskDetach`。
 */
export interface FmDownloadUrlInput {
  /** 目标**目录**绝对路径（必须已存在） */
  dir: string;
  /** http / https 链接 */
  url: string;
  /** 保存的文件名（单层）；缺省从链接的最后一段推断 */
  name?: string;
  /** 同名文件是否覆盖：缺省 false，服务端回 **409**，交给用户决定 */
  overwrite?: boolean;
  /**
   * 后台任务 id：渲染端生成（`crypto.randomUUID()`）后，取消 / 转到后台都用它。
   * 不传则服务端随机生成。
   */
  taskId?: string;
  /** 立刻回包、只在后台下载（缺省 false = 请求方在这里等结果） */
  background?: boolean;
}

/**
 * `POST /api/files/download-url` 的应答。
 *
 * 等待完成 → 带最终路径；取消 / 转到后台都是**正常结局**，不该按错误处理。
 */
export type FmDownloadUrlResult =
  | FmOpResult
  | { canceled: true }
  | { detached: true; taskId: string };

/** 回收站里的一项 */
export interface FmTrashItem extends LocalLinkMetadata {
  /** 回收站内的条目 id（还原 / 彻底删除都用它） */
  id: string;
  /** 原始文件名 */
  name: string;
  /** 删之前它在哪（还原回原位；同名的已存在时服务端会加后缀） */
  originalPath: string;
  /** 删除时间（毫秒时间戳） */
  deletedAt: number;
  isDir: boolean;
  /** 旧回收站元数据未记录此标记。 */
  isLink?: boolean;
  /** 文件字节数；目录为 0 */
  size: number;
}

/** `GET /api/files/trash` 的应答 */
export interface FmTrashResult {
  items: FmTrashItem[];
}


/** 压缩包里的一个条目 */
export interface FmArchiveEntry {
  /** 归档内的相对路径（`a/b.txt`，目录以 `/` 结尾） */
  name: string;
  /** 解压后字节数（目录为 0，单流格式未知时为 -1） */
  size: number;
  isDir: boolean;
}

/** `GET /api/files/archive` 的应答 */
export interface FmArchiveResult {
  path: string;
  /** 归一化格式；复合扩展名优先匹配。 */
  format: string;
  entries: FmArchiveEntry[];
  /** 条目过多只列了前 N 条 */
  truncated?: boolean;
}


/** `GET /api/app-log` 的应答（全量语义：日志是环形缓冲，量有上限，不做分页） */
export interface AppLogResult {
  /** 日志条目（按 seq 升序） */
  entries: AppLogEntry[];
  /** 当前服务端持有的最大 seq —— 前端订阅增量时作为 `?since=` 起点 */
  maxSeq: number;
  /** 已注册的命名空间（面板 Tab 列表，按注册表的 order） */
  namespaces: AppLogNamespace[];
  /** 日志里出现过但没注册的命名空间（兜底 Tab，提示「漏注册」） */
  unregistered: AppLogScope[];
  /**
   * 落盘日志文件所在目录（**server 那台机器上的**绝对路径）。
   *
   * ⚠️ 桌面端 = 用户本机（server 跑在进程内），可以「打开目录」；web 部署在 VPS 上时
   * 这是 **VPS 上**的路径，浏览器碰不到 —— 面板只在桌面端给「打开目录」入口，
   * web 端把路径摆在悬停提示里，让用户自己上服务器看。
   * 未落盘（目录不可用 / 尚未 init）时为空串。
   */
  directory: string;
}

/**
 * 应用日志**流**（`/api/app-log/stream`）推给客户端的一帧。
 *
 * 约定：`append` 帧只带**增量**条目（`since` 之后的新日志），
 * 前端按 seq 覆盖（同 seq 重复 = 该条被就地更新）。
 */
export type AppLogFrame =
  /** 增量日志（可能一次多条） */
  | { type: "append"; entries: AppLogEntry[] }
  /** 清空事件：前端据此清空本地缓冲 */
  | { type: "clear" };

/** POST /api/uploads 的请求体：JSON + base64（desktop IPC 桥 body 只支持字符串） */
export interface UploadInput {
  /** 原始文件名（仅展示与推导扩展名用；不参与存储路径） */
  name: string;
  mediaType: string;
  /** 文件字节流的 base64 编码 */
  dataBase64: string;
}

/** POST /api/uploads 的响应体；`url` 直接填进消息的 files 引用 */
export interface UploadResult {
  url: string;
  name: string;
  mediaType: string;
  size: number;
  /** 文档提取限制或截断说明，上传后在输入区提示。 */
  warnings?: string[];
}
