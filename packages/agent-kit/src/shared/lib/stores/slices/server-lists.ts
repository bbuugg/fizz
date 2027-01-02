/**
 * 服务端列表 slice：各域清单的本地镜像（health / 模型 / ACP agent / MCP / 工作区 /
 * 会话 / 技能）+ 全量刷新 + 全局状态 WS 订阅，以及一大类**无状态的 API 门面动作**
 * （文件 / git / ACP / MCP / worktree / 模型 / 技能的读写）—— 这些动作不持有状态，
 * 只是「拿 api 调一下 + 出错写 error / 成功刷列表」，住在 store 里纯粹是为了让
 * 组件有一个统一的取用面。
 */
import { initStateClient, subscribe, getSnapshot } from '@fizz/agent-kit/shared/lib/state-ws'
import { ApiError } from '@fizz/agent-client/api'
import type { AgentApi } from '@fizz/agent-client/api'
import type { AcpAgentInput, AcpAgentView } from '@fizz/acp'
import type { AgentFsEntry, AgentFsFile } from '@fizz/workspace/message-types'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { ConversationSummary, FsContentSearchResult, FsListResult, FsScaffoldInput, FsScaffoldResult, FsSearchResult, ModelInput, ModelView, SftpListResult, UpstreamModelsInput, WorkspaceCloneInput } from '@fizz/workspace'
import type { ModelOAuthLoginState, ModelOAuthProviderStatus } from '@fizz/workspace/model-oauth'
import type { GithubAuthStatus } from '@fizz/workspace/github-oauth'
import type { HealthInfo } from '@fizz/agent-client/api-contract'
import type { McpOAuthStartResult, McpOAuthStatusResult, McpServerToolsResult } from '@fizz/mcp'
import type { AcpProbeResult } from '@fizz/acp'
import { setCachedAcpCapabilities } from '@fizz/agent-kit/shared/lib/acp-capability-cache'
import type { McpServerInput, McpServerView } from '@fizz/mcp'
import type { SkillDocResult, SkillListResult } from '@fizz/skills'
import type { BuiltinSubagentView, SubagentDefinition, SubagentId, SubagentSettings } from '@fizz/workspace/subagent-settings'
import type { HostConfig, HostArrangeInput, HostGroup, HostGroupInput, HostGroupsAndHosts, HostInput, SshTunnel, SshTunnelInput, SshTunnelRuntime, SshTunnelsSnapshot } from '@fizz/workspace/host-types'
import type { ScriptArrangeInput, ScriptEntry, ScriptGroup, ScriptGroupInput, ScriptInput } from '@fizz/workspace/script-types'
import type { TransferExportResult, TransferFormat, TransferImportResult, TransferInspectResult, TransferKind } from '@fizz/workspace/transfer-types'
import type { AppLanguage } from '@fizz/i18n'
import type { ContainerProjectCreateInput, ContainerProjectUpdateInput } from '@fizz/workspace/container-types'
import type { ConversationTitleModelSetting } from '@fizz/workspace/subagent-settings'
import { getLanguage, setLanguage, t } from '@fizz/i18n'
import { persistLanguage } from '@fizz/agent-kit/shared/lib/language'
import { notifyWorkspaceGitChanged } from '@fizz/agent-kit/shared/lib/workspace-git-changed'

import type {
  GitActionInput,
  GitBranchesResult,
  GitCommit,
  GitCommitDiffResult,
  GitDiffResult,
  GitStatusResult
} from '@fizz/workspace/git'
import type { ShellDetectResult } from '@fizz/workspace/shells'
import type { StateCreator } from 'zustand'
import { errorMessage } from '@fizz/agent-kit/shared/lib/stores/shared'
import type { AcpModelLoadError } from '@fizz/agent-kit/shared/lib/acp-models'
import type { AgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'

/**
 * 正在进行的 ACP 模型清单拉取（按 agent 去重）。
 *
 * 选择器打开会自动拉一次，用户又连点刷新时不能再起第二个 agent 进程 ——
 * 一次探测要 spawn 一次外部 agent，代价远高于普通接口。
 */
const acpModelLoads = new Map<string, Promise<AcpModelLoadError | null>>()

/**
 * 正在跑的可用性检测（按 agent id）。
 *
 * 与 `acpModelLoads` 同一理由：检测要 spawn 一次外部 agent，连点 / 两个客户端
 * 同时点都不该叠进程。服务端也有一层去重，这里再挡一次省掉重复请求。
 */
const acpChecks = new Map<
  string,
  Promise<{ ok: boolean; error?: string; persisted: boolean }>
>()

/**
 * 会改「当前分支 / 是不是仓库」的写操作：成功后要通知侧栏重查那一格 git 说明。
 *
 * 其余动作（暂存 / 提交 / 推送 / 贮藏 / 远端增删）不动这两个事实 —— 提交不会改分支名，
 * 远端增删也不影响当前 HEAD，别为它们白起一次 `git status`。
 */
const BRANCH_AFFECTING_GIT_ACTIONS: ReadonlySet<GitActionInput['action']> = new Set([
  'init',
  'init-commit',
  'checkout',
  'create-branch',
  'rename-branch'
])

/**
 * 文件树写操作（删除 / 复制）的结果。
 *
 * `ok` 之外把服务端**原话**带上 —— 面板 toast 要讲具体原因：409 同名、路径越界、
 * 受保护目录，只有一句「失败了」是没法排障的。与 `writeWorkspaceFile` 的
 * 「返回错误文本」是同一思路，只是这里还要把成功后的新路径带回来。
 */
export type WorkspaceWriteResult =
  | { ok: true; path?: string }
  | { ok: false; error: string }

export interface ServerListsSlice {
  health: HealthInfo | null
  models: ModelView[]
  acpAgents: AcpAgentView[]
  mcpServers: McpServerView[]
  /** 主机清单（SSH 主机 + 本机终端；SSH 脱敏：只有 `has*` 标记，不含明文凭据） */
  sshHosts: HostConfig[]
  /**
   * 主机分组：SSH 主机与本机终端**共用**的归类树（多级，`parentId` 自引用）。
   *
   * 与脚本分组同款 —— 只承担「归类 + 排序」，条目靠自己的 `groupId` 指过来。
   * 删分组默认不碰主机（移回未分组）；想连主机一起删要显式传 `deleteHosts`。
   */
  hostGroups: HostGroup[]
  /**
   * 主机清单（`sshHosts` + `hostGroups`）是否已成功拉过至少一遍。
   *
   * 与 `conversationsLoaded` 在同一次 `refresh()` 里置位（两者一起写入，不存在
   * 「会话到了主机没到」的中间态）。侧栏靠它区分「真的没有主机」与「还没拉回来」——
   * 后者的 `hosts` / `groups` 也是空数组，只看长度就会先闪一句「还没有主机或终端」。
   */
  hostsLoaded: boolean
  /**
   * SSH 隧道配置（本地转发 -L / 远程转发 -R / SOCKS5 动态代理 -D）。
   *
   * ⚠️ 监听端口绑在**跑 server 的那台机器**上，不是浏览器那台（`ssh -L/-R/-D` 的标准语义：
   * 监听端在 SSH 客户端侧，而本仓库里 SSH 客户端只有 server 一个）。界面文案写
   * 「服务端所在机器的端口」。
   */
  sshTunnels: SshTunnel[]
  /** 隧道运行态（起停 / 连接数 / 错误）；与配置同属一个快照域，只存在服务端内存 */
  tunnelRuntimes: SshTunnelRuntime[]
  /** 主机脚本集合（可在主机上一键执行的命令文本） */
  scripts: ScriptEntry[]
  /** 脚本分组（**单层**；只承担归类 + 排序） */
  scriptGroups: ScriptGroup[]
  workspaces: AgentWorkspace[]
  conversations: ConversationSummary[]
  /** 会话清单是否已成功拉过至少一遍（空 ≠ 没加载，见 refresh 注释） */
  conversationsLoaded: boolean
  skills: SkillListResult | null
  /** 子智能体（subagent）偏好；默认全关，见设置 → AI → 子智能体 */
  subagentSettings: SubagentSettings | null
  /** 内置子智能体的生效视图（服务端按内置规格 + 用户覆盖合成） */
  subagentBuiltins: BuiltinSubagentView[]
  /**
   * 会话标题生成用的模型（全局一份）；`null` = 未启用（不自动生成标题，不回落会话模型）。
   * 设置页「模型」顶部那一条读它，服务端首轮自动命名也读同一份。
   */
  conversationTitleModel: ConversationTitleModelSetting | null
  /**
   * 内置浏览器（Playwright headless shell）装好了没有 —— 读 `/api/browser/runtime` 的
   * `runtime.installed`，与真正 launch 时的判据同源。
   *
   * 唯一的用途：没装就**不渲染**输入框上方那颗浏览器开关（点了必报
   * `Executable doesn't exist` 的开关不如不显示）。装 / 卸完成后要 `refresh()` 一次，
   * 否则这颗按钮要等下次全量刷新才出现。
   *
   * 每个会话自己的浏览器偏好在会话对象上（`AgentConversation.browserSettings`，默认关）。
   */
  browserInstalled: boolean
  /**
   * 界面语言（全局一份，服务端为权威值）。
   * 首帧先用 localStorage 里的值，连接后由 `refresh()` 对账覆盖。
   */
  language: AppLanguage

  /** 保存界面语言（同时更新本机 i18n 单例与 localStorage） */
  saveLanguage: (language: AppLanguage) => Promise<boolean>

  /** 拉一遍所有列表（连接后 / 任何写操作后调用） */
  refresh: () => Promise<void>
  /** 订阅全局状态 WS（服务端改了就推，前端不轮询）。返回退订函数 */
  bindStateWs: () => () => void

  // ---------- 会话清单 ----------
  markConversationSeen: (id: string, runId: string | null) => Promise<void>
  renameConversation: (id: string, title: string) => Promise<void>
  /** 归档 / 取消归档（不删数据；侧栏据此把会话收进 / 放出「已归档」区） */
  archiveConversation: (id: string, archived: boolean) => Promise<void>
  /** 置顶 / 取消置顶（只改侧栏时间线排序：先置顶时间倒序、再更新时间倒序） */
  pinConversation: (id: string, pinned: boolean) => Promise<void>

  // ---------- 配置类动作（写成功刷一遍全量列表，失败写 error） ----------
  saveAcpAgent: (input: AcpAgentInput) => Promise<boolean>
  deleteAcpAgent: (id: string) => Promise<boolean>
  /**
   * 拉一次某个 ACP agent 的模型清单并**落盘**（`models`）。
   *
   * 模型选择器在首次打开某个 agent 时调它；「刷新」按钮传 `force`。已拉过且不强制时
   * 直接成功（不起进程）。失败返回一行结论 + 可选排查细节（成功 `null`）——
   * 不写全局 error，下拉里就地显示。
   */
  loadAcpModels: (agentId: string, force?: boolean) => Promise<AcpModelLoadError | null>
  /**
   * 检测某个 ACP agent 能否正常启动并完成握手，**结果由服务端落盘**。
   *
   * 成功时会顺带刷新模型缓存；返回 `ok`、失败原因与排查细节（`detail`：启动命令 /
   * 工作目录），错误摘要同时写进该 agent 的 `health`（刷新后仍能恢复）。
   * 不走全局 error：设置页在检测结束时用 toast 提示。
   */
  checkAcpAgent: (
    agentId: string
  ) => Promise<{ ok: boolean; error?: string; detail?: string; persisted: boolean }>
  /** 探一次 agent 的完整能力（含登录方式），设置页登录用；失败写 error 并抛给调用方 */
  probeAcpCapabilities: (agentId: string) => Promise<AcpProbeResult>
  /** 用 agent 广告的某种方式登录；成功 / 失败都写全局 error（失败），返回是否成功 */
  authenticateAcpAgent: (agentId: string, methodId: string) => Promise<boolean>
  /** 退出登录（仅 v2 的 auth/logout） */
  logoutAcpAgent: (agentId: string) => Promise<boolean>
  saveMcpServer: (input: McpServerInput) => Promise<McpServerView | null>
  deleteMcpServer: (id: string) => Promise<boolean>
  saveSshHost: (input: HostInput) => Promise<boolean>
  deleteSshHost: (id: string) => Promise<boolean>
  /**
   * 复制一条主机条目（SSH 主机 / 本机终端）：服务端按原条目克隆一份（含凭据密文），
   * 名字自动加「副本」后缀。走 `withRefresh` —— 复制是低频动作，不必省那一次刷新。
   */
  duplicateSshHost: (id: string) => Promise<boolean>
  /**
   * 隧道动作。**不刷全量列表**（与 `saveSshHost` 那批不同）：服务端每个动作都回一份
   * 「配置 + 运行态」快照，直接写回 store 即可 —— 起停隧道很频繁，为它跑一遍
   * `refresh()`（十几个接口）既慢又没必要。
   */
  saveSshTunnel: (input: SshTunnelInput) => Promise<boolean>
  deleteSshTunnel: (id: string) => Promise<boolean>
  startSshTunnel: (id: string) => Promise<boolean>
  stopSshTunnel: (id: string) => Promise<boolean>
  // ---------- 主机分组（主机 / 终端共用的多级归类树） ----------
  /** 新建 / 更新一个分组（带 id 更新，可改 parentId 换层级）→ 只写回分组树 */
  saveHostGroup: (input: HostGroupInput) => Promise<boolean>
  /** 删除分组（含多级子树）；`deleteHosts` = 连同子树内主机一起删 */
  deleteHostGroup: (id: string, deleteHosts?: boolean) => Promise<boolean>
  /** 拖拽重排 / 移动到分组（分组层级 + 主机归属一次提交）→ 写回分组树 + 主机清单 */
  arrangeHosts: (input: HostArrangeInput) => Promise<boolean>
  // ---------- 主机脚本（scripts） ----------
  /** 新建 / 更新一条脚本（带 id 更新）；成功刷列表，失败写 error */
  saveScript: (input: ScriptInput) => Promise<boolean>
  deleteScript: (id: string) => Promise<boolean>
  /** 拖拽重排（分组顺序 + 脚本归属）；成功刷列表，失败写 error */
  arrangeScripts: (input: ScriptArrangeInput) => Promise<boolean>
  saveScriptGroup: (input: ScriptGroupInput) => Promise<boolean>
  /** 删除脚本分组；`deleteScripts` = 连同组内脚本一起删 */
  deleteScriptGroup: (id: string, deleteScripts?: boolean) => Promise<boolean>
  // ---------- 数据导入 / 导出（左下角菜单） ----------
  /**
   * 导出数据 → 文件内容（base64）+ 建议文件名。**不刷列表**（没动任何数据），
   * 失败写 error 并返回 null。`format: 'json'` 只允许勾一类（服务端会拒）。
   */
  exportTransferData: (input: {
    kinds: TransferKind[]
    format: TransferFormat
  }) => Promise<TransferExportResult | null>
  /**
   * 解析导入包看摘要（**不写库**）。失败写 error 并返回 null ——
   * 界面据此提示「这个文件为什么导不进来」，而不是弹一句「未知错误」。
   */
  inspectTransferData: (input: {
    dataBase64: string
    fileName?: string
  }) => Promise<TransferInspectResult | null>
  /**
   * 执行导入：**成功刷全量列表**（一次可能同时动了多类数据，逐项写回容易漏），
   * 失败写 error 并返回 null。返回的统计给界面报「新增 / 覆盖 / 跳过」。
   */
  applyTransferData: (input: {
    dataBase64: string
    fileName?: string
    kinds: TransferKind[]
  }) => Promise<TransferImportResult | null>
  /**
   * 主机终端拖拽上传（SFTP）用：解析远端路径（缺省 = 家目录）。
   * 未连接时抛错 —— 调用方（终端面板）要把它显示在确认条的「连接失败」态里，
   * 静默返回空串会让人以为「目录是空的」。
   */
  sftpRealpath: (hostId: string, path?: string) => Promise<string>
  /**
   * SFTP 文件管理（右击主机 →「SFTP 文件管理」标签）的读写动作。
   *
   * 都是**一问一答**的短操作，没有进度、不可取消，所以直接返回结果 / 抛错，不做任何
   * 取消归一化。
   *
   * ⚠️ **上传 / 下载不在这里** —— 它们带进度与取消、要活得比发起它们的组件长，由模块级的
   * `shared/lib/file-transfer/engine.ts` 编排（`runUpload` / `runDownload` /
   * `cancelTransfer`）。别在这里再长一层包装：引擎走的是 `useAgentStore.getState().getApi()`
   * （与 `features/logs/logs-store.ts` 同一套），自己判「未连接」并提示，包装层只会变成死代码。
   */
  /** 列一个远端目录；返回归一化路径与排好序的目录项 */
  sftpList: (hostId: string, path: string) => Promise<SftpListResult>
  /** 新建远端目录（不递归） */
  sftpMkdir: (hostId: string, path: string) => Promise<void>
  /** 重命名 / 同盘移动 */
  sftpRename: (hostId: string, from: string, to: string) => Promise<void>
  /** 删除文件 / 目录（目录递归，不可逆） */
  sftpRemove: (hostId: string, path: string) => Promise<void>
  /** 远端复制（目录递归） */
  sftpCopy: (hostId: string, from: string, to: string) => Promise<void>
  /** 远端移动（服务端优先 rename，跨盘自动回退） */
  sftpMove: (hostId: string, from: string, to: string) => Promise<void>
  saveModel: (input: ModelInput) => Promise<boolean>
  deleteModel: (id: string) => Promise<boolean>
  toggleSkill: (id: string, enabled: boolean) => Promise<boolean>
  /**
   * 全量保存「额外技能发现目录」（绝对路径清单）。技能页「添加 / 移除目录」走这里 ——
   * 这些目录下的 `<名字>/SKILL.md` 也会被扫到（服务端按每次 GET 重扫）。
   */
  setSkillDirs: (dirs: string[]) => Promise<boolean>
  /**
   * 启 / 停一个子智能体。enabled 是**全量清单**（GET 回来的是完整状态），
   * 所以这里是「读当前 → 加/减一个 → 全量写回」，与 toggleSkill 同款思路。
   */
  toggleSubagent: (id: SubagentId, enabled: boolean) => Promise<boolean>
  /**
   * 保存**兜底**子智能体模型（`null` = 沿用父会话模型）。
   *
   * 只传模型两项；服务端「缺 `enabled` = 保留」，所以不会把启停状态改掉。
   * 某个子智能体自己那份模型走 `setSubagentModelFor`。
   */
  setSubagentModel: (model: { configId: string; modelId: string } | null) => Promise<boolean>
  /**
   * 保存会话标题生成用的模型（`null` = 关闭标题生成）。
   *
   * 与 `setSubagentModel` 同款：保存后整表刷新，所以下一次自动命名就用新值。
   */
  setConversationTitleModel: (
    model: ConversationTitleModelSetting | null
  ) => Promise<boolean>
  /**
   * 保存**某个**子智能体自己的模型（`null` = 回兜底模型）。
   *
   * 与 `setSubagentMaxSteps` 同款：先读当前这份 → 改一个 id → 整体写回（服务端是全量替换）。
   * 只传 `models`，服务端「缺字段 = 保留」，所以不会把启停 / 兜底模型 / 步数改掉。
   */
  setSubagentModelFor: (
    id: SubagentId,
    model: { configId: string; modelId: string } | null
  ) => Promise<boolean>
  /**
   * 保存某个子智能体的步数上限（`null` = 回到规格默认值）。
   *
   * 与 `toggleSubagent` 同款：先读当前这份 → 改一个 id → 整体写回（服务端是全量替换）。
   * 只传 `maxSteps`，服务端「缺字段 = 保留」，所以不会把启停与模型改掉。
   */
  setSubagentMaxSteps: (id: SubagentId, steps: number | null) => Promise<boolean>
  /**
   * 保存**自定义子智能体的整份清单**（新建 / 编辑 / 删除都是算好新数组再传）。
   *
   * 服务端做整份替换：少传一个就是删除。归一化会丢掉非法项，所以调用方只需要保证
   * 「传的是它希望最终存在的那些」。
   */
  saveSubagentDefinitions: (definitions: SubagentDefinition[]) => Promise<boolean>
  /**
   * 保存**内置子智能体覆盖的整份表**（`{}` = 全部恢复系统默认）。
   *
   * 与 `saveSubagentDefinitions` 同款整份替换语义：调用方（设置页）先把当前表拷一份、
   * 改一个 id 再传。服务端只认 `BUILTIN_SUBAGENT_IDS` 的 key。
   */
  saveSubagentOverrides: (
    overrides: Partial<Record<SubagentId, SubagentDefinition>>
  ) => Promise<boolean>
  /**
   * 把某个**内置**子智能体恢复成系统默认：一次请求同时清掉它的覆盖、专属模型与专属步数。
   *
   * 分三次发会在中间态让界面临时显示「名字回默认了但模型还挂着」；这里合成一份 patch，
   * 服务端一次落盘、一次刷新。
   */
  resetSubagent: (id: SubagentId) => Promise<boolean>
  /**
   * 登记一个本地目录为项目。成功返回新工作区（列表已刷新），失败返回 null（原因进 error）。
   *
   * 回对象而不是布尔：调用方紧接着就要**选中它**（初始页 / 侧栏「添加项目」的落点），
   * 有了 id 可以直接选，不必再「等列表刷新 → 按路径找回来」两跳（那要一个 effect + 一次多余渲染）。
   */
  addWorkspace: (input: {
    name?: string
    path: string
    remote?: { hostId: string }
  }) => Promise<AgentWorkspace | null>
  /**
   * 从 Git 导入项目：服务端克隆远端仓库到 `parentDir/<目录名>` 并登记。
   * 克隆可能跑几分钟（大仓库慢网），调用方自己显示 busy。
   * 成功返回新项目（列表已刷新），失败返回 null（原因进 error）。
   *
   * **取消 / 转到后台都不算失败**：服务端把它们当正常结局回 200
   * （`{ canceled }` / `{ detached }`），这里直接回 null，不往 `error` 里写东西。
   * 转到后台之后，那趟克隆会继续在 `listBackgroundTasks()` 里跑（状态栏可见）。
   */
  cloneWorkspace: (input: WorkspaceCloneInput) => Promise<AgentWorkspace | null>
  /**
   * 取消一条后台任务（克隆就是其中一种）：服务端杀掉进程、清掉半成品，**回包即清理完毕**，
   * 所以可以立刻重试。幂等，任务已结束时什么都不做，也不会报错。
   */
  cancelBackgroundTask: (id: string) => Promise<void>
  /**
   * 转到后台：只断开等待那条请求（`cloneWorkspace` 立刻回 null），任务继续跑。
   * 幂等；任务已结束 / 不存在都不报错。
   */
  detachBackgroundTask: (id: string) => Promise<void>
  /**
   * 新建**容器型**项目：目录名由服务端随机生成、**用户不可选**（这是这类项目的定义之一），
   * 用户只填名称 / 选镜像 / 可选 clone 地址；**预览端口由服务端按镜像分配**（用户只拿到域名）。
   * 成功返回新工作区（列表已刷新），失败返回 null（原因进 error）—— 与 `addWorkspace` 同形。
   */
  createContainerProject: (
    input: ContainerProjectCreateInput
  ) => Promise<AgentWorkspace | null>
  /**
   * 改容器型项目（改名 / 换镜像 / 公网访问开关 / 内存与 CPU 上限）。
   *
   * ⚠️ 换镜像会**销毁旧容器**（下次启动按新配置 `docker run` 重建，预览端口跟着新镜像走）——
   * 服务端负责这件事，这里只是转发。成功后刷新列表。
   *
   * ⚠️ 内存 / CPU 只落盘、不打断正在跑的容器：要立刻生效，调用方接着调
   * `rebuildContainerProject`（「容器设置」弹窗的「保存并重启」就是这么做的）。
   */
  updateContainerProject: (
    id: string,
    input: ContainerProjectUpdateInput
  ) => Promise<boolean>
  renameWorkspace: (id: string, name: string) => Promise<boolean>
  setWorkspaceIcon: (id: string, iconData: string | null) => Promise<boolean>
  deleteWorkspace: (
    id: string,
    options?: Parameters<AgentApi['deleteWorkspace']>[1]
  ) => Promise<boolean>

  // ---------- 只读探测 / 无状态动作（不刷列表，错误语义见实现注释） ----------
  probeAcpModels: (agentId: string) => ReturnType<AgentApi['probeAcpModels']>
  detectAcpAgents: () => ReturnType<AgentApi['detectAcpAgents']>
  listMcpTools: () => ReturnType<AgentApi['listMcpTools']>
  probeMcpServerTools: (id: string) => Promise<McpServerToolsResult>
  /** 发起 MCP OAuth 授权（force = 重新授权）；返回授权链接或已授权标记 */
  startMcpOAuth: (id: string, force?: boolean) => Promise<McpOAuthStartResult>
  /** 取消等待中的 MCP OAuth 授权（清服务端待办 state） */
  cancelMcpOAuth: (id: string) => Promise<{ ok: true }>
  /** 查询某个 MCP server 的 OAuth 状态（等待浏览器授权时轮询） */
  getMcpOAuthStatus: (id: string) => Promise<McpOAuthStatusResult>
  /** 注销 MCP OAuth（清 token / 注册信息），成功刷新列表 */
  revokeMcpOAuth: (id: string) => Promise<boolean>
  probeUpstreamModels: (input: UpstreamModelsInput) => Promise<string[]>
  /** 内置 OAuth 厂商及登录状态 */
  listModelOAuthProviders: () => Promise<ModelOAuthProviderStatus[]>
  /** 发起模型厂商 OAuth 登录；返回会话状态（含 id） */
  startModelOAuth: (providerId: string) => Promise<ModelOAuthLoginState>
  /** 轮询登录会话状态 */
  getModelOAuthSession: (id: string) => Promise<ModelOAuthLoginState>
  /** 回答登录流程提问 */
  respondModelOAuth: (id: string, value: string) => Promise<{ ok: true }>
  /** 取消等待中的登录会话 */
  cancelModelOAuth: (id: string) => Promise<{ ok: true }>
  /** 退出某个厂商的 OAuth 登录 */
  logoutModelOAuth: (providerId: string) => Promise<ModelOAuthProviderStatus[]>
  /** GitHub 凭据状态 / 保存与清除手填 token */
  getGithubAuthStatus: () => Promise<GithubAuthStatus>
  saveGithubToken: (token: string) => Promise<GithubAuthStatus>
  clearGithubToken: () => Promise<GithubAuthStatus>
  reloadSkills: () => Promise<void>
  /**
   * 读某个技能的 SKILL.md 原文（技能页点开一行的 Markdown 预览）。
   *
   * 不刷列表：读内容不影响任何清单，`withRefresh` 会把整个设置弹窗重挂一遍。
   */
  readSkill: (id: string) => Promise<SkillDocResult>
  listAcpAgentSessions: (
    agentId: string,
    cwd?: string
  ) => Promise<{ supported: boolean; sessions: Array<{ sessionId: string; cwd: string; title?: string; updatedAt?: string }> }>
  listAcpAgentModes: (
    agentId: string,
    conversationId: string
  ) => Promise<{ supported: boolean; modes: Array<{ id: string; name?: string; description?: string }>; currentModeId: string | null }>
  setAcpAgentMode: (
    agentId: string,
    conversationId: string,
    modeId: string
  ) => Promise<{ ok: boolean; error?: string }>
  /** 切换 acp 会话的思考档（configOptions 的 thought_level，pi 用它） */
  setAcpThoughtLevel: (
    agentId: string,
    conversationId: string,
    value: string
  ) => Promise<{ ok: boolean; error?: string }>
  /**
   * 切换 acp 会话的**其它配置项**（permission mode / sandbox / multitask 这类
   * agent 自定义语义的项）。值与候选由 agent 广告，客户端只回传。
   */
  setAcpConfigOption: (
    agentId: string,
    conversationId: string,
    configId: string,
    value: string | boolean
  ) => Promise<{ ok: boolean; error?: string }>
  deleteAcpAgentSession: (
    agentId: string,
    sessionId: string
  ) => Promise<{ ok: boolean; supported: boolean; error?: string }>
  /**
   * 列工作区某目录（'' = 根）。
   *
   * `includeIgnored` = 连命中忽略规则（默认黑名单 + 工作区 `.gitignore`）的条目也一起列，
   * 那些条目会带 `ignored: true`；返回值里的 `truncated` 表示目录太大、服务端没列全。
   * 两者原本都没有出口，导致「看不见的文件」既无法解释也无法自查。
   */
  listWorkspaceFiles: (
    workspaceId: string,
    dir?: string,
    includeIgnored?: boolean
  ) => Promise<FsListResult>
  /**
   * 按文件名搜索工作区里的文件（输入区 `@` 点名）。
   *
   * 失败交给浮层就地提示，不能当成空结果缓存。
   */
  searchWorkspaceFiles: (
    workspaceId: string,
    query: string,
    limit?: number,
    kind?: 'file' | 'dir'
  ) => Promise<FsSearchResult>
  /**
   * 按文件正文搜索工作区（文件面板的内容搜索）。
   *
   * 失败**会抛**，面板用 toast 提示（结果列表仍显示空态），
   * 不能把「没有匹配」和「接口挂了」混成同一个空列表。
   */
  searchWorkspaceFileContents: (
    workspaceId: string,
    query: string,
    opts?: { path?: string; limit?: number }
  ) => Promise<FsContentSearchResult>
  readWorkspaceFile: (workspaceId: string, path: string) => Promise<AgentFsFile | null>
  writeWorkspaceFile: (workspaceId: string, path: string, content: string) => Promise<string | null>
  /**
   * 脚手架：新建一份模板文件（技能 SKILL.md / AGENTS.md 空骨架）。斜线命令
   * `/create-skill` 与 `/init` 都已移除，目前没有界面入口。
   *
   * 成功返回服务端的应答（落点 + 提示语），失败返回**人话错误**（调用方直接 toast）。
   * 刻意**不套 withRefresh**：建一个文件不会让任何清单变样，刷新整个 app 状态只会把
   * 面板重挂一遍、用户当前浏览到哪儿就丢了（与 `createServerDir` 同一理由）。
   */
  scaffoldWorkspaceFile: (
    workspaceId: string,
    input: FsScaffoldInput
  ) => Promise<FsScaffoldResult | string>
  fetchWorkspaceMedia: (workspaceId: string, path: string) => Promise<string | null>
  /** 把工作区里的文件 / 文件夹下载到本机（另存为）；`isDir` 时由服务端打包成 zip。返回错误文本，null = 已触发下载 */
  downloadWorkspaceFile: (
    workspaceId: string,
    path: string,
    fileName: string,
    isDir?: boolean,
    includeIgnored?: boolean,
    options?: Parameters<AgentApi['downloadWorkspaceFile']>[5]
  ) => Promise<string | null>
  /** 删除工作区里的文件或目录（递归）；失败时 `error` 是服务端原话（面板直接 toast） */
  deleteWorkspaceFile: (workspaceId: string, path: string) => Promise<WorkspaceWriteResult>
  /** 复制工作区里的文件或目录到指定父目录；成功时 `path` 是新条目相对路径 */
  copyWorkspaceFile: (
    workspaceId: string,
    path: string,
    dest: string
  ) => Promise<WorkspaceWriteResult>
  /** 移动 / 重命名工作区里的文件或目录到指定父目录；成功时 `path` 是新条目相对路径。传 `name` = 重命名 */
  moveWorkspaceFile: (
    workspaceId: string,
    path: string,
    dest: string,
    name?: string
  ) => Promise<WorkspaceWriteResult>
  /**
   * 在工作区某目录下新建文件夹。
   *
   * 与 `createServerDir` 的区别：那条收**宿主机绝对路径**（「选工作区目录」弹窗，
   * 只认本机）；这条收工作区相对路径，**远端工作区也能建** —— 文件面板的「新建文件夹」
   * 走这里。失败返回人话错误（调用方直接 toast），成功 null。
   */
  createWorkspaceDir: (
    workspaceId: string,
    parent: string,
    name: string
  ) => Promise<string | null>
  /** git 只读（出错**抛**）：面板要把 git 的原话直接讲给用户，吞掉就没法排查 */
  gitStatus: (workspaceId: string, repo?: string) => Promise<GitStatusResult>
  /** `prune` = 顺带 `git fetch --prune --all`（要联网，只在用户手动刷新时开） */
  gitBranches: (workspaceId: string, prune?: boolean, repo?: string) => Promise<GitBranchesResult>
  gitLog: (workspaceId: string, limit?: number, skip?: number, repo?: string) => Promise<GitCommit[]>
  /** 一次提交的元信息 + 文件清单 + unified 文本（历史面板点开某次提交时取） */
  gitCommit: (workspaceId: string, hash: string) => Promise<GitCommitDiffResult>
  gitDiff: (workspaceId: string, path: string, staged: boolean, repo?: string) => Promise<GitDiffResult>
  gitAction: (workspaceId: string, input: GitActionInput, repo?: string) => Promise<string>
  /** 在项目下创建 worktree（= 新的 worktree 项目），成功刷新列表并返回新项目 */
  createWorktree: (workspaceId: string, input: Parameters<AgentApi['createWorktree']>[1]) => Promise<AgentWorkspace | null>
  /** 扫描项目 `.worktree/` 下既有的 worktree（只读探测；错误抛给弹窗自己显示） */
  scanWorktrees: (workspaceId: string) => ReturnType<AgentApi['scanWorktrees']>
  /** 把已存在的 worktree 目录登记成项目，成功刷新列表并返回新项目 */
  loadWorktree: (workspaceId: string, input: Parameters<AgentApi['loadWorktree']>[1]) => Promise<AgentWorkspace | null>
  listServerDirs: (path: string) => ReturnType<AgentApi['listServerDirs']>
  createServerDir: (parent: string, name: string) => Promise<string>
  listTerminalShells: () => ReturnType<AgentApi['listTerminalShells']>
}

export const createServerListsSlice: StateCreator<AgentStore, [], [], ServerListsSlice> = (
  set,
  get
) => {
  /** 配置类动作的统一壳：写成功 → 全量刷新；失败 → error。返回是否成功 */
  const withRefresh = async (fn: () => Promise<unknown>): Promise<boolean> => {
    try {
      await fn()
      await get().refresh()
      return true
    } catch (err) {
      get().setError(errorMessage(err))
      return false
    }
  }

  const requireApi = () => {
    const api = get().getApi()
    if (!api) throw new Error('未连接服务端')
    return api
  }

  /**
   * 隧道动作的统一壳：服务端每个动作都回一份「配置 + 运行态」快照，直接写回 store。
   *
   * **不刷全量列表**（与 `withRefresh` 那批不同）：起停隧道很频繁，为它跑一遍
   * `refresh()`（十几个接口）既慢又没必要；而隧道的运行态本来就是服务端推的
   * （`sshTunnels` 快照域），这里的返回只是「这次操作立刻可见」。
   */
  const withTunnelSnapshot = async (
    fn: () => Promise<SshTunnelsSnapshot>
  ): Promise<boolean> => {
    try {
      const snap = await fn()
      set({ sshTunnels: snap.tunnels, tunnelRuntimes: snap.runtimes })
      return true
    } catch (err) {
      get().setError(errorMessage(err))
      return false
    }
  }

  /**
   * 主机分组动作的统一壳：删除分组 / 拖拽重排都会**同时**动分组树与主机清单
   * （组内主机上移一级、或换组），服务端把两份数据一起回给我们，一次写回。
   *
   * **不刷全量列表**：理由同 `withTunnelSnapshot` —— 拖拽是高频动作，松手后要立刻
   * 看到结果，不能等十几个接口跑完。
   */
  const withHostTree = async (fn: () => Promise<HostGroupsAndHosts>): Promise<boolean> => {
    try {
      const next = await fn()
      set({ hostGroups: next.groups, sshHosts: next.hosts })
      return true
    } catch (err) {
      get().setError(errorMessage(err))
      return false
    }
  }

  return {
    health: null,
    models: [],
    acpAgents: [],
    mcpServers: [],
    sshHosts: [],
    hostGroups: [],
    sshTunnels: [],
    tunnelRuntimes: [],
    scripts: [],
    scriptGroups: [],
    workspaces: [],
    conversations: [],
    conversationsLoaded: false,
    hostsLoaded: false,
    skills: null,
    subagentSettings: null,
    subagentBuiltins: [],
    conversationTitleModel: null,
    browserInstalled: false,
    language: getLanguage(),

    refresh: async (): Promise<void> => {
      const api = get().getApi()
      if (!api) return
      get().setBusy(true)
      try {
        const [
          nextHealth,
          nextModels,
          nextAcpAgents,
          nextMcpServers,
          nextSshHosts,
          nextHostGroups,
          nextSshTunnels,
          nextScripts,
          nextScriptGroups,
          nextWorkspaces,
          nextConversations,
          nextSkills,
          nextSubagents,
          nextConversationTitleModel,
          nextBrowserRuntime,
          nextLanguage
        ] = await Promise.all([
          api.health(),
          api.listModels(),
          api.listAcpAgents(),
          api.listMcpServers(),
          api.listSshHosts(),
          api.listHostGroups(),
          api.listSshTunnels(),
          api.listScripts(),
          api.listScriptGroups(),
          api.listWorkspaces(),
          api.listConversations(),
          api.listSkills(),
          // ⚠️ 少了这一条，子智能体开关保存成功也会显示未选中（用户报的 bug）：
          // `withRefresh` 的所有动作都靠**这一趟全量刷新**写回 store，漏刷新哪一项，
          // 那一项的 UI 就一直停在初始值（这里 subagentSettings 恒为 null → enabled 恒 []）。
          api.listSubagents(),
          // 会话标题模型：设置页保存后也走 withRefresh，漏了这条会读到旧值
          api.getConversationTitleModel(),
          // 内置浏览器装没装：决定工具条那颗开关显不显示（`runtime.installed`）
          api.getBrowserRuntime(),
          // 界面语言：服务端是权威值（工具 / 提示词都按它生成）
          api.getLanguage()
        ])
        set({
          health: nextHealth,
          models: nextModels,
          acpAgents: nextAcpAgents,
          mcpServers: nextMcpServers,
          sshHosts: nextSshHosts,
          hostGroups: nextHostGroups,
          sshTunnels: nextSshTunnels.tunnels,
          tunnelRuntimes: nextSshTunnels.runtimes,
          scripts: nextScripts,
          scriptGroups: nextScriptGroups,
          workspaces: nextWorkspaces,
          conversations: nextConversations,
          conversationsLoaded: true,
          // 与主机清单同一次请求回来：置位后侧栏才允许把「空」读成空态
          hostsLoaded: true,
          skills: nextSkills,
          subagentSettings: nextSubagents.subagents,
          subagentBuiltins: nextSubagents.builtin ?? [],
          conversationTitleModel: nextConversationTitleModel,
          browserInstalled: nextBrowserRuntime.runtime.installed,
          language: nextLanguage.language,
          error: null
        })
        // 服务端语言同步进本机 i18n 单例（工具 / 提示词已按它生成）
        setLanguage(nextLanguage.language)
        persistLanguage(nextLanguage.language)
        // 模型 / ACP agent 清单**到齐之后**才补草稿页的预选：校验要读这两份清单，
        // 早调等于白调。刷新后直接落在新对话页（关光标签 + 刷新 / 空工作区 / 首次启动）
        // 时没有任何入口调 `openConversation(null)`，不补的话上次的模型就白记了。
        get().fillDraftTarget()
        // 当前工作区被删 / 目录没了：退到第一个工作区。
        // ⚠️ 优先落**带目录**的：path 为空的内置「任务」虚拟工作区在侧栏里不显示，
        // 落到它上面的话，恢复逻辑会把它的旧会话偷偷打开 —— 用户看到的就是
        // 「项目里没有会话，消息却显示出来了」（实测）。
        //
        // `current === null`（还没选项目）**保留**：那是界面上的真实状态，发送时会提示
        // 先选一个项目；这里替他落到某个项目上等于把「还没选」这个事实吃掉。
        const current = get().activeWorkspaceId
        if (current && !nextWorkspaces.some((w) => w.id === current && w.path)) {
          set({
            // 落到**真项目**上：path 为空的虚拟工作区没有目录，拿它当「当前项目」
            // 会让人接着往里建会话
            activeWorkspaceId: nextWorkspaces.find((w) => w.path)?.id ?? null
          })
        }
      } catch (err) {
        /**
         * token 失效（服务端重启换了密钥 / 在别处登出）：**走完整的 `disconnect()`**，
         * 不是只把 `connection` 置 null。
         *
         * 只置 null 会留下半截现场：`error` 还挂着这一轮的报错（登录页会把它当常驻 toast
         * 弹出来）、会话现场 / 队列 / 列表也都还在，下次连上别的服务端会去恢复不存在的 id。
         * `disconnect()` 里那套清场就是为这件事写的，这里别再造一份简化版。
         */
        if (err instanceof ApiError && err.status === 401) {
          get().disconnect()
          return
        }
        get().setError(errorMessage(err))
      } finally {
        get().setBusy(false)
      }
    },

    // 全局状态 WS：服务端改了就推，前端不再轮询。连上先收 `init` 全量快照，之后各域
    // 有变更只推对应 `snapshot`（新增 / 删除会话、改模型、工作区变化都实时反映）。
    bindStateWs: (): (() => void) => {
      initStateClient()
      const bindings: Array<[string, (v: unknown) => void]> = [
        ['health', (v) => set({ health: (v as HealthInfo | null) ?? null })],
        ['models', (v) => set({ models: (v as ModelView[]) ?? [] })],
        ['acpAgents', (v) => set({ acpAgents: (v as AcpAgentView[]) ?? [] })],
        ['mcpServers', (v) => set({ mcpServers: (v as McpServerView[]) ?? [] })],
        ['sshHosts', (v) => set({ sshHosts: (v as HostConfig[]) ?? [] })],
        ['hostGroups', (v) => set({ hostGroups: (v as HostGroup[]) ?? [] })],
        [
          'sshTunnels',
          (v) => {
            const snap = v as SshTunnelsSnapshot | null
            set({ sshTunnels: snap?.tunnels ?? [], tunnelRuntimes: snap?.runtimes ?? [] })
          }
        ],
        ['scripts', (v) => set({ scripts: (v as ScriptEntry[]) ?? [] })],
        ['scriptGroups', (v) => set({ scriptGroups: (v as ScriptGroup[]) ?? [] })],
        ['workspaces', (v) => set({ workspaces: (v as AgentWorkspace[]) ?? [] })],
        ['conversations', (v) => set({ conversations: (v as ConversationSummary[]) ?? [] })],
        ['skills', (v) => set({ skills: (v as SkillListResult | null) ?? null })]
      ]
      const offs = bindings.map(([key, setter]) => {
        const apply = () => setter(getSnapshot(key))
        apply()
        return subscribe(key, apply)
      })
      return () => offs.forEach((off) => off())
    },

    // ---------- 会话清单 ----------
    markConversationSeen: async (id, runId) => {
      const api = requireApi()
      const response = await api.markConversationSeen(id, runId)
      // 服务端已读时幂等请求不会再推 WS。只采信目标会话的已读结果，保留最新清单及新轮次。
      if (get().getApi() !== api || !response.some((c) => c.id === id && !c.unseen)) return
      const { conversations } = get()
      const current = conversations.find((c) => c.id === id)
      if (!current?.unseen || (current.unseenRunId ?? null) !== runId) return
      const { unseen: _seen, unseenRunId: _run, ...seen } = current
      set({ conversations: conversations.map((c) => c === current ? seen : c) })
    },
    renameConversation: async (id, title) => {
      const api = get().getApi()
      if (!api || !title.trim()) return
      try {
        set({ conversations: await api.renameConversation(id, title.trim()) })
      } catch (err) {
        get().setError(errorMessage(err))
      }
    },

    archiveConversation: async (id, archived) => {
      const api = get().getApi()
      if (!api) return
      try {
        set({ conversations: await api.archiveConversation(id, archived) })
      } catch (err) {
        get().setError(errorMessage(err))
      }
    },

    pinConversation: async (id, pinned) => {
      const api = get().getApi()
      if (!api) return
      try {
        set({ conversations: await api.pinConversation(id, pinned) })
      } catch (err) {
        get().setError(errorMessage(err))
      }
    },

    // ---------- 配置类动作 ----------
    saveAcpAgent: (input) => withRefresh(() => requireApi().saveAcpAgent(input)),
    deleteAcpAgent: (id) => withRefresh(() => requireApi().deleteAcpAgent(id)),
    probeAcpCapabilities: (agentId) => requireApi().probeAcpCapabilities(agentId),
    authenticateAcpAgent: async (agentId, methodId) => {
      try {
        await requireApi().authenticateAcpAgent(agentId, methodId)
        return true
      } catch (err) {
        get().setError(errorMessage(err))
        return false
      }
    },
    logoutAcpAgent: async (agentId) => {
      try {
        await requireApi().logoutAcpAgent(agentId)
        return true
      } catch (err) {
        get().setError(errorMessage(err))
        return false
      }
    },
    loadAcpModels: (agentId, force = false) => {
      const agent = get().acpAgents.find((a) => a.id === agentId)
      if (!agent) {
        return Promise.resolve({ message: '这个 Agent 已经不在清单里了' } satisfies AcpModelLoadError)
      }
      // 拉过且不强制：直接用缓存（模型选择器每次打开都探一次 agent 进程太贵）。
      // 「拉过」= models 字段在（空数组也算），缺失才是从来没加载过。
      if (!force && agent.models !== undefined) return Promise.resolve(null)
      const pending = acpModelLoads.get(agentId)
      if (pending) return pending
      const task = (async (): Promise<AcpModelLoadError | null> => {
        try {
          const api = requireApi()
          /**
           * 用 `/capabilities` 而不是 `/models`：两者都要起一个 agent 进程问一次，
           * 但 capabilities 的返回**包含**模型清单。顺带把完整能力存进进程内缓存，
           * 选中同一个 agent 时 `probeDraftAcp` 直接命中，不再起第二个进程。
           */
          const probe = await api.probeAcpCapabilities(agentId)
          await api.saveAcpAgent({
            id: agent.id,
            name: agent.name,
            command: agent.command,
            args: agent.args,
            models: probe.models.options
          })
          setCachedAcpCapabilities(agentId, undefined, probe)
          await get().refresh()
          return null
        } catch (err) {
          const detail = (err as { detail?: unknown } | null)?.detail
          return {
            message: errorMessage(err),
            ...(typeof detail === 'string' && detail.trim() ? { detail } : {})
          }
        } finally {
          acpModelLoads.delete(agentId)
        }
      })()
      acpModelLoads.set(agentId, task)
      return task
    },
    checkAcpAgent: (agentId) => {
      const pending = acpChecks.get(agentId)
      if (pending) return pending
      const task = (async (): Promise<{
        ok: boolean
        error?: string
        detail?: string
        persisted: boolean
      }> => {
        try {
          const result = await requireApi().checkAcpAgent(agentId)
          // 只替换这一行：检测结果里已经是最新的 models + health，不需要再刷全量清单
          set({
            acpAgents: get().acpAgents.map((agent) =>
              agent.id === result.agent.id ? result.agent : agent
            )
          })
          return result.ok
            ? { ok: true, persisted: true }
            : {
                ok: false,
                persisted: true,
                ...(result.error ? { error: result.error } : {}),
                ...(result.agent.health?.detail ? { detail: result.agent.health.detail } : {})
              }
        } catch (err) {
          // 连请求都没跑完：服务端没机会写 health，界面只能就地用 toast 提示
          return { ok: false, error: errorMessage(err), persisted: false }
        } finally {
          acpChecks.delete(agentId)
        }
      })()
      acpChecks.set(agentId, task)
      return task
    },
    /**
     * 保存 MCP server；成功返回保存后的视图（自动保存 / 发起 OAuth 需要新 id），失败返回 null。
     */
    saveMcpServer: async (input) => {
      const api = requireApi()
      const beforeIds = new Set(get().mcpServers.map((server) => server.id))
      try {
        const servers = await api.saveMcpServer(input)
        set({ mcpServers: servers })
        await get().refresh()
        return input.id
          ? (servers.find((server) => server.id === input.id) ?? null)
          : (servers.find((server) => !beforeIds.has(server.id)) ?? null)
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    deleteMcpServer: (id) => withRefresh(() => requireApi().deleteMcpServer(id)),
    revokeMcpOAuth: (id) => withRefresh(() => requireApi().revokeMcpOAuth(id)),
    saveSshHost: (input) => withRefresh(() => requireApi().saveSshHost(input)),
    deleteSshHost: (id) => withRefresh(() => requireApi().deleteSshHost(id)),
    duplicateSshHost: (id) => withRefresh(() => requireApi().duplicateSshHost(id)),
    // ---------- 主机分组（主机 / 终端共用的多级归类树） ----------
    //
    // **不刷全量列表**（与上面那批 `withRefresh` 不同）：这几个接口回的就是受影响的那
    // 两份数据（分组树 / 主机清单），直接写回 store 即可。拖拽重排是高频动作，为它跑
    // 一遍 `refresh()`（十几个接口）会让松手后的界面卡一下才跟上。
    saveHostGroup: async (input) => {
      try {
        set({ hostGroups: await requireApi().saveHostGroup(input) })
        return true
      } catch (err) {
        get().setError(errorMessage(err))
        return false
      }
    },
    deleteHostGroup: (id, deleteHosts) =>
      withHostTree(() => requireApi().deleteHostGroup(id, deleteHosts)),
    arrangeHosts: (input) => withHostTree(() => requireApi().arrangeHosts(input)),
    // 隧道：只写回快照（理由见 withTunnelSnapshot）
    saveSshTunnel: (input) => withTunnelSnapshot(() => requireApi().saveSshTunnel(input)),
    deleteSshTunnel: (id) => withTunnelSnapshot(() => requireApi().deleteSshTunnel(id)),
    startSshTunnel: (id) => withTunnelSnapshot(() => requireApi().startSshTunnel(id)),
    stopSshTunnel: (id) => withTunnelSnapshot(() => requireApi().stopSshTunnel(id)),
    // ---------- 主机脚本（scripts） ----------
    saveScript: (input) => withRefresh(() => requireApi().saveScript(input)),
    deleteScript: (id) => withRefresh(() => requireApi().deleteScript(id)),
    arrangeScripts: (input) => withRefresh(() => requireApi().arrangeScripts(input)),
    saveScriptGroup: (input) => withRefresh(() => requireApi().saveScriptGroup(input)),
    deleteScriptGroup: (id, deleteScripts) =>
      withRefresh(() => requireApi().deleteScriptGroup(id, deleteScripts)),
    // ---------- 数据导入 / 导出（左下角菜单） ----------
    /**
     * 导出：**不刷列表** —— 只是把库里的数据读出来打包，一个字段都没动。
     * 失败写 error 并返回 null（界面据此提示，不用去猜 error 文案）。
     */
    exportTransferData: async (input) => {
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return null
      }
      try {
        return await api.exportTransfer(input)
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    /** 解析导入包看摘要：同样**不刷列表**（服务端一个字都没写） */
    inspectTransferData: async (input) => {
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return null
      }
      try {
        return await api.inspectTransfer(input)
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    /**
     * 执行导入：**成功刷全量列表**（一次可能同时动了主机 / 脚本两组数据，
     * 逐项写回容易漏一项、界面就一直停在旧值 —— 同 `withRefresh` 那段注释的教训）。
     * 但这里不能直接用 `withRefresh`：它的返回值被压成了 `boolean`，而界面要的是统计数字。
     */
    applyTransferData: async (input) => {
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return null
      }
      try {
        const result = await api.applyTransfer(input)
        await get().refresh()
        return result
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    /**
     * 解析远端路径。未连接时抛错：调用方要把它显示在拖拽上传确认条的「连接失败」态里
     * （静默返回空串会让人以为「目录就是空的」）。
     */
    sftpRealpath: async (hostId, path) => {
      const api = get().getApi()
      if (!api) throw new Error('未连接服务端')
      return await api.sftpRealpath(hostId, path)
    },
    /**
     * SFTP 文件管理的读写动作：统一「没连上服务端就抛错」这一档，调用方不必各自判一遍
     * `api` 是不是 null。未连接抛错而不是静默返回空 —— 面板要把它显示成错误态，
     * 静默返回空列表会让人以为「目录是空的」。
     */
    sftpList: async (hostId, path) => requireApi().sftpList(hostId, path),
    sftpMkdir: async (hostId, path) => requireApi().sftpMkdir(hostId, path),
    sftpRename: async (hostId, from, to) => requireApi().sftpRename(hostId, from, to),
    sftpRemove: async (hostId, path) => requireApi().sftpRemove(hostId, path),
    sftpCopy: async (hostId, from, to) => requireApi().sftpCopy(hostId, from, to),
    sftpMove: async (hostId, from, to) => requireApi().sftpMove(hostId, from, to),
    saveModel: (input) => withRefresh(() => requireApi().saveModel(input)),
    deleteModel: (id) => withRefresh(() => requireApi().deleteModel(id)),
    toggleSkill: (id, enabled) => {
      const s = get().skills?.settings ?? { disabled: [], extraDirs: [] }
      const next = enabled ? s.disabled.filter((x) => x !== id) : [...new Set([...s.disabled, id])]
      // extraDirs 也要一起带上：服务端按**全量**语义写，漏传会被清空
      return withRefresh(() => requireApi().saveSkills(next, s.extraDirs))
    },
    /**
     * 全量保存「额外技能发现目录」。`dirs` 是完整清单（与 toggleSkill 同款全量语义），
     * 增 / 删都由调用方算好新清单 —— 加目录会改变扫到的技能，所以要整表刷新。
     */
    setSkillDirs: (dirs) => {
      const disabled = get().skills?.settings.disabled ?? []
      return withRefresh(() => requireApi().saveSkills(disabled, dirs))
    },
    toggleSubagent: (id, enabled) => {
      const enabledIds = get().subagentSettings?.enabled ?? []
      const next = enabled ? [...new Set([...enabledIds, id])] : enabledIds.filter((x) => x !== id)
      return withRefresh(() => requireApi().saveSubagents({ enabled: next }))
    },
    setSubagentModel: (model) =>
      withRefresh(() =>
        requireApi().saveSubagents(
          model
            ? { modelConfigId: model.configId, modelId: model.modelId }
            : { modelConfigId: null, modelId: null }
        )
      ),
    setConversationTitleModel: (model) =>
      withRefresh(() => requireApi().saveConversationTitleModel(model)),
    setSubagentModelFor: (id, model) => {
      const next = { ...(get().subagentSettings?.models ?? {}) }
      // null = 回兜底：**删掉这个 key** 而不是写一对 null（服务端只认成对的非空字符串）
      if (model === null) delete next[id]
      else next[id] = { modelConfigId: model.configId, modelId: model.modelId }
      return withRefresh(() => requireApi().saveSubagents({ models: next }))
    },
    setSubagentMaxSteps: (id, steps) => {
      const next = { ...(get().subagentSettings?.maxSteps ?? {}) }
      // null = 恢复默认：**删掉这个 key** 而不是写 null（服务端只认数字）
      if (steps === null) delete next[id]
      else next[id] = steps
      return withRefresh(() => requireApi().saveSubagents({ maxSteps: next }))
    },
    saveSubagentDefinitions: (definitions) =>
      withRefresh(() => requireApi().saveSubagents({ definitions })),
    saveSubagentOverrides: (overrides) =>
      withRefresh(() => requireApi().saveSubagents({ overrides })),
    resetSubagent: (id) => {
      const state = get()
      const overrides = { ...(state.subagentSettings?.overrides ?? {}) }
      const models = { ...(state.subagentSettings?.models ?? {}) }
      const maxSteps = { ...(state.subagentSettings?.maxSteps ?? {}) }
      delete overrides[id]
      delete models[id]
      delete maxSteps[id]
      return withRefresh(() =>
        requireApi().saveSubagents({ overrides, models, maxSteps })
      )
    },
    /**
     * 保存界面语言：先让本机界面立刻切过去（乐观更新），再写服务端。
     * 服务端成功返回归一化后的值，以它为准；失败则把错误写进全局 error，但本机选择保留。
     */
    saveLanguage: async (language) => {
      setLanguage(language)
      persistLanguage(language)
      set({ language })
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return false
      }
      try {
        const saved = await api.saveLanguage(language)
        setLanguage(saved.language)
        persistLanguage(saved.language)
        set({ language: saved.language, error: null })
        return true
      } catch (err) {
        get().setError(errorMessage(err))
        return false
      }
    },
    addWorkspace: async (input) => {
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return null
      }
      try {
        const workspace = await api.addWorkspace(input)
        await get().refresh()
        return workspace
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    cloneWorkspace: async (input) => {
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return null
      }
      try {
        const result = await api.cloneWorkspace(input)
        // 取消 / 转到后台：都是正常结局，不刷列表、不写 error
        if ('canceled' in result || 'detached' in result) return null
        await get().refresh()
        return result
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    /**
     * 取消后台任务。刻意**吞掉错误**：取消是用户的正常操作，服务端也做成幂等，
     * 这里再抛一个「取消失败」只会让用户点完取消又看到一个报错。
     */
    cancelBackgroundTask: async (id) => {
      const api = get().getApi()
      if (!api) return
      try {
        await api.cancelBackgroundTask(id)
      } catch {
        // 见上：克隆那边收场时会自己更新状态，不必打扰用户
      }
    },
    /** 转到后台：同样吞错（失败时任务仍在跑，最多是等待方没立刻收包） */
    detachBackgroundTask: async (id) => {
      const api = get().getApi()
      if (!api) return
      try {
        await api.detachBackgroundTask(id)
      } catch {
        // 见上
      }
    },
    /**
     * 新建容器型项目。
     *
     * 与 `cloneWorkspace` 逐字同款（服务端可能还要 clone，也可能是几秒的登记动作）：
     * 成功刷新列表并回工作区，失败把服务端的人话原因落进 `app.error` 并回 null。
     */
    createContainerProject: async (input) => {
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return null
      }
      try {
        const workspace = await api.createContainerProject(input)
        await get().refresh()
        return workspace
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    /** 改容器型项目（改名 / 换镜像 / 预览端口 / 发布开关）—— 成功后刷新列表 */
    updateContainerProject: async (id, input) => {
      const api = get().getApi()
      if (!api) {
        get().setError('未连接服务端')
        return false
      }
      try {
        await api.updateContainerProject(id, input)
        await get().refresh()
        return true
      } catch (err) {
        get().setError(errorMessage(err))
        return false
      }
    },
    renameWorkspace: (id, name) => withRefresh(() => requireApi().renameWorkspace(id, name)),
    setWorkspaceIcon: (id, iconData) => withRefresh(() => requireApi().setWorkspaceIcon(id, iconData)),
    deleteWorkspace: (id, options) =>
      withRefresh(() => requireApi().deleteWorkspace(id, options)),

    // ---------- 只读探测 / 无状态动作 ----------
    probeAcpModels: (agentId) => requireApi().probeAcpModels(agentId),
    detectAcpAgents: () => requireApi().detectAcpAgents(),
    listMcpTools: () => requireApi().listMcpTools(),
    probeMcpServerTools: (id) => requireApi().probeMcpServerTools(id),
    startMcpOAuth: (id, force) => requireApi().startMcpOAuth(id, force),
    cancelMcpOAuth: (id) => requireApi().cancelMcpOAuth(id),
    getMcpOAuthStatus: (id) => requireApi().getMcpOAuthStatus(id),
    probeUpstreamModels: async (input) => {
      const res = await requireApi().probeUpstreamModels(input)
      return res.models
    },
    listModelOAuthProviders: () => requireApi().listModelOAuthProviders(),
    startModelOAuth: (providerId) => requireApi().startModelOAuth(providerId),
    getModelOAuthSession: (id) => requireApi().getModelOAuthSession(id),
    respondModelOAuth: (id, value) => requireApi().respondModelOAuth(id, value),
    cancelModelOAuth: (id) => requireApi().cancelModelOAuth(id),
    logoutModelOAuth: (providerId) => requireApi().logoutModelOAuth(providerId),
    getGithubAuthStatus: () => requireApi().getGithubAuthStatus(),
    saveGithubToken: (token) => requireApi().saveGithubToken(token),
    clearGithubToken: () => requireApi().clearGithubToken(),
    reloadSkills: async () => {
      const api = get().getApi()
      if (!api) return
      try {
        set({ skills: await api.listSkills() })
      } catch (err) {
        get().setError(errorMessage(err))
      }
    },
    readSkill: (id) => requireApi().readSkill(id),
    listAcpAgentSessions: (agentId, cwd) => {
      const api = get().getApi()
      if (!api) return Promise.resolve({ supported: false, sessions: [] } as Awaited<ReturnType<AgentApi['listAcpAgentSessions']>>)
      return api.listAcpAgentSessions(agentId, cwd).catch(() => ({ supported: false, sessions: [] } as Awaited<ReturnType<AgentApi['listAcpAgentSessions']>>))
    },
    listAcpAgentModes: (agentId, conversationId) => {
      const api = get().getApi()
      if (!api) return Promise.resolve({ supported: false, modes: [], currentModeId: null } as Awaited<ReturnType<AgentApi['listAcpAgentModes']>>)
      return api.listAcpAgentModes(agentId, conversationId).catch(() => ({ supported: false, modes: [], currentModeId: null } as Awaited<ReturnType<AgentApi['listAcpAgentModes']>>))
    },
    setAcpAgentMode: async (agentId, conversationId, modeId) => {
      const state = get()
      const api = state.getApi()
      if (!api) return { ok: false, error: '未连接服务端' }
      const conversation = state.conversations.find((c) => c.id === conversationId)
      const prev = conversation?.acpModes
      if (conversation?.backend !== 'acp' || conversation.configId !== agentId ||
          !prev?.available.some((mode) => mode.id === modeId)) {
        return { ok: false, error: t('当前模型不支持这个模式') }
      }
      if (state.slices[conversationId]?.acpConfigLoading || state.slices[conversationId]?.acpConfigError) {
        return { ok: false, error: t('模型配置尚未就绪，请稍后切换模式') }
      }
      if (prev.current === modeId) return { ok: true }
      const optimistic = { ...prev, current: modeId }
      set((s) => ({ conversations: s.conversations.map((c) =>
        c.id === conversationId ? { ...c, acpModes: optimistic } : c
      ) }))
      const res = await api
        .setAcpAgentMode(agentId, conversationId, modeId)
        .catch((err) => ({ ok: false, error: errorMessage(err) }))
      if (!res.ok) {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            c.id === conversationId && c.backend === 'acp' && c.configId === agentId &&
            c.modelId === conversation.modelId && c.acpModes === optimistic
              ? { ...c, acpModes: prev } : c
          )
        }))
      }
      return res
    },
    setAcpThoughtLevel: async (agentId, conversationId, value) => {
      const state = get()
      const api = state.getApi()
      if (!api) return { ok: false, error: '未连接服务端' }
      const conversation = state.conversations.find((c) => c.id === conversationId)
      const prev = conversation?.acpThoughtLevel
      if (conversation?.backend !== 'acp' || conversation.configId !== agentId ||
          !prev?.options.some((option) => option.value === value)) {
        return { ok: false, error: t('当前模型不支持这个思考档') }
      }
      const slice = state.slices[conversationId]
      if (slice?.streaming || slice?.acpConfigLoading) return { ok: false, error: t('会话正忙，请稍后切换思考档') }
      if (prev.current === value) return { ok: true }
      const optimistic = { ...prev, current: value }
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === conversationId ? { ...c, acpThoughtLevel: optimistic } : c
        )
      }))
      const res = await api
        .setAcpAgentThoughtLevel(agentId, conversationId, value)
        .catch((err) => ({ ok: false, error: errorMessage(err) }))
      if (!res.ok) {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            // 只撤回本次写入；迟到的失败不能复活新模型已移除的档位或覆盖配置通知。
            c.id === conversationId && c.backend === 'acp' && c.configId === agentId &&
            c.modelId === conversation.modelId && c.acpThoughtLevel === optimistic
              ? { ...c, acpThoughtLevel: prev } : c
          )
        }))
      }
      return res
    },
    setAcpConfigOption: async (agentId, conversationId, configId, value) => {
      const state = get()
      const api = state.getApi()
      if (!api) return { ok: false, error: '未连接服务端' }
      const conversation = state.conversations.find((c) => c.id === conversationId)
      const prev = conversation?.acpOptions
      const option = prev?.options.find((o) => o.configId === configId)
      if (conversation?.backend !== 'acp' || conversation.configId !== agentId || !option) {
        return { ok: false, error: t('这个 agent 不支持这个配置项') }
      }
      const valid =
        option.kind === 'boolean'
          ? typeof value === 'boolean'
          : typeof value === 'string' && option.options.some((o) => o.value === value)
      if (!valid) return { ok: false, error: t('这个配置项不支持所选值') }
      const slice = state.slices[conversationId]
      if (slice?.streaming || slice?.acpConfigLoading) {
        return { ok: false, error: t('会话正忙，请稍后切换配置') }
      }
      if (option.current === value) return { ok: true }
      const optimistic = {
        options: prev!.options.map((item) =>
          item.configId === configId ? { ...item, current: value } : item
        )
      }
      set((s) => ({
        conversations: s.conversations.map((c) =>
          c.id === conversationId ? { ...c, acpOptions: optimistic } : c
        )
      }))
      const res = await api
        .setAcpAgentConfigOption(agentId, conversationId, configId, value)
        .catch((err) => ({ ok: false, error: errorMessage(err) }))
      if (!res.ok) {
        set((s) => ({
          conversations: s.conversations.map((c) =>
            // 只撤回本次写入；迟到的失败不能覆盖 agent 刚推来的新清单
            c.id === conversationId && c.backend === 'acp' && c.configId === agentId &&
            c.modelId === conversation.modelId && c.acpOptions === optimistic
              ? { ...c, acpOptions: prev } : c
          )
        }))
      }
      return res
    },
    deleteAcpAgentSession: (agentId, sessionId) => {
      const api = get().getApi()
      if (!api) return Promise.resolve({ ok: false, supported: true, error: '未连接服务端' } as Awaited<ReturnType<AgentApi['deleteAcpAgentSession']>>)
      return api.deleteAcpAgentSession(agentId, sessionId).catch((err) => ({ ok: false, supported: true, error: errorMessage(err) } as Awaited<ReturnType<AgentApi['deleteAcpAgentSession']>>))
    },
    listWorkspaceFiles: async (workspaceId, dir = '', includeIgnored = false) => {
      const api = get().getApi()
      if (!api || !workspaceId) return { entries: [] }
      try {
        return await api.listWorkspaceFiles(workspaceId, dir, includeIgnored)
      } catch {
        return { entries: [] }
      }
    },
    searchWorkspaceFiles: async (workspaceId, query, limit, kind) => {
      const api = get().getApi()
      if (!api || !workspaceId) throw new Error('未连接服务端')
      return api.searchWorkspaceFiles(workspaceId, query, limit, kind)
    },
    searchWorkspaceFileContents: async (workspaceId, query, opts) => {
      const api = get().getApi()
      if (!api || !workspaceId) throw new Error('未连接服务端')
      return await api.searchWorkspaceFileContents(workspaceId, query, opts)
    },
    readWorkspaceFile: async (workspaceId, path) => {
      const api = get().getApi()
      if (!api || !workspaceId) return null
      try {
        return await api.readWorkspaceFile(workspaceId, path)
      } catch {
        return null
      }
    },
    writeWorkspaceFile: async (workspaceId, path, content) => {
      const api = get().getApi()
      if (!api || !workspaceId) return '未连接'
      try {
        await api.writeWorkspaceFile(workspaceId, path, content)
        return null
      } catch (err) {
        return errorMessage(err)
      }
    },
    scaffoldWorkspaceFile: async (workspaceId, input) => {
      const api = get().getApi()
      if (!api || !workspaceId) return '未连接'
      try {
        return await api.scaffoldWorkspaceFile(workspaceId, input)
      } catch (err) {
        return errorMessage(err)
      }
    },
    fetchWorkspaceMedia: async (workspaceId, path) => {
      const api = get().getApi()
      if (!api || !workspaceId) return null
      try {
        return await api.fetchWorkspaceMedia(workspaceId, path)
      } catch {
        return null
      }
    },
    downloadWorkspaceFile: async (workspaceId, path, fileName, isDir, includeIgnored, options) => {
      const api = get().getApi()
      if (!api || !workspaceId) return '未连接'
      try {
        return await api.downloadWorkspaceFile(workspaceId, path, fileName, isDir, includeIgnored, options)
      } catch (err) {
        return errorMessage(err)
      }
    },
    /**
     * 删除工作区里的文件或目录（递归）。
     *
     * 文件树不进 store（按需拉），所以这里**不必**刷列表 —— 面板自己 `refresh()`。
     * 出错时把服务端原话写进 error（顶栏横幅），同时返回给调用方 toast。
     */
    deleteWorkspaceFile: async (workspaceId, path): Promise<WorkspaceWriteResult> => {
      const api = get().getApi()
      if (!api || !workspaceId) {
        get().setError('未连接服务端')
        return { ok: false, error: '未连接服务端' }
      }
      try {
        await api.deleteWorkspaceFile(workspaceId, path)
        return { ok: true }
      } catch (err) {
        const message = errorMessage(err)
        get().setError(message)
        return { ok: false, error: message }
      }
    },
    /**
     * 复制工作区里的文件或目录到指定父目录。
     * 成功带新条目相对路径；目标存在同名时服务端 409，原样带回来。
     */
    copyWorkspaceFile: async (workspaceId, path, dest): Promise<WorkspaceWriteResult> => {
      const api = get().getApi()
      if (!api || !workspaceId) {
        get().setError('未连接服务端')
        return { ok: false, error: '未连接服务端' }
      }
      try {
        const res = await api.copyWorkspaceFile(workspaceId, path, dest)
        return { ok: true, path: res.path }
      } catch (err) {
        const message = errorMessage(err)
        get().setError(message)
        return { ok: false, error: message }
      }
    },
    /**
     * 移动 / 重命名工作区里的文件或目录到指定父目录。
     * 成功带新条目相对路径；目标存在同名时服务端 409，原样带回来。
     * 传 `name` = 重命名（只换最后一段）。
     */
    moveWorkspaceFile: async (workspaceId, path, dest, name): Promise<WorkspaceWriteResult> => {
      const api = get().getApi()
      if (!api || !workspaceId) {
        get().setError('未连接服务端')
        return { ok: false, error: '未连接服务端' }
      }
      try {
        const res = await api.moveWorkspaceFile(workspaceId, path, dest, name)
        return { ok: true, path: res.path }
      } catch (err) {
        const message = errorMessage(err)
        get().setError(message)
        return { ok: false, error: message }
      }
    },
    /**
     * 在工作区某目录下新建文件夹。
     *
     * 文件树不进 store（按需拉），所以这里**不刷任何清单**，面板自己 `refresh()`。
     * 失败时把服务端原话返回给调用方 toast；也写进 `error`（顶栏横幅），与删除 / 复制一致。
     */
    createWorkspaceDir: async (workspaceId, parent, name): Promise<string | null> => {
      const api = get().getApi()
      if (!api || !workspaceId) {
        get().setError('未连接服务端')
        return '未连接服务端'
      }
      try {
        await api.createWorkspaceDir(workspaceId, { parent, name })
        return null
      } catch (err) {
        const message = errorMessage(err)
        get().setError(message)
        return message
      }
    },
    gitStatus: (workspaceId, repo) => requireApi().gitStatus(workspaceId, repo),
    gitBranches: (workspaceId, prune, repo) => requireApi().gitBranches(workspaceId, prune, repo),
    gitLog: (workspaceId, limit = 30, skip = 0, repo) =>
      requireApi()
        .gitLog(workspaceId, limit, skip, repo)
        .then((r) => r.commits),
    gitDiff: (workspaceId, path, staged, repo) => requireApi().gitDiff(workspaceId, path, staged, repo),
    gitCommit: (workspaceId, hash) => requireApi().gitCommit(workspaceId, hash),
    gitAction: (workspaceId, input, repo) =>
      requireApi()
        .gitAction(workspaceId, input, repo)
        .then((r) => {
          // 分支 / 仓库状态变了：侧栏那格是**按工作区缓存一次**的，不喊一声会一直显示旧值
          if (BRANCH_AFFECTING_GIT_ACTIONS.has(input.action))
            notifyWorkspaceGitChanged(workspaceId)
          return r.output
        }),
    createWorktree: async (workspaceId, input) => {
      const api = get().getApi()
      if (!api) return null
      try {
        const created = await api.createWorktree(workspaceId, input)
        await get().refresh()
        return created
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    scanWorktrees: (workspaceId) => requireApi().scanWorktrees(workspaceId),
    loadWorktree: async (workspaceId, input) => {
      const api = get().getApi()
      if (!api) return null
      try {
        const created = await api.loadWorktree(workspaceId, input)
        await get().refresh()
        return created
      } catch (err) {
        get().setError(errorMessage(err))
        return null
      }
    },
    listServerDirs: (path) => requireApi().listServerDirs(path),
    createServerDir: (parent, name) =>
      requireApi()
        .createServerDir({ parent, name })
        .then((res) => res.path),
    /**
     * 这台机器上有哪些 shell（终端面板「选择终端」下拉用）。
     *
     * ⚠️ 未连接时必须返回**被拒绝的 Promise**，不能同步抛 ——
     * 调用方是 `void listTerminalShells().catch(...)`，同步抛出它接不住，应用会直接崩。
     */
    listTerminalShells: () => {
      const api = get().getApi()
      return api ? api.listTerminalShells() : Promise.reject(new Error('未连接服务端'))
    }
  }
}
