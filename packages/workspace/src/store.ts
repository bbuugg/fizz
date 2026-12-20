/**
 * Agent 内核的持久化：一个 JSON 文件 + 原子写盘，密钥字段单独加密。
 *
 * 为什么不用 electron-store：那是桌面端的东西（依赖 app.getPath）。server / cli
 * 需要一个**与 Electron 无关**的同构存储，所以这里自己写最小的那份：
 * - 数据目录：`FIZZ_DATA_DIR`，缺省 `~/.fizz-server`；
 * - 写盘：先写 `.tmp` 再 `rename`（POSIX / Windows 上 rename 都是原子的），
 *   避免进程被杀在写一半时把配置写坏；
 * - API key：AES-256-GCM 加密后存（`enc:v1:` 前缀）。主密钥取 `FIZZ_SECRET_KEY`，
 *   没有就生成一份 `secret.key`（0600）——**绝不落明文密钥**，
 *   因为这个服务是准备暴露端口给人连的。
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  AgentConversation,
  AgentWorkspace,
  AiModelConfig,
  ScriptEntry,
  ScriptGroup,
  SshAuthType,
  SshCharset,
  SshTunnel,
  HostGroup,
  TaskTrigger
} from '@fizz/contracts/types'
import type { AcpAgentConfig } from '@fizz/acp'
import type { McpOAuthPending, McpServerConfig } from '@fizz/mcp'
import type { SkillSettings } from '@fizz/skills'
import type { PluginSettings } from '@fizz/plugin'
import type { PluginConversationTask } from '@fizz/contracts'
import type {
  OrchestrationRun,
  OrchestrationTask,
  OrchestrationDispatch,
  OrchestrationMessage
} from '@fizz/contracts'
import { recoverPluginTasks } from './plugin-task-domain'
import {
  normalizeSubagentSettings,
  type SubagentSettings
} from '@fizz/contracts/types'
// 读盘归一化模型清单用（写盘那条路在 domain.ts 里，共用同一个函数，别另写一份）
import { normalizeModelEntries } from './domain'
// ⚠️ 走**根入口**而不是 `@fizz/contracts/browser` 子路径：各端的 vite config 只为
// 「列出来的」子路径写了 alias（前缀匹配下未列出的子路径会被拼成 index.ts/browser），
// 而根入口四处都登记过。browser.ts 本身就是浏览器安全的，从根入口引不会带进 Node 代码。
import {
  normalizeSystemMonitorSettings,
  DEFAULT_SYSTEM_MONITOR_SETTINGS,
  type SystemMonitorSettings,
  detectLanguageFromLocale,
  type AppLanguage,
  normalizeContainerPublicSettings,
  type ContainerPublicSettings,
  normalizeDockerConnectionSettings,
  type DockerConnectionSettings,
  normalizePrefs,
  DEFAULT_PREFS,
  type PrefsSnapshot,
  normalizeConversationTitleModel,
  type HistoryMcpSettings,
  type ConversationTitleModelSetting
} from '@fizz/contracts'
import {
  conversationRootFor,
  fallbackConversationRoot,
  listConversationsIn,
  listRemoteConversations,
  removeConversationDir,
  rewriteConversationData,
  writeConversation as writeConversationToRoot
} from './conversation-store'

/**
 * 落盘形状的 SSH 主机：= 客户端可见的 `SshHostConfig`，但把凭据换成**密文**。
 *
 * 与 `AiModelConfig.apiKey` 同款「只进不出」：领域层读列表时先抹成 `has*` 脱敏标记
 * （`toSshView`），密文本身绝不进 HTTP 应答；明文只在服务端建连时解密用。
 */
export interface StoredSshHost {
  id: string
  kind?: 'ssh'
  name: string
  host: string
  port: number
  username: string
  authType: SshAuthType
  /** 加密后的密码（`enc:v1:`）；无 = 没设过 */
  password?: string
  /** 加密后的私钥正文 */
  privateKey?: string
  /** 加密后的私钥口令 */
  passphrase?: string
  /** 跳板机（另一台 SSH 主机的 id） */
  jumpHostId?: string
  /** 终端字符集；缺省 utf-8 */
  charset?: SshCharset
  /** 保活间隔（秒）；缺省 30，0 = 关闭 */
  keepaliveInterval?: number
  /** 所属主机分组（`HostGroup.id`）；无 = 未分组 */
  groupId?: string
  createdAt: number
  updatedAt: number
}

/**
 * 落盘形状的**本机终端**配置：= 客户端可见的 `LocalHostConfig`，无凭据，字段一一对应。
 *
 * 与 `StoredSshHost` 同列存在 `sshHosts` 里，靠 `kind: 'local'` 区分。
 */
export interface StoredLocalHost {
  id: string
  kind: 'local'
  name: string
  shellId?: string
  shellName?: string
  args?: string[]
  /** 打开时的工作目录（绝对路径）；缺省 = 主目录。**主机自己的配置**，与项目无关 */
  cwd?: string
  autoCommand?: string
  /** 所属主机分组（`HostGroup.id`）；无 = 未分组。与 SSH 主机共用同一套分组 */
  groupId?: string
  createdAt: number
  updatedAt: number
}

/** 落盘的主机清单条目：SSH 主机或本机终端 */
export type StoredHost = StoredSshHost | StoredLocalHost

/**
 * 一条已信任的 SSH 主机密钥（TOFU）。
 *
 * 按 `host:port`（归一化默认端口 22）存，不按主机配置 id —— 指纹归属于**网络身份**，
 * 多个主机配置 / 跳板各跳共用同一份信任。指纹是公钥派生数据、**明文**存，无需 SecretBox。
 */
export interface TrustedHostKey {
  host: string
  port: number
  /** `SHA256:<base64 无填充>` */
  fingerprint: string
  /** 密钥算法（如 `ssh-ed25519`），仅展示 */
  algorithm: string
  createdAt: number
  updatedAt: number
}

/**
 * 某个 MCP server 的 OAuth 状态（落盘形状）：凭据字段全是 SecretBox 密文，绝不回传前端。
 *
 * `pending` 是发起授权到回调之间的临时信息（明文、不含凭据）；`needsReauth` 表示
 * 曾经拿到过 token 但刷新 / 调用被拒，界面显示「需重新授权」。
 */
export interface StoredMcpOAuth {
  /** 加密后的客户端注册信息 JSON */
  clientInformation?: string
  /** 加密后的 token JSON（access_token / refresh_token） */
  tokens?: string
  /** 加密后的 PKCE verifier */
  codeVerifier?: string
  /** 加密后的 discovery 状态 JSON */
  discoveryState?: string
  /** 注册客户端时用的 redirect_uri；端口 / 地址变了要重新注册 */
  redirectUri?: string
  pending?: McpOAuthPending
  needsReauth?: boolean
}

/** 落盘的数据形状（和桌面端的 electron-store 不同：这里是**服务端自己的**一份） */
export interface CoreData {
  /** v7 新增。缺省 = 升级前没有插件长任务。 */
  pluginTasks?: PluginConversationTask[]
  /** 多智能体编排：Run / Task / Dispatch / Message。新增空数组，旧数据缺省为空。 */
  orchestrationRuns?: OrchestrationRun[]
  orchestrationTasks?: OrchestrationTask[]
  orchestrationDispatches?: OrchestrationDispatch[]
  orchestrationMessages?: OrchestrationMessage[]
  version: number
  models: AiModelConfig[]
  /** 外部 ACP agent 配置（backend === 'acp' 的会话用） */
  acpAgents: AcpAgentConfig[]
  /** MCP server 配置（惰性连接，不进会话；不含任何 OAuth token） */
  mcpServers: McpServerConfig[]
  /** MCP server 的 OAuth 凭据与授权过程状态（按 server id；凭据字段加密） */
  mcpOAuth: Record<string, StoredMcpOAuth>
  historyMcp: HistoryMcpSettings
  /**
   * 主机清单（设置 →「主机」里管）：SSH 主机 + 本机终端，靠 `kind` 区分。
   *
   * SSH 条目的密码 / 私钥 / passphrase 都**加密**存这里（`enc:v1:`），读取列表时由领域层
   * 脱敏成 `has*` 标记回给前端；明文只在服务端建连时解密（见 `AgentDomain.resolveSshHost`）。
   * 本机终端条目无凭据，原样存取。
   */
  sshHosts: StoredHost[]
  /**
   * 已信任的 SSH 主机密钥（TOFU）：首次连接确认后落库，之后比对指纹。
   * 新增空字段，旧数据文件缺了就当空，不触发 DATA_VERSION 迁移。
   */
  trustedHostKeys: TrustedHostKey[]
  /**
   * 主机分组：SSH 主机与本机终端**共用**的归类树（多级，`parentId` 自引用）。
   *
   * 与脚本分组同款：只承担「归类 + 排序」，条目靠自己的 `groupId` 指过来；
   * 删分组时条目默认移回未分组（`deleteHostGroup` 可勾选连条目一起删）。
   */
  hostGroups: HostGroup[]
  /**
   * SSH 隧道（本地转发 -L / 远程转发 -R / SOCKS5 动态代理 -D）。
   *
   * 只存 `hostId`（主机配置的 id）：凭据仍留在 `sshHosts` 里，由 `resolveSshHost`
   * 解密后建连 —— 隧道配置本身**不含任何明文凭据**，也就能原样回传前端。
   *
   * 运行态（连接数 / 起停时间 / 错误）**不落盘**：它是内存里的瞬时状态，
   * 见 `apps/server` 的 `ssh/tunnels.ts`。
   */
  sshTunnels: SshTunnel[]
  workspaces: AgentWorkspace[]
  /**
   * 会话的**内存索引**，不写进 `agent-core.json`。
   *
   * 会话真源在磁盘上：`<项目>/.fizz/conversation/<会话 id>/{config.json,conversation.json}`
   * （见 `conversation-store.ts`）。启动时扫盘装配进这里，供同步的读接口
   * （列表 / 搜索 / 用量）使用；每次改动由领域层显式写回对应会话目录。
   */
  conversations: AgentConversation[]
  skillSettings: SkillSettings
  /** 子智能体（subagent）偏好；默认全关，见 contracts 的 SubagentSettings */
  subagentSettings: SubagentSettings
  /**
   * 会话标题生成用的模型（全局一份）。
   *
   * 不配（`null`）= 不自动生成标题（**不回落会话自己的模型**）；配了就一律走它 ——
   * 标题只是几十 token 的后台小请求，不该每开一个新会话就烧一次贵模型。
   * 内置模型会话与 ACP 会话同一口径：选了这项它们才起名。
   */
  conversationTitleModel: ConversationTitleModelSetting | null
  /**
   * 服务器性能监控偏好（总开关）：默认开，与「状态栏监控一直采着」的老行为一致。
   *
   * 全局一份而不是按项目：它决定的是**server 所在机器**的采样开销（采集器
   * `apps/server/src/server/services/system-monitor.ts` 每 ~2s 采一帧），与项目无关。
   */
  systemMonitorSettings: SystemMonitorSettings
  /**
   * 界面语言（全局一份）：前端据此选字典，服务端据此构建工具描述与系统提示词。
   * **首次运行跟随系统 locale**（中文环境 zh，其它 en，见 `detectDefaultLanguage`）；
   * 一旦用户在设置页改过就落盘，后续以文件里的值为准。老数据文件里已写着的
   * `zh` / `en` 原样保留（可能是显式选择，无从区分）。
   */
  language: AppLanguage
  /**
   * **客户端偏好的服务端权威副本**（全局一份）：`PREF_KEYS` 里那些要跨端一致的 key。
   *
   * 为什么放在服务端：其中 `maxRetries` / `maxSteps` / `toolCallConcurrency`
   * 是 **agent 循环真正读取的值**，而定时任务（`scheduler.ts`）不经过任何渲染端 ——
   * 存在浏览器里的话，无人值守的任务永远只能拿到 `runAgent` 的缺省值。
   *
   * 形状与 localStorage 完全同形（`Record<key, string>`），前端 `writePref` 原样上行、
   * 下行原样写回，不引入第二套序列化。归一化在 `normalizePrefs` 里做一次。
   * 老数据文件没有这个字段 → 补成默认值（与加这个字段之前的前端行为一致）。
   */
  prefs: PrefsSnapshot
  /**
   * 容器型项目的**公网访问域名清单**（`<slug>.<domain>`，可多个）。
   *
   * 域名只有一个出处（这里）。以前只有 `FIZZ_CONTAINER_DOMAIN` 环境变量，桌面端用户没有
   * `.env` 可改、也就永远用不上公网预览；现在落在这里，设置页「容器」一处可填多个
   * （`FIZZ_CONTAINER_DOMAIN` 兜底**已移除**）。
   *
   * 全局一份：域名是整台服务端一件事，与具体项目无关（每个项目只贡献自己那一截 slug）。
   * 老数据是单个 `domain: string` → 归一化时包成一项（见 `normalizeContainerPublicSettings`）。
   */
  containerPublicSettings: ContainerPublicSettings
  /**
   * **Docker 连接方式**（自动探测 / 本地 socket / TCP），全局一份。
   *
   * 自动探测覆盖不到私有安装与远端 daemon（见 @fizz/contracts 的 `docker-connection`
   * 文件头）；`DOCKER_HOST` 环境变量仍然优先于这里。
   */
  dockerConnectionSettings: DockerConnectionSettings
  /**
   * **项目级**插件（`<项目>/.fizz/plugins`）的启停偏好，按项目归集（key = workspaceId）；
   * 缺省 = 该项目全启用。形状见 @fizz/plugin 的 PluginSettings。
   *
   * ⚠️ 只作用于**工作区根**。用户级插件（`~/.fizz/plugins`）不在这里 —— 那份是全局的，
   * 见下面的 `globalPluginSettings`。两份刻意不共用：用户的说法是「插件在设置里管，
   * 项目插件各项目自己管」，混成一份就会重新长出「A 项目关了、B 项目也变了」。
   */
  pluginSettings: Record<string, PluginSettings>
  /**
   * **全局（用户级）**插件（`~/.fizz/plugins`）的启停偏好，服务端全局一份、与项目无关。
   *
   * 用户级插件对所有项目都生效，所以它的开关也该是全局的 —— 在设置 →「插件」页统一管，
   * 侧栏项目的「插件」弹窗只管项目自己那份。形状同 PluginSettings。
   */
  globalPluginSettings: PluginSettings
  /**
   * 插件**设置项的取值**（非密钥项，原文）：`{ <插件 id>: { <设置项 id>: value } }`。
   *
   * key 用插件 id（manifest.id，稳定身份；改目录名不影响）：项目级插件在不同项目里就是
   * 不同的文件，天然分开，不需要再按 workspaceId 分一层。密钥项不在这里（见 `pluginSecrets`）。
   */
  pluginValues: Record<string, Record<string, string | number | boolean>>
  /**
   * 插件**密钥项**的取值：`{ <插件 id>: { <设置项 id>: <SecretBox 密文> } }`。
   *
   * 与模型 apiKey 同一套：落盘加密、明文只在进程内存里，**发往浏览器的一律只给
   * `hasValue`**（见 @fizz/plugin 的 PluginSettingView）。
   */
  pluginSecrets: Record<string, Record<string, string>>
  // ---------- 定时任务：与上面几项完全并列，互不影响 ----------
  /** 「什么时候自动起一个会话」的规则（cron / 一次性） */
  taskTriggers: TaskTrigger[]
  // ---------- 主机脚本（scripts）：与上面几项并列，全局一份 ----------
  /** 保存的主机脚本集合（可在某台主机上一键执行的命令文本） */
  scripts: ScriptEntry[]
  /** 脚本分组（**单层**；只承担归类 + 排序） */
  scriptGroups: ScriptGroup[]
}

/**
 * 首次运行（数据文件里还没有 `language`）的默认语言。
 *
 * 优先读桌面 / Linux 会话的环境变量（AppImage 下 `LANG` / `LC_ALL` 就是系统语言），
 * 没有再用 Node 的 ICU 默认 locale。中文环境之外一律英文 —— AppImage 目录要求
 * 应用在非中文环境下默认显示英文界面。
 */
function detectDefaultLanguage(): AppLanguage {
  const env = process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG
  const locale = env || Intl.DateTimeFormat().resolvedOptions().locale
  return detectLanguageFromLocale(locale)
}

const DATA_VERSION = 7

function emptyData(): CoreData {
  return {
    version: DATA_VERSION,
    models: [],
    acpAgents: [],
    mcpServers: [],
    mcpOAuth: {},
    historyMcp: { builtin: true, acp: false },
    sshHosts: [],
    trustedHostKeys: [],
    hostGroups: [],
    sshTunnels: [],
    workspaces: [],
    conversations: [],
    skillSettings: { disabled: [], extraDirs: [] },
    subagentSettings: { enabled: [] },
    conversationTitleModel: null,
    systemMonitorSettings: { ...DEFAULT_SYSTEM_MONITOR_SETTINGS },
    language: detectDefaultLanguage(),
    prefs: { ...DEFAULT_PREFS },
    containerPublicSettings: normalizeContainerPublicSettings(undefined),
    dockerConnectionSettings: normalizeDockerConnectionSettings(undefined),
    pluginSettings: {},
    globalPluginSettings: { disabled: [] },
    pluginValues: {},
    pluginSecrets: {},
    taskTriggers: [],
    pluginTasks: [],
    orchestrationRuns: [],
    orchestrationTasks: [],
    orchestrationDispatches: [],
    orchestrationMessages: [],
    scripts: [],
    scriptGroups: []
  }
}

/**
 * 读盘时把某个字段收敛成数组：不是数组（缺字段 / 手改坏了）就给空数组。
 *
 * 数据文件是给人看过、也可能被人手改的，所以每个字段都当「不可信输入」处理 ——
 * 一个字段类型不对不该让整个 store 起不来。
 */
function arrayOr<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

/**
 * 归一化 MCP OAuth 存储：只保留形状正确的字段（密文 / 明文待办），坏条目丢弃。
 * 新增字段，旧数据文件缺了按空表处理（不触发 DATA_VERSION 迁移）。
 */
function normalizeMcpOAuth(value: unknown): Record<string, StoredMcpOAuth> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, StoredMcpOAuth> = {}
  for (const [serverId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const r = raw as Record<string, unknown>
    const rec: StoredMcpOAuth = {}
    if (typeof r.clientInformation === 'string' && r.clientInformation) rec.clientInformation = r.clientInformation
    if (typeof r.tokens === 'string' && r.tokens) rec.tokens = r.tokens
    if (typeof r.codeVerifier === 'string' && r.codeVerifier) rec.codeVerifier = r.codeVerifier
    if (typeof r.discoveryState === 'string' && r.discoveryState) rec.discoveryState = r.discoveryState
    if (typeof r.redirectUri === 'string' && r.redirectUri) rec.redirectUri = r.redirectUri
    if (r.needsReauth === true) rec.needsReauth = true
    if (r.pending && typeof r.pending === 'object' && !Array.isArray(r.pending)) {
      const p = r.pending as Record<string, unknown>
      if (typeof p.state === 'string' && p.state && typeof p.redirectUrl === 'string' && p.redirectUrl) {
        rec.pending = {
          state: p.state,
          redirectUrl: p.redirectUrl,
          startedAt: typeof p.startedAt === 'number' ? p.startedAt : 0
        }
      }
    }
    if (Object.keys(rec).length) out[serverId] = rec
  }
  return out
}

/**
 * 读盘归一化已信任主机密钥：只留字段齐全、类型正确的条目，坏值丢弃。
 *
 * 这是新增的空字段，老数据文件里没有；用不到 DATA_VERSION 迁移（见 AGENTS.md：
 * 只有「改已有字段的默认值」才需要 +1 + load 迁移）。
 */
function normalizeTrustedHostKeys(value: unknown): TrustedHostKey[] {  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: TrustedHostKey[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    if (typeof e.host !== 'string' || !e.host) continue
    if (typeof e.fingerprint !== 'string' || !e.fingerprint) continue
    if (typeof e.algorithm !== 'string' || !e.algorithm) continue
    const port =
      typeof e.port === 'number' && Number.isInteger(e.port) && e.port > 0 && e.port <= 65535
        ? e.port
        : 22
    // hostname 大小写不敏感，与 ssh/host-key.ts 的 hostIdentity 同口径
    const normalizedHost = e.host.trim().toLowerCase()
    if (!normalizedHost) continue
    const key = `${normalizedHost}:${port}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      host: normalizedHost,
      port,
      fingerprint: e.fingerprint,
      algorithm: e.algorithm,
      createdAt: typeof e.createdAt === 'number' ? e.createdAt : 0,
      updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : 0
    })
  }
  return out
}

/**
 * 收敛「按项目的插件启停偏好」：只保留 `{ <workspaceId>: { disabled: string[] } }`
 * 这种形状，坏值一律丢弃。
 *
 * 老数据文件里是**全局一份** `{ disabled: string[] }`（没有 workspaceId 的那层），
 * 这里认不出就整体返回 `{}` —— 每个项目都退回「全启用」，不会让 store 起不来。
 */
function normalizePluginSettings(value: unknown): Record<string, PluginSettings> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, PluginSettings> = {}
  for (const [workspaceId, settings] of Object.entries(value as Record<string, unknown>)) {
    const disabled = (settings as PluginSettings | undefined)?.disabled
    if (Array.isArray(disabled)) {
      out[workspaceId] = { disabled: disabled.filter((x): x is string => typeof x === 'string') }
    }
  }
  return out
}

/**
 * 收敛插件设置项取值：`{ <插件 id>: { <项 id>: 值 } }`，只保留「两层映射 + 基本类型」，
 * 坏值一律丢弃（与其余字段同款「不可信输入」待遇，数据文件是给人看也给人改的）。
 *
 * 密钥那份（密文）同款处理，只是值要求是字符串。
 */
function normalizePluginValues(value: unknown): Record<string, Record<string, string | number | boolean>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, Record<string, string | number | boolean>> = {}
  for (const [pluginId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const items: Record<string, string | number | boolean> = {}
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
        items[key] = val
      }
    }
    if (Object.keys(items).length) out[pluginId] = items
  }
  return out
}

function normalizePluginSecrets(value: unknown): Record<string, Record<string, string>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, Record<string, string>> = {}
  for (const [pluginId, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const items: Record<string, string> = {}
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof val === 'string' && val) items[key] = val
    }
    if (Object.keys(items).length) out[pluginId] = items
  }
  return out
}

/**
 * 收敛**一份**插件启停偏好（全局那份用）。形状不对（缺字段 / 手改坏了 / 还是老代码的
 * 数组形状）一律回「全启用」—— 与其余字段同款「不可信输入」待遇，不让 store 起不来。
 */
function normalizeOnePluginSettings(value: unknown): PluginSettings {
  const disabled = (value as PluginSettings | undefined)?.disabled
  return {
    disabled: Array.isArray(disabled) ? disabled.filter((x): x is string => typeof x === 'string') : []
  }
}

/**
 * 插件 **id 改名表**（旧 → 新）。
 *
 * 插件的 id 是**稳定身份**：启停偏好（`pluginSettings` / `globalPluginSettings` 的
 * `disabled`）与设置项取值（`pluginValues` / `pluginSecrets`）全按它记。改 id 就必须在
 * 读盘时把旧键搬过去，否则用户填好的提示词正文、勾掉的开关会静默消失，插件回到出厂默认。
 *
 * 幂等：旧 id 不在数据里就什么都不做；新 id 已经有值时以**新值**为准（旧值丢弃，不合并）。
 * 以后再有改名，往这张表里加一行即可。
 */
const LEGACY_PLUGIN_IDS: Record<string, string> = {
  // 只改了 id，显示名一直是「上下文注入」
  'system-prompt': 'context-injection'
}

/** 把「按插件 id 记的值表」（设置项取值 / 密钥）里旧 id 的键搬到新 id */
function migratePluginIdKeys<T>(map: Record<string, T>): Record<string, T> {
  for (const [from, to] of Object.entries(LEGACY_PLUGIN_IDS)) {
    if (!(from in map)) continue
    const legacy = map[from]
    delete map[from]
    if (!(to in map)) map[to] = legacy
  }
  return map
}

/** 把启停清单里的旧 id 换成新 id（换完去重：新旧都写着时保持「关」） */
function migratePluginIdInDisabled(settings: PluginSettings): PluginSettings {
  let disabled = settings.disabled
  for (const [from, to] of Object.entries(LEGACY_PLUGIN_IDS)) {
    if (!disabled.includes(from)) continue
    disabled = [...new Set(disabled.map((id) => (id === from ? to : id)))]
  }
  return disabled === settings.disabled ? settings : { disabled }
}

/** 按项目归集的启停偏好：归一化 + 旧 id 改名 */
function normalizeAndMigratePluginSettings(value: unknown): Record<string, PluginSettings> {
  const out = normalizePluginSettings(value)
  for (const [workspaceId, settings] of Object.entries(out)) {
    out[workspaceId] = migratePluginIdInDisabled(settings)
  }
  return out
}

/** 数据目录：`FIZZ_DATA_DIR` > `~/.fizz-server` */
export function resolveDataDir(): string {
  return process.env.FIZZ_DATA_DIR?.trim() || join(homedir(), '.fizz-server')
}

// ---------- 密钥加解密 ----------

const ENC_PREFIX = 'enc:v1:'

/** 主密钥：环境变量优先（部署时用），否则数据目录里的 secret.key */
export class SecretBox {
  private constructor(private readonly key: Buffer) {}

  static async create(dataDir: string): Promise<SecretBox> {
    const fromEnv = process.env.FIZZ_SECRET_KEY?.trim()
    if (fromEnv) {
      const buf = Buffer.from(fromEnv, 'base64')
      if (buf.length !== 32) {
        throw new Error('FIZZ_SECRET_KEY 必须是 32 字节的 base64（用 openssl rand -base64 32 生成）')
      }
      return new SecretBox(buf)
    }
    const keyFile = join(dataDir, 'secret.key')
    try {
      return new SecretBox(Buffer.from((await fs.readFile(keyFile, 'utf8')).trim(), 'base64'))
    } catch {
      const key = randomBytes(32)
      await fs.mkdir(dataDir, { recursive: true })
      await fs.writeFile(keyFile, key.toString('base64'), { mode: 0o600 })
      // Windows 不认 mode，能设就设（best effort）
      await fs.chmod(keyFile, 0o600).catch(() => undefined)
      return new SecretBox(key)
    }
  }

  /** 加密（已经是密文 / 空值则原样返回） */
  encrypt(plain: string | undefined): string | undefined {
    if (!plain) return undefined
    if (plain.startsWith(ENC_PREFIX)) return plain
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    return `${ENC_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ct.toString('base64')}`
  }

  /** 解密；不是密文就原样返回（兼容手工填的明文配置） */
  decrypt(value: string | undefined): string | undefined {
    if (!value || !value.startsWith(ENC_PREFIX)) return value
    try {
      const [ivB64, tagB64, ctB64] = value.slice(ENC_PREFIX.length).split(':')
      const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivB64, 'base64'))
      decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
      return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8')
    } catch (err) {
      throw new Error(
        `密钥解密失败（主密钥变了？删除 FIZZ_SECRET_KEY / secret.key 后重新填一次 API key）：${
          err instanceof Error ? err.message : String(err)
        }`
      )
    }
  }
}

/** 要写进 JSON 的模型配置：apiKey 加密 */
function sealModel(box: SecretBox, model: AiModelConfig): AiModelConfig {
  return { ...model, apiKey: box.encrypt(model.apiKey) }
}

/**
 * JSON 存储。同步读写内存态 + 原子落盘（配置量小，不值得引入数据库）。
 */
export class JsonStore {
  private data: CoreData = emptyData()
  readonly dataDir: string
  readonly filePath: string
  private loaded = false

  constructor(private readonly box: SecretBox, dataDir = resolveDataDir()) {
    this.dataDir = dataDir
    this.filePath = join(dataDir, 'agent-core.json')
  }

  static async open(dataDir = resolveDataDir()): Promise<JsonStore> {
    const box = await SecretBox.create(dataDir)
    const store = new JsonStore(box, dataDir)
    await store.load()
    return store
  }

  private async load(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true })
    try {
      const raw = JSON.parse(await fs.readFile(this.filePath, 'utf8')) as Partial<CoreData>
      const globalPluginSettings = migratePluginIdInDisabled(normalizeOnePluginSettings(raw.globalPluginSettings))
      const legacyDisabled = globalPluginSettings.disabled.includes('conversation-history')
      if ((raw.version ?? 0) < 6) {
        globalPluginSettings.disabled = globalPluginSettings.disabled.filter(id => id !== 'conversation-history')
      }
      this.data = {
        version: DATA_VERSION,
        historyMcp: {
          builtin: typeof raw.historyMcp?.builtin === 'boolean' ? raw.historyMcp.builtin : !legacyDisabled,
          acp: raw.historyMcp?.acp === true,
          ...(raw.historyMcp?.incrementalOnly === true ? { incrementalOnly: true } : {})
        },
        /**
         * 模型配置：读盘时**就把清单归一化一遍**（`AiModelEntry[]`）。
         *
         * ⚠️ 以前这里是 `Array.isArray(raw.models) ? raw.models : []` 原样收下，于是数据
         * 文件里任何形状的条目都会活到 `AgentDomain.listModels()` 里 —— 那里假定
         * `models` 是字符串数组（旧结构），一个坏条目就让 `GET /api/models` 抛
         * `m?.trim is not a function`，而它正是 `GET /api/health` 汇总时要调的一路，
         * 于是整个 health 500、服务端看起来「挂了」。
         *
         * 归一化的语义与写盘时**同一条**（`normalizeModelEntries`：丢空 id / 重复 id /
         * 坏窗口），所以它对正常数据是幂等的。
         * 注意仍要补 `model`：数据文件里那份是派生字段，清单被归一化后可能对不上。
         */
        models: Array.isArray(raw.models)
          ? (raw.models as AiModelConfig[]).map((m) => {
              const models = normalizeModelEntries((m as { models?: unknown }).models)
              return { ...m, models, model: models[0]?.id ?? '' }
            })
          : [],
        // 旧数据文件没有 ACP 字段：读进来时补齐（否则新功能在旧数据上直接崩）
        acpAgents: Array.isArray(raw.acpAgents) ? raw.acpAgents : [],
        mcpServers: Array.isArray(raw.mcpServers) ? raw.mcpServers : [],
        mcpOAuth: normalizeMcpOAuth(raw.mcpOAuth),
        // SSH 主机：旧数据文件没这个字段，缺了 / 手改坏了都当归空
        sshHosts: arrayOr(raw.sshHosts),
        // 已信任主机密钥：新增空字段，逐条归一化，旧文件缺了当空
        trustedHostKeys: normalizeTrustedHostKeys(raw.trustedHostKeys),
        // 主机分组：同 SSH 主机，旧数据文件没有这个字段（老主机全部落进「未分组」）
        hostGroups: arrayOr(raw.hostGroups),
        // SSH 隧道：同 SSH 主机，旧数据文件没有这个字段
        sshTunnels: arrayOr(raw.sshTunnels),
        workspaces: Array.isArray(raw.workspaces) ? raw.workspaces : [],
        // 子智能体偏好：老数据没有这个字段 / 手改坏了都归一化成「全关」
        subagentSettings: normalizeSubagentSettings(raw.subagentSettings),
        // 会话标题模型：老数据没有这个字段 → 没选（标题生成关闭）
        conversationTitleModel: normalizeConversationTitleModel(raw.conversationTitleModel),
        // 系统监控偏好：老数据没有这个字段 → 归一化成默认值（开），
        // 也就是「和加这个开关之前的行为完全一致」，升级后监控照常。
        systemMonitorSettings: normalizeSystemMonitorSettings(raw.systemMonitorSettings),
        // 界面语言：旧数据文件没有这个字段时按系统 locale 推断（见 detectDefaultLanguage），
        // 已写着的合法值原样保留
        language:
          raw.language === 'en' || raw.language === 'zh'
            ? raw.language
            : detectDefaultLanguage(),
        // 客户端偏好：新字段，旧数据文件没有 —— 按 `DEFAULT_PREFS` 补齐（与升级前的前端
        // 行为一致）；已写着的值只有非法时才回落默认，合法值原样保留
        prefs: normalizePrefs(raw.prefs),
        // 插件偏好：按项目归集（见 CoreData.pluginSettings）。老数据是**全局一份**
        // `{ disabled: [] }`，无从知道该落到哪个项目 —— 直接丢弃，相当于每个项目都
        // 回到「全启用」默认值（用户按需重新勾一遍即可）。
        // 改过 id 的内置插件在这里跟着搬（见 LEGACY_PLUGIN_IDS），别让开关变孤儿。
        pluginSettings: normalizeAndMigratePluginSettings(raw.pluginSettings),
        // 全局（用户级）插件偏好：老数据没有这个字段 → 回「全启用」，也就是
        // 「和加这个开关之前的行为完全一致」（用户级插件默认都挂上）
        globalPluginSettings,
        // 插件设置项取值：老数据没有这两个字段 → 空（插件回落到自己的 default / env）；
        // 旧 id 下的取值在这里搬到新 id（否则用户填的正文 / 密钥会静默消失）
        pluginValues: migratePluginIdKeys(normalizePluginValues(raw.pluginValues)),
        pluginSecrets: migratePluginIdKeys(normalizePluginSecrets(raw.pluginSecrets)),
        // 会话不从这里读：真源在磁盘上的会话目录（下面 loadConversationsFromDisk 装配）
        conversations: [],
        skillSettings: {
          disabled: Array.isArray(raw.skillSettings?.disabled) ? raw.skillSettings!.disabled : [],
          extraDirs: Array.isArray(raw.skillSettings?.extraDirs) ? raw.skillSettings!.extraDirs : []
        },
        // 定时任务：同样是「旧数据文件没这个字段」，缺了就当空数组。
        // 这里刻意不用 `?? []` 而是 `Array.isArray` 判一下 —— 手改坏了（比如写成 `{}`）
        // 也不会让整个 store 起来就炸，跟上面几项一个待遇。
        taskTriggers: arrayOr(raw.taskTriggers),
        // v7：旧数据补空；所有版本的未完成执行在重启后都必须手动恢复。
        pluginTasks: recoverPluginTasks(arrayOr(raw.pluginTasks)),
        // 多智能体编排：旧数据没这几个字段，缺了 / 手改坏了都当归空数组
        orchestrationRuns: arrayOr(raw.orchestrationRuns),
        orchestrationTasks: arrayOr(raw.orchestrationTasks),
        orchestrationDispatches: arrayOr(raw.orchestrationDispatches),
        orchestrationMessages: arrayOr(raw.orchestrationMessages),
        // 主机脚本：旧数据文件没这几个字段，缺了 / 手改坏了都当归空数组
        scripts: arrayOr(raw.scripts),
        scriptGroups: arrayOr(raw.scriptGroups),
        // 容器型项目的公网域名：归一化成字符串数组（手改坏 / 缺字段都不抛错）
        containerPublicSettings: normalizeContainerPublicSettings(raw.containerPublicSettings),
        // Docker 连接方式：旧数据文件没这个字段 = 自动探测（形状坏了同样回落 auto）
        dockerConnectionSettings: normalizeDockerConnectionSettings(raw.dockerConnectionSettings)
      }
    } catch {
      // 首次运行 / 文件损坏：从空数据开始（写盘后即为新文件，旧文件被覆盖）
      this.data = emptyData()
    }
    // 扫盘装配会话索引
    await this.loadConversationsFromDisk()
    this.loaded = true
  }

  /** 从磁盘装配会话索引：扫每个工作区的会话目录与兜底目录读回全部会话 */
  private async loadConversationsFromDisk(): Promise<void> {
    const merged = new Map<string, AgentConversation>()
    // 兜底目录先装，工作区目录后装（同一 id 以工作区那份为准）
    for (const c of await listConversationsIn(fallbackConversationRoot(this.dataDir))) {
      merged.set(c.id, c)
    }
    // 远端工作区的会话固定落在 `conversations/remote/*`：单独扫，别依赖工作区记录还在
    for (const c of await listRemoteConversations(this.dataDir)) merged.set(c.id, c)
    /**
     * 认领：从某个工作区目录扫出来的会话，一律归给**这个目录对应的工作区**。
     *
     * 会话文件写在项目目录里，里头记着**创建时**的 `workspaceId`；而项目 id 会变 —— 换过
     * 数据目录（`Fizz Dev` / 安装版 / dev:stack 各一份 `agent-core.json`）、重装、手删过
     * `agent-core.json`（读失败会整份回落空数据）都算。不认领的话这批会话永远挂着旧 id，
     * 侧栏只能把它们当成「已删除的项目」，每次启动被扫回来占一大片；`addWorkspace` 那句
     * 「重新加回同一目录还能看到历史」也就落空了。
     *
     * 判据用**物理位置**而不是文件里的 id：写入时根目录就是按会话自己的 `workspaceId` 算的
     * （`writeConversationNow`），所以「文件在谁的目录里就是谁的」才是真源。只有写盘时
     * 目录缺失、落到兜底目录（`<数据目录>/conversations`）的那些仍按文件里的 id，那批在
     * 上面的兜底扫描里已经原样收下，这里不碰。
     */
    for (const workspace of this.data.workspaces) {
      const { root, fallback } = await conversationRootFor(workspace, this.dataDir)
      if (fallback) continue
      for (const conversation of await listConversationsIn(root)) {
        if (conversation.workspaceId === workspace.id) {
          merged.set(conversation.id, conversation)
          continue
        }
        const claimed: AgentConversation = { ...conversation, workspaceId: workspace.id }
        merged.set(claimed.id, claimed)
        // 立刻回写磁盘：只在内存里改的话，下次启动还得再认领一遍，别处按会话找目录
        // 也仍会拿到旧归属
        await rewriteConversationData(root, claimed).catch((err) =>
          console.error('[conversation] 认领写盘失败：', err)
        )
      }
    }
    this.data.conversations = [...merged.values()]
  }

  /** 读一份快照（调用方别直接改它，用 mutate） */
  snapshot(): CoreData {
    if (!this.loaded) throw new Error('JsonStore 尚未初始化')
    return this.data
  }

  /** 改数据并落盘（同步语义，避免并发写互相覆盖） */
  mutate(fn: (data: CoreData) => void, options?: { conversationOnly?: boolean }): CoreData {
    fn(this.data)
    if (!options?.conversationOnly) this.schedulePersist()
    return this.data
  }

  /**
   * 把写盘排成一条串行队列。
   *
   * ⚠️ 别改回「每次 mutate 直接 `void this.persist()`」：所有写共用一个固定的
   * `.tmp` 路径，并发的 writeFile + rename 会互相把对方的 tmp 搬走，rename 抛 ENOENT
   * 被 catch 吞掉 —— 结果是**静默丢一次写盘**，而且日志上只留一行 写盘失败。
   * 串行之后每次写都等上一次 rename 完再写 tmp，同时也天然保证「后写的快照是新的」。
   */
  private writing: Promise<void> = Promise.resolve()
  private persistQueued = false

  private schedulePersist(): void {
    if (this.persistQueued) return
    this.persistQueued = true
    this.writing = this.writing.then(() => {
      this.persistQueued = false
      return this.persist()
    })
  }

  /**
   * 会话文件的写盘队列（与 `writing` 同构、分开串行）。
   *
   * 同会话严格串行，不同会话至多两份并发；慢磁盘上的一段大历史不能堵住全部会话。
   */
  private convWriting = new Map<string, Promise<void>>()
  private activeConversationWrites = 0
  private conversationWriteWaiters: Array<() => void> = []
  private pendingConversations = new Map<string, { conversation: AgentConversation }>()

  private enqueueConversation(id: string, operation: () => Promise<void>): Promise<void> {
    const pending = (this.convWriting.get(id) ?? Promise.resolve()).then(async () => {
      if (this.activeConversationWrites >= 2) {
        await new Promise<void>(resolve => this.conversationWriteWaiters.push(resolve))
      } else this.activeConversationWrites += 1
      try { await operation() }
      finally {
        const next = this.conversationWriteWaiters.shift()
        if (next) next() // 直接移交名额，防止新任务插队超额并发。
        else this.activeConversationWrites -= 1
      }
    })
    const settled = pending.catch((err) => console.error('[conversation] 写盘失败：', err))
    this.convWriting.set(id, settled)
    void settled.then(() => {
      if (this.convWriting.get(id) === settled) this.convWriting.delete(id)
    })
    return pending
  }

  /**
   * 等**全部**在途写盘落地（agent-core.json + 所有会话目录）—— 退出钩子专用。
   *
   * mutate / writeConversation 是 fire-and-forget，进程在 writeFile 没落完时被杀，
   * 那一次修改就没了；退出流程里 await 一下这个，最后一次修改才写得进磁盘。
   * while 循环而不是一次 await：flush 期间可能又来了一次写（退出钩子自己就会），
   * 队列变了就得再等一轮，直到队列不再增长。
   */
  async flush(): Promise<void> {
    for (;;) {
      const core = this.writing
      const conversations = [...this.convWriting.values()]
      await Promise.all([core, ...conversations])
      if (core === this.writing && !this.convWriting.size) return
    }
  }

  /** 核心配置的持久化屏障。长任务在确认检查点 / 启动副作用前用它，写盘失败必须上抛。 */
  flushCore(): Promise<void> {
    const pending = this.writing.then(() => this.persist(true))
    // 后续普通写盘仍可重试，不让一次失败毒化整条写盘队列。
    this.writing = pending.catch(() => {})
    return pending
  }

  private persist(strict = false): Promise<void> {
    const tmp = `${this.filePath}.tmp`
    // 会话不写进 agent-core.json：真源在各自的会话目录（见 conversation-store.ts）
    const { conversations: _conversations, ...rest } = this.data
    return fs
      .writeFile(tmp, `${JSON.stringify(rest, null, 2)}\n`, 'utf8')
      .then(() => fs.rename(tmp, this.filePath))
      .catch((err) => {
        console.error('[agent-core] 写盘失败：', err)
        if (strict) throw err
      })
  }

  // ---------- 会话目录（真源） ----------

  /**
   * 把一个会话写回它的会话目录（fire-and-forget，串行队列）。
   *
   * 领域层改完内存里的 `conversations` 后调它；失败只记日志 —— 读仍然以内存索引
   * 为准，下一次改动会再写一遍。
   */
  writeConversation(conversation: AgentConversation): void {
    const existing = this.pendingConversations.get(conversation.id)
    if (existing) { existing.conversation = conversation; return }
    const entry = { conversation }
    this.pendingConversations.set(conversation.id, entry)
    void this.enqueueConversation(conversation.id, () => {
        if (this.pendingConversations.get(conversation.id) === entry)
          this.pendingConversations.delete(conversation.id)
        return this.writeConversationNow(entry.conversation)
      }).catch(() => {}) // enqueue 已记录；普通后台写入不向调用方抛错。
  }

  /**
   * 确认当前会话快照已写盘。外部副作用前用它持久化投递账本，失败必须上抛；
   * 普通 flush 只等待后台队列，不能把已吞掉的写盘错误当作成功确认。
   */
  flushConversation(id: string): Promise<void> {
    const conversation = this.data.conversations.find((item) => item.id === id)
    if (!conversation) return Promise.reject(new Error('会话不存在'))
    // 确认是队列屏障，后续修改不能合并进屏障之前的任务。
    this.pendingConversations.delete(id)
    // 调用方拿原始 promise；队列自身在 enqueue 内恢复，确认失败仍必须上抛。
    return this.enqueueConversation(id, () => this.writeConversationNow(conversation))
  }

  /** 立即写一个会话（等待落盘；装载期迁移用） */
  private async writeConversationNow(conversation: AgentConversation): Promise<void> {
    const workspace = this.data.workspaces.find((w) => w.id === conversation.workspaceId)
    const { root } = await conversationRootFor(workspace, this.dataDir, { create: true })
    await writeConversationToRoot(root, conversation)
  }

  /**
   * 删掉一个会话的目录（工作区目录与兜底目录都试，谁在删谁）。
   *
   * ⚠️ 工作区路径在这里**同步取好**再入队：删工作区是「先删会话目录、再删工作区记录」，
   * 若等到队列跑起来才查 `workspaces`，记录已经没了，会算不出会话在项目里的位置。
   */
  deleteConversationFiles(conversation: AgentConversation): void {
    this.pendingConversations.delete(conversation.id)
    const workspace = this.data.workspaces.find((w) => w.id === conversation.workspaceId)
    const dataDir = this.dataDir
    void this.enqueueConversation(conversation.id, async () => {
        const { root } = await conversationRootFor(workspace, dataDir)
        await removeConversationDir(join(root, conversation.id))
        await removeConversationDir(join(fallbackConversationRoot(dataDir), conversation.id))
      }).catch(() => {})
  }

  /**
   * 确保某个工作区的会话目录就绪（新增工作区时调一次，让目录立即可见）。
   *
   * 本地 = `<工作区>/.fizz/conversation/`；远端 = 本机 `conversations/remote/<id>/`。
   */
  async ensureConversationDir(workspace: AgentWorkspace): Promise<void> {
    await conversationRootFor(workspace, this.dataDir, { create: true })
  }

  // ---------- 密钥 ----------

  encryptSecret(plain: string | undefined): string | undefined {
    return this.box.encrypt(plain)
  }

  decryptSecret(value: string | undefined): string | undefined {
    return this.box.decrypt(value)
  }

  /** 存模型时把 apiKey 加密（其余字段原样） */
  sealModel(model: AiModelConfig): AiModelConfig {
    return sealModel(this.box, model)
  }
}

export function newId(): string {
  return randomUUID()
}
