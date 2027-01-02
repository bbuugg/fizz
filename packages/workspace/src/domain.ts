/**
 * Agent 领域逻辑（模型配置 / 工作区 / 会话）：纯 Node，不依赖 Electron。
 *
 * 与桌面端的差别只有两处，都是**刻意的**：
 * 1. 密钥用本包的 SecretBox（服务端不可能用 Electron 的 safeStorage）；
 * 2. 工作区路径必须**显式登记且真实存在**——服务端是给外部连的，
 *    工作区列表就是权限边界（桌面端由本机用户自己选目录，无所谓）。
 */
import { NATIVE_HISTORY, buildNativeSession, projectNativeConversationMessage, withNativeSession, type NativeTurnHistory } from './native-history'
import { promises as fs } from 'node:fs'
import {
  conversationSummary,
  isConversationHistoryMissing,
  isMissingConversationFileError,
  messagesForScanAsync
} from './conversation-store'
import { isAbsolute, resolve } from 'node:path'
import type { AcpConfigOptionsState, AcpContextUsage, AcpModesState, AcpPermissionMode, AcpThoughtLevelState } from '@fizz/acp/session-types'
import type { AgentConversation, ConversationUsage, SubagentTurnUsage, TurnUsage } from './conversation-types'
import type { AgentChatMessage, AgentMessagePart, QueuedMessage } from './message-types'
import type { AgentTarget, AiModelConfig } from './model-settings'
import type { AgentWorkspace, RemoteWorkspaceRef } from './workspace-types'
import type { ScriptEntry, ScriptGroup, ScriptInput, ScriptGroupInput, ScriptArrangeInput, ScriptsAndGroups } from './script-types'
import type { SshAuthType, SshCharset, SshHostConfig, SshHostInput, SshTunnel, SshTunnelInput, HostConfig, HostArrangeInput, HostGroup, HostGroupInput, HostGroupsAndHosts, HostInput, LocalHostConfig, LocalHostInput } from './host-types'
import type { DelegationStreamEvent, SubagentRunStatus } from '@fizz/agent/types'
import type { TransferImportResult, TransferKind, TransferPayload } from './transfer-types'
import type { ConversationQueueOperation, TrustedHostKeyView, TrustedHostKeyInput } from './api-types'
import { appendPartDelta, foldToolResult, normalizeHistoryMessages, preserveCompactionSummary } from './message-parts'
import { normalizeReasoningEffort } from './model-settings'
import type { AcpAgentConfig, AcpAgentHealth, AcpModelOption } from '@fizz/acp'
import {
  normalizeMcpAuthMode,
  normalizeMcpTransport,
  type McpOAuthPending,
  type McpOAuthStatus,
  type McpOAuthStorage,
  type McpServerConfig,
  type McpServerInput,
  type McpServerView
} from '@fizz/mcp'
import type { SkillSettings } from '@fizz/skills'
import { normalizeSubagentSettings, normalizeConversationTitleModel, type SubagentSettings, type ConversationTitleModelSetting } from './subagent-settings'
import type { HistoryMcpSettings } from '@fizz/mcp/history-types'
// 走根入口：子路径 alias 只在各端列出来的那几个里有效（见 store.ts 同处注释）
import { normalizeBrowserSettings, type BrowserSettings } from './browser-types'
import { normalizeLanguage, type AppLanguage } from '@fizz/i18n'
import { normalizeContainerPublicSettings, type ContainerPublicSettings } from './container-public'
import { normalizeDockerConnectionSettings, type DockerConnectionSettings } from './docker-connection'
import {
  normalizeProxySettings,
  type ProxyRuntimeConfig,
  type ProxySettingsPatch,
  type ProxySettingsView,
  type StoredProxySettings
} from './proxy'
import { normalizePrefs, normalizePrefsPatch, type PrefsSnapshot, type PrefsPatch } from './prefs'
import type { PluginSettingValue, PluginSettings } from '@fizz/plugin'
import type { AcpAgentInput, AcpAgentView } from '@fizz/acp'
import type { ConversationInput, ConversationSearchHit, ConversationSummary, ModelInput, ModelView, UsageBucket, UsageByConversation, UsageByDay, UsageSummary, WorkspaceInput } from './api-types'
import {
  newId,
  JsonStore,
  type StoredHost,
  type StoredLocalHost,
  type StoredMcpOAuth,
  type StoredSshHost,
  type TrustedHostKey
} from './store'
import { validateRemoteWorkspacePath } from './workspace'
import { pickContainer } from './container-carry'
import { acpAgentKey } from '@fizz/acp/identity'
import { applyTransferPayload, buildTransferPayload, type TransferSnapshot } from './transfer'
import { normalizeModelEntries } from './model-entries'
import {
  MODEL_OAUTH_PROVIDERS,
  findModelOAuthProvider,
  normalizeModelOAuthCredential,
  type ModelOAuthCredential,
  type ModelOAuthCredentialStore,
  type ModelOAuthProviderStatus
} from './model-oauth'
export { normalizeModelEntries }

function normalizePositiveWindow(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  const normalized = Math.floor(value)
  return normalized > 0 ? normalized : undefined
}

/** 客户端可见的模型视图：抹掉明文密钥与运行时凭据读写口 */
function toView(model: AiModelConfig, oauthSignedIn?: boolean): ModelView {
  const { apiKey: _secret, oauthStore: _oauthStore, models: rawModels, ...rest } = model
  const models = normalizeModelEntries(rawModels)
  return {
    ...rest,
    models,
    // 派生字段：清单第一项（对话用哪个由 resolveModelConfig 覆盖成选中项）
    model: models[0]?.id ?? '',
    hasApiKey: !!_secret,
    ...(model.authMode === 'oauth' ? { oauthSignedIn: Boolean(oauthSignedIn) } : {})
  }
}

/**
 * 归一化一份待发送队列（服务端落盘前统一走它）。
 *
 * 队列内容由前端生成（本地 id），服务端不解释、只兜底 —— 把明显不能用的条目剔掉：
 * - 空正文 / 非字符串正文：发给模型也是一轮空转，不如当场丢掉；
 * - 重复 id：会让「删一条」变成删两条，按首次出现保留；
 * - 超长正文 / 超多条目：防一次写把落盘文件撑爆（削尾 / 截断，都不报错）。
 *
 * 不做 HTML 转义之类的清洗：正文最终是发给模型的纯文本，转义只会污染内容。
 */
const QUEUE_LIMIT = 100
const QUEUE_TEXT_LIMIT = 32_000
function sanitizeQueue(items: unknown): QueuedMessage[] {
  if (!Array.isArray(items)) return []
  const out: QueuedMessage[] = []
  const seen = new Set<string>()
  for (const raw of items) {
    if (out.length >= QUEUE_LIMIT) break
    const item = raw as Partial<QueuedMessage> | null
    if (!item || typeof item.id !== 'string' || !item.id) continue
    if (seen.has(item.id)) continue
    const text = typeof item.text === 'string' ? item.text.slice(0, QUEUE_TEXT_LIMIT) : ''
    const files = Array.isArray(item.files)
      ? item.files.filter((file) =>
          !!file && typeof file.name === 'string' && typeof file.mediaType === 'string' &&
          typeof file.url === 'string'
        ).slice(0, 20)
      : []
    if (!text.trim() && files.length === 0) continue
    // 入队时冻结的模型目标：队列轮在服务端派发时显式带上，避免按会话落盘旧值解析
    const rawTarget = item.target
    const target: AgentTarget | undefined = rawTarget && typeof rawTarget === 'object' &&
      (rawTarget.backend === 'builtin' || rawTarget.backend === 'acp') &&
      typeof rawTarget.configId === 'string' && rawTarget.configId
      ? {
          backend: rawTarget.backend,
          configId: rawTarget.configId,
          ...(typeof rawTarget.modelId === 'string' && rawTarget.modelId
            ? { modelId: rawTarget.modelId }
            : {})
        }
      : undefined
    const overrides = target?.backend === 'acp' ? item.acpOverrides : undefined
    const values = overrides?.configOptionValues
    seen.add(item.id)
    out.push({
      id: item.id,
      text,
      createdAt: Number.isFinite(item.createdAt) ? Number(item.createdAt) : Date.now(),
      ...(files.length ? { files } : {}),
      ...(target ? { target } : {}),
      ...(target?.backend === 'builtin' && item.reasoningEffort !== undefined
        ? { reasoningEffort: normalizeReasoningEffort(item.reasoningEffort) ?? null } : {}),
      ...(target?.backend === 'builtin' && item.contextWindow !== undefined
        ? { contextWindow: normalizePositiveWindow(item.contextWindow) ?? null } : {}),
      ...(overrides ? { acpOverrides: {
        ...(typeof overrides.modeId === 'string' ? { modeId: overrides.modeId } : {}),
        ...(typeof overrides.thoughtLevel === 'string' ? { thoughtLevel: overrides.thoughtLevel } : {}),
        ...(values && typeof values === 'object' ? { configOptionValues: Object.fromEntries(
          Object.entries(values).filter(([, v]) => typeof v === 'boolean' || typeof v === 'string')
        ) } : {}),
      } } : {})
    })
  }
  return out
}

/**
 * 两份用量相加（任一为 undefined 视为 0）。
 *
 * 单轮 TurnUsage 是模型返回的本轮 token 数；ConversationUsage 是整个会话的累计。
 * 这里只做纯累加 —— 不涉及估算 / 上限，调用方（appendMessages）在每轮结束时调一次。
 */
function addUsage(
  base: ConversationUsage | undefined,
  turn: TurnUsage | undefined
): ConversationUsage | undefined {
  if (!turn) return base
  const prev = base ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
  const next: ConversationUsage = {
    inputTokens: prev.inputTokens + turn.inputTokens,
    outputTokens: prev.outputTokens + turn.outputTokens,
    totalTokens: prev.totalTokens + turn.totalTokens
  }
  if (turn.reasoningTokens || prev.reasoningTokens) {
    next.reasoningTokens = (prev.reasoningTokens ?? 0) + (turn.reasoningTokens ?? 0)
  }
  if (turn.cachedInputTokens || prev.cachedInputTokens) {
    next.cachedInputTokens = (prev.cachedInputTokens ?? 0) + (turn.cachedInputTokens ?? 0)
  }
  // 子智能体（subagent）用量单独累计，不并进上面的父口径（理由见 TurnUsage.subagents）
  if (turn.subagents || prev.subagents) {
    const merged: Record<string, SubagentTurnUsage> = { ...(prev.subagents ?? {}) }
    for (const [id, s] of Object.entries(turn.subagents ?? {})) {
      const p = merged[id]
      merged[id] = p
        ? {
            calls: p.calls + s.calls,
            inputTokens: p.inputTokens + s.inputTokens,
            outputTokens: p.outputTokens + s.outputTokens,
            totalTokens: p.totalTokens + s.totalTokens,
            ...(p.reasoningTokens || s.reasoningTokens
              ? { reasoningTokens: (p.reasoningTokens ?? 0) + (s.reasoningTokens ?? 0) }
              : {})
          }
        : s
    }
    next.subagents = merged
  }
  return next
}

/** 客户端可见的 ACP agent 视图（与配置同形；历史上的 isDefault 已随「默认」概念移除） */
function toAcpView(agent: AcpAgentConfig): AcpAgentView {
  return { ...agent }
}

/**
 * 环境变量归一：键去两端空白、丢掉空键；**值保持原样**（有的 token 带空格 / 特殊字符，
 * 一 trim 就把用户填的东西改了）。
 *
 * 全空返回 `undefined`：空对象与「没配」语义相同，不落盘就不会在数据文件里留一个
 * 什么都没写的字段。
 */
function normalizeAcpEnv(env?: Record<string, string>): Record<string, string> | undefined {
  if (!env) return undefined
  const entries = Object.entries(env)
    .map(([key, value]) => [key.trim(), value] as const)
    .filter(([key]) => key !== '')
  return entries.length ? Object.fromEntries(entries) : undefined
}

/** 两份环境变量是否等价（键的顺序不算差异） */
function sameAcpEnv(a?: Record<string, string>, b?: Record<string, string>): boolean {
  const canonical = (env?: Record<string, string>): string =>
    JSON.stringify(
      Object.entries(normalizeAcpEnv(env) ?? {}).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
    )
  return canonical(a) === canonical(b)
}

// ---------- SSH 主机（视图 / 归一化 / 凭据加密） ----------

/** 判一条落盘主机是不是本机终端（`kind === 'local'`；老数据没有 kind = SSH 主机） */
function isStoredLocal(host: StoredHost): host is StoredLocalHost {
  return host.kind === 'local'
}

/** 客户端可见的主机视图：SSH 走脱敏（抹掉密文，只留 `has*`），本机终端原样 */
function toHostView(host: StoredHost): HostConfig {
  return isStoredLocal(host) ? { ...host } : toSshView(host)
}

/** 客户端可见的 SSH 主机视图：抹掉密文，只留 `has*` 脱敏标记 */
function toSshView(host: StoredSshHost): SshHostConfig {
  const { password, privateKey, passphrase, ...rest } = host
  return {
    ...rest,
    authType: rest.authType ?? 'password',
    charset: rest.charset ?? 'utf-8',
    ...(password ? { hasPassword: true } : {}),
    ...(privateKey ? { hasPrivateKey: true } : {}),
    ...(passphrase ? { hasPassphrase: true } : {})
  }
}

/**
 * 凭据字段的写入语义：`undefined` = 保留原值；`''` = 清空；其余 = 加密后覆盖。
 *
 * 这样「只改主机名 / 端口」的编辑不会把密码抹掉；真要清空得显式传空串。
 */
function sealOrKeep(
  store: JsonStore,
  incoming: string | undefined,
  existing: string | undefined
): string | undefined {
  if (incoming === undefined) return existing
  if (incoming === '') return undefined
  return store.encryptSecret(incoming)
}

/** SSH 端口归一：1..65535 的整数，坏值 / 未填回 22 */
function normalizeSshPort(raw: number | undefined): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= 65535 ? raw : 22
}

/** 保活间隔归一：正数取整；0 = 关闭；坏值 / 未填回默认 30 秒 */
function normalizeKeepalive(raw: number | undefined): number {
  if (raw === 0) return 0
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 30
}

/**
 * 归属分组归一：分组已不存在（界面刚把它删了 / 数据被手改坏）时当作未分组。
 *
 * 不归一的话主机会带着一个悬空 `groupId`：分组树里查不到这个组，条目就从列表上
 * **凭空消失**（`buildGroupTree` 只认已存在的分组），而数据里又确实还在。
 */
function normalizeHostGroupId(id: string | undefined, groups: HostGroup[]): string | undefined {
  const trimmed = id?.trim()
  if (!trimmed) return undefined
  return groups.some((g) => g.id === trimmed) ? trimmed : undefined
}

/** 某个分组 + 它全部子孙分组的 id（DFS；起点不在列表里时返回空集） */
function hostGroupSubtreeIds(groups: HostGroup[], id: string): Set<string> {
  const found = new Set<string>()
  const collect = (gid: string): void => {
    if (found.has(gid)) return
    found.add(gid)
    for (const g of groups) if (g.parentId === gid) collect(g.id)
  }
  if (groups.some((g) => g.id === id)) collect(id)
  return found
}

/**
 * 保存时拒绝「跳板成环」：顺着 `jumpHostId` 往上走，若回到自己就是环。
 *
 * 环会让建连时无限递归，必须在入口挡掉。数据里已经存在的历史环（手改坏的）不在
 * 本次保存里添乱 —— 走到重复节点就退出去，把问题留给运行时检测。
 */
function assertNoJumpCycle(hosts: StoredHost[], id: string, jumpHostId: string): void {
  const byId = new Map(
    hosts.filter((h): h is StoredSshHost => !isStoredLocal(h)).map((h) => [h.id, h])
  )
  const seen = new Set<string>()
  let cursor: string | undefined = jumpHostId
  while (cursor) {
    if (cursor === id) throw new Error('跳板机设置成了环（A → B → A），请重新选择')
    if (seen.has(cursor)) return
    seen.add(cursor)
    cursor = byId.get(cursor)?.jumpHostId
  }
}

/**
 * 服务端建连用的 SSH 主机：凭据已解密。
 *
 * ⚠️ **只在本进程内使用**，绝不经 HTTP 回传渲染端（对外一律 `SshHostConfig` 脱敏视图）。
 * 跳板链由调用方按 `jumpHostId` 递归 `resolveSshHost` 自行解析。
 */
export interface ResolvedSshHost {
  id: string
  name: string
  host: string
  port: number
  username: string
  authType: SshAuthType
  password?: string
  privateKey?: string
  passphrase?: string
  jumpHostId?: string
  charset: SshCharset
  /** 保活间隔（秒），已带默认 30；0 = 关闭 */
  keepaliveInterval: number
}

/**
 * 插件注册的模型配置：**不落盘**、只读，由服务端在插件刷新时通过
 * `AgentDomain.setExternalModels()` 灌进来。
 *
 * `pluginId` / `sourceName` 用于设置页展示来源并直达对应插件设置；`apiKey` 是插件随注册交来的明文
 * （插件设置项由宿主解密后交给它），所以**不要**再走 `decryptSecret`。
 */
export interface PluginModelEntry extends AiModelConfig {
  pluginId: string
  sourceName: string
}

/**
 * 远端标记在「重新登记 / 重命名」时的存活判据（与 `pickContainer` 同款）。
 *
 * `addWorkspace` 是逐字段重建整条记录：重命名只传 `name` + 原路径，漏了这里就会把
 * 远端工作区**静默降级**成本地工作区 —— 下一次工具调用开始操作本机同名路径。
 */
export function pickRemote(
  input?: RemoteWorkspaceRef,
  prev?: RemoteWorkspaceRef,
  byPath?: RemoteWorkspaceRef
): RemoteWorkspaceRef | undefined {
  return input ?? prev ?? byPath
}

/**
 * 两条工作区路径是否指向**同一个目录**（`addWorkspace` 的去重口径）。
 *
 * 只在「文件系统本身不区分大小写」的平台上折叠大小写：Windows 与 macOS 的默认卷都是
 * 这样，`D:\Foo` 与 `d:\foo` 是同一个目录。拖拽进来的是系统给的真实大小写，而历史登记
 * 可能来自手输 / 另一次拖拽 —— 严格字符串比较会让同一个目录在侧栏长成两行。
 *
 * Linux 上正相反：`/srv/App` 与 `/srv/app` 是两个真实存在的目录，**不能**折叠。
 */
export function sameWorkspacePath(a: string, b: string): boolean {
  if (a === b) return true
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'
  return caseInsensitive && a.toLowerCase() === b.toLowerCase()
}

/**
 * 把一条子智能体过程事件折进 `delegation.parts`（与 server 的 `foldEventIntoParts` /
 * 前端 `applyEvent` 同一套形状）。
 *
 * `tool-output-delta` 是流式期瞬态字段（`liveOutput`），不落盘 —— 与主消息一致，
 * 命令输出最终以 `tool-result` 为准。
 */
/**
 * 子智能体请求的检查点（与 `apps/server/src/server/agent-parts.ts` 同一套口径）。
 *
 * 迟到批写里的 `applySubagentEvents` 每次都会克隆 parts 数组，这里必须把检查点从旧数组
 * 搬到新数组，否则隔着攒批窗口（`request-start` 与 `retry` 落在两批）就会丢。
 */
const delegationRequestCheckpoints = new WeakMap<AgentMessagePart[], AgentMessagePart[]>()

function transferDelegationRequestCheckpoint(
  from: AgentMessagePart[],
  to: AgentMessagePart[]
): void {
  const checkpoint = delegationRequestCheckpoints.get(from)
  if (checkpoint) delegationRequestCheckpoints.set(to, checkpoint)
}

function truncateDelegationToLastSettledTool(parts: AgentMessagePart[]): void {
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const part = parts[i]
    if (!part) continue
    if (part.type === 'tool-call' && part.output !== undefined) {
      parts.length = i + 1
      return
    }
  }
  parts.length = 0
}

function foldDelegationStreamEvent(parts: AgentMessagePart[], event: DelegationStreamEvent): void {
  if (event.type === 'request-start') {
    delegationRequestCheckpoints.set(parts, structuredClone(parts))
    return
  }
  if (event.type === 'retry') {
    const checkpoint = delegationRequestCheckpoints.get(parts)
    if (checkpoint) {
      parts.splice(0, parts.length, ...structuredClone(checkpoint))
      return
    }
    const original = [...parts]
    if (event.resume) truncateDelegationToLastSettledTool(parts)
    else parts.length = 0
    const restored = preserveCompactionSummary(original, parts)
    if (restored !== parts) parts.push(...restored.slice(parts.length))
    return
  }
  if (event.type === 'text-delta') {
    appendPartDelta(parts, 'text', event.delta)
    return
  }
  if (event.type === 'reasoning-delta') {
    appendPartDelta(parts, 'reasoning', event.delta)
    return
  }
  if (event.type === 'tool-call') {
    const index = parts.findIndex((p) => p.type === 'tool-call' && p.toolCallId === event.toolCallId)
    if (index >= 0) {
      const call = parts[index] as Extract<AgentMessagePart, { type: 'tool-call' }>
      parts[index] = {
        ...call,
        toolName: call.toolName && call.toolName !== 'tool' ? call.toolName : event.toolName,
        input: { ...(call.input ?? {}), ...(event.input ?? {}) },
        ...(event.toolLabel || call.toolLabel
          ? { toolLabel: event.toolLabel ?? call.toolLabel }
          : {}),
        ...(event.toolIcon || call.toolIcon
          ? { toolIcon: event.toolIcon ?? call.toolIcon }
          : {}),
        ...(event.toolPluginId || call.toolPluginId
          ? { toolPluginId: event.toolPluginId ?? call.toolPluginId }
          : {})
      }
    } else {
      parts.push({
        type: 'tool-call',
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        input: event.input,
        ...(event.toolLabel ? { toolLabel: event.toolLabel } : {}),
        ...(event.toolIcon ? { toolIcon: event.toolIcon } : {}),
        ...(event.toolPluginId ? { toolPluginId: event.toolPluginId } : {})
      })
    }
    return
  }
  if (event.type === 'tool-result') {
    foldToolResult(parts, event)
  }
}

export class AgentDomain {
  private conversationIndexSource?: AgentConversation[]
  private conversationIndex = new Map<string, AgentConversation>()
  private summarySource?: AgentConversation[]
  private summaries: ConversationSummary[] = []
  private summaryCache = new WeakMap<AgentConversation, ConversationSummary>()
  /** 插件注册的模型配置（内存态，随插件刷新整体替换） */
  private externalModels: PluginModelEntry[] = []
  /** OAuth 凭据读写口（单例，供 Pi 运行时刷新后写回） */
  private oauthCredentialStore?: ModelOAuthCredentialStore
  /** 同一厂商的凭据写入串行链：Pi 刷新令牌时不允许并发双刷 */
  private oauthChains = new Map<string, Promise<void>>()

  // 以前这里会 `ensureTasksWorkspace()` 补建内置「任务」工作区（不绑目录的「仅对话」模式）。
  // 该模式已移除 —— 会话必须挂在真实目录上，所以不再有需要自动补建的东西。
  constructor(private readonly store: JsonStore) {}

  /**
   * 会话的统一写入口：改内存索引（同步，读接口立刻可见）+ 写回会话目录（异步）。
   *
   * 会话真源在 `<项目>/.fizz/conversation/<id>/`（见 conversation-store.ts）；
   * 内存里的 `CoreData.conversations` 只是索引，供同步的列表 / 搜索 / 用量读。
   * 所有会话改动都必须走这里，否则磁盘上会留下旧数据。
   */
  private commitConversation(next: AgentConversation): AgentConversation {
    this.store.mutate((d) => {
      const exists = d.conversations.some((c) => c.id === next.id)
      d.conversations = exists
        ? d.conversations.map((c) => (c.id === next.id ? next : c))
        : [...d.conversations, next]
    }, { conversationOnly: true })
    this.store.writeConversation(next)
    return next
  }

  // ---------- 模型配置 ----------

  /**
   * 插件模型配置（服务端插件刷新后调）：整份替换，不做增量合并。
   *
   * 插件 id 与用户手建的配置理论上可能撞（手改数据文件）；这里**保留用户的**、丢掉
   * 插件那条，避免设置页出现两个同 id 的卡片和「删一个另一个也不见」的怪状态。
   */
  setExternalModels(models: PluginModelEntry[]): void {
    const owned = new Set(this.store.snapshot().models.map((m) => m.id))
    this.externalModels = models.filter((m) => !owned.has(m.id))
  }

  /** 当前插件注册的配置（服务端刷新逻辑读它做 diff 用，不参与持久化） */
  listExternalModels(): PluginModelEntry[] {
    return this.externalModels
  }

  listModels(): ModelView[] {
    const data = this.store.snapshot()
    const oauth = data.modelOAuth ?? {}
    const stored = data.models.map((m) =>
      toView(m, m.oauthProvider ? Boolean(oauth[m.oauthProvider]?.credential) : false)
    )
    const external = this.externalModels.map((m) => ({
      ...toView(m),
      readOnly: true,
      source: 'plugin' as const,
      sourceName: m.sourceName,
      pluginId: m.pluginId
    }))
    return [...stored, ...external]
  }

  // ---------- 模型 OAuth 凭据 ----------

  /** 当前已存凭据的厂商（不解密，只判是否存在密文） */
  private hasModelOAuthCredential(providerId: string): boolean {
    if (!providerId) return false
    return Boolean(this.store.snapshot().modelOAuth?.[providerId]?.credential)
  }

  /** 读出并解密某厂商的 OAuth 凭据；密文损坏 / 形状不合法当未登录 */
  private readModelOAuthCredential(providerId: string): ModelOAuthCredential | undefined {
    const cipher = this.store.snapshot().modelOAuth?.[providerId]?.credential
    if (!cipher) return undefined
    try {
      const plain = this.store.decryptSecret(cipher)
      if (!plain) return undefined
      return normalizeModelOAuthCredential(JSON.parse(plain))
    } catch {
      return undefined
    }
  }

  private writeModelOAuthCredential(providerId: string, credential: ModelOAuthCredential): void {
    const cipher = this.store.encryptSecret(JSON.stringify(credential))
    if (!cipher) return
    this.store.mutate((d) => {
      d.modelOAuth ??= {}
      d.modelOAuth[providerId] = { credential: cipher, updatedAt: Date.now() }
    })
  }

  private removeModelOAuthCredential(providerId: string): void {
    if (!this.store.snapshot().modelOAuth?.[providerId]) return
    this.store.mutate((d) => {
      if (d.modelOAuth) delete d.modelOAuth[providerId]
    })
  }

  /** 保存 OAuth 登录结果（供服务端登录流程调用） */
  saveModelOAuthCredential(providerId: string, credential: unknown): void {
    if (!findModelOAuthProvider(providerId)) {
      throw new Error(`不支持的 OAuth 厂商：${providerId}`)
    }
    const normalized = normalizeModelOAuthCredential(credential)
    if (!normalized) throw new Error('OAuth 登录返回的凭据不完整')
    this.writeModelOAuthCredential(providerId, normalized)
  }

  /** 退出登录：删掉该厂商的 OAuth 凭据 */
  revokeModelOAuthCredential(providerId: string): void {
    if (!findModelOAuthProvider(providerId)) {
      throw new Error(`不支持的 OAuth 厂商：${providerId}`)
    }
    this.removeModelOAuthCredential(providerId)
  }

  /** 各内置 OAuth 厂商的登录状态（设置页展示用） */
  listModelOAuthProviders(): ModelOAuthProviderStatus[] {
    return MODEL_OAUTH_PROVIDERS.map((provider) => ({
      ...provider,
      signedIn: this.hasModelOAuthCredential(provider.id)
    }))
  }

  /**
   * 给 Pi 运行时用的凭据读写口。
   *
   * `modify` 同厂商串行（跨并发请求不双刷）；写盘统一走 SecretBox 加密。
   */
  modelOAuthCredentialStore(): ModelOAuthCredentialStore {
    if (this.oauthCredentialStore) return this.oauthCredentialStore
    this.oauthCredentialStore = {
      read: async (providerId) => this.readModelOAuthCredential(providerId),
      modify: (providerId, update) => {
        const previous = this.oauthChains.get(providerId) ?? Promise.resolve()
        const run = previous.then(async () => {
          const current = this.readModelOAuthCredential(providerId)
          const next = await update(current)
          // undefined = 保持原值（与 Pi CredentialStore 同语义）
          if (next === undefined) return current
          const normalized = normalizeModelOAuthCredential(next)
          if (!normalized) throw new Error('OAuth 凭据形状不合法')
          this.writeModelOAuthCredential(providerId, normalized)
          return normalized
        })
        const tail = run.then(
          () => undefined,
          () => undefined
        )
        this.oauthChains.set(providerId, tail)
        void tail.then(() => {
          if (this.oauthChains.get(providerId) === tail) this.oauthChains.delete(providerId)
        })
        return run
      },
      delete: async (providerId) => {
        await (this.oauthChains.get(providerId) ?? Promise.resolve())
        this.removeModelOAuthCredential(providerId)
      },
      list: async () =>
        Object.entries(this.store.snapshot().modelOAuth ?? {})
          .filter(([, record]) => Boolean(record.credential))
          .map(([providerId]) => ({ providerId, type: 'oauth' as const }))
    }
    return this.oauthCredentialStore
  }

  /**
   * 取「跑这一轮该用哪个模型」：配置与模型都必须是**显式选择**的（会话绑定 /
   * 请求带上），不存在「清单第一份 / 配置默认」的隐式回退 —— 回退会掩盖
   * 「用户选的东西已经没了」，直接给一句人话报错让重新选。
   *
   * 返回的配置里 `model` **就是这一轮要用的那个**（清单里的某项），
   * `apiKey` 已解密（仅内存中使用，绝不出网）—— 下游构造 provider 只读 `model` 即可。
   */
  resolveModelConfig(id: string, modelId: string): AiModelConfig {
    const data = this.store.snapshot()
    const stored = data.models.find((m) => m.id === id)
    // 插件注册的配置不落盘，但和用户建的一样参与会话解析（apiKey 已是明文，别再解密）
    const target: AiModelConfig | undefined =
      stored ?? this.externalModels.find((m) => m.id === id)
    if (!target) throw new Error('所选模型配置不存在或已被删除，请在输入框上方重新选择模型')
    const apiKey = stored ? this.store.decryptSecret(target.apiKey) : target.apiKey
    const models = normalizeModelEntries(target.models)
    /**
     * 配置允许暂时没有模型（见 `saveModel`），但这一轮就跑不起来了。
     * 必须**在这里**给一句人话：否则空 model id 会一路走到 provider 里，
     * 报一个「model 不能为空 / 404」之类的错，用户根本不知道要回去补模型。
     */
    if (!models.length) {
      throw new Error(`模型配置「${target.name}」还没有模型：请到设置 →「模型」里给它加一个模型 id`)
    }
    if (!models.some((entry) => entry.id === modelId)) {
      throw new Error(`模型配置「${target.name}」下没有「${modelId}」这个模型（可能已被删），请重新选择`)
    }
    if (target.authMode === 'oauth') {
      const provider = findModelOAuthProvider(target.oauthProvider)
      if (!provider) {
        throw new Error(
          `模型配置「${target.name}」指定的 OAuth 厂商不受支持：${target.oauthProvider ?? '未设置'}`
        )
      }
      if (!this.hasModelOAuthCredential(provider.id)) {
        throw new Error(
          `模型配置「${target.name}」尚未登录 ${provider.label}：请到设置 →「模型」里编辑配置并完成 OAuth 登录`
        )
      }
      return {
        ...target,
        models,
        model: modelId,
        apiKey: undefined,
        oauthStore: this.modelOAuthCredentialStore()
      }
    }
    // 上游 resolveModel 需要明文 key 才能构造 provider
    return { ...target, models, model: modelId, apiKey }
  }

  saveModel(input: ModelInput): ModelView {
    const now = Date.now()
    const data = this.store.snapshot()
    if (input.id && this.externalModels.some((m) => m.id === input.id)) {
      throw new Error('这份模型配置由插件注册，只能在插件里修改（设置页里是只读的）')
    }
    const prev = input.id ? data.models.find((m) => m.id === input.id) : undefined
    if (input.id && !prev) throw new Error('模型配置不存在')

    /**
     * 模型清单：每个条目整份替换（id + 窗口 + 进阶设置一起），去空 / 去重 / 保序。
     *
     * ⚠️ **允许清单为空**：先把网关 / key 建好、模型之后再补，或者把模型一个个删光
     * （设置页的模型标签可以直接删，删到 0 个也不该顺手把整份配置带走）。
     * 空的配置不能用于对话 —— 那一步的错误由 `resolveModelConfig` 明确给出。
     */
    const models = normalizeModelEntries(input.models)

    if (
      input.authMode !== undefined &&
      input.authMode !== 'apiKey' &&
      input.authMode !== 'oauth'
    ) {
      throw new Error('authMode 只能是 apiKey 或 oauth')
    }
    const authMode = input.authMode ?? prev?.authMode ?? 'apiKey'
    const previousOAuthProvider = prev?.authMode === 'oauth' ? prev.oauthProvider : undefined
    const oauthCandidate = (input.oauthProvider ?? prev?.oauthProvider ?? '').trim()
    const oauthProvider = authMode === 'oauth' ? findModelOAuthProvider(oauthCandidate) : undefined
    if (authMode === 'oauth' && !oauthProvider) {
      throw new Error(`请选择支持的 OAuth 厂商（不支持「${oauthCandidate || '空'}」）`)
    }

    const model: AiModelConfig = {
      id: prev?.id ?? newId(),
      // 名字：用户填的 > 第一个模型 id > 原来的名字 > 兜底（空清单时不能让 name 变成 undefined）
      name: (input.name ?? '').trim() || models[0]?.id || prev?.name || '未命名模型',
      kind: oauthProvider ? oauthProvider.kind : input.kind,
      ...(oauthProvider ? { authMode: 'oauth' as const, oauthProvider: oauthProvider.id } : {}),
      models,
      // 实现细节：provider 构造需要 model 字段，取清单第一项；无「默认」语义
      //（对话用哪个模型由会话显式绑定，见 resolveModelConfig）
      model: models[0]?.id ?? '',
      // OAuth 配置不用 apiKey / baseURL / apiStyle：切过来时一并清掉，避免旧字段被误用
      ...(oauthProvider
        ? {}
        : {
            apiKey: input.apiKey ? this.store.encryptSecret(input.apiKey)! : prev?.apiKey,
            ...(input.baseURL ? { baseURL: input.baseURL } : {}),
            ...(input.apiStyle ? { apiStyle: input.apiStyle } : {})
          }),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
      ...(input.contextMessages !== undefined ? { contextMessages: input.contextMessages } : {})
    }

    this.store.mutate((d) => {
      d.models = prev ? d.models.map((m) => (m.id === model.id ? model : m)) : [...d.models, model]
      // 改厂商 / 切回 API Key 后，旧厂商若已没有配置引用就清掉凭据
      if (previousOAuthProvider && previousOAuthProvider !== oauthProvider?.id) {
        const stillUsed = d.models.some(
          (m) => m.authMode === 'oauth' && m.oauthProvider === previousOAuthProvider
        )
        if (!stillUsed && d.modelOAuth) delete d.modelOAuth[previousOAuthProvider]
      }
    })
    return toView(
      model,
      oauthProvider ? this.hasModelOAuthCredential(oauthProvider.id) : false
    )
  }

  deleteModel(id: string): void {
    if (this.externalModels.some((m) => m.id === id)) {
      throw new Error('这份模型配置由插件注册，不能从这里删除（停用 / 卸载插件即可）')
    }
    this.store.mutate((d) => {
      const removed = d.models.find((m) => m.id === id)
      d.models = d.models.filter((m) => m.id !== id)
      // 最后一份引用该 OAuth 厂商的配置被删掉时，一并清掉对应凭据
      if (removed?.authMode === 'oauth' && removed.oauthProvider) {
        const stillUsed = d.models.some(
          (m) => m.authMode === 'oauth' && m.oauthProvider === removed.oauthProvider
        )
        if (!stillUsed && d.modelOAuth) delete d.modelOAuth[removed.oauthProvider]
      }
    })
  }

  // ---------- 工作区（= 服务端的路径白名单） ----------

  /**
   * 可见的工作区（已移除的不算）。
   *
   * 这条清单同时是**服务端的路径白名单**（工具只准在工作区内读写），所以「移除」在这里
   * 就等同于收回权限；但记录本身留在数据文件里，会话与目录都还在 —— 重新登记同一目录
   * 时 `addWorkspace` 会命中它并清掉 `removedAt`（见 `AgentWorkspace.removedAt`）。
   */
  listWorkspaces(): AgentWorkspace[] {
    return this.store.snapshot().workspaces.filter((w) => !w.removedAt)
  }

  /**
   * 按 id 取工作区，**包括已移除的**。
   *
   * 刻意不过滤：`listWorkspaces` 是给界面看的，这里给内部用 —— 恢复软删项目、按 id
   * 读写它名下的会话（用户从「历史会话」点开旧会话）都得拿得到这条记录。
   */
  getWorkspace(id: string): AgentWorkspace | undefined {
    return this.store.snapshot().workspaces.find((w) => w.id === id)
  }

  /**
   * 工作区目录还在不在（`path` 非空时才问；`stat` 失败 / 不是目录都算不在）。
   *
   * 巡检（`apps/server/src/server/workspace-health.ts`）与「新建会话」那道服务端校验
   * **共用这一份** —— 两处各写一遍 stat，判据迟早会漂。
   *
   * 容器 / worktree 工作区的 `path` 同样是宿主上的真实目录，所以一套判据就够，
   * 不需要按类型特例。
   */
  async isWorkspaceDirAvailable(path: string): Promise<boolean> {
    if (!path) return false
    const stat = await fs.stat(path).catch(() => null)
    return !!stat?.isDirectory()
  }

  /**
   * 写「目录不在了」这个标记（巡检发现变化时调）。返回**是否真的变了** ——
   * 没变就别 mutate：每次 mutate 都会落盘一次，并让所有客户端重收一遍工作区快照。
   *
   * 刻意**不动 `updatedAt`**：这不是用户的改动，侧栏若按它排序会让项目跳位。
   * 重新登记（`addWorkspace` —— 重命名、换个目录都走它）会重建整条记录，
   * 天然把这个标记清掉，所以「目录回来 / 重新选目录」都不需要额外收尾。
   */
  markWorkspaceDirMissing(id: string, missing: boolean): boolean {
    const prev = this.getWorkspace(id)
    if (!prev) return false
    if (!!prev.dirMissing === missing) return false
    this.store.mutate((d) => {
      d.workspaces = d.workspaces.map((w) =>
        w.id === id ? { ...w, dirMissing: missing || undefined } : w
      )
    })
    return true
  }

  async addWorkspace(input: WorkspaceInput): Promise<AgentWorkspace> {
    const data = this.store.snapshot()
    const prev = input.id ? data.workspaces.find((w) => w.id === input.id) : undefined
    if (input.id && !prev) throw new Error('工作区不存在')

    // 先定「是不是远端」，再决定路径用哪套规范化：远端是 POSIX，本机是宿主绝对路径
    if (input.remote && prev && !prev.remote) {
      throw new Error('已登记的本机工作区不能直接改成远端工作区，请新建一个远端工作区')
    }
    const requestedRemote = input.remote ?? prev?.remote
    let path: string
    if (requestedRemote) {
      path = validateRemoteWorkspacePath(input.path)
    } else {
      const raw = input.path.trim()
      if (!isAbsolute(raw)) throw new Error('工作区路径必须是绝对路径')
      path = resolve(raw)
    }

    // 去重键是 `(hostId, path)`：同名目录可能同时存在于本机与远端，不能撞成一条。
    // 路径比较走 `sameWorkspacePath`：Windows / macOS 上大小写不同仍是同一个目录
    const key = requestedRemote?.hostId ?? 'local'
    const byPath = data.workspaces.find(
      (w) => sameWorkspacePath(w.path, path) && (w.remote?.hostId ?? 'local') === key
    )
    const remote = pickRemote(input.remote, prev?.remote, byPath?.remote)

    if (remote) {
      const hostId = remote.hostId?.trim() ?? ''
      if (!hostId) throw new Error('缺少 SSH 主机')
      const host = data.sshHosts.find((h) => h.id === hostId)
      if (!host) throw new Error('所选 SSH 主机不存在或已被删除')
      if (isStoredLocal(host)) throw new Error('本机终端配置不能作为远端工作区的主机')
      // 远端首期不支持 worktree / 容器：这些流程都假定目录在本机
      if (input.isWorktree ?? prev?.isWorktree ?? byPath?.isWorktree) {
        throw new Error('远端工作区不支持 worktree')
      }
      if (input.parentWorkspaceId ?? byPath?.parentWorkspaceId ?? prev?.parentWorkspaceId) {
        throw new Error('远端工作区不能挂在其他项目下面')
      }
      if (input.container ?? prev?.container ?? byPath?.container) {
        throw new Error('远端工作区不支持容器')
      }
    } else {
      // 本机路径仍要当场 stat：工作区清单就是服务端的路径白名单。
      // 远端只做字符串校验 —— 存在性由 API 层用 SFTP 探测（领域层不碰网络）。
      const stat = await fs.stat(path).catch(() => null)
      if (!stat?.isDirectory()) throw new Error(`目录不存在或不是目录：${path}`)
    }

    const now = Date.now()
    // 父项目 id：新建时由调用方传入；更新既有 worktree 时保留原值（避免被抹掉）
    const parentWorkspaceId =
      input.parentWorkspaceId ?? byPath?.parentWorkspaceId ?? prev?.parentWorkspaceId
    // 容器型项目配置：重命名 / 换目录都走这里，必须**原样带过去**，否则静默降级成普通项目
    const carried = pickContainer(input.container, prev?.container, byPath?.container)
    /*
     * 项目图标同样走逐字段重建：更新时没显式传就保留原值，否则一次改名就把图标抹掉
     * （与 container 那坑同一类）。入参 null / 空串 = 用户清除图标，不写字段。
     */
    const iconData =
      input.iconData !== undefined
        ? input.iconData || undefined
        : (prev?.iconData ?? byPath?.iconData)
    /*
     * 落盘用哪一串路径写法。
     *
     * 纯新增 / 重复登记（没有 `prev`）且命中同一目录时，沿用**既有**那串：Windows / macOS
     * 大小写不敏感，拖拽拿到的是文件系统的真实大小写，把它盖回记录里会让侧栏的项目名与
     * 路径「自己变了个样」（`MyProject` 变成 `myproject`），看起来像被改坏了。
     * 走重命名 / 换目录（有 `prev`）时听调用方的，那条路径才是用户刚选的。
     */
    const effectivePath = prev ? path : (byPath?.path ?? path)
    const workspace: AgentWorkspace = {
      id: byPath?.id ?? prev?.id ?? newId(),
      /*
       * 命中既有记录（重复登记 / 恢复一个已移除的项目）时**保留用户改过的名字**：
       * 拿目录名重新算会把「我的项目」悄悄改回 `my-project`。当前端显式传了 `name`
       * （重命名）或走的是按 id 更新（有 `prev`）时另论，后者本来就该听调用方的。
       */
      name:
        input.name?.trim() ||
        (prev ? undefined : byPath?.name) ||
        (effectivePath.split(/[\\/]/).filter(Boolean).pop() ?? effectivePath),
      path: effectivePath,
      // isWorktree 是布尔标记：只在 true 时写入（既有项目不受影响）；
      // 已有 worktree 项目走更新（重命名）时保留原值
      ...(input.isWorktree ?? prev?.isWorktree ? { isWorktree: true } : {}),
      ...(parentWorkspaceId ? { parentWorkspaceId } : {}),
      ...(remote && remote.hostId ? { remote } : {}),
      ...(carried ? { container: carried } : {}),
      ...(iconData ? { iconData } : {}),
      createdAt: byPath?.createdAt ?? prev?.createdAt ?? now,
      /*
       * 按 id 更新（重命名 / 换目录）时**保留**「已移除」标记：否则一次 PATCH 就把项目
       * 悄悄放回列表了，而用户以为自己只是改了个名字。恢复只走「按 path 重新登记」
       * —— 那条路没有 `prev`，标记自然不带过去。
       */
      ...(prev?.removedAt ? { removedAt: prev.removedAt } : {}),
      updatedAt: now
    }
    this.store.mutate((d) => {
      const exists = d.workspaces.some((w) => w.id === workspace.id)
      d.workspaces = exists
        ? d.workspaces.map((w) => (w.id === workspace.id ? workspace : w))
        : [...d.workspaces, workspace]
    })
    // 本地项目在 `.fizz/conversation/` 建目录；远端落本机 `conversations/remote/<id>/`
    await this.store.ensureConversationDir(workspace)
    return workspace
  }

  /**
   * 一棵工作区子树（自身 + 全部按 `parentWorkspaceId` 挂下来的后代 worktree 项目）。
   *
   * 用循环而不是递归：`parentWorkspaceId` 是纯数据（人可手改 `agent-core.json`），
   * 出现环时递归会直接爆栈，这里靠「本轮有没有长出新 id」收尾。
   */
  workspaceSubtree(id: string): AgentWorkspace[] {
    const all = this.store.snapshot().workspaces
    const ids = new Set<string>([id])
    let grew = true
    while (grew) {
      grew = false
      for (const w of all) {
        if (w.parentWorkspaceId && ids.has(w.parentWorkspaceId) && !ids.has(w.id)) {
          ids.add(w.id)
          grew = true
        }
      }
    }
    return all.filter((w) => ids.has(w.id))
  }

  /**
   * 移除工作区 —— **只是移出列表**，它下面的会话原样留着。
   *
   * ## 为什么不再级联删会话
   *
   * 会话文件写在工作区目录里（`<项目>/.fizz/conversation/<会话 id>/`），工作区记录是启动
   * 扫盘的**入口**。以前这里连会话记录带目录一起删，于是「移除项目 → 加回来」等于把会话
   * 全丢了；用户只是不想在侧栏看到它，代价不该是数据消失。
   *
   * 现在改成打 `removedAt` 标记（`listWorkspaces` 滤掉），重新登记同一目录时
   * `addWorkspace` 命中既有记录、清掉标记 —— 会话、容器配置、worktree 关系全部原样回来。
   *
   * **没有会话的项目直接真删**（`purgeWorkspace`）：留着一条永远回不来的空壳记录没有意义，
   * 数据文件里也不该攒这种东西。
   *
   * 定时任务仍然当场清掉：项目都不在列表里了，任务还在后台按时起会话、写文件，那不叫
   * 「移除」。会话是用户的聊天记录，任务是可以重配的作业，两者代价不对等。
   *
   * 注意这里只动**数据**；磁盘目录、git worktree、容器留给调用方（要跑 git / docker，
   * 领域层不碰），调用方必须在移除记录**之前**把那些做完。
   */
  deleteWorkspace(id: string): void {
    const ids = new Set(this.workspaceSubtree(id).map((w) => w.id))
    // 记录已经不在了（调用方刚 `purgeWorkspace` 过，或在别处删了）：没什么可做的
    if (ids.size === 0) return
    const hasConversations = this.store
      .snapshot()
      .conversations.some((c) => ids.has(c.workspaceId))
    if (!hasConversations) {
      this.purgeWorkspace(id)
      return
    }
    const now = Date.now()
    this.store.mutate((d) => {
      d.workspaces = d.workspaces.map((w) => (ids.has(w.id) ? { ...w, removedAt: now } : w))
      // 定时任务只清「绑在这个工作区上」的那些；老记录没有 workspaceId 的也保留 ——
      // 它们本来就不属于任何项目，`ids.has(undefined)` 会永远是 false，但这里显式判一下，
      // 免得将来有人把 `ids` 换成别的形状时把它们一起扫掉
      d.taskTriggers = d.taskTriggers.filter((t) => !t.workspaceId || !ids.has(t.workspaceId))
      // 插件偏好按 workspaceId 归集：**留着**，项目加回来时偏好（面板布局 / 上次选的页）
      // 还在，才算「原样接回来」
    })
  }

  /**
   * 真删工作区 —— 级联删掉整棵子树，以及挂在它们下面的会话 / 定时任务 / 插件偏好。
   *
   * 只有两种情况走这里：① 移除的项目**本来就没有会话**（见 `deleteWorkspace`）；
   * ② 调用方勾了「同时删除磁盘目录」，目录都没了，会话留着也打不开（`apps/server` 的
   * `removeProject` 对勾选删磁盘的 worktree / 容器项目逐个调）。
   */
  purgeWorkspace(id: string): void {
    const ids = new Set(this.workspaceSubtree(id).map((w) => w.id))
    // 会话目录先删（趁工作区记录还在，store 才算出会话在项目里的位置）
    const doomed = this.store.snapshot().conversations.filter((c) => ids.has(c.workspaceId))
    for (const conversation of doomed) this.store.deleteConversationFiles(conversation)
    this.store.mutate((d) => {
      d.workspaces = d.workspaces.filter((w) => !ids.has(w.id))
      // 工作区没了，它的会话也一并清掉（避免留下永远看不到的孤儿数据）
      d.conversations = d.conversations.filter((c) => !ids.has(c.workspaceId))
      d.taskTriggers = d.taskTriggers.filter((t) => !t.workspaceId || !ids.has(t.workspaceId))
    })
  }

  /**
   * 目录是否在已登记的工作区之内（服务端所有文件访问的边界）。
   *
   * 已移除的项目**不算**：移除就是收回访问权。软删期间从「历史会话」点开旧会话只能看
   * 历史，工具会在这里被拒 —— 想继续用就先把项目加回来。
   */
  findWorkspaceContaining(path: string): AgentWorkspace | undefined {
    const target = resolve(path)
    return this.store
      .snapshot()
      .workspaces.filter((w) => !w.removedAt)
      .find((w) => target === w.path || target.startsWith(`${w.path}\\`) || target.startsWith(`${w.path}/`))
  }

  // ---------- 会话 ----------

  /**
   * 一条消息的可搜文本：只取 `text` 类的 part。
   *
   * 刻意**不搜 reasoning 与工具调用**：思考过程动辄上万字且对用户无意义，
   * 工具调用的参数是 JSON（搜「src/foo.ts」会命中一堆噪声）。
   * 只搜用户真正看到过的文字，搜出来的结果才符合直觉。
   */
  private messageTextCache = new WeakMap<AgentChatMessage['parts'], { text: string; lower: string }>()

  private messageText(message: AgentChatMessage): { text: string; lower: string } {
    const cached = this.messageTextCache.get(message.parts)
    if (cached) return cached
    const text = message.parts
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
      .join('\n')
    const entry = { text, lower: text.toLowerCase() }
    this.messageTextCache.set(message.parts, entry)
    return entry
  }

  /**
   * 截一段以命中点为中心的上下文。
   *
   * 命中点前后各留一点，否则用户搜一个词、只看到一个孤零零的词，没法判断是不是要找的那条。
   * 边界处补省略号，让「这里被截过」是可见的。
   */
  private makeSnippet(text: string, index: number, queryLength: number): string {
    const CONTEXT = 40
    const MAX = 160
    // 折叠空白：消息里常有换行与缩进，原样拼进单行片段会很难读
    const flat = text.replace(/\s+/g, ' ').trim()
    // ⚠️ 折叠后位置会变，所以不能直接用原 index；重新在扁平文本里找一次
    const flatIndex = flat.toLowerCase().indexOf(text.slice(index, index + queryLength).toLowerCase())
    const at = flatIndex >= 0 ? flatIndex : 0

    const start = Math.max(0, at - CONTEXT)
    const end = Math.min(flat.length, at + queryLength + CONTEXT)
    let snippet = flat.slice(start, end)
    if (end - start > MAX) snippet = `${snippet.slice(0, MAX)}…`
    return `${start > 0 ? '…' : ''}${snippet}${end < flat.length ? '…' : ''}`
  }

  listConversations(): ConversationSummary[] {
    const conversations = this.store.snapshot().conversations
    if (this.summarySource === conversations) return this.summaries
    this.summarySource = conversations
    this.summaries = conversations.map(conversation => {
      let summary = this.summaryCache.get(conversation)
      if (!summary) {
        summary = conversationSummary(conversation)
        this.summaryCache.set(conversation, summary)
      }
      return summary
    }).sort((a, b) => b.updatedAt - a.updatedAt)
    return this.summaries
  }

  /** 会话全集（**含完整消息体**）——桌面端引导加载时用。列表该不该带消息由调用端决定 */
  listConversationsFull(): AgentConversation[] {
    return [...this.store.snapshot().conversations].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  getConversation(id: string): AgentConversation | undefined {
    const conversations = this.store.snapshot().conversations
    if (this.conversationIndexSource !== conversations) {
      this.conversationIndexSource = conversations
      this.conversationIndex = new Map(conversations.map(conversation => [conversation.id, conversation]))
    }
    return this.conversationIndex.get(id)
  }

  /** 把一条会话从内存索引里摘掉（残留目录另由 `store.deleteConversationFiles` 异步清理） */
  private dropConversationFromIndex(id: string): void {
    this.store.mutate((d) => {
      d.conversations = d.conversations.filter((c) => c.id !== id)
    }, { conversationOnly: true })
  }

  /**
   * 自动清理：会话的历史文件已经不在（典型是工作区目录被删，`messages.json` 随之消失）
   * 就从索引移除并清掉残留目录，免得它留在列表里、点开 / 归档 / 改名时抛 ENOENT。
   *
   * 返回 true 表示确实移除了。历史已装载在内存里的会话不在此列（还能正常归档 / 落兜底目录）。
   */
  async pruneMissingConversation(id: string): Promise<boolean> {
    const conversation = this.getConversation(id)
    if (!conversation) return false
    if (!(await isConversationHistoryMissing(conversation))) return false
    this.dropConversationFromIndex(id)
    this.store.deleteConversationFiles(conversation)
    return true
  }

  /**
   * 批量清理某个工作区（缺省全部）下历史文件已缺失的会话。
   * 工作区目录巡检发现本地目录被删时调用；返回被移除的会话 id。
   */
  async pruneMissingConversations(workspaceId?: string): Promise<string[]> {
    const candidates = this.store.snapshot().conversations.filter(
      (conversation) => !workspaceId || conversation.workspaceId === workspaceId
    )
    const removed: string[] = []
    for (const conversation of candidates) {
      if (!(await isConversationHistoryMissing(conversation))) continue
      this.dropConversationFromIndex(conversation.id)
      this.store.deleteConversationFiles(conversation)
      removed.push(conversation.id)
    }
    return removed
  }

  /** HTTP 历史只读窗口异步取消息，不把打开过的每条会话都永久装回内存索引。 */
  async readConversation(id: string): Promise<AgentConversation | undefined> {
    const conversation = this.getConversation(id)
    if (!conversation) return undefined
    const { messageCount: _count, ...metadata } = conversationSummary(conversation)
    try {
      return { ...metadata, messages: await messagesForScanAsync(conversation) }
    } catch (error) {
      // 历史文件已经没了（工作区目录被删）：自动摘掉这条僵尸会话，按不存在返回
      if (isMissingConversationFileError(error)) {
        this.dropConversationFromIndex(id)
        this.store.deleteConversationFiles(conversation)
        return undefined
      }
      throw error
    }
  }

  /**
   * 搜会话：标题 + 消息正文。
   *
   * ## 为什么需要
   *
   * 会话是这个产品最核心的资产。攒到几十条之后就只能靠滚动去找，等于没有历史。
   *
   * ## 语义
   *
   * - **不区分大小写**的子串匹配；关键词前后空白忽略（用户会随手打空格）。
   * - 标题命中的会话排前面；同一会话内按 `updatedAt` 新的靠前。
   * - 每个会话**最多出 1 条结果**（取该会话里最靠后、也就是最新的那条命中）——
   *   同一个会话刷出十条片段没有意义，用户要找的是「哪个会话」。
   *
   * 标题优先且按最近更新时间扫描，结果满额即停；历史按需异步读取，不把全库消息装回索引。
   */
  async searchConversations(
    keyword: string,
    limit = 20,
    options: { signal?: AbortSignal; scope?: 'all' | 'messages' } = {}
  ): Promise<ConversationSearchHit[]> {
    const { signal } = options
    signal?.throwIfAborted()
    const query = keyword.trim().toLowerCase()
    if (!query) return []

    const titleHits: ConversationSearchHit[] = []
    const messageHits: ConversationSearchHit[] = []

    const conversations = [...this.store.snapshot().conversations].sort((a, b) => b.updatedAt - a.updatedAt)
    for (const conversation of conversations) {
      const titleMatched = conversation.title.toLowerCase().includes(query)
      if (titleMatched && options.scope !== 'messages') {
        titleHits.push({
          conversationId: conversation.id,
          title: conversation.title,
          workspaceId: conversation.workspaceId,
          messageCount: conversationSummary(conversation).messageCount,
          updatedAt: conversation.updatedAt,
          ...(conversation.archivedAt ? { archived: true } : {}),
          where: 'title'
        })
        // 标题已经命中就不再报正文结果（否则一个会话出两条）
        if (titleHits.length >= limit) return titleHits.slice(0, limit)
      }
    }

    for (const conversation of conversations) {
      signal?.throwIfAborted()
      if (conversation.title.toLowerCase().includes(query)) continue

      /**
       * 从**后往前**找第一条命中的消息：消息数组按时间升序，末尾就是最新的，
       * 「最新命中的那条」最可能是用户此刻在找的。
       */
      const messages = await messagesForScanAsync(conversation, signal)
      signal?.throwIfAborted()
      let scanned = 0
      for (let i = messages.length - 1; i >= 0; i--) {
        // 热缓存也要让出事件循环，显式取消才能及时进入，而不是等整段历史扫完。
        if (scanned++ % 64 === 0) {
          await new Promise<void>(resolve => setImmediate(resolve))
          signal?.throwIfAborted()
        }
        const message = messages[i]!
        const { text, lower } = this.messageText(message)
        const index = lower.indexOf(query)
        if (index < 0) continue
        messageHits.push({
          conversationId: conversation.id,
          title: conversation.title,
          workspaceId: conversation.workspaceId,
          messageCount: messages.length,
          updatedAt: conversation.updatedAt,
          ...(conversation.archivedAt ? { archived: true } : {}),
          messageId: message.id,
          role: message.role,
          snippet: this.makeSnippet(text, index, query.length),
          where: 'message'
        })
        break
      }
      if (titleHits.length + messageHits.length >= limit) break
      // 热缓存命中时 await Promise 只让出微任务；每个会话也让出一次事件循环给 SSE / WS。
      await new Promise<void>(resolve => setImmediate(resolve))
    }
    signal?.throwIfAborted()

    const byRecency = (a: ConversationSearchHit, b: ConversationSearchHit): number =>
      b.updatedAt - a.updatedAt
    return [...titleHits.sort(byRecency), ...messageHits.sort(byRecency)].slice(0, limit)
  }

  // ---------- 用量汇总 ----------

  /**
   * 汇总全部会话的 token 用量（按天 + 按会话）。
   *
   * ## 数据源：逐条消息而不是 `conversation.totalUsage`
   *
   * 会话上已经有一个累计值（`totalUsage`，`appendMessages` 每轮累加一次），汇总本可以直接
   * 加它 —— 但那样**按天分不出来**：那个数只知道会话一共烧了多少，不知道是哪天烧的。
   * 消息上的 `usage` 带 `createdAt`，是唯一能按时间切分的粒度。
   *
   * 逐会话异步读取并按不可变消息数组 / 会话版本缓存聚合值；重复请求不重扫消息。
   *
   * ## 为什么按「会话最后活跃日」而不是「每条消息各自的日子」
   *
   * 一个跨夜的长会话，用「最后活跃日」会把前几天的用量全记到最后一天。按消息逐日累加更
   * 准确，但一个会话会散在多行里、界面还得把它折叠回去。当前选前者：趋势图看的是
   * 「哪天最费」，跨夜会话的归并误差可接受；真要精确得再改成逐条累加。
   */
  private usageCache = new WeakMap<AgentConversation, { usage: UsageBucket; lastUsedAt: number }>()
  private messageUsageCache = new WeakMap<AgentChatMessage[], { usage: UsageBucket; lastUsedAt: number }>()

  async aggregateUsage(days = 30, limit = 20): Promise<UsageSummary> {
    const now = Date.now()
    const dayCount = Number.isFinite(days) ? Math.min(Math.max(Math.floor(days), 1), 365) : 30
    // 保留的会话条数：只给「最费的那几个」，够用户认出烧钱的大户就行
    const topCount = Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), 100) : 20

    // 按天分桶的下界：`days - 1` 天前的本地零点。再早的归入「更早」会被 dayCutoff 截掉
    const dayCutoff = new Date(now)
    dayCutoff.setHours(0, 0, 0, 0)
    dayCutoff.setDate(dayCutoff.getDate() - (dayCount - 1))

    /**
     * 把一份用量加进桶；可选字段逐个判存在。
     *
     * 入参用 `UsageBucket` 而不是 `TurnUsage`：汇总时要累加**两种东西** —— 单轮用量
     * （逐条消息加进去）与已聚合的桶（把整个会话并进它归属的那一天）。若声明成
     * `TurnUsage`，就得把桶硬转成 TurnUsage，那是假的（凭空编一个 durationMs 出来）。
     * 两者的字段交集就是 UsageBucket，用交集才是真话。
     */
    function accumulate(bucket: UsageBucket, usage: UsageBucket): void {
      bucket.inputTokens += usage.inputTokens
      bucket.outputTokens += usage.outputTokens
      bucket.totalTokens += usage.totalTokens
      if (usage.reasoningTokens !== undefined) {
        bucket.reasoningTokens = (bucket.reasoningTokens ?? 0) + usage.reasoningTokens
      }
      if (usage.cachedInputTokens !== undefined) {
        bucket.cachedInputTokens = (bucket.cachedInputTokens ?? 0) + usage.cachedInputTokens
      }
    }

    const total: UsageBucket = { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    const dayBuckets = new Map<string, UsageByDay>()
    const conversations: UsageByConversation[] = []
    let conversationCount = 0

    for (const conversation of this.store.snapshot().conversations) {
      conversationCount += 1
      const bucket: UsageByConversation = {
        conversationId: conversation.id,
        title: conversation.title,
        workspaceId: conversation.workspaceId,
        updatedAt: conversation.updatedAt,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0
      }
      // 取这个会话**最后一次有 usage 的时间**作为归属日：一个会话只落一行，
      // 而不是每条消息各自落一行（理由见上方注释）
      let cached = this.usageCache.get(conversation)
      if (!cached) {
        const messages = await messagesForScanAsync(conversation)
        cached = this.messageUsageCache.get(messages)
        if (!cached) {
          cached = { usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 }, lastUsedAt: 0 }
          for (let i = 0; i < messages.length; i++) {
            const message = messages[i]!
            if (message.usage && message.role === 'assistant') {
              accumulate(cached.usage, message.usage)
              cached.lastUsedAt = Math.max(cached.lastUsedAt, message.createdAt)
            }
            if (i > 0 && i % 1000 === 0) await new Promise<void>(resolve => setImmediate(resolve))
          }
          this.messageUsageCache.set(messages, cached)
        }
        this.usageCache.set(conversation, cached)
        await new Promise<void>(resolve => setImmediate(resolve))
      }
      const { lastUsedAt } = cached
      accumulate(bucket, cached.usage)
      accumulate(total, cached.usage)

      if (bucket.totalTokens <= 0) continue
      conversations.push(bucket)

      if (lastUsedAt < dayCutoff.getTime()) continue
      // 本地日期（不是 toISOString —— 那是 UTC，会把晚上跑的活算到第二天）
      const day = new Date(lastUsedAt)
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
      let dayBucket = dayBuckets.get(key)
      if (!dayBucket) {
        dayBucket = { day: key, inputTokens: 0, outputTokens: 0, totalTokens: 0, conversations: 0 }
        dayBuckets.set(key, dayBucket)
      }
      accumulate(dayBucket, bucket)
      dayBucket.conversations += 1
    }

    // 补上 days 范围内的空缺天：趋势图上「那天 0」是一条真实信息（没跑就没烧），
    // 漏掉会让曲线骗人。没有 usage 的天补零即可。
    const byDay: UsageByDay[] = []
    for (let i = 0; i < dayCount; i++) {
      const cursor = new Date(dayCutoff)
      cursor.setDate(cursor.getDate() + i)
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`
      byDay.push(
        dayBuckets.get(key) ?? {
          day: key,
          inputTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          conversations: 0
        }
      )
    }

    return {
      total,
      byDay,
      byConversation: conversations.sort((a, b) => b.totalTokens - a.totalTokens).slice(0, topCount),
      conversationCount
    }
  }

  saveConversation(input: ConversationInput): AgentConversation {
    const data = this.store.snapshot()
    const prev = input.id ? data.conversations.find((c) => c.id === input.id) : undefined
    // 带显式 id 的「首次保存」也算数（桌面端桥接渲染端为真值时，会把客户端生成
    // 的会话 id 原样带过来），因此 id 存在但未登记 → 视为新建而非报错。
    /**
     * 工作区校验：**每条会话都必须绑一个登记过的工作区**。
     *
     * 「不选项目」不是一种归属 —— 那只是输入框上的临时状态，发送前前端就会拦下并
     * 提示先选项目；走到这儿还没有工作区就是调用方漏了那一步。
     */
    const knownWorkspace = Boolean(this.getWorkspace(input.workspaceId))
    if (input.id && !prev) {
      if (!input.workspaceId || !knownWorkspace) {
        throw new Error('工作区不存在，请先创建工作区')
      }
    } else if (!knownWorkspace && !prev) {
      throw new Error('工作区不存在，请先创建工作区')
    }

    const now = Date.now()
    // ACP 时间线由服务端维护，不接受客户端整份覆盖。
    const isAcp = (input.backend ?? prev?.backend) === 'acp'
    const replacesHistory = !isAcp && Array.isArray(input.messages)
    /**
     * 查重兜底：同一个 ACP agent 的同一个会话只能绑到**一个**本地会话上。
     * 走到导入弹窗的查重之外还拦一道（别的客户端 / 并发导入），错误信息给人话。
     * 正常聊天流程绑的是 `session/new` 刚生成的 id，天然唯一，不受影响。
     */
    if (input.acpSessionId && !prev) {
      const dup = data.conversations.find(
        (c) =>
          (c.backend === 'acp' && c.configId === input.configId && c.acpSessionId === input.acpSessionId) ||
          c.acpBindings?.some((b) => b.agentId === input.configId && b.sessionId === input.acpSessionId)
      )
      if (dup) {
        throw new Error('该 ACP 会话已导入过：同一个 agent 会话只能绑定一个本地会话')
      }
    }
    // 思考强度按会话存：不传 = 沿用已有（改选请走 setConversationTarget）
    const nextReasoningEffort =
      input.reasoningEffort !== undefined
        ? normalizeReasoningEffort(input.reasoningEffort)
        : prev?.reasoningEffort
    const nextContextWindow =
      input.contextWindow !== undefined
        ? normalizePositiveWindow(input.contextWindow) ?? prev?.contextWindow
        : prev?.contextWindow
    const conversation: AgentConversation = {
      id: input.id ?? prev?.id ?? newId(),
      workspaceId: input.workspaceId,
      title: input.title?.trim() || prev?.title || '新会话',
      // 显式给 messages 就整体覆盖（桌面端保存本地真值用）；否则沿用已有
      messages: isAcp ? (prev?.messages ?? []) : Array.isArray(input.messages) ? normalizeHistoryMessages(input.messages) : (prev?.messages ?? []),
      ...((!prev && !input.acpSessionId) || prev?.unifiedTimeline ? { unifiedTimeline: true as const } : {}),
      ...(!replacesHistory && prev?.acpBindings ? { acpBindings: prev.acpBindings } : {}),
      backend: input.backend ?? prev?.backend,
      configId: input.configId ?? prev?.configId,
      modelId: input.modelId ?? prev?.modelId,
      ...(nextContextWindow !== undefined ? { contextWindow: nextContextWindow } : {}),
      ...(nextReasoningEffort ? { reasoningEffort: nextReasoningEffort } : {}),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      // MCP 选择按会话存：不传 = 沿用已有（改选请走 setConversationTarget）
      ...((input.mcpServerIds ?? prev?.mcpServerIds)
        ? { mcpServerIds: input.mcpServerIds ?? prev?.mcpServerIds }
        : {}),
      // 浏览器偏好按会话存：不传 = 沿用已有（改选请走 setConversationTarget）
      ...((input.browserSettings ?? prev?.browserSettings)
        ? {
            browserSettings: normalizeBrowserSettings(
              input.browserSettings ?? prev?.browserSettings
            )
          }
        : {}),
      // 协作开关按会话存：不传 = 沿用已有（改选请走 setConversationTarget）
      ...((input.collaborationEnabled ?? prev?.collaborationEnabled) !== undefined
        ? { collaborationEnabled: input.collaborationEnabled ?? prev?.collaborationEnabled }
        : {}),
      // 「还没被用户看过」的红点标记：不传 = 沿用（见 ConversationInput.unseen）
      ...((input.unseen ?? prev?.unseen) ? { unseen: true } : {}),
      ...((input.unseen ?? prev?.unseen) && prev?.unseenRunId ? { unseenRunId: prev.unseenRunId } : {}),
      // ACP 运行态：创建时由服务端 session/new 的产物带进来；不传 = 沿用已有
      ...(isAcp
        ? {
            acpSessionId: input.acpSessionId ?? prev?.acpSessionId,
            ...((input.acpModes ?? prev?.acpModes)
              ? { acpModes: input.acpModes ?? prev?.acpModes }
              : {}),
            ...((input.acpThoughtLevel ?? prev?.acpThoughtLevel)
              ? { acpThoughtLevel: input.acpThoughtLevel ?? prev?.acpThoughtLevel }
              : {}),
            ...((input.acpOptions ?? prev?.acpOptions)
              ? { acpOptions: input.acpOptions ?? prev?.acpOptions }
              : {}),
            ...((input.acpPermissionMode ?? prev?.acpPermissionMode)
              ? { acpPermissionMode: input.acpPermissionMode ?? prev?.acpPermissionMode }
              : {})
          }
        : {})
    }
    return this.commitConversation(conversation)
  }

  /**
   * 追加消息并落盘（服务端每一轮结束时调用一次，别每个 token 都写）。
   *
   * usage 是本轮助手消息的 token 数（模型返回的 finish 事件带）。传进来就累加到
   * 会话级 totalUsage 上随消息一起落盘 -- 下次拉历史 / 侧栏刷新直接能读到，
   * 不用再从消息体里重新逐条加（也免得漏掉工具调用失败那类没有 finish 事件的轮次）。
   * 不传 = 本轮没拿到用量（比如 ACP 会话、或上游根本没返回），不改动累计值。
   */
  appendMessages(
    id: string,
    messages: AgentChatMessage[],
    title?: string,
    usage?: TurnUsage,
    nativeHistory?: NativeTurnHistory
  ): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    const totalUsage = addUsage(existing.totalUsage, usage)
    const nextMessages = [...existing.messages, ...messages.map((message) => message.agentTarget || message.role !== 'assistant'
      ? message : { ...message, agentTarget: { backend: existing.backend ?? 'builtin', configId: existing.configId, modelId: existing.modelId } })]
      .map(message => nativeHistory?.[message.id] ? projectNativeConversationMessage({ ...message, [NATIVE_HISTORY]: nativeHistory[message.id] }) : message)
    withNativeSession(nextMessages, buildNativeSession(nextMessages))
    const next: AgentConversation = {
      ...existing,
      title: title ?? existing.title,
      messages: nextMessages,
      ...(totalUsage ? { totalUsage } : {}),
      updatedAt: Date.now()
    }
    return this.commitConversation(next)
  }

  /**
   * 后台子智能体收场后回写消息里的派活卡（终态 / 结论 / 结束时间）。
   *
   * 后台任务可能活过所属轮次：收场时这轮助手消息早已落盘、SSE 流也已关闭，
   * 只能由服务端直接改会话消息，再由调用方广播事件让在线客户端同步。
   * 刻意不动 `updatedAt`：侧栏不该因为后台任务收场而跳动排序。
   */
  settleSubagentDelegation(
    conversationId: string,
    toolCallId: string,
    settlement: {
      status: Exclude<SubagentRunStatus, 'running' | 'background'>
      result?: string
      taskId?: string
      endedAt?: number
    }
  ): boolean {
    const existing = this.getConversation(conversationId)
    if (!existing) return false
    let changed = false
    const messages = existing.messages.map((message) => {
      if (changed) return message
      let hit = false
      const parts = message.parts.map((part) => {
        if (hit || part.type !== 'tool-call' || part.toolCallId !== toolCallId || !part.delegation) return part
        hit = true
        return {
          ...part,
          delegation: {
            ...part.delegation,
            status: settlement.status,
            ...(settlement.result !== undefined ? { result: settlement.result } : {}),
            ...(settlement.taskId ? { backgroundTaskId: settlement.taskId } : {}),
            endedAt: settlement.endedAt ?? Date.now()
          }
        }
      })
      if (!hit) return message
      changed = true
      return { ...message, parts }
    })
    if (!changed) return false
    this.commitConversation({ ...existing, messages })
    return true
  }

  /**
   * 后台子智能体（轮次已落盘后）的过程事件折进已落盘派活卡的 `delegation.parts`。
   *
   * 调用方按批调用（chat-turn 限流攒批），整批只 commit 一次，避免每个 token 重写
   * 会话文件。刻意不动 `updatedAt`：后台过程不该推动会话排序。
   */
  applySubagentEvents(
    conversationId: string,
    events: ReadonlyArray<{ toolCallId: string; event: DelegationStreamEvent }>
  ): boolean {
    if (events.length === 0) return false
    const existing = this.getConversation(conversationId)
    if (!existing) return false
    let messages: AgentChatMessage[] | undefined
    for (const { toolCallId, event } of events) {
      if (event.type === 'tool-output-delta') continue
      const current = messages ?? existing.messages
      let msgIndex = -1
      let partIndex = -1
      for (let mi = 0; mi < current.length; mi += 1) {
        const pi = current[mi].parts.findIndex(
          (p) => p.type === 'tool-call' && p.toolCallId === toolCallId && p.delegation !== undefined
        )
        if (pi >= 0) {
          msgIndex = mi
          partIndex = pi
          break
        }
      }
      if (msgIndex < 0) continue
      if (!messages) messages = existing.messages.slice()
      const message = messages[msgIndex]!
      const part = message.parts[partIndex] as Extract<AgentMessagePart, { type: 'tool-call' }>
      const delegation = part.delegation!
      const nextDelegationParts = delegation.parts.slice()
      transferDelegationRequestCheckpoint(delegation.parts, nextDelegationParts)
      foldDelegationStreamEvent(nextDelegationParts, event)
      const nextParts = message.parts.slice()
      nextParts[partIndex] = { ...part, delegation: { ...delegation, parts: nextDelegationParts } }
      messages[msgIndex] = { ...message, parts: nextParts }
    }
    if (!messages) return false
    this.commitConversation({ ...existing, messages })
    return true
  }

  /** 删会话：内存索引与磁盘上的会话目录一起删 */
  deleteConversation(id: string): void {
    const existing = this.getConversation(id)
    this.store.mutate((d) => {
      d.conversations = d.conversations.filter((c) => c.id !== id)
    })
    if (existing) this.store.deleteConversationFiles(existing)
  }

  /**
   * 重命名会话（web / 桌面 Agent 文件树里改标题用）。
   *
   * `options.touch === false` 用于**后台自动命名**：标题是晚到几百毫秒的润色，
   * 不该让会话因此跳到列表顶部（`updatedAt` 不变）。用户手动改名仍然 touch。
   */
  renameConversation(
    id: string,
    title: string,
    options?: { touch?: boolean }
  ): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    const clean = title.trim()
    if (!clean) throw new Error('标题不能为空')
    const next: AgentConversation = {
      ...existing,
      title: clean,
      updatedAt: options?.touch === false ? existing.updatedAt : Date.now()
    }
    return this.commitConversation(next)
  }

  /**
   * 会话分叉（「从此签出」）：以 `upToMessageId`（**含该条**）为终点复制出一个新会话，
   * 原会话一字不动 —— 之后两边各自独立，类似 `git checkout -b`。
   *
   * - 复制 workspaceId / backend / configId / modelId / mcpServerIds / totalUsage；
   * - 新 id、标题 = `原标题（分支）`；**不复制** queuedMessages（新分支从空队列开始）；
   * - 记 `forkedFrom` 元数据，侧栏据此显示「分支自 xxx」。
   *
   * 只复制统一时间线和用户设置，不复制原生 session / bindings / 同步游标。
   * ACP 分支首次发送时通过交接建立独立上下文；旧会话必须先迁入历史。
   * 运行中的会话由路由层拦（domain 不持有 run 注册表）。
   */
  forkConversation(
    id: string,
    upToMessageId?: string,
    /** 分叉出的新会话所在工作区；缺省 = 原会话的工作区（「签出 + 新建 worktree」时传 worktree 项目的 id） */
    targetWorkspaceId?: string
  ): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    const workspaceId = targetWorkspaceId ?? existing.workspaceId
    if (!this.getWorkspace(workspaceId)) throw new Error('工作区不存在')
    const cut = upToMessageId === undefined
      ? existing.messages.length - 1
      : existing.messages.findIndex((m) => m.id === upToMessageId)
    if (cut < 0) throw new Error('消息不存在')
    const now = Date.now()
    // 普通创建只接收设置；历史在领域层从服务端真源复制，避免 ACP 客户端覆盖历史。
    const created = this.saveConversation({
      workspaceId,
      title: `${existing.title}（分支）`,
      backend: existing.backend,
      configId: existing.configId,
      modelId: existing.modelId,
      contextWindow: existing.contextWindow,
      acpModes: existing.acpModes,
      acpThoughtLevel: existing.acpThoughtLevel,
      acpOptions: existing.acpOptions,
      acpPermissionMode: existing.acpPermissionMode,
      // 思考强度跟着分叉走：分支是「接着这个方向干」，不是一个全新的会话
      reasoningEffort: existing.reasoningEffort,
      mcpServerIds: existing.mcpServerIds,
      // 浏览器偏好跟着分叉走：分支多半是「换个方向接着干」，浏览器配置照旧
      browserSettings: existing.browserSettings,
      collaborationEnabled: existing.collaborationEnabled
    })
    return this.commitConversation({
      ...created,
      messages: (() => {
        const kept = existing.messages.slice(0, cut + 1).map(message => {
          const copy = structuredClone(message)
          // structuredClone 不复制 Symbol；分支保留原生正文与稳定条目，但会话绑定不变，
          // transport 将移除跨会话签名和 usage 测量，不能借用原会话的凭据状态。
          if (message[NATIVE_HISTORY]) copy[NATIVE_HISTORY] = structuredClone(message[NATIVE_HISTORY])
          return copy
        })
        return withNativeSession(kept, buildNativeSession(kept))
      })(),
      unifiedTimeline: true,
      ...(existing.totalUsage ? { totalUsage: existing.totalUsage } : {}),
      ...(existing.acpAgentsUsed?.length ? { acpAgentsUsed: existing.acpAgentsUsed } : {}),
      forkedFrom: { conversationId: id, upToMessageId: existing.messages[cut].id, createdAt: now }
    })
  }

  /**
   * 归档 / 取消归档会话。
   *
   * 归档**不是删除**：只写一个 `archivedAt` 时间戳，会话与消息一字不动，随时能取回。
   * 侧栏据此把它从项目树收进「已归档」区（见 Sidebar），而搜索仍然搜得到。
   *
   * 刻意**不动 `updatedAt`**：归档是「收纳」动作，不是一次对话；动了会让
   * 取消归档的会话突然掉到列表很下面（列表按 `updatedAt` 倒序），像是很久没被用过。
   */
  setConversationArchived(id: string, archived: boolean): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (!!existing.archivedAt === archived) return existing
    const next: AgentConversation = {
      ...existing,
      // `undefined` 会在 JSON 落盘时被丢弃 = 清除
      archivedAt: archived ? Date.now() : undefined
    }
    return this.commitConversation(next)
  }

  /**
   * 置顶 / 取消置顶会话。
   *
   * 置顶只是给会话打一个 `pinnedAt` 时间戳（侧栏据此把它钉在时间线最上面、按置顶时间
   * 倒序排，见 `sidebar-conversations.ts`），**不动 `updatedAt`**：与归档同一个理由 ——
   * 置顶是「排序」不是「说话」，动了 `updatedAt` 会让取消置顶的会话掉到列表很下面。
   *
   * 重复置顶**刷新时间戳**（再钉一次 = 排到最前，与终端历史的「去重置顶」同口径）；
   * 已经没置顶时再取消是无副作用的空操作（不写盘）。
   */
  setConversationPinned(id: string, pinned: boolean): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (!pinned && !existing.pinnedAt) return existing
    const next: AgentConversation = {
      ...existing,
      // `undefined` 会在 JSON 落盘时被丢弃 = 清除
      pinnedAt: pinned ? Date.now() : undefined
    }
    return this.commitConversation(next)
  }

  /** 一轮结束后复用现有红点；不依赖在线客户端，也不改变会话排序。 */
  markConversationUnseen(id: string, runId?: string): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (existing.unseen && existing.unseenRunId === runId) return existing
    return this.commitConversation({ ...existing, unseen: true, unseenRunId: runId })
  }

  /**
   * 把会话标记成「用户已经看过了」：清掉 `unseen`（未查看内容的红点）。
   *
   * 幂等且**不动 `updatedAt`**：点开一个会话会让列表按最近更新重排的话，用户只是
   * 「看一眼就跑完的任务」，那个会话就莫名跳到项目最上面。已经清过就直接返回，不写盘。
   */
  markConversationSeen(id: string, observedRunId: string | null): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (!existing.unseen) return existing
    if ((existing.unseenRunId ?? null) !== observedRunId) return existing
    // 解构丢弃 `unseen`（`undefined` 落盘时字段消失 = 清除，与其他可选字段同一手法）
    const { unseen: _cleared, unseenRunId: _clearedRun, ...rest } = existing
    return this.commitConversation(rest)
  }

  /**
   * 设置 / 清除会话记住的目标（模型 + 允许使用的 MCP server）。
   * 标量字段显式传 `null` = 清除（回到「默认」）；`undefined` = 不动该项。
   *
   * `mcpServerIds` 是**全量覆盖**语义（传 `[]` = 一个都不用），并做两件事：
   * - 去重 + 剔除空串，避免前端重复点选把清单写脏；
   * - 剔除**已不存在的** server id（设置里被删掉的）：留着也不会被接上，纯垃圾数据。
   *
   * 切换目标只切活动绑定；历史、应用会话 id 与各 Agent 的续接点不变。
   *
   * 刻意**不动 `updatedAt`**：切模型 / 思考强度 / 上下文窗口是配置操作，不是一次对话。
   * 侧栏按 `updatedAt` 倒序排，刷新它会让用户只是换了个模型的会话跳到列表最上面。
   * 会话的更新时间只由真正的对话事件推进——发新消息与消息收尾都走 `appendMessages`。
   */
  setConversationTarget(
    id: string,
    target: {
      backend?: AgentConversation['backend'] | null
      configId?: string | null
      modelId?: string | null
      contextWindow?: number | null
      reasoningEffort?: AgentConversation['reasoningEffort'] | null
      mcpServerIds?: string[] | null
      acpPermissionMode?: AcpPermissionMode | null
      /** 浏览器偏好（整体对象语义）：`undefined` = 不动；`null` = 清除（回落全局默认） */
      browserSettings?: BrowserSettings | null
      /** 协作开关：`undefined` = 不动；`true` = 开；`false` / `null` = 关 */
      collaborationEnabled?: boolean | null
    }
  ): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    const backend = target.backend === undefined ? existing.backend : target.backend ?? undefined
    const configId = target.configId === undefined ? existing.configId : target.configId ?? undefined
    const changed = backend !== existing.backend || (backend === 'acp' && configId !== existing.configId)
    if (backend === 'acp') {
      const workspace = this.getWorkspace(existing.workspaceId)
      if (!workspace?.path || workspace.remote || workspace.container) {
        throw new Error('外部 Agent（ACP）只能用于有目录的本地工作区')
      }
      if (configId) this.resolveAcpAgent(configId)
    }
    const bindings = [...(existing.acpBindings ?? [])]
    if (changed && existing.backend === 'acp' && existing.configId) {
      const index = bindings.findIndex((binding) => binding.agentId === existing.configId)
      const saved = {
        ...(index >= 0 ? bindings[index] : {}), agentId: existing.configId,
        sessionId: existing.acpSessionId, modes: existing.acpModes,
        thoughtLevel: existing.acpThoughtLevel, options: existing.acpOptions, modelId: existing.modelId,
      }
      if (index >= 0) bindings[index] = saved
      else bindings.push(saved)
    }
    const binding = changed && backend === 'acp' ? bindings.find((b) => b.agentId === configId) : undefined
    // 只保留真实存在的 MCP server（顺带去重 / 去空）。三态与其它字段一致：
    // `undefined` = 不动；`null` = 清除（等价于 `[]`）；数组 = 全量覆盖。
    const knownMcpIds = new Set(this.listMcpServers().map((s) => s.id))
    const nextMcpServerIds =
      target.mcpServerIds === undefined
        ? existing.mcpServerIds
        : [
            ...new Set(
              (target.mcpServerIds ?? []).filter((x) => x && knownMcpIds.has(x))
            )
          ]
    const nextContextWindow =
      target.contextWindow === undefined
        ? existing.contextWindow
        : target.contextWindow === null
          ? undefined
          : normalizePositiveWindow(target.contextWindow)
    const next: AgentConversation = {
      ...existing,
      ...(changed ? {
        unifiedTimeline: true as const,
        acpBindings: bindings,
        acpSessionId: binding?.sessionId,
        acpModes: binding?.modes,
        acpThoughtLevel: binding?.thoughtLevel,
        acpOptions: binding?.options,
        acpContextUsage: undefined,
      } : {}),
      backend: target.backend === undefined ? existing.backend : (target.backend ?? undefined),
      configId: target.configId === undefined ? existing.configId : (target.configId ?? undefined),
      modelId: target.modelId === undefined ? (changed ? binding?.modelId : existing.modelId) : (target.modelId ?? undefined),
      contextWindow: nextContextWindow,
      // 思考强度：`undefined` = 不动；`null` = 清除（按 Pi 的 off）。非法值一律当清除。
      ...(target.reasoningEffort !== undefined
        ? { reasoningEffort: normalizeReasoningEffort(target.reasoningEffort) }
        : {}),
      ...(nextMcpServerIds ? { mcpServerIds: nextMcpServerIds } : {}),
      // ACP 权限答复策略：`undefined` = 不动；`null` = 回到缺省（confirm，就不写字段）。
      // 只在 `allow` 时落库，免得每条会话配置都多一行没意义的 "confirm"。
      ...(target.acpPermissionMode !== undefined
        ? { acpPermissionMode: target.acpPermissionMode === 'allow' ? 'allow' : undefined }
        : {}),
      // 浏览器偏好：`undefined` = 不动；`null` = 清除（回落全局默认）；对象 = 整体覆盖。
      // 落盘前归一化，挡掉 HTTP 传进来的非法 channel。
      ...(target.browserSettings !== undefined
        ? {
            browserSettings: target.browserSettings
              ? normalizeBrowserSettings(target.browserSettings)
              : undefined
          }
        : {}),
      // 协作开关：`undefined` = 不动；`true` = 开；`false` / `null` = 关（不写字段）。
      ...(target.collaborationEnabled !== undefined
        ? { collaborationEnabled: target.collaborationEnabled === true ? true : undefined }
        : {}),
      // 不动 updatedAt：配置操作不该让会话在侧栏跳位（见方法注释）
    }
    return this.commitConversation(next)
  }

  /**
   * 覆盖写入 acp 会话的**运行态快照**（Session Modes / 思考档）。
   *
   * 只对 `backend === 'acp'` 的会话生效；非 acp 静默返回原会话。两个字段都是**部分覆盖**：
    * 只更新传进来的那一个（`undefined` = 不动，`null` = 清除失效配置）。
   *
   * ⚠️ `acpModes.current` / `acpThoughtLevel.current` 记的是**用户意图**，不是 agent 的
   * 运行时状态 —— 刷新 agent 广告的清单时必须按「保留用户意图」合并
   * （见 `lib/server/acp-session-state.ts`），别把 agent 的默认档当成用户选的档写进来。
   */
  setAcpSessionState(
    id: string,
    patch: {
      acpModes?: AcpModesState | null
      acpThoughtLevel?: AcpThoughtLevelState | null
      /** 其它 configOptions（permission mode / sandbox / multitask 这类） */
      acpOptions?: AcpConfigOptionsState | null
    }
  ): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (existing.backend !== 'acp') return existing
    /**
     * ⚠️ 值没变就**什么都不写**，而且**绝不刷 `updatedAt`**。
     *
     * 这两个字段是「agent 广告的清单 + 用户选的档」，**打开会话就会同步一次**
     * （`session/load` 回放后的 `refreshAcpSessionState`）。这里要是顺手把
     * `updatedAt` 刷成现在，侧栏（按 `updatedAt` 倒序）就会把这条会话顶到最上面 ——
     * 用户只是点开看了一眼、一条消息都没发，列表却变了位置。
     *
     * 与 `setAcpContextUsage` 同一条道理：agent 侧遥测 / 清单同步不是**用户活动**。
     * 真的产出了内容时 `appendMessages` 会自己更新 `updatedAt`，不靠这里补。
     */
    const modesSame =
      patch.acpModes === undefined ||
      JSON.stringify(patch.acpModes ?? undefined) === JSON.stringify(existing.acpModes)
    const thoughtSame =
      patch.acpThoughtLevel === undefined ||
      JSON.stringify(patch.acpThoughtLevel ?? undefined) === JSON.stringify(existing.acpThoughtLevel)
    const optionsSame =
      patch.acpOptions === undefined ||
      JSON.stringify(patch.acpOptions ?? undefined) === JSON.stringify(existing.acpOptions)
    if (modesSame && thoughtSame && optionsSame) return existing
    const next: AgentConversation = {
      ...existing,
      ...(patch.acpModes !== undefined ? { acpModes: patch.acpModes ?? undefined } : {}),
      ...(patch.acpThoughtLevel !== undefined ? { acpThoughtLevel: patch.acpThoughtLevel ?? undefined } : {}),
      ...(patch.acpOptions !== undefined ? { acpOptions: patch.acpOptions ?? undefined } : {})
    }
    return this.commitConversation(next)
  }

  /**
   * 记住 ACP agent 上报的**上下文占用**（`usage_update`）。
   *
   * 只对 `backend === 'acp'` 生效。**值没变就直接返回**（不写盘、不标脏）—— 这个事件在轮中
   * 可能反复到达，多数时候值是一样的。刻意**不动 `updatedAt`**：它是 agent 侧遥测，不是用户
   * 活动，不该让会话在侧栏里来回跳位。
   */
  setAcpContextUsage(id: string, usage: AcpContextUsage): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (existing.backend !== 'acp') return existing
    // 瞬时 0 / 非法值不落盘：否则刷新后圆环会先闪一下 0。
    if (
      !Number.isFinite(usage.used) ||
      !Number.isFinite(usage.size) ||
      usage.used <= 0 ||
      usage.size <= 0
    ) {
      return existing
    }
    const prev = existing.acpContextUsage
    if (prev && prev.used === usage.used && prev.size === usage.size) return existing
    return this.commitConversation({ ...existing, acpContextUsage: usage })
  }

  /**
   * 把 agent 侧的 session id 绑到 acp 会话上（`session/new` 成功后由聊天路由回填；
   * 导入既有会话时创建时就带着）。只对 acp 会话有意义，其它后端静默忽略。
   */
  bindAcpSession(id: string, acpSessionId: string): void {
    const existing = this.getConversation(id)
    if (!existing || existing.backend !== 'acp') return
    if (existing.acpSessionId === acpSessionId && existing.acpBindings?.some((b) => b.agentId === existing.configId && b.sessionId === acpSessionId)) return
    this.updateAcpBinding(id, existing.configId!, { sessionId: acpSessionId })
  }

  /**
   * 记住这个会话**用过**哪个外部 ACP agent（`AgentConversation.acpAgentsUsed`，按首次使用顺序去重）。
   *
   * 由聊天轮在真正开跑 ACP 时调用，落盘在 `conversation.json` 的摘要里 —— 侧栏渲染
   * 会话行直接读这个字段，不再遍历 `messages[]`（历史越长扫得越慢）。
   * 值没变（重复用同一个 agent）就什么都不写，也刻意不动 `updatedAt`。
   */
  recordAcpAgentUsed(id: string, agentId: string): AgentConversation | undefined {
    const existing = this.getConversation(id)
    if (!existing || !agentId) return existing
    const used = existing.acpAgentsUsed ?? []
    if (used.includes(agentId)) return existing
    return this.commitConversation({ ...existing, acpAgentsUsed: [...used, agentId] })
  }

  /** 服务端交接账本；pending 在发给外部进程前先 flush，结果不确定时不复用原生会话。 */
  updateAcpBinding(id: string, agentId: string, patch: Partial<NonNullable<AgentConversation['acpBindings']>[number]>): void {
    const conversation = this.getConversation(id)
    if (!conversation) return
    const bindings = [...(conversation.acpBindings ?? [])]
    const index = bindings.findIndex((binding) => binding.agentId === agentId)
    const next = { ...(index >= 0 ? bindings[index] : {}), ...patch, agentId }
    if (index >= 0) bindings[index] = next
    else bindings.push(next)
    this.commitConversation({ ...conversation, acpBindings: bindings,
      ...(conversation.backend === 'acp' && conversation.configId === agentId ? { acpSessionId: next.sessionId } : {}) })
  }

  /** 旧 ACP 只允许首次从原生回放迁入；之后外部单条时间线不得覆盖应用时间线。 */
  adoptAcpTimeline(id: string, messages: AgentChatMessage[]): void {
    const conversation = this.getConversation(id)
    if (!conversation || conversation.unifiedTimeline) return
    this.commitConversation({ ...conversation, messages, unifiedTimeline: true })
    if (conversation.configId && conversation.acpSessionId) {
      this.updateAcpBinding(id, conversation.configId, {
        sessionId: conversation.acpSessionId, coveredThrough: messages.at(-1)?.id,
      })
    }
  }

  /** 读待发送队列（缺字段 / 脏数据一律归一成空数组） */
  getConversationQueue(id: string): QueuedMessage[] {
    const existing = this.getConversation(id)
    return existing ? sanitizeQueue(existing.queuedMessages) : []
  }

  /** 队列与服务端自动续发状态的权威快照。 */
  getConversationQueueState(id: string): {
    items: QueuedMessage[]
    paused: boolean
    pausedReason: 'failed' | null
  } {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    return {
      items: sanitizeQueue(existing.queuedMessages),
      paused: existing.queuePaused === true,
      pausedReason: existing.queuePausedReason ?? null
    }
  }

  /** 服务端进程重启后，留下的待发送项必须等待用户显式恢复，避免重启后意外启动新轮次。 */
  pausePendingConversationQueues(): void {
    this.store.mutate((data) => {
      data.conversations = data.conversations.map((conversation) =>
        conversation.queuedMessages?.length && !conversation.queuePaused
          ? { ...conversation, queuePaused: true }
          : conversation
      )
    }, { conversationOnly: true })
  }

  /** 按操作意图更新队列，避免多端整表覆盖互相丢消息。 */
  mutateConversationQueue(id: string, operations: ConversationQueueOperation[]): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    let items = sanitizeQueue(existing.queuedMessages)
    let paused = existing.queuePaused === true
    let pausedReason = existing.queuePausedReason
    const dispatched = new Set(existing.queueDispatchedIds ?? [])

    for (const operation of operations) {
      switch (operation.type) {
        case 'enqueue':
          if (!dispatched.has(operation.item.id) && !items.some((item) => item.id === operation.item.id)) {
            items = sanitizeQueue([...items, operation.item])
          }
          break
        case 'remove':
          items = items.filter((item) => item.id !== operation.id)
          break
        case 'update':
          items = sanitizeQueue(items.map((item) => item.id === operation.item.id
            ? operation.item
            : item
          ))
          break
        case 'reorder': {
          const index = new Map(items.map((item) => [item.id, item]))
          const ordered = operation.ids.flatMap((itemId) => {
            const item = index.get(itemId)
            if (!item) return []
            index.delete(itemId)
            return [item]
          })
          items = [...ordered, ...index.values()]
          break
        }
        case 'clear':
          items = []
          pausedReason = undefined
          break
        case 'pause':
          paused = operation.paused
          if (!paused) pausedReason = undefined
          break
      }
    }

    const next: AgentConversation = {
      ...existing,
      ...(items.length ? { queuedMessages: items } : { queuedMessages: undefined }),
      ...(paused ? { queuePaused: true } : { queuePaused: undefined }),
      ...(pausedReason ? { queuePausedReason: pausedReason } : { queuePausedReason: undefined })
    }
    return this.commitConversation(next)
  }

  /** 服务端启动队列项后原子出队并记账，阻止旧客户端缓存将它复活。 */
  markConversationQueueItemDispatched(id: string, itemId: string): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    const dispatched = [...new Set([...(existing.queueDispatchedIds ?? []), itemId])].slice(-512)
    const next: AgentConversation = {
      ...existing,
      queuedMessages: sanitizeQueue(existing.queuedMessages).filter((item) => item.id !== itemId),
      queueDispatchedIds: dispatched,
      queuePausedReason: undefined
    }
    if (!next.queuedMessages?.length) next.queuedMessages = undefined
    return this.commitConversation(next)
  }

  /** 自动队列失败停链；剩余消息留在队列里，显式恢复后才重试。 */
  setConversationQueueFailure(id: string): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (existing.queuePausedReason === 'failed') return existing
    return this.commitConversation({ ...existing, queuePausedReason: 'failed' })
  }

  /** 清空会话（保留会话本身，删掉全部消息；保留标题与后端配置） */
  clearConversation(id: string): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    // ACP 目标暂保留原有编辑限制；切到内置后编辑会作废全部原生续接点。
    if (existing.backend === 'acp') {
      throw new Error('ACP 会话的消息保存在 agent 侧，本地不支持清空；要重新开始请新建会话')
    }
    const next: AgentConversation = {
      ...existing,
      messages: withNativeSession([], null),
      acpBindings: undefined,
      acpSessionId: undefined,
      totalUsage: undefined,
      updatedAt: Date.now()
    }
    return this.commitConversation(next)
  }

  /**
   * 删除会话里的单条消息（web / 桌面端 MessageDeleteButton 的后台实现）。
   *
   * ⚠️ **硬删除，没有回收站**：`messages` 裁掉之后 `commitConversation` 整份重写
   * `conversation.json`（`writeJsonAtomic` = 写 `.tmp` 再 rename），旧内容当场没了 ——
   * 没有 `deletedAt` / tombstone / `.bak`，撤销不了。三条删除路径（本条、`deleteMessagesFrom`
   * 的截断、`clearConversation` 的清空）都是这个口径。
   *
   * 要加「可撤销」得先选形态：破坏性操作前落整份快照（读路径零改动，回滚 = 回到操作前）、
   * 还是给消息加 `deletedAt` 标记（真·逐条软删，但渲染 / 搜索 / 导出 / token 估算 /
   * fork 等所有读 `messages` 的地方都要认这个字段，漏一处就是已删消息回流进上下文）。
   * 别在没定形态前零散加半个标记。
   */
  deleteMessage(id: string, messageId: string): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    // ACP 目标暂保留原有编辑限制，不能只删本地而保留未裁剪的原生历史。
    if (existing.backend === 'acp') {
      throw new Error('ACP 会话的消息保存在 agent 侧，本地不支持删除单条消息')
    }
    if (!existing.messages.some((m) => m.id === messageId)) throw new Error('消息不存在')
    const kept = withNativeSession(existing.messages.filter((m) => m.id !== messageId), null)
    withNativeSession(kept, buildNativeSession(kept))
    const next: AgentConversation = {
      ...existing,
      messages: kept,
      acpBindings: undefined,
      acpSessionId: undefined,
      updatedAt: Date.now()
    }
    return this.commitConversation(next)
  }

  /**
   * 删掉某条消息**及其之后**的全部消息（「从这里重新开始」/ 编辑重发）。
   *
   * ⚠️ 必须可以**一次删完**：客户端早先是逐条 `deleteMessage` 循环，N 条消息 = N 次往返
   * + N 次整份会话落盘，长历史下要好几秒，而界面上没有任何进度（用户报过「很慢、
   * 还能继续点别的消息」）。这里一次裁剪 + 一次 commit。
   */
  deleteMessagesFrom(id: string, messageId: string): AgentConversation {
    const existing = this.getConversation(id)
    if (!existing) throw new Error('会话不存在')
    if (existing.backend === 'acp') {
      throw new Error('ACP 会话的消息保存在 agent 侧，本地不支持删除单条消息')
    }
    const index = existing.messages.findIndex((m) => m.id === messageId)
    if (index < 0) throw new Error('消息不存在')
    const kept = withNativeSession(existing.messages.slice(0, index), null)
    withNativeSession(kept, buildNativeSession(kept))
    const next: AgentConversation = {
      ...existing,
      messages: kept,
      acpBindings: undefined,
      acpSessionId: undefined,
      updatedAt: Date.now()
    }
    return this.commitConversation(next)
  }

  // ---------- ACP agent（外部 agent 进程） ----------

  listAcpAgents(): AcpAgentView[] {
    return this.store.snapshot().acpAgents.map((agent) => toAcpView(agent))
  }

  /**
   * 解析要用的 ACP agent：必须是**显式选择**的（会话绑定 / 请求带上）。
   * 悬空 id（agent 被删了）直接报错 —— 不再静默回退第一个，那会掩盖「选的已经没了」。
   */
  resolveAcpAgent(id: string): AcpAgentConfig {
    const agent = this.store.snapshot().acpAgents.find((a) => a.id === id)
    if (!agent) throw new Error('所选 ACP agent 不存在或已被删除，请重新选择')
    return agent
  }

  saveAcpAgent(input: AcpAgentInput): AcpAgentView {
    const name = input.name?.trim()
    if (!name) throw new Error('缺少 ACP agent 名称')
    if (!input.command?.trim()) throw new Error('缺少启动命令')
    // 更新时按 id 找回旧的：`models`（模型选择器拉下来的候选清单）不传就沿用，
    // 免得「只改一下命令」把已经探测好的清单抹掉
    const existing = input.id
      ? this.store.snapshot().acpAgents.find((a) => a.id === input.id)
      : undefined
    const models = input.models ?? existing?.models
    // 预设身份（图标等）：不传沿用旧值 —— 之后改命令 / 参数不改变它
    const preset = input.preset ?? existing?.preset
    // ACP 协议版本：不传沿用旧值；老数据没有这个字段，运行时按 v1 处理
    const protocolVersion = input.protocolVersion ?? existing?.protocolVersion
    const command = input.command.trim()
    const args = input.args ?? existing?.args ?? []
    // 环境变量：不传沿用旧值（编辑只改名字时别把配好的变量抹掉）；传空对象 = 清空
    const env = normalizeAcpEnv(input.env ?? existing?.env)
    // 命令 / 参数 / 环境变量没变才保留上次检测结论；改过就必须回到「未检测」——
    // 旧结果描述的是另一套启动配置，继续显示「正常 / 失败」会误导（环境变量配错
    // 恰恰是启动失败最常见的原因之一）。
    const health =
      existing &&
      acpAgentKey(existing) === acpAgentKey({ command, args }) &&
      sameAcpEnv(existing.env, env)
        ? existing.health
        : undefined
    // 同一个 agent 只留一条：命令 + 参数完全相同就算同一条（名称不参与判重）。
    // **只在新建时判** —— 带 id 的保存一律放行：否则历史数据里已经躺着重复条目时，
    // 连「挑模型」这种带 id 的保存都会被另一条挡下来，等于把人锁死。
    if (!input.id) {
      const dup = this.store
        .snapshot()
        .acpAgents.find((a) => acpAgentKey(a) === acpAgentKey({ command, args }))
      if (dup) throw new Error(`已经添加过同样的 ACP agent（${dup.name}），不用再加一遍`)
    }
    const agent: AcpAgentConfig = {
      id: input.id ?? newId(),
      name,
      command,
      args,
      ...(env ? { env } : {}),
      ...(preset ? { preset } : {}),
      ...(protocolVersion ? { protocolVersion } : {}),
      ...(models ? { models } : {}),
      ...(health ? { health } : {})
    }
    this.store.mutate((d) => {
      const exists = d.acpAgents.some((a) => a.id === agent.id)
      d.acpAgents = exists
        ? d.acpAgents.map((a) => (a.id === agent.id ? agent : a))
        : [...d.acpAgents, agent]
    })
    return toAcpView(agent)
  }

  /**
   * 记录一次「检测可用性」的结果：健康状态与（成功时的）模型清单**一次写入**。
   *
   * `expectedKey` / `expectedEnv` 是检测开始时的启动配置身份。检测要真起一次 agent
   * 进程，期间用户可能已经在另一个客户端改了命令或环境变量 —— 这时旧结果不能记到
   * 新配置头上，直接拒绝写入。
   */
  recordAcpAgentCheck(
    id: string,
    input: {
      expectedKey: string
      /**
       * 检测开始时的环境变量快照；**不传 = 不校验**（调用方拿不到配置时才这么用）。
       * 服务端检测一律传（没配就是 `{}`）—— 否则「检测期间新加了环境变量」会漏掉。
       */
      expectedEnv?: Record<string, string>
      health: AcpAgentHealth
      models?: AcpModelOption[]
    }
  ): AcpAgentView {
    const current = this.store.snapshot().acpAgents.find((agent) => agent.id === id)
    if (!current) throw new Error('所选 ACP agent 不存在或已被删除，请重新选择')
    if (
      acpAgentKey(current) !== input.expectedKey ||
      (input.expectedEnv !== undefined && !sameAcpEnv(current.env, input.expectedEnv))
    ) {
      throw new Error('检测期间该 ACP agent 的启动配置（命令 / 参数 / 环境变量）已被修改，请重试')
    }
    const next: AcpAgentConfig = {
      ...current,
      health: input.health,
      ...(input.models ? { models: input.models } : {})
    }
    this.store.mutate((d) => {
      d.acpAgents = d.acpAgents.map((agent) => (agent.id === id ? next : agent))
    })
    return toAcpView(next)
  }

  deleteAcpAgent(id: string): AcpAgentView[] {
    this.store.mutate((d) => {
      d.acpAgents = d.acpAgents.filter((a) => a.id !== id)
    })
    return this.listAcpAgents()
  }

  // ---------- MCP server 配置 ----------

  getHistoryMcp(): HistoryMcpSettings {
    return this.store.snapshot().historyMcp
  }

  saveHistoryMcp(patch: Partial<HistoryMcpSettings>): HistoryMcpSettings {
    this.store.mutate(d => {
      d.historyMcp = { ...d.historyMcp, ...patch }
    })
    return this.getHistoryMcp()
  }

  listMcpServers(): McpServerView[] {
    const data = this.store.snapshot()
    return data.mcpServers.map((server) => {
      if (normalizeMcpAuthMode(server.auth) !== 'oauth') return { ...server }
      const status = this.mcpOAuthStatusOf(data.mcpOAuth?.[server.id])
      return { ...server, oauth: status }
    })
  }

  private mcpOAuthStatusOf(record: StoredMcpOAuth | undefined): McpOAuthStatus {
    const needsReauth = record?.needsReauth === true
    return {
      authorized: !!record?.tokens && !needsReauth,
      ...(needsReauth ? { needsReauth: true } : {})
    }
  }

  saveMcpServer(input: McpServerInput): McpServerConfig {
    const data = this.store.snapshot()
    const prev = input.id ? data.mcpServers.find((s) => s.id === input.id) : undefined
    if (input.id && !prev) throw new Error('MCP server 不存在')
    if (!input.name?.trim()) throw new Error('缺少 MCP server 名称')

    // 传输方式决定「哪组字段才算填全」：stdio 看命令，http/sse 看地址。
    const transport = normalizeMcpTransport(input.transport)
    const command = input.command?.trim() ?? ''
    const url = input.url?.trim() ?? ''
    if (transport === 'stdio') {
      if (!command) throw new Error('缺少启动命令')
    } else if (!url) {
      throw new Error('缺少服务地址')
    }
    const auth =
      transport !== 'stdio' && normalizeMcpAuthMode(input.auth) === 'oauth' ? 'oauth' : undefined
    const id = prev?.id ?? newId()

    const server: McpServerConfig = {
      id,
      name: input.name.trim(),
      transport,
      /*
        当前方式那一组以输入为准（缺 = 用户清空了，别拿旧值顶回去）；
        **另一组**保留原值 —— 用户切到 http 再切回 stdio 时，原来的命令 / 参数 /
        环境变量 / 地址 / 请求头还在，存量配置也不会丢字段。
      */
      ...(transport === 'stdio'
        ? {
            command,
            args: input.args ?? [],
            ...(input.env ? { env: input.env } : {}),
            ...(prev?.url ? { url: prev.url } : {}),
            ...(prev?.headers && Object.keys(prev.headers).length
              ? { headers: prev.headers }
              : {})
          }
        : {
            ...(prev?.command ? { command: prev.command } : {}),
            ...(prev?.args?.length ? { args: prev.args } : {}),
            ...(prev?.env && Object.keys(prev.env).length ? { env: prev.env } : {}),
            url,
            ...(input.headers && Object.keys(input.headers).length
              ? { headers: input.headers }
              : {}),
            ...(auth ? { auth } : {})
          })
    }
    this.store.mutate((d) => {
      d.mcpServers = prev
        ? d.mcpServers.map((s) => (s.id === server.id ? server : s))
        : [...d.mcpServers, server]
      // 关掉 OAuth 或换了服务地址：旧凭据 / 注册信息不再适用，避免带着旧 token 去连新地址
      if ((auth !== 'oauth' || (prev && prev.url !== url)) && d.mcpOAuth) {
        delete d.mcpOAuth[id]
      }
    })
    return server
  }

  deleteMcpServer(id: string): McpServerView[] {
    this.store.mutate((d) => {
      d.mcpServers = d.mcpServers.filter((s) => s.id !== id)
      if (d.mcpOAuth) delete d.mcpOAuth[id]
    })
    return this.listMcpServers()
  }

  // ---------- MCP OAuth（凭据加密落盘；服务端授权流程与连接只经这里读写） ----------

  /** 某个 server 的 OAuth 状态（不含任何凭据） */
  getMcpOAuthStatus(serverId: string): McpOAuthStatus {
    return this.mcpOAuthStatusOf(this.store.snapshot().mcpOAuth?.[serverId])
  }

  private encryptOAuthJson(value: unknown): string | undefined {
    return this.store.encryptSecret(JSON.stringify(value))
  }

  private decryptOAuthJson<T>(value: string | undefined): T | undefined {
    if (!value) return undefined
    try {
      const plain = this.store.decryptSecret(value)
      if (!plain) return undefined
      return JSON.parse(plain) as T
    } catch {
      return undefined
    }
  }

  private decryptOAuthString(value: string | undefined): string | undefined {
    if (!value) return undefined
    try {
      return this.store.decryptSecret(value)
    } catch {
      return undefined
    }
  }

  /** 更新 OAuth 记录：`undefined` 表示删除该字段；记录空了就整条删掉 */
  private updateMcpOAuth(serverId: string, patch: Partial<StoredMcpOAuth>): void {
    this.store.mutate((d) => {
      d.mcpOAuth ??= {}
      const next: StoredMcpOAuth = { ...(d.mcpOAuth[serverId] ?? {}), ...patch }
      for (const key of Object.keys(patch) as (keyof StoredMcpOAuth)[]) {
        if (next[key] === undefined) delete next[key]
      }
      if (Object.keys(next).length) d.mcpOAuth[serverId] = next
      else delete d.mcpOAuth[serverId]
    })
  }

  /** OAuth provider 的持久化口子：token / client / verifier / discovery 全部经 SecretBox 加密 */
  mcpOAuthStorage(serverId: string): McpOAuthStorage {
    const read = (): StoredMcpOAuth | undefined => this.store.snapshot().mcpOAuth?.[serverId]
    const update = (patch: Partial<StoredMcpOAuth>): void => this.updateMcpOAuth(serverId, patch)
    return {
      clientInformation: () => this.decryptOAuthJson(read()?.clientInformation),
      saveClientInformation: (info) => {
        update({ clientInformation: this.encryptOAuthJson(info) })
      },
      tokens: () => this.decryptOAuthJson(read()?.tokens),
      saveTokens: (tokens) => {
        update({ tokens: this.encryptOAuthJson(tokens), needsReauth: undefined, pending: undefined })
      },
      codeVerifier: () => this.decryptOAuthString(read()?.codeVerifier),
      saveCodeVerifier: (verifier) => {
        update({ codeVerifier: this.store.encryptSecret(verifier) })
      },
      discoveryState: () => this.decryptOAuthJson(read()?.discoveryState),
      saveDiscoveryState: (state) => {
        update({ discoveryState: this.encryptOAuthJson(state) })
      },
      invalidateCredentials: (scope) => {
        if (scope === 'all') {
          this.store.mutate((d) => {
            if (d.mcpOAuth) delete d.mcpOAuth[serverId]
          })
          return
        }
        this.store.mutate((d) => {
          const rec = d.mcpOAuth?.[serverId]
          if (!rec) return
          if (scope === 'client') delete rec.clientInformation
          else if (scope === 'tokens') {
            delete rec.tokens
            delete rec.needsReauth
          } else if (scope === 'verifier') delete rec.codeVerifier
          else if (scope === 'discovery') delete rec.discoveryState
          if (!Object.keys(rec).length) delete d.mcpOAuth![serverId]
        })
      }
    }
  }

  saveMcpOAuthPending(serverId: string, pending: McpOAuthPending): void {
    this.updateMcpOAuth(serverId, { pending })
  }

  clearMcpOAuthPending(serverId: string): void {
    if (!this.store.snapshot().mcpOAuth?.[serverId]?.pending) return
    this.updateMcpOAuth(serverId, { pending: undefined })
  }

  getMcpOAuthPending(serverId: string): McpOAuthPending | undefined {
    const pending = this.store.snapshot().mcpOAuth?.[serverId]?.pending
    return pending ? { ...pending } : undefined
  }

  /** 回调按 state 找回发起授权的 server 与当时的 redirect_uri */
  findMcpOAuthPendingByState(
    state: string
  ): { serverId: string; pending: McpOAuthPending } | undefined {
    for (const [serverId, rec] of Object.entries(this.store.snapshot().mcpOAuth ?? {})) {
      if (rec.pending?.state === state) {
        return { serverId, pending: { ...rec.pending } }
      }
    }
    return undefined
  }

  /**
   * 记下本次使用的 redirect_uri；和上次不同就清掉旧的动态注册信息
   * （回调地址变了，注册时登记的 redirect_uris 对不上，必须重新注册客户端）。
   */
  ensureMcpOAuthRedirect(serverId: string, redirectUrl: string): void {
    this.store.mutate((d) => {
      d.mcpOAuth ??= {}
      const prev = d.mcpOAuth[serverId] ?? {}
      if (prev.redirectUri === redirectUrl) return
      const next: StoredMcpOAuth = { ...prev, redirectUri: redirectUrl }
      if (prev.redirectUri) delete next.clientInformation
      d.mcpOAuth[serverId] = next
    })
  }

  /** 运行中连接遇到授权失败：只有曾经拿到过 token 才标「需重新授权」 */
  markMcpOAuthNeedsReauth(serverId: string): void {
    const rec = this.store.snapshot().mcpOAuth?.[serverId]
    if (!rec?.tokens || rec.needsReauth === true) return
    this.updateMcpOAuth(serverId, { needsReauth: true })
  }

  /**
   * 发起新授权前清掉缓存的 discovery 元数据：SDK 只要读到缓存里的
   * `authorizationServerUrl` 就会跳过发现、直接复用旧的 `authorizationServerMetadata`
   * （上一次失败时可能已经存下没有 `registration_endpoint` 的旧元数据）。服务端修好
   * OAuth 元数据后再点「重新授权」会一直卡在旧错误上，只有删掉重建（换 id）才重新发现。
   */
  clearMcpOAuthDiscovery(serverId: string): void {
    if (!this.store.snapshot().mcpOAuth?.[serverId]?.discoveryState) return
    this.updateMcpOAuth(serverId, { discoveryState: undefined })
  }

  /** 强制重新授权前清掉旧 token（保留客户端注册信息与 discovery 状态） */
  clearMcpOAuthTokens(serverId: string): void {
    if (!this.store.snapshot().mcpOAuth?.[serverId]) return
    this.updateMcpOAuth(serverId, {
      tokens: undefined,
      codeVerifier: undefined,
      pending: undefined,
      needsReauth: undefined
    })
  }

  /** 注销：清掉该 server 的全部 OAuth 记录（token / 注册 / discovery / 待办） */
  revokeMcpOAuth(serverId: string): McpServerView[] {
    this.store.mutate((d) => {
      if (d.mcpOAuth) delete d.mcpOAuth[serverId]
    })
    return this.listMcpServers()
  }

  // ---------- 主机清单（SSH 主机 + 本机终端） ----------

  /** 列出全部主机条目（SSH 脱敏：只有 `has*` 标记，不含明文 / 密文凭据；本机终端无凭据） */
  listSshHosts(): HostConfig[] {
    return this.store.snapshot().sshHosts.map((h) => toHostView(h))
  }

  // ---------- 已信任的 SSH 主机密钥（TOFU） ----------
  //
  // 按 `host:port`（默认端口归一到 22）存，不按主机配置 id —— 指纹归属网络身份，
  // 多个主机配置 / 跳板各跳共用同一份信任。指纹是公钥派生数据，明文落盘。

  /** 列出已信任主机密钥（管理界面用；指纹是公开数据，原样回传） */
  listTrustedHostKeys(): TrustedHostKeyView[] {
    return this.store.snapshot().trustedHostKeys.map((k) => ({ ...k }))
  }

  /** 按 host:port 查已信任密钥（连接层建连 / 验证时用；同步，不解密） */
  findTrustedHostKey(host: string, port: number | undefined): TrustedHostKey | undefined {
    // hostname 大小写不敏感，与 ssh/host-key.ts 的 hostIdentity 同口径
    const h = host.trim().toLowerCase()
    const p = normalizeSshPort(port)
    return this.store.snapshot().trustedHostKeys.find((k) => k.host === h && k.port === p)
  }

  /**
   * 信任一台主机密钥（按 host:port upsert）。
   *
   * 只有显式调用（用户点「永久信任并保存」或管理界面预置）才会写库 —— 连接层绝不自动放行。
   * 已存在时保留 `createdAt`，只更新指纹 / 算法 / `updatedAt`（换密钥属于重新信任）。
   */
  trustHostKey(input: TrustedHostKeyInput): TrustedHostKeyView {
    const host = input.host?.trim().toLowerCase()
    if (!host) throw new Error('缺少主机地址')
    if (!input.fingerprint?.trim()) throw new Error('缺少主机密钥指纹')
    if (!input.algorithm?.trim()) throw new Error('缺少主机密钥算法')
    const port = normalizeSshPort(input.port)
    const now = Date.now()
    let result: TrustedHostKey = {
      host,
      port,
      fingerprint: input.fingerprint.trim(),
      algorithm: input.algorithm.trim(),
      createdAt: now,
      updatedAt: now
    }
    this.store.mutate((d) => {
      const prev = d.trustedHostKeys.find((k) => k.host === host && k.port === port)
      const next: TrustedHostKey = { ...result, createdAt: prev?.createdAt ?? now }
      result = next
      d.trustedHostKeys = prev
        ? d.trustedHostKeys.map((k) => (k.host === host && k.port === port ? next : k))
        : [...d.trustedHostKeys, next]
    })
    return { ...result }
  }

  /** 撤销对一台主机密钥的信任（host:port 定位），返回剩余列表 */
  removeTrustedHostKey(host: string, port: number | undefined): TrustedHostKeyView[] {
    const h = host.trim().toLowerCase()
    const p = normalizeSshPort(port)
    this.store.mutate((d) => {
      d.trustedHostKeys = d.trustedHostKeys.filter((k) => !(k.host === h && k.port === p))
    })
    return this.listTrustedHostKeys()
  }

  /**
   * 建连用：解出**明文**凭据（只在本进程内用，绝不出网）。
   *
   * 跳板链不在这里递归 —— 调用方（服务端 SSH 连接器）按 `jumpHostId` 自己逐级
   * `resolveSshHost`，这样「哪一级连不上」的错误能带上具体是哪一跳。
   *
   * ⚠️ 本机终端条目（`kind: 'local'`）不是 SSH 主机，调用方不该拿它来建连 —— 直接报错。
   */
  resolveSshHost(id: string): ResolvedSshHost {
    const host = this.store.snapshot().sshHosts.find((h) => h.id === id)
    if (!host) throw new Error('SSH 主机不存在或已被删除')
    if (isStoredLocal(host)) throw new Error('这是一条本机终端配置，不是 SSH 主机')
    return {
      id: host.id,
      name: host.name,
      host: host.host,
      port: host.port,
      username: host.username,
      authType: host.authType ?? 'password',
      password: this.store.decryptSecret(host.password),
      privateKey: this.store.decryptSecret(host.privateKey),
      passphrase: this.store.decryptSecret(host.passphrase),
      jumpHostId: host.jumpHostId,
      charset: host.charset ?? 'utf-8',
      keepaliveInterval: normalizeKeepalive(host.keepaliveInterval)
    }
  }

  /**
   * 新建 / 更新一条主机清单条目（带 `id` 即更新）。返回脱敏视图。
   *
   * 按 `kind` 分派：`local` 走本机终端（无凭据），其余走 SSH 主机（凭据独立保存）。
   */
  saveSshHost(input: HostInput): HostConfig {
    return input.kind === 'local' ? this.saveLocalHost(input) : this.saveSshHostEntry(input)
  }

  /**
   * 新建 / 更新一台 SSH 主机（带 `id` 即更新）。返回脱敏视图。
   *
   * 凭据（password / privateKey / passphrase）三套各自独立保存 —— 切换 authType 时
   * 旧的留着，切回来不用重填；写入语义见 `sealOrKeep`。
   */
  private saveSshHostEntry(input: SshHostInput): SshHostConfig {
    const now = Date.now()
    const data = this.store.snapshot()
    const found = input.id ? data.sshHosts.find((h) => h.id === input.id) : undefined
    if (input.id && !found) throw new Error('SSH 主机不存在或已被删除')
    if (found && isStoredLocal(found)) throw new Error('该 id 指向一条本机终端配置')
    const prev: StoredSshHost | undefined = found as StoredSshHost | undefined

    const host = input.host?.trim()
    const username = input.username?.trim()
    if (!host) throw new Error('缺少主机地址')
    if (!username) throw new Error('缺少登录用户名')

    const id = prev?.id ?? newId()
    const port = normalizeSshPort(input.port ?? prev?.port)
    const authType: SshAuthType = input.authType ?? prev?.authType ?? 'password'
    const charset: SshCharset = input.charset ?? prev?.charset ?? 'utf-8'
    const keepaliveInterval = normalizeKeepalive(input.keepaliveInterval ?? prev?.keepaliveInterval)
    // 归属分组：不传 = 保留原归属（改端口 / 换密码不该把主机从分组里踢出去）
    const groupId = normalizeHostGroupId(input.groupId ?? prev?.groupId, data.hostGroups)

    // 跳板：必须存在（且是 SSH 主机，本机终端不能当跳板）、不能指自己、不能成环
    const jumpHostId = input.jumpHostId?.trim() || undefined
    if (jumpHostId) {
      if (jumpHostId === id) throw new Error('跳板机不能指向自己')
      const jump = data.sshHosts.find((h) => h.id === jumpHostId)
      if (!jump || isStoredLocal(jump)) throw new Error('所选的跳板机不存在')
      assertNoJumpCycle(data.sshHosts, id, jumpHostId)
    }

    // 凭据密文：undefined = 保留原值，'' = 清空，其余 = 加密覆盖（见 sealOrKeep）
    const password = sealOrKeep(this.store, input.password, prev?.password)
    const privateKey = sealOrKeep(this.store, input.privateKey, prev?.privateKey)
    const passphrase = sealOrKeep(this.store, input.passphrase, prev?.passphrase)

    const next: StoredSshHost = {
      id,
      // 名字：用户填的 > 原来的名字 > `user@host:port` 兜底
      name: (input.name ?? '').trim() || prev?.name || `${username}@${host}:${port}`,
      host,
      port,
      username,
      authType,
      ...(password ? { password } : {}),
      ...(privateKey ? { privateKey } : {}),
      ...(passphrase ? { passphrase } : {}),
      ...(jumpHostId ? { jumpHostId } : {}),
      charset,
      keepaliveInterval,
      ...(groupId ? { groupId } : {}),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now
    }
    this.store.mutate((d) => {
      d.sshHosts = prev ? d.sshHosts.map((h) => (h.id === next.id ? next : h)) : [...d.sshHosts, next]
    })
    return toSshView(next)
  }

  /** 新建 / 更新一条本机终端配置（带 `id` 即更新）。返回视图。 */
  private saveLocalHost(input: LocalHostInput): LocalHostConfig {
    const now = Date.now()
    const data = this.store.snapshot()
    const found = input.id ? data.sshHosts.find((h) => h.id === input.id) : undefined
    if (input.id && !found) throw new Error('主机条目不存在或已被删除')
    if (found && !isStoredLocal(found)) throw new Error('该 id 指向一台 SSH 主机')
    const prev: StoredLocalHost | undefined = found as StoredLocalHost | undefined

    const name = (input.name ?? '').trim() || prev?.name
    if (!name) throw new Error('缺少名称')

    const id = prev?.id ?? newId()
    const shellName = (input.shellName ?? '').trim() || undefined
    const args = Array.isArray(input.args)
      ? input.args.map((a) => a).filter((a) => a.length > 0)
      : prev?.args
    /**
     * 打开时的工作目录：**空串 = 清掉（回落主目录）**。
     *
     * 与 `args` 同一条取舍：显式传空串就是「我要清掉原来的值」。不传（undefined）=
     * 保留原值，那是别的调用方（如只改名字）的语义。
     */
    const cwd = input.cwd === undefined ? prev?.cwd : input.cwd.trim() || undefined
    const autoCommand = input.autoCommand?.trim() || undefined
    // 归属分组：语义同 saveSshHostEntry —— 不传 = 保留原归属
    const groupId = normalizeHostGroupId(input.groupId ?? prev?.groupId, data.hostGroups)

    const next: StoredLocalHost = {
      id,
      kind: 'local',
      name,
      ...(input.shellId?.trim() ? { shellId: input.shellId.trim() } : {}),
      ...(shellName ? { shellName } : {}),
      ...(args && args.length ? { args } : {}),
      ...(cwd ? { cwd } : {}),
      ...(autoCommand ? { autoCommand } : {}),
      ...(groupId ? { groupId } : {}),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now
    }
    this.store.mutate((d) => {
      d.sshHosts = prev ? d.sshHosts.map((h) => (h.id === next.id ? next : h)) : [...d.sshHosts, next]
    })
    return { ...next }
  }

  /**
   * 复制一条主机条目（SSH 主机或本机终端）：新增一条同配置的条目，返回最新清单。
   *
   * ⚠️ **克隆必须在领域层做**：客户端拿到的只有 `hasPassword` 这类脱敏标记，让它
   * 「读出来再保存一遍」等于把密码 / 私钥 / passphrase 全部清空。这里直接拷**密文**
   * （不解密、不出网）。跳板 `jumpHostId` 也一起带走 —— 它只是个 id 引用。
   *
   * 名字加「副本」后缀并去重（`X 副本` / `X 副本 2`…）；分组跟着原条目走；
   * 新条目插在原条目**后面**，同一分组里紧挨着，复制完一眼能看到它。
   */
  duplicateSshHost(id: string): HostConfig[] {
    const now = Date.now()
    const data = this.store.snapshot()
    const source = data.sshHosts.find((h) => h.id === id)
    if (!source) throw new Error('主机条目不存在或已被删除')

    const base = `${source.name} 副本`
    const used = new Set(data.sshHosts.map((h) => h.name))
    let name = base
    for (let n = 2; used.has(name); n += 1) name = `${base} ${n}`

    const copy: StoredHost = { ...source, id: newId(), name, createdAt: now, updatedAt: now }
    this.store.mutate((d) => {
      const at = d.sshHosts.findIndex((h) => h.id === id)
      const next = [...d.sshHosts]
      next.splice(at + 1, 0, copy)
      d.sshHosts = next
    })
    return this.listSshHosts()
  }

  /**
   * 删除一条主机条目；SSH 条目被别处指向的跳板引用一并摘掉（不留悬空跳板），
   * 挂在它上面的隧道配置也一并删掉（不留悬空隧道）。
   */
  deleteSshHost(id: string): HostConfig[] {
    this.store.mutate((d) => {
      d.sshHosts = d.sshHosts
        .filter((h) => h.id !== id)
        .map((h) => (isStoredLocal(h) ? h : h.jumpHostId === id ? { ...h, jumpHostId: undefined } : h))
      d.sshTunnels = d.sshTunnels.filter((t) => t.hostId !== id)
    })
    return this.listSshHosts()
  }

  // ---------- 主机分组（主机 / 终端共用的归类树） ----------
  //
  // **多级树**，只承担「归类 + 排序」；
  // 条目靠自己的 `groupId` 指过来，所以「删分组」默认不碰主机（移回未分组）。
  // SSH 主机与本机终端共用同一套 —— 它们同列在侧栏，分两套只会让本机终端进不了分组。

  listHostGroups(): HostGroup[] {
    return this.store.snapshot().hostGroups
  }

  /**
   * 某分组（含子孙分组）下的主机 id。
   *
   * 给「连主机一起删」那条路用：调用方要**在删除之前**拿到这份名单，才能把它们的
   * 采集连接与隧道一起收掉（删完再查已经查不到了）。
   */
  hostIdsInGroupSubtree(groupId: string): string[] {
    const doomed = hostGroupSubtreeIds(this.store.snapshot().hostGroups, groupId)
    if (!doomed.size) return []
    return this.store
      .snapshot()
      .sshHosts.filter((h) => h.groupId && doomed.has(h.groupId))
      .map((h) => h.id)
  }

  /** 保存分组（upsert）：不传 id 视为新增；parentId 缺省 = 顶级分组 */
  saveHostGroup(input: HostGroupInput): HostGroup[] {
    const groups = this.store.snapshot().hostGroups
    const prev = input.id ? groups.find((g) => g.id === input.id) : undefined
    if (input.id && !prev) throw new Error('分组不存在或已被删除')
    const name = input.name.trim()
    if (!name) throw new Error('分组名不能为空')
    // 父分组必须存在，且不能挂到自己 / 自己的子孙下（成环后整棵子树会从界面上消失）
    const parentId = input.id ? input.parentId ?? prev?.parentId : input.parentId
    if (parentId) {
      if (parentId === input.id) throw new Error('分组不能挂到自己下面')
      if (!groups.some((g) => g.id === parentId)) throw new Error('父分组不存在或已被删除')
      if (input.id && hostGroupSubtreeIds(groups, input.id).has(parentId)) {
        throw new Error('分组不能挂到自己的子分组下面')
      }
    }

    const group: HostGroup = {
      id: prev?.id ?? newId(),
      name,
      ...(parentId ? { parentId } : {}),
      createdAt: prev?.createdAt ?? Date.now()
    }
    this.store.mutate((d) => {
      d.hostGroups = prev
        ? d.hostGroups.map((g) => (g.id === group.id ? group : g))
        : [...d.hostGroups, group]
    })
    return this.listHostGroups()
  }

  /**
   * 删除分组（含多级）：删除的是**整棵子树** —— 被删分组的子孙分组整体上移一级，
   * 挂到被删分组的父分组下（顶级被删则升为顶级）；组内主机跟着上移一级。
   * `deleteHosts` 为 true 时连同子树内所有主机一起删除。
   *
   * 两份数据一起返回 —— 渲染端无论如何都要同时更新它们。
   */
  deleteHostGroup(id: string, deleteHosts = false): HostGroupsAndHosts {
    const groups = this.store.snapshot().hostGroups
    const doomed = hostGroupSubtreeIds(groups, id)
    if (!doomed.size) throw new Error('分组不存在或已被删除')
    const promoteTo = groups.find((g) => g.id === id)?.parentId
    const nextGroups = groups
      .filter((g) => !doomed.has(g.id))
      .map((g) => (g.parentId && doomed.has(g.parentId) ? { ...g, parentId: promoteTo } : g))

    const hosts = this.store.snapshot().sshHosts
    const inDoomed = (h: StoredHost): boolean => Boolean(h.groupId && doomed.has(h.groupId))
    const nextHosts = deleteHosts
      ? hosts.filter((h) => !inDoomed(h))
      : hosts.map((h) => (inDoomed(h) ? { ...h, groupId: promoteTo } : h))

    this.store.mutate((d) => {
      d.hostGroups = nextGroups
      d.sshHosts = nextHosts
      // 主机真被删掉时，挂它上面的隧道也得跟着走（与 deleteSshHost 一致，不留悬空隧道）
      if (deleteHosts) {
        const alive = new Set(nextHosts.map((h) => h.id))
        d.sshTunnels = d.sshTunnels.filter((t) => alive.has(t.hostId))
      }
    })
    return { groups: nextGroups, hosts: nextHosts.map((h) => toHostView(h)) }
  }

  /**
   * 拖拽排序 / 换组 / 移动层级后的整体重排：数组顺序即显示顺序（DFS 前序）。
   *
   * 保底规则：`groups` 里没出现的分组按原相对顺序附在其后；
   * `parentId` 会成环时静默丢弃该 parentId（保底不破坏树形）。主机只改 `groupId`
   * 与顺序，不碰内容、不刷新 `updatedAt`（列表显示的是「最近编辑」时间）。
   */
  arrangeHosts(payload: HostArrangeInput): HostGroupsAndHosts {
    const groups = this.store.snapshot().hostGroups
    const groupById = new Map(groups.map((g) => [g.id, g]))
    const parentOf = new Map(payload.groups.map((x) => [x.id, x.parentId || undefined]))
    const wouldCycle = (fromId: string, stopId: string): boolean => {
      let cur: string | undefined = fromId
      const seen = new Set<string>()
      while (cur && cur !== stopId) {
        if (seen.has(cur)) return true
        seen.add(cur)
        cur = parentOf.get(cur)
      }
      return cur === stopId
    }
    const ordered: HostGroup[] = []
    const placed = new Set<string>()
    for (const item of payload.groups) {
      const g = groupById.get(item.id)
      if (!g || placed.has(g.id)) continue
      placed.add(g.id)
      const parentId = item.parentId || undefined
      const safe = parentId && parentId !== g.id && !wouldCycle(parentId, g.id)
      ordered.push(safe ? { ...g, parentId } : g)
    }
    for (const g of groups) {
      if (!placed.has(g.id)) ordered.push(g)
    }

    // 归属只认**这次真的存在**的分组：界面上刚删掉的分组不会把主机吸进悬空 id 里
    const aliveGroups = new Set(ordered.map((g) => g.id))
    const hosts = this.store.snapshot().sshHosts
    const hostById = new Map(hosts.map((h) => [h.id, h]))
    const next: StoredHost[] = []
    for (const item of payload.hosts) {
      const h = hostById.get(item.id)
      if (!h) continue
      const groupId = item.groupId && aliveGroups.has(item.groupId) ? item.groupId : undefined
      next.push(h.groupId === groupId ? h : { ...h, groupId })
    }
    for (const h of hosts) {
      if (!next.some((x) => x.id === h.id)) next.push(h)
    }

    this.store.mutate((d) => {
      d.hostGroups = ordered
      d.sshHosts = next
    })
    return { groups: ordered, hosts: next.map((h) => toHostView(h)) }
  }

  // ---------- SSH 隧道（本地转发 -L / 远程转发 -R / SOCKS5 动态代理 -D） ----------
  //
  // 只存配置；「起没起、连了几条」是内存里的运行态（`apps/server` 的 `ssh/tunnels.ts`），
  // 不落盘 —— 进程重启后隧道不会自己活着，落一份「running」只会是假的。
  // 想开机自动拉起的用 `autoStart`（服务启动时由隧道管理器读它）。

  /** 全部隧道配置（按登记顺序） */
  listSshTunnels(): SshTunnel[] {
    return this.store.snapshot().sshTunnels
  }

  /**
   * 保存一条隧道（upsert）：不传 id 视为新增。
   *
   * 校验都放在这里而不是路由：`type` / 端口范围 / 目标地址是**配置本身的合法性**，
   * 无论从界面还是从别的调用方进来都必须成立。
   *
   * ⚠️ `bindPort` 允许 0 只在 `remote`（-R）下有意义 —— 那是「让远端 sshd 自己挑一个
   * 空闲端口」，返回值在运行态的 `remoteBind` 里（见隧道管理器的 `startRemote`）。
   */
  saveSshTunnel(input: SshTunnelInput): SshTunnel {
    const tunnels = this.store.snapshot().sshTunnels
    const now = Date.now()
    const prev = input.id ? tunnels.find((t) => t.id === input.id) : undefined

    const hostId = input.hostId?.trim() || prev?.hostId
    if (!hostId) throw new Error('缺少主机')
    // 目标主机必须真的存在、且是 SSH 条目（本机终端没有可复用的 SSH 连接）
    const host = this.store.snapshot().sshHosts.find((h) => h.id === hostId)
    if (!host) throw new Error('主机不存在（可能已被删除）')
    if (isStoredLocal(host)) throw new Error('本机终端不能承载隧道，请选择一台 SSH 主机')

    const type = input.type ?? prev?.type
    if (type !== 'local' && type !== 'remote' && type !== 'dynamic') {
      throw new Error('隧道类型不合法')
    }

    const bindHost = (input.bindHost ?? prev?.bindHost ?? '127.0.0.1').trim() || '127.0.0.1'
    const bindPort = input.bindPort ?? prev?.bindPort
    if (!Number.isInteger(bindPort) || bindPort < 0 || bindPort > 65535) {
      throw new Error('监听端口必须在 0 - 65535 之间')
    }
    if (bindPort === 0 && type !== 'remote') {
      throw new Error('只有远程转发（-R）可以让远端自动分配端口')
    }

    const targetHost = input.targetHost?.trim() || undefined
    const targetPort = input.targetPort ?? undefined
    if (type !== 'dynamic') {
      if (!targetHost) {
        throw new Error(type === 'remote' ? '缺少目标地址（服务端可达）' : '缺少目标地址（远端可达）')
      }
      if (!Number.isInteger(targetPort) || (targetPort as number) < 1 || (targetPort as number) > 65535) {
        throw new Error('目标端口必须在 1 - 65535 之间')
      }
    }

    const label = input.label?.trim() || undefined
    const autoStart = input.autoStart ?? prev?.autoStart ?? false

    const next: SshTunnel = {
      id: prev?.id ?? newId(),
      hostId,
      type,
      bindHost,
      bindPort,
      ...(type === 'dynamic' ? {} : { targetHost, targetPort }),
      ...(label ? { label } : {}),
      ...(autoStart ? { autoStart: true } : {}),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now
    }
    this.store.mutate((d) => {
      d.sshTunnels = prev
        ? d.sshTunnels.map((t) => (t.id === next.id ? next : t))
        : [...d.sshTunnels, next]
    })
    return { ...next }
  }

  /** 删除一条隧道配置（运行中的由调用方先停：`tunnelManager.stop(id)`） */
  deleteSshTunnel(id: string): void {
    this.store.mutate((d) => {
      d.sshTunnels = d.sshTunnels.filter((t) => t.id !== id)
    })
  }

  // ---------- 主机脚本（scripts）----------
  //
  // 脚本集合 / 分组**全局一份**（不按项目），无凭据语义故不加密。
  // 分组只有**一层**，未分组脚本由渲染端恒排在最前。

  listScripts(): ScriptEntry[] {
    return this.store.snapshot().scripts
  }

  /**
   * 保存脚本（upsert）：不传 id 视为新增。
   *
   * 旧记录兜底：编辑页保存只带自己关心的字段（name / content / description），
   * `groupId` 等未带字段继承旧记录 —— 否则按 Ctrl/Cmd+S 会把脚本从分组里踢出去。
   */
  saveScript(input: ScriptInput): ScriptEntry[] {
    const scripts = this.store.snapshot().scripts
    const now = Date.now()
    const prev = input.id ? scripts.find((s) => s.id === input.id) : undefined
    const name = (input.name ?? prev?.name ?? '').trim()
    const entry: ScriptEntry = {
      ...prev,
      ...input,
      id: input.id || newId(),
      name: name || prev?.name || '未命名脚本',
      content: input.content ?? prev?.content ?? '',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now
    }
    this.store.mutate((d) => {
      d.scripts = prev
        ? d.scripts.map((s) => (s.id === entry.id ? entry : s))
        : [...d.scripts, entry]
    })
    return this.listScripts()
  }

  deleteScript(id: string): ScriptEntry[] {
    this.store.mutate((d) => {
      d.scripts = d.scripts.filter((s) => s.id !== id)
    })
    return this.listScripts()
  }

  /**
   * 拖拽重排：数组顺序即显示顺序。
   * - `groupIds` 里没出现的分组按原相对顺序附在其后；
   * - `scripts` 只改 `groupId` 与顺序，不碰内容、不刷新 `updatedAt`
   *   （列表显示的是「最近编辑」时间，拖一下顺序就跳成「刚刚」会很误导）；
   * - `groupId` 指向不存在的分组时静默归到未分组（保底不产生悬空归属）。
   */
  arrangeScripts(payload: ScriptArrangeInput): ScriptsAndGroups {
    const groups = this.store.snapshot().scriptGroups
    const groupById = new Map(groups.map((g) => [g.id, g]))
    const validGroupIds = new Set(groupById.keys())
    const ordered: ScriptGroup[] = []
    const placed = new Set<string>()
    for (const gid of payload.groupIds) {
      const g = groupById.get(gid)
      if (!g || placed.has(gid)) continue
      placed.add(gid)
      ordered.push(g)
    }
    for (const g of groups) {
      if (!placed.has(g.id)) ordered.push(g)
    }

    const scripts = this.store.snapshot().scripts
    const scriptById = new Map(scripts.map((s) => [s.id, s]))
    const next: ScriptEntry[] = []
    for (const item of payload.scripts) {
      const s = scriptById.get(item.id)
      if (!s) continue
      const groupId = item.groupId && validGroupIds.has(item.groupId) ? item.groupId : undefined
      next.push(s.groupId === groupId ? s : { ...s, groupId })
    }
    for (const s of scripts) {
      if (!next.some((x) => x.id === s.id)) next.push(s)
    }

    this.store.mutate((d) => {
      d.scriptGroups = ordered
      d.scripts = next
    })
    return { groups: ordered, scripts: next }
  }

  listScriptGroups(): ScriptGroup[] {
    return this.store.snapshot().scriptGroups
  }

  /** 保存脚本分组（upsert）：不传 id 视为新增 */
  saveScriptGroup(input: ScriptGroupInput): ScriptGroup[] {
    const groups = this.store.snapshot().scriptGroups
    const prev = input.id ? groups.find((g) => g.id === input.id) : undefined
    const group: ScriptGroup = {
      id: input.id || newId(),
      name: input.name.trim(),
      createdAt: prev?.createdAt ?? Date.now()
    }
    this.store.mutate((d) => {
      d.scriptGroups = prev
        ? d.scriptGroups.map((g) => (g.id === group.id ? group : g))
        : [...d.scriptGroups, group]
    })
    return this.listScriptGroups()
  }

  /**
   * 删除脚本分组：`deleteScripts` 为 true 时连同组内脚本一起删除，
   * 否则组内脚本归到「未分组」。两份数据一起返回 —— 渲染端无论如何都要同时更新它们。
   */
  deleteScriptGroup(id: string, deleteScripts = false): ScriptsAndGroups {
    const scripts = this.store.snapshot().scripts
    const nextGroups = this.store.snapshot().scriptGroups.filter((g) => g.id !== id)
    const nextScripts = deleteScripts
      ? scripts.filter((s) => s.groupId !== id)
      : scripts.map((s) => (s.groupId === id ? { ...s, groupId: undefined } : s))
    this.store.mutate((d) => {
      d.scriptGroups = nextGroups
      d.scripts = nextScripts
    })
    return { groups: nextGroups, scripts: nextScripts }
  }

  // ---------- 数据导入 / 导出（左下角菜单）----------
  //
  // 两类数据（主机 / 脚本）打包带走或导回。真正的规则在 `transfer.ts`
  // （纯函数，能脱开 Electron / 文件系统单验），这里只负责**取快照**与**一次落盘**。

  /**
   * 导出：按类型组装可移植的 payload。
   *
   * 快照走本类已有的 `list*` 方法 —— 主机那两条顺手做了脱敏，所以导出天然不带凭据
   * （理由见 `transfer.ts` 顶部注释），不用在这里再列一遍「哪些字段不能出去」。
   */
  exportTransfer(kinds: TransferKind[]): {
    payloads: TransferPayload[]
    counts: Partial<Record<TransferKind, number>>
  } {
    const snap: TransferSnapshot = {
      hosts: this.listSshHosts(),
      hostGroups: this.listHostGroups(),
      scripts: this.listScripts(),
      scriptGroups: this.listScriptGroups(),
      // 插件注册的模型不落盘、由插件提供，不随包导出
      models: this.listModels().filter((model) => !model.readOnly)
    }
    const payloads: TransferPayload[] = []
    const counts: Partial<Record<TransferKind, number>> = {}
    for (const kind of kinds) {
      const { payload, itemCount } = buildTransferPayload(kind, snap)
      payloads.push(payload)
      counts[kind] = itemCount
    }
    return { payloads, counts }
  }

  /**
   * 导入：按 id upsert（**先分组后条目**，条目里的 `groupId` 才指得到东西）。
   *
   * 两类数据的补丁**合并成一次 `mutate`**：一次导入常常同时动了分组与条目两张表，
   * 分开落盘既多写几遍盘，也让「导入到一半失败」留下半截状态。
   * 不认识的 kind / 不在 `kinds` 里的 payload 直接跳过（界面勾掉了就不动它）。
   */
  importTransfer(payloads: TransferPayload[], kinds: TransferKind[]): TransferImportResult {
    const wanted = new Set(kinds)
    const data = this.store.snapshot()
    const patch: Partial<typeof data> = {}
    const result: TransferImportResult = { added: {}, updated: {}, skipped: {} }

    for (const payload of payloads) {
      const kind = payload?.kind as TransferKind | undefined
      if (!kind || !wanted.has(kind)) continue
      /*
       * 逐份**接着上一份的结果**算（`working` 叠了已算出的补丁）：同一个 kind 出现两次时，
       * 后一份才看得见前一份导进来的分组 —— 否则第二份里的 `groupId` 会被当成悬挂引用摘掉。
       */
      const working = { ...data, ...patch } as typeof data
      const applied = applyTransferPayload(kind, payload, working)
      Object.assign(patch, applied.patch)
      result.added[kind] = (result.added[kind] ?? 0) + applied.added
      result.updated[kind] = (result.updated[kind] ?? 0) + applied.updated
      result.skipped[kind] = (result.skipped[kind] ?? 0) + applied.skipped
    }

    if (Object.keys(patch).length > 0) this.store.mutate((d) => Object.assign(d, patch))
    return result
  }

  // ---------- 技能设置 ----------

  getSkillSettings(): SkillSettings {
    return this.store.snapshot().skillSettings
  }

  saveSkillSettings(patch: Partial<SkillSettings>): SkillSettings {
    this.store.mutate((d) => {
      d.skillSettings = {
        disabled: [...new Set(patch.disabled ?? d.skillSettings.disabled)],
        extraDirs: [...new Set(patch.extraDirs ?? d.skillSettings.extraDirs)]
      }
    })
    return this.store.snapshot().skillSettings
  }

  // ---------- 子智能体（subagent）偏好 ----------

  /** 读子智能体偏好；老数据 / 手改坏的都在 store.load 时归一化成「全关」 */
  getSubagentSettings(): SubagentSettings {
    return this.store.snapshot().subagentSettings
  }

  /**
   * 存子智能体偏好。
   *
   * ⚠️ `undefined` = **保留**（与 `saveSkillSettings` 同款）：前端可能只改其中一项，
   * 不能把没传的那项清空。要真的清空 `enabled` 得显式传 `[]`，清空模型要显式传 `null`，
   * 步数要回到默认值得显式传 `{}`。
   */
  saveSubagentSettings(patch: Partial<SubagentSettings>): SubagentSettings {
    this.store.mutate((d) => {
      const prev = d.subagentSettings
      d.subagentSettings = normalizeSubagentSettings({
        enabled: [...new Set(patch.enabled ?? prev.enabled)],
        modelConfigId: patch.modelConfigId !== undefined ? patch.modelConfigId : prev.modelConfigId,
        modelId: patch.modelId !== undefined ? patch.modelId : prev.modelId,
        // 步数整体替换：调用方（设置页）先合并好要留的 id 再传，缺 id = 该子智能体回默认
        maxSteps: patch.maxSteps !== undefined ? patch.maxSteps : prev.maxSteps,
        // 每个子智能体自己的模型也是整体替换：缺 id = 这个子智能体回到兜底模型
        models: patch.models !== undefined ? patch.models : prev.models,
        // 定义也整体替换：新建 / 编辑 / 删除都是前端算好整份再传
        definitions: patch.definitions !== undefined ? patch.definitions : prev.definitions,
        // 内置覆盖同样整体替换：传 `{}` = 全部恢复系统默认
        overrides: patch.overrides !== undefined ? patch.overrides : prev.overrides
      })
    })
    return this.store.snapshot().subagentSettings
  }

  // ---------- 会话标题自动命名模型 ----------

  /** 读会话标题生成模型；`null` = 没选（不自动生成标题） */
  getConversationTitleModel(): ConversationTitleModelSetting | null {
    return this.store.snapshot().conversationTitleModel
  }

  /**
   * 存会话标题生成模型。传 `null` = 清除（关闭标题生成）。
   *
   * 与 `saveSubagentSettings` 同款：`undefined` 不会走到这里 —— 调用方要么给一对
   * id，要么显式给 `null`，避免「只想改一半」把整项悄悄清空。
   */
  saveConversationTitleModel(
    value: ConversationTitleModelSetting | null
  ): ConversationTitleModelSetting | null {
    this.store.mutate((d) => {
      d.conversationTitleModel = normalizeConversationTitleModel(value)
    })
    return this.store.snapshot().conversationTitleModel
  }

  // ---------- 界面语言 ----------

  /** 读界面语言（全局一份；老数据 / 手改坏的都在 store.load 时归一化成中文） */
  getLanguage(): AppLanguage {
    return this.store.snapshot().language
  }

  /** 存界面语言；归一化兜底，非法值一律回中文 */
  saveLanguage(language: AppLanguage): AppLanguage {
    this.store.mutate((d) => {
      d.language = normalizeLanguage(language)
    })
    return this.store.snapshot().language
  }

  // ---------- 客户端偏好（跨端一致的全局一份） ----------

  /** 读客户端偏好：老数据 / 手改坏的都在 store.load 时归一化过 */
  getPrefs(): PrefsSnapshot {
    return this.store.snapshot().prefs
  }

  /**
   * 存客户端偏好：`patch` 里缺的 key = **保留**（前端只提交改过的 key）。
   *
   * 归一化走两遍：`normalizePrefsPatch` 先把「不认识的 key / 非法值」丢掉（不让手滑传的
   * `NaN` 把用户原来的 5 冲成默认 2），再 `normalizePrefs` 补全成完整一份落盘。
   */
  savePrefs(patch: unknown): PrefsSnapshot {
    const clean: PrefsPatch = normalizePrefsPatch(patch)
    this.store.mutate((d) => {
      d.prefs = normalizePrefs({ ...d.prefs, ...clean })
    })
    return this.store.snapshot().prefs
  }

  // ---------- 容器型项目：公网访问域名 ----------

  /**
   * 读公网访问域名配置（设置页填的那份）。
   *
   * ⚠️ 域名**只有这一个出处**（盘上的设置）；`FIZZ_CONTAINER_DOMAIN` 环境变量兜底已移除，
   * 设置页读什么就是什么，不再有「读回来是 env 的、写一次就变成了盘上的」这种自相矛盾。
   */
  getContainerPublicSettings(): ContainerPublicSettings {
    return this.store.snapshot().containerPublicSettings
  }

  /**
   * 存公网访问域名清单。`patch` 里缺的字段 = **保留**；归一化在落盘前再走一遍
   * （逐个去空白 / 去 `*.` / 去协议端口路径 / 转小写 / 去重；不合法项丢弃）。
   */
  saveContainerPublicSettings(patch: Partial<ContainerPublicSettings>): ContainerPublicSettings {
    this.store.mutate((d) => {
      d.containerPublicSettings = normalizeContainerPublicSettings({
        ...d.containerPublicSettings,
        ...patch
      })
    })
    return this.store.snapshot().containerPublicSettings
  }

  /**
   * 读 Docker 连接方式（设置页填的那份）。`DOCKER_HOST` 的优先级不在这里判断 ——
   * 那是 docker 客户端的事（见 apps/server 的 `lib/docker.ts`），这里只负责存什么读什么。
   */
  getDockerConnectionSettings(): DockerConnectionSettings {
    return this.store.snapshot().dockerConnectionSettings
  }

  /**
   * 存 Docker 连接方式。`patch` 里缺的字段 = **保留**；落盘前走一遍归一化
   * （形状不完整时回落自动探测，见 `normalizeDockerConnectionSettings`）。
   */
  saveDockerConnectionSettings(
    patch: Partial<DockerConnectionSettings>
  ): DockerConnectionSettings {
    this.store.mutate((d) => {
      d.dockerConnectionSettings = normalizeDockerConnectionSettings({
        ...d.dockerConnectionSettings,
        ...patch
      })
    })
    return this.store.snapshot().dockerConnectionSettings
  }

  // ---------- 出站网络代理（设置 →「网络代理」） ----------

  /** 设置页可见视图：不含密码明文，只给 `hasPassword` */
  getProxySettings(): ProxySettingsView {
    const stored = this.store.snapshot().proxySettings ?? normalizeProxySettings(undefined)
    const { password, ...settings } = stored
    return { settings, hasPassword: !!password }
  }

  /**
   * 运行时生效配置的输入（设置 + 已解密密码）—— 只给服务端出站代理模块用，绝不回传前端。
   * 自动检测模式不在这里探测，交给 `outbound-proxy` 统一解析。
   */
  getProxyRuntimeConfig(): ProxyRuntimeConfig {
    const stored = this.store.snapshot().proxySettings ?? normalizeProxySettings(undefined)
    const { password, ...settings } = stored
    return { settings, password: this.decryptProxyPassword(stored) }
  }

  /** 用「当前配置 + 补丁」解析出临时生效配置（测试连接用，不落盘） */
  resolveProxyDraftConfig(patch: ProxySettingsPatch): ProxyRuntimeConfig {
    const stored = this.store.snapshot().proxySettings ?? normalizeProxySettings(undefined)
    const merged: StoredProxySettings = {
      ...stored,
      ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
      ...(patch.url !== undefined ? { url: patch.url } : {}),
      ...(patch.username !== undefined ? { username: patch.username } : {}),
      ...(patch.noProxy !== undefined ? { noProxy: patch.noProxy } : {}),
      password:
        patch.password === null
          ? undefined
          : patch.password
            ? this.store.encryptSecret(patch.password)
            : stored.password
    }
    const normalized = normalizeProxySettings(merged)
    const { password, ...settings } = normalized
    return { settings, password: this.decryptProxyPassword(normalized) }
  }

  /**
   * 存出站代理设置（`patch` 缺的字段 = 保留）。
   *
   * 密码语义：`password` 为非空字符串 → 替换并加密落盘；`null` → 清除；缺省 / 空串 → 保持原密码。
   */
  saveProxySettings(patch: ProxySettingsPatch): ProxySettingsView {
    this.store.mutate((d) => {
      const prev = d.proxySettings ?? normalizeProxySettings(undefined)
      const nextPassword =
        patch.password === null
          ? undefined
          : patch.password
            ? this.store.encryptSecret(patch.password)
            : prev.password
      d.proxySettings = normalizeProxySettings({
        ...prev,
        ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
        ...(patch.url !== undefined ? { url: patch.url } : {}),
        ...(patch.username !== undefined ? { username: patch.username } : {}),
        ...(patch.noProxy !== undefined ? { noProxy: patch.noProxy } : {}),
        password: nextPassword
      })
    })
    return this.getProxySettings()
  }

  /** 解密代理密码；解密失败按无密码处理（记一行日志，不拖垮出站请求） */
  private decryptProxyPassword(stored: StoredProxySettings): string {
    if (!stored.password) return ''
    try {
      return this.store.decryptSecret(stored.password) ?? ''
    } catch (err) {
      console.warn(
        '[proxy] 代理密码解密失败（按无密码处理）：',
        err instanceof Error ? err.message : String(err)
      )
      return ''
    }
  }

  // ---------- 插件启停偏好 ----------

  /**
   * 读**全局（用户级）**插件偏好（`~/.fizz/plugins`，与项目无关）。
   *
   * 用户级插件对所有项目生效，所以它**没有**「按项目分开开关」这一说 —— 开关就该是全局的，
   * 在设置 →「插件」页里管（见 `apps/server/src/api/plugins/route.ts`）。
   */
  getGlobalPluginSettings(): PluginSettings {
    return this.store.snapshot().globalPluginSettings ?? { disabled: [], hiddenActivities: [] }
  }

  /** 存全局（用户级）插件偏好；`disabled` / `hiddenActivities` 都是完整清单 */
  saveGlobalPluginSettings(patch: Partial<PluginSettings>): PluginSettings {
    this.store.mutate((d) => {
      const prev = d.globalPluginSettings ?? { disabled: [], hiddenActivities: [] }
      d.globalPluginSettings = {
        disabled: [...new Set(patch.disabled ?? prev.disabled)],
        hiddenActivities: [...new Set(patch.hiddenActivities ?? prev.hiddenActivities ?? [])]
      }
    })
    return this.store.snapshot().globalPluginSettings ?? { disabled: [], hiddenActivities: [] }
  }

  // ---------- 插件设置项的值（插件在 `plugin.json` 的 `settings` 声明、设置页里填） ----------

  /**
   * 插件运行时配置里的设置项取值（**密钥已解密**）—— 只给「挂载插件」用，绝不出网
   * （同 `resolveModelConfig` 的 apiKey）。
   *
   * 没填过的项不在结果里：插件自己回落到 `default` / 环境变量。解密失败的项当没配
   * （主密钥换了 / 数据被改坏）—— 记一行日志即可，不该让整轮对话或整次上传挂掉。
   */
  resolvePluginConfigValues(pluginId: string): Record<string, PluginSettingValue> {
    const data = this.store.snapshot()
    const out: Record<string, PluginSettingValue> = { ...(data.pluginValues?.[pluginId] ?? {}) }
    for (const [key, cipher] of Object.entries(data.pluginSecrets?.[pluginId] ?? {})) {
      try {
        const plain = this.store.decryptSecret(cipher)
        if (plain) out[key] = plain
      } catch (err) {
        console.warn(
          `[plugin] 设置项「${key}」解密失败（按未配置处理，插件会回落到 env / 默认值）：`,
          err instanceof Error ? err.message : err
        )
      }
    }
    return out
  }

  /**
   * 给设置页的**可见视图**：非密钥项原文 + 已填的密钥项 id 清单。
   * 密钥的**值本身不出网**（前端只显示「已设置」，与模型配置的 hasApiKey 同款）。
   */
  pluginSettingStates(pluginId: string): {
    values: Record<string, PluginSettingValue>
    secretIds: string[]
    /** 加密的 keyvalue 设置只暴露键名（值保持隐藏），供设置页展示已有条目 */
    secretKeyNames: Record<string, string[]>
  } {
    const data = this.store.snapshot()
    const secretKeyNames: Record<string, string[]> = {}
    for (const [key, cipher] of Object.entries(data.pluginSecrets?.[pluginId] ?? {})) {
      try {
        const plain = this.store.decryptSecret(cipher)
        if (!plain) continue
        const parsed = JSON.parse(plain) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          secretKeyNames[key] = Object.keys(parsed as Record<string, unknown>)
        }
      } catch {
        // 普通字符串密钥不是 JSON，忽略即可
      }
    }
    return {
      values: { ...(data.pluginValues?.[pluginId] ?? {}) },
      secretIds: Object.keys(data.pluginSecrets?.[pluginId] ?? {}),
      secretKeyNames
    }
  }

  /**
   * 增量保存插件设置项：**只写 `patch` 里出现的项**，`null` / 空串 = 清空该项。
   *
   * `secretIds` 由调用方给（它手里有插件声明的 schema）：这些项加密落盘，并从「非密钥」
   * 那份里移除 —— 一个值只可能住在其中一份里，不会出现「改成密钥项后旧明文还留着」。
   *
   * ⚠️ 密钥项的空串由**调用方**先过滤掉（界面留空 = 保持原值）：明文不在浏览器手里，
   * 没法回传，所以「空」不能当清空用（要清空走 `null`）。
   */
  savePluginValues(
    pluginId: string,
    patch: Record<string, PluginSettingValue | null>,
    secretIds: readonly string[]
  ): void {
    const secretKeys = new Set(secretIds)
    this.store.mutate((d) => {
      const values: Record<string, PluginSettingValue> = { ...(d.pluginValues?.[pluginId] ?? {}) }
      const secrets: Record<string, string> = { ...(d.pluginSecrets?.[pluginId] ?? {}) }
      for (const [key, raw] of Object.entries(patch)) {
        if (raw === null || raw === '') {
          delete values[key]
          delete secrets[key]
          continue
        }
        if (secretKeys.has(key)) {
          let plain: string
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
            // 加密的 keyvalue：整张表按 JSON 加密；值为空串表示保留已有键的原值
            const existing: Record<string, string> = {}
            const prevCipher = secrets[key]
            if (prevCipher) {
              try {
                const prevPlain = this.store.decryptSecret(prevCipher)
                const parsed = prevPlain ? (JSON.parse(prevPlain) as unknown) : null
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
                    if (typeof v === 'string') existing[k] = v
                  }
                }
              } catch {
                // 旧值损坏时按空表处理
              }
            }
            const merged: Record<string, string> = {}
            for (const [k, v] of Object.entries(raw)) {
              const name = k.trim()
              if (!name || typeof v !== 'string') continue
              merged[name] = v === '' && existing[name] !== undefined ? existing[name] : v
            }
            if (Object.keys(merged).length === 0) {
              delete secrets[key]
              delete values[key]
              continue
            }
            plain = JSON.stringify(merged)
          } else {
            plain = String(raw)
          }
          const cipher = this.store.encryptSecret(plain)
          if (cipher) secrets[key] = cipher
          delete values[key]
        } else {
          values[key] = raw
          delete secrets[key]
        }
      }
      if (Object.keys(values).length) d.pluginValues[pluginId] = values
      else delete d.pluginValues[pluginId]
      if (Object.keys(secrets).length) d.pluginSecrets[pluginId] = secrets
      else delete d.pluginSecrets[pluginId]
    })
  }

  /**
   * 本方法默认同时清掉设置值和密钥；详情页清理可分别选择两类，不触碰其他插件数据。
   *
   * 默认卸载**保留**设置值：插件 id 是 manifest.id，重新装回来会挂到同一条记录上，
   * 可以直接接着用上一次的配置。只有明确要彻底删除时才调这里，避免敏感凭据留在 store 里。
   */
  deletePluginValues(pluginId: string, categories: { settings: boolean; secrets: boolean } = { settings: true, secrets: true }): void {
    this.store.mutate((d) => {
      if (categories.settings) delete d.pluginValues[pluginId]
      if (categories.secrets) delete d.pluginSecrets[pluginId]
    })
  }

  /**
   * 插件设置项的**指纹**（含密钥密文、不含明文）—— 给「配置变没变，要不要重建缓存」用：
   * 插件模型缓存按它 + 插件文件 mtime 决定是否重新 mount（否则在设置页填完 token 也得等
   * 重启才生效）。
   */
  pluginValuesFingerprint(pluginId: string): string {
    const data = this.store.snapshot()
    return JSON.stringify([
      data.pluginValues?.[pluginId] ?? {},
      data.pluginSecrets?.[pluginId] ?? {}
    ])
  }
}
