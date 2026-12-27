/**
 * 会话的**目录式**存储：每个会话在项目的 `<项目>/.fizz/conversation/<会话 id>/` 下
 * 落配置、索引与历史三份文件（旧的合并格式仍可读）。
 *
 * - `config.json` —— 这个会话「用哪个模型 / 哪个外部 Agent」的配置
 *   （`backend` / `configId` / `modelId` / `mcpServerIds`）；用某个模型发消息、
 *   或在下拉里改选，都会更新它；
 * - `conversation.json` —— 轻量索引（标题 / 消息数 / 时间 / 用量 / 队列 / 归档时间）。
 * - `messages.json` —— 完整消息，打开会话才装载；只改标题或配置不重写历史。
 *
 * 为什么从 `agent-core.json` 里搬出来：会话是**跟着项目走**的资产，放在项目目录里可以
 * 随项目一起复制 / 备份 / 迁移；`agent-core.json` 只留「这台机器上有哪些工作区、模型、
 * Agent 配置」这类全局设置。项目里的 `.fizz/` 自带 `.gitignore`（内容 `*`），
 * 不会进版本库。
 *
 * **兜底**：工作区没有可用目录（`path` 为空 / 目录已被删）时退到
 * `<数据目录>/conversations/<会话 id>/`。项目目录不存在时**绝不**递归创建它
 * （那会在磁盘上凭空长出一个空项目目录），只写兜底位置。
 */
import { promises as fs, readFileSync } from 'node:fs'
import { normalizeHistoryMessages, PI_TURN_STATE } from '@fizz/contracts/types'
import { join } from 'node:path'
import type {
  AcpConfigOptionsState,
  AcpContextUsage,
  AcpModesState,
  AcpPermissionMode,
  AcpThoughtLevelState,
  AgentBackend,
  AgentChatMessage,
  AgentConversation,
  AgentWorkspace,
  ConversationUsage,
  ConversationAcpBinding,
  QueuedMessage
} from '@fizz/contracts/types'

/** 项目内的隐藏数据目录（与工作区配置 `<项目>/.fizz/workspace.json` 同一处） */
export const FIZZ_DIR = '.fizz'
/** 会话目录（`.fizz/conversation/`），其下按会话 id 建子目录 */
export const CONVERSATION_DIR = 'conversation'
/** 会话的模型配置文件名 */
export const CONVERSATION_CONFIG_FILE = 'config.json'
/** 会话的数据文件名 */
export const CONVERSATION_DATA_FILE = 'conversation.json'
/** 会话文件结构版本（将来结构变更时用于迁移） */
export const CONVERSATION_FILES_VERSION = 2
export const CONVERSATION_MESSAGES_FILE = 'messages.json'

// 完整历史只在打开 / 搜索 / 用量统计时读。索引不持有强引用，最近 8 份保温。
const recentMessages = new Map<string, AgentChatMessage[]>()
const savedMessages = new Map<string, WeakRef<AgentChatMessage[]>>()
const messageCounts = new WeakMap<AgentConversation, number>()
const lazyMessagePaths = new WeakMap<AgentConversation, string>()
const lazySnapshots = new Map<string, Set<WeakRef<AgentConversation>>>()

function parseMessages(raw: string, path: string): AgentChatMessage[] {
  const messages: unknown = JSON.parse(raw)
  if (!Array.isArray(messages)) throw new Error(`会话历史格式错误：${path}`)
  return normalizeHistoryMessages(messages.map(message => {
    if (!message || !Object.hasOwn(message, '_piTurn')) return message
    const { _piTurn, ...rest } = message
    if (rest.role === 'assistant' && typeof _piTurn === 'string') rest[PI_TURN_STATE] = _piTurn
    return rest
  }))
}

function materializeMessages(conversation: AgentConversation, messages: AgentChatMessage[]) {
  Object.defineProperty(conversation, 'messages', { enumerable: true, configurable: true, writable: true, value: messages })
  messageCounts.delete(conversation)
  lazyMessagePaths.delete(conversation)
}

function rememberMessages(path: string, messages: AgentChatMessage[]) {
  recentMessages.delete(path)
  recentMessages.set(path, messages)
  savedMessages.set(path, new WeakRef(messages))
  while (recentMessages.size > 8) recentMessages.delete(recentMessages.keys().next().value!)
}

function deferMessages(conversation: AgentConversation, path: string, count: number) {
  let snapshots = lazySnapshots.get(path)
  if (!snapshots) { snapshots = new Set(); lazySnapshots.set(path, snapshots) }
  for (const ref of snapshots) if (!ref.deref()) snapshots.delete(ref)
  snapshots.add(new WeakRef(conversation))
  lazyMessagePaths.set(conversation, path)
  messageCounts.set(conversation, count)
  Object.defineProperty(conversation, 'messages', { enumerable: true, configurable: true,
    get() {
      const messages = messagesForScan(conversation)
      // 一旦被业务读取就是一份固定快照，绝不能 GC 后又从同一路径读到新版历史。
      materializeMessages(conversation, messages)
      rememberMessages(path, messages)
      return messages
    }
  })
}

/** 搜索 / 聚合只临时读取，不能把扫过的每一份历史都永久挂回会话索引。 */
export function messagesForScan(conversation: AgentConversation): AgentChatMessage[] {
  const path = lazyMessagePaths.get(conversation)
  if (!path) return conversation.messages
  const cached = recentMessages.get(path)
  if (cached) return cached
  const messages = parseMessages(readFileSync(path, 'utf8'), path)
  rememberMessages(path, messages)
  return messages
}

/** 批量检索用异步 I/O；只保留最近少量历史，不触发会话的同步访问器。 */
export async function messagesForScanAsync(conversation: AgentConversation, signal?: AbortSignal): Promise<AgentChatMessage[]> {
  signal?.throwIfAborted()
  const path = lazyMessagePaths.get(conversation)
  if (!path) return conversation.messages
  const cached = recentMessages.get(path)
  if (cached) return cached
  const version = savedMessages.get(path)
  const raw = await fs.readFile(path, { encoding: 'utf8', signal })
  signal?.throwIfAborted()
  const messages = parseMessages(raw, path)
  if (lazyMessagePaths.get(conversation) !== path) return conversation.messages
  // 读盘期间可能有新一轮落盘，不能把旧读结果盖回最新缓存。
  if (savedMessages.get(path) === version) rememberMessages(path, messages)
  return messages
}

/** 会话历史文件读不到时的「文件不存在」判定（工作区目录被删是典型场景） */
export function isMissingConversationFileError(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null | undefined)?.code === 'ENOENT'
}

/**
 * 这个会话的历史文件是否已经不在磁盘上。
 *
 * 只对「懒加载、且热缓存里没有」的会话判缺失：历史已装载的会话还能继续读内存里的快照，
 * 不在这里判死；权限等其它读取错误也不算缺失（只有 ENOENT 才是真的没了）。
 */
export async function isConversationHistoryMissing(conversation: AgentConversation): Promise<boolean> {
  const path = lazyMessagePaths.get(conversation)
  if (!path || recentMessages.has(path)) return false
  try {
    await fs.access(path)
    return false
  } catch (error) {
    return isMissingConversationFileError(error)
  }
}

export function conversationSummary(conversation: AgentConversation) {
  const summary: Record<string, unknown> = {}
  for (const key of Object.keys(conversation)) {
    if (key !== 'messages') summary[key] = conversation[key as keyof AgentConversation]
  }
  return { ...summary, messageCount: messageCounts.get(conversation) ?? conversation.messages.length } as
    Omit<AgentConversation, 'messages'> & { messageCount: number }
}

/** 隐藏目录自带一份 .gitignore：会话属于本地数据，不该被提交 */
const GITIGNORE_CONTENT = '# Fizz 本地数据（工作区配置 / 会话记录，不入版本库）\n*\n'

/** `config.json` 的形状：模型 / Agent 目标 + 会话可用的 MCP + ACP 运行态 */
interface ConversationConfigFile {
  version: number
  builtinEngine?: AgentConversation['builtinEngine']
  backend?: AgentBackend
  configId?: string
  modelId?: string
  /** 内置会话单独设置的上下文窗口；缺省 = 跟随模型上限 */
  contextWindow?: number
  mcpServerIds?: string[]
  /** 会话协作开关（内置 Agent 的 worker_* / ACP 的 fizz-workers MCP） */
  collaborationEnabled?: boolean
  /** ACP configOptions 的模式快照（见 AgentConversation.acpModes） */
  acpModes?: AcpModesState
  /** ACP 会话的思考档快照（见 AgentConversation.acpThoughtLevel） */
  acpThoughtLevel?: AcpThoughtLevelState
  /** ACP 会话的其它配置项（见 AgentConversation.acpOptions） */
  acpOptions?: AcpConfigOptionsState
  /** ACP 会话的权限答复策略（见 AgentConversation.acpPermissionMode） */
  acpPermissionMode?: AcpPermissionMode
  /** ACP agent 上报的上下文占用（见 AgentConversation.acpContextUsage） */
  acpContextUsage?: AcpContextUsage
}

/** `conversation.json` 的形状：除模型配置以外的会话数据 */
interface ConversationDataFile {
  version: number
  id: string
  workspaceId: string
  title: string
  messages: AgentChatMessage[]
  createdAt: number
  updatedAt: number
  acpSessionId?: string
  unifiedTimeline?: true
  acpBindings?: ConversationAcpBinding[]
  /** 用过的外部 ACP agent（白名单字段：漏了会把记录洗掉，见 `AgentConversation.acpAgentsUsed`） */
  acpAgentsUsed?: string[]
  queuedMessages?: QueuedMessage[]
  queuePaused?: boolean
  queuePausedReason?: 'failed'
  queueDispatchedIds?: string[]
  archivedAt?: number
  /** 置顶时间（见 `AgentConversation.pinnedAt`）；与 `archivedAt` 一样是**白名单**，漏了会重启丢 */
  pinnedAt?: number
  /**
   * 「有尚未查看的内容」（定时任务新建 / 任意一轮结束，见 `AgentConversation.unseen`）。
   *
   * ⚠️ 这一份是**白名单**：`splitConversation` / `mergeConversation` 都得认它，
   * 漏一处就会「重启后红点全没了」（写盘丢 / 读盘丢各是一种）。
   */
  unseen?: boolean
  unseenRunId?: string
  totalUsage?: ConversationUsage
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await fs.stat(path)).isDirectory()
  } catch {
    return false
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await fs.access(path)
    return true
  } catch {
    return false
  }
}

/** 兜底会话根目录（工作区不可用时用它，保证数据不丢） */
export function fallbackConversationRoot(dataDir: string): string {
  return join(dataDir, 'conversations')
}

/** 远端工作区的会话根放在数据目录下（`conversations/remote/<工作区 id>`） */
export const REMOTE_CONVERSATION_DIR = 'remote'

/**
 * 远端工作区的会话根：**固定在本机数据目录**，不写远端 `.fizz/conversation`。
 *
 * 理由：每条消息都要经 SFTP 落盘会把一次聊天变成几十次网络往返；主机断线后历史
 * 也还得看得见。历史是这台服务端的资产，跟着数据目录一起备份 / 迁移。
 */
export function remoteConversationRoot(dataDir: string, workspaceId: string): string {
  return join(fallbackConversationRoot(dataDir), REMOTE_CONVERSATION_DIR, workspaceId)
}

/**
 * 按工作区记录解析会话根（本地 / 远端两条分支的唯一入口）。
 *
 * 远端恒返回 `fallback: true`：目录不在工作区里，调用方据此跳过「扫项目目录」那类
 * 逻辑；`remote` 标记供需要区分的调用方使用。
 */
export async function conversationRootFor(
  workspace: Pick<AgentWorkspace, 'id' | 'path' | 'remote'> | null | undefined,
  dataDir: string,
  opts?: { create?: boolean }
): Promise<{ root: string; fallback: boolean; remote: boolean }> {
  if (workspace?.remote?.hostId) {
    const root = remoteConversationRoot(dataDir, workspace.id)
    if (opts?.create) await fs.mkdir(root, { recursive: true })
    return { root, fallback: true, remote: true }
  }
  const resolved = await resolveConversationRoot(workspace?.path, dataDir, opts)
  return { ...resolved, remote: false }
}

/** 扫描 `conversations/remote/*` 下的全部会话（启动装配用；不需要连远端） */
export async function listRemoteConversations(dataDir: string): Promise<AgentConversation[]> {
  const base = join(fallbackConversationRoot(dataDir), REMOTE_CONVERSATION_DIR)
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(base, { withFileTypes: true })
  } catch {
    return []
  }
  const out: AgentConversation[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    out.push(...(await listConversationsIn(join(base, entry.name))))
  }
  return out
}

/**
 * 解析一个工作区的会话根目录。
 *
 * - 工作区目录真实存在 → `<工作区>/.fizz/conversation`；
 * - 否则 → `<数据目录>/conversations`（兜底）。
 *
 * `create` 为 true 时顺带补齐目录（含 `.fizz/.gitignore`）；为 false 时
 * **只解析、不创建任何东西**（读盘 / 扫描用）。
 */
export async function resolveConversationRoot(
  workspacePath: string | null | undefined,
  dataDir: string,
  opts?: { create?: boolean }
): Promise<{ root: string; fallback: boolean }> {
  const wsPath = workspacePath?.trim()
  if (wsPath && (await isDirectory(wsPath))) {
    const fizzDir = join(wsPath, FIZZ_DIR)
    const root = join(fizzDir, CONVERSATION_DIR)
    if (opts?.create) {
      await fs.mkdir(root, { recursive: true })
      const gitignore = join(fizzDir, '.gitignore')
      if (!(await fileExists(gitignore))) {
        await fs.writeFile(gitignore, GITIGNORE_CONTENT, 'utf8')
      }
    }
    return { root, fallback: false }
  }
  const root = fallbackConversationRoot(dataDir)
  if (opts?.create) await fs.mkdir(root, { recursive: true })
  return { root, fallback: true }
}

/** 一个会话目录下的两条路径 */
function conversationPaths(root: string, id: string): {
  dir: string
  configPath: string
  dataPath: string
} {
  const dir = join(root, id)
  return {
    dir,
    configPath: join(dir, CONVERSATION_CONFIG_FILE),
    dataPath: join(dir, CONVERSATION_DATA_FILE),
  }
}

/** 拆成两份文件的内容：模型配置单独一份（`config.json`），其余进 `conversation.json` */
function splitConversation(conversation: AgentConversation): {
  config: ConversationConfigFile
  data: ConversationDataFile
} {
  const config: ConversationConfigFile = {
    version: CONVERSATION_FILES_VERSION,
    ...(conversation.builtinEngine === 'pi' ? { builtinEngine: 'pi' as const } : {}),
    ...(conversation.backend ? { backend: conversation.backend } : {}),
    ...(conversation.configId ? { configId: conversation.configId } : {}),
    ...(conversation.modelId ? { modelId: conversation.modelId } : {}),
    ...(typeof conversation.contextWindow === 'number' && Number.isFinite(conversation.contextWindow) && conversation.contextWindow > 0
      ? { contextWindow: Math.floor(conversation.contextWindow) }
      : {}),
    // 空数组与「没选」语义一致（都不接任何 MCP），不写空数组
    ...(conversation.mcpServerIds?.length ? { mcpServerIds: conversation.mcpServerIds } : {}),
    ...(conversation.collaborationEnabled === true ? { collaborationEnabled: true } : {}),
    // ACP 运行态快照：缺省不写（存量会话 / 非 acp 会话天然没有）
    ...(conversation.acpModes ? { acpModes: conversation.acpModes } : {}),
    ...(conversation.acpThoughtLevel ? { acpThoughtLevel: conversation.acpThoughtLevel } : {}),
    ...(conversation.acpOptions ? { acpOptions: conversation.acpOptions } : {}),
    ...(conversation.acpPermissionMode ? { acpPermissionMode: conversation.acpPermissionMode } : {}),
    ...(conversation.acpContextUsage ? { acpContextUsage: conversation.acpContextUsage } : {})
  }
  const data: ConversationDataFile = {
    version: CONVERSATION_FILES_VERSION,
    id: conversation.id,
    workspaceId: conversation.workspaceId,
    title: conversation.title,
    messages: Array.isArray(conversation.messages) ? conversation.messages : [],
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    ...(conversation.acpSessionId ? { acpSessionId: conversation.acpSessionId } : {}),
    ...(conversation.unifiedTimeline ? { unifiedTimeline: true } : {}),
    ...(conversation.acpBindings?.length ? { acpBindings: conversation.acpBindings } : {}),
    ...(conversation.acpAgentsUsed?.length ? { acpAgentsUsed: conversation.acpAgentsUsed } : {}),
    ...(conversation.queuedMessages?.length ? { queuedMessages: conversation.queuedMessages } : {}),
    ...(conversation.queuePaused ? { queuePaused: true } : {}),
    ...(conversation.queuePausedReason ? { queuePausedReason: conversation.queuePausedReason } : {}),
    ...(conversation.queueDispatchedIds?.length ? { queueDispatchedIds: conversation.queueDispatchedIds } : {}),
    ...(conversation.archivedAt ? { archivedAt: conversation.archivedAt } : {}),
    ...(conversation.pinnedAt ? { pinnedAt: conversation.pinnedAt } : {}),
    // 「还没被点开」的红点标记：false / 缺省都不写（见 ConversationDataFile.unseen）
    ...(conversation.unseen ? { unseen: true } : {}),
    ...(conversation.unseen && conversation.unseenRunId ? { unseenRunId: conversation.unseenRunId } : {}),
    ...(conversation.totalUsage ? { totalUsage: conversation.totalUsage } : {})
  }
  return { config, data }
}

/**
 * 把两份文件合成一个会话。任一文件缺字段都当「不可信输入」兜底：
 * 读盘坏掉不该让整个会话列表起不来。
 */
function mergeConversation(configRaw: unknown, dataRaw: unknown): AgentConversation | null {
  if (!dataRaw || typeof dataRaw !== 'object') return null
  const data = dataRaw as Partial<ConversationDataFile>
  if (typeof data.id !== 'string' || !data.id) return null
  const config = (configRaw && typeof configRaw === 'object' ? configRaw : {}) as Partial<ConversationConfigFile>
  /**
   * 后端：只认 `'acp'`，其余非空取值一律按内置后端读。
   * 这样老会话文件里存着的历史字符串也能正常打开（不会被读成「未指定」）。
   */
  const backend: AgentBackend | undefined =
    config.backend === 'acp' || config.backend === 'builtin' ? config.backend : undefined
  const acpBindings = Array.isArray(data.acpBindings)
    ? data.acpBindings.filter((b) =>
        b && typeof b.agentId === 'string' && (!b.sessionId || typeof b.sessionId === 'string') &&
        (!b.coveredThrough || typeof b.coveredThrough === 'string'))
    : undefined
  const acpAgentsUsed = (() => {
    const stored = Array.isArray(data.acpAgentsUsed)
      ? data.acpAgentsUsed.filter((id): id is string => typeof id === 'string' && !!id)
      : []
    const unique = [...new Set(stored)]
    return unique.length ? unique : undefined
  })()
  return {
    id: data.id,
    workspaceId: typeof data.workspaceId === 'string' ? data.workspaceId : '',
    title: typeof data.title === 'string' && data.title ? data.title : '新会话',
    messages: Array.isArray(data.messages) ? normalizeHistoryMessages(data.messages) : [],
    ...(data.unifiedTimeline === true ? { unifiedTimeline: true as const } : {}),
    ...(acpBindings ? { acpBindings } : {}),
    ...(acpAgentsUsed ? { acpAgentsUsed } : {}),
    ...(config.builtinEngine === 'pi' ? { builtinEngine: 'pi' as const } : {}),
    ...(backend ? { backend } : {}),
    ...(typeof config.configId === 'string' && config.configId ? { configId: config.configId } : {}),
    ...(typeof config.modelId === 'string' && config.modelId ? { modelId: config.modelId } : {}),
    ...(typeof config.contextWindow === 'number' && Number.isFinite(config.contextWindow) && config.contextWindow > 0
      ? { contextWindow: Math.floor(config.contextWindow) }
      : {}),
    createdAt: typeof data.createdAt === 'number' ? data.createdAt : Date.now(),
    updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
    ...(typeof data.acpSessionId === 'string' && data.acpSessionId
      ? { acpSessionId: data.acpSessionId }
      : {}),
    ...(Array.isArray(config.mcpServerIds) && config.mcpServerIds.length
      ? { mcpServerIds: config.mcpServerIds }
      : {}),
    ...(config.collaborationEnabled === true ? { collaborationEnabled: true } : {}),
    // ACP 运行态：读盘是「不可信输入」，只做形状存在性判断（更深校验留给 upsert 侧）
    ...(config.acpModes?.configId ? { acpModes: config.acpModes } : {}),
    ...(config.acpThoughtLevel ? { acpThoughtLevel: config.acpThoughtLevel } : {}),
    ...(config.acpOptions ? { acpOptions: config.acpOptions } : {}),
    ...(config.acpPermissionMode === 'allow' || config.acpPermissionMode === 'confirm'
      ? { acpPermissionMode: config.acpPermissionMode }
      : {}),
    ...(config.acpContextUsage ? { acpContextUsage: config.acpContextUsage } : {}),
    ...(Array.isArray(data.queuedMessages) && data.queuedMessages.length
      ? { queuedMessages: data.queuedMessages }
      : {}),
    ...(data.queuePaused === true ? { queuePaused: true } : {}),
    ...(data.queuePausedReason === 'failed' ? { queuePausedReason: 'failed' as const } : {}),
    ...(Array.isArray(data.queueDispatchedIds) && data.queueDispatchedIds.length
      ? { queueDispatchedIds: data.queueDispatchedIds.filter((id) => typeof id === 'string').slice(-512) }
      : {}),
    ...(typeof data.archivedAt === 'number' ? { archivedAt: data.archivedAt } : {}),
    ...(typeof data.pinnedAt === 'number' ? { pinnedAt: data.pinnedAt } : {}),
    // 只认严格的 `true`：读盘是不可信输入，`"false"` / `1` 之类一律当没这个标记
    ...(data.unseen === true ? { unseen: true } : {}),
    ...(data.unseen === true && typeof data.unseenRunId === 'string' ? { unseenRunId: data.unseenRunId } : {}),
    ...(data.totalUsage ? { totalUsage: data.totalUsage } : {})
  }
}

/** 原子写一个 JSON 文件：先写 `.tmp` 再 rename（同 JsonStore 的手法） */
async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const tmp = `${filePath}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, filePath)
}

/**
 * 只改写 `conversation.json`，**不动** `config.json`。
 *
 * 装载期「认领」用（见 `JsonStore.loadConversationsFromDisk`）：只换 `workspaceId`，
 * 没理由顺手按内存里的合并结果重写一遍模型配置 —— 那份配置可能是缺的 / 手改的，
 * 重写等于替用户改配置。
 */
export async function rewriteConversationData(
  root: string,
  conversation: AgentConversation
): Promise<void> {
  const { dir, dataPath } = conversationPaths(root, conversation.id)
  await fs.mkdir(dir, { recursive: true })
  const raw = JSON.parse(await fs.readFile(dataPath, 'utf8')) as Record<string, unknown>
  await writeJsonAtomic(dataPath, { ...raw, workspaceId: conversation.workspaceId })
}

/** 把一个会话写进它所属根目录下的会话目录（目录会就地补齐） */
export async function writeConversation(root: string, conversation: AgentConversation, dataOnly = false): Promise<void> {
  const { dir, configPath, dataPath } = conversationPaths(root, conversation.id)
  await fs.mkdir(dir, { recursive: true })
  const { config, data } = splitConversation(conversation)
  const messagesPath = join(dir, CONVERSATION_MESSAGES_FILE)
  // 先落历史再落索引，失败时不能把旧消息替换成空历史。
  if (savedMessages.get(messagesPath)?.deref() !== data.messages) {
    // 覆盖磁盘前冻结仍活着的懒快照；否则未读旧快照会读到新版甚至已删除文件。
    const snapshots = lazySnapshots.get(messagesPath)
    const pending = snapshots ? [...snapshots].map(ref => ref.deref()).filter((item): item is AgentConversation =>
      !!item && lazyMessagePaths.get(item) === messagesPath) : []
    if (pending.length) {
      const previous = await messagesForScanAsync(pending[0]!)
      for (const snapshot of pending) materializeMessages(snapshot, previous)
    }
    lazySnapshots.delete(messagesPath)
    // 与消息同一次原子替换；只信任服务端 Symbol，不能从浏览器提交同名 JSON 字段注入。
    await writeJsonAtomic(messagesPath, data.messages.map(message => {
      const state = message[PI_TURN_STATE]
      return state || Object.hasOwn(message, '_piTurn') ? { ...message, _piTurn: state } : message
    }))
    rememberMessages(messagesPath, data.messages)
  }
  if (!dataOnly) await writeJsonAtomic(configPath, config)
  const { messages, ...metadata } = data
  await writeJsonAtomic(dataPath, { ...metadata, messageCount: messages.length })
}

/** 读一个会话目录；目录不存在 / 数据文件不可用时返回 null */
export async function readConversationDir(dir: string): Promise<AgentConversation | null> {
  try {
    const raw = await fs.readFile(join(dir, CONVERSATION_DATA_FILE), 'utf8')
    const data = JSON.parse(raw) as unknown
    let config: unknown = null
    try {
      config = JSON.parse(await fs.readFile(join(dir, CONVERSATION_CONFIG_FILE), 'utf8')) as unknown
    } catch {
      // config.json 缺失 / 损坏：模型目标为空（界面显示「选择模型」），会话数据照常可用
      config = null
    }
    const conversation = mergeConversation(config, data)
    if (!conversation) return null
    const path = join(dir, CONVERSATION_MESSAGES_FILE)
    // 不跨 JsonStore 实例沿用历史缓存：重新打开必须以磁盘为真源。
    recentMessages.delete(path)
    savedMessages.delete(path)
    const messageCount = (data as { messageCount?: unknown }).messageCount
    deferMessages(conversation, path, typeof messageCount === 'number' ? messageCount : 0)
    return conversation
  } catch {
    return null
  }
}

/** 删掉一个会话目录（整个目录，含两份文件）；不存在时静默通过 */
export async function removeConversationDir(dir: string): Promise<void> {
  const path = join(dir, CONVERSATION_MESSAGES_FILE)
  const snapshots = lazySnapshots.get(path)
  for (const ref of snapshots ?? []) {
    const snapshot = ref.deref()
    if (snapshot && lazyMessagePaths.get(snapshot) === path) materializeMessages(snapshot, messagesForScan(snapshot))
  }
  lazySnapshots.delete(path)
  recentMessages.delete(join(dir, CONVERSATION_MESSAGES_FILE))
  savedMessages.delete(join(dir, CONVERSATION_MESSAGES_FILE))
  await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
}

/** 扫描一个会话根目录下的全部会话（目录不存在 = 空） */
export async function listConversationsIn(root: string): Promise<AgentConversation[]> {
  let entries: import('node:fs').Dirent[]
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const out: AgentConversation[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const conversation = await readConversationDir(join(root, entry.name))
    if (conversation) out.push(conversation)
  }
  return out
}

/** 会话目录 / 文件在磁盘上的位置（诊断 / 需要告诉用户「存哪」时用） */
export function conversationFilePaths(
  root: string,
  id: string
): { dir: string; configPath: string; dataPath: string } {
  return conversationPaths(root, id)
}
