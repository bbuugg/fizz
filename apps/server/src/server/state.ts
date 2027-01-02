/**
 * 服务端共享状态：数据存储 / 领域对象 / 进行中对话 / 等待审批 / 等待提问。
 *
 * 各路由模块从此处导入，保证整应用只有一份 store / domain / 时钟类状态，
 * 不散落在单个路由文件里。
 *
 * ⚠️ **跨加载器单例**：`server.mjs` 由 tsx 加载，Next.js Route Handlers 由
 * Turbopack 加载，两者有各自独立的模块缓存。如果直接 `export const store = ...`，
 * 会产生两份互不可见的实例（TOKEN 不一致、triggerDomain 数据不同步 → WS 404）。
 * 所以这里把全部有状态的对象挂到 `globalThis.__FIZZ_STATE__` 上，
 * 第一次加载时初始化，后续加载复用同一份 —— 无论哪个加载器先到。
 */
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { AgentDomain, JsonStore, TriggerDomain, type CoreData } from '@fizz/workspace'
import { setLanguage } from '@fizz/i18n'
import { loadEnvFile, type EnvFileResult } from '@fizz/workspace'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { AskFollowupAnswer } from '@fizz/agent/types'
import type { ServerEvent, SshHostKeyCheckEvent } from '@fizz/agent/event-types'
import type { TerminalAgentStatus } from '@fizz/workspace/terminal-agent'
import { ModelOAuthLoginManager, resolveBuiltinOAuthAuth } from '@fizz/agent/model-oauth'
import type { ChatRun } from './chat-run'
import { recoverInterruptedWorkers } from './orchestration-state'
import { configureAuthSecurity } from '../lib/auth-security'

/**
 * 一次 SSH 主机密钥确认的结果。
 *
 * `reason` 只服务于服务端日志 / 事件广播，客户端答复只带 `approved`（见
 * `HostKeyCheckReplyInput`）。任何非 approve 的分支都必须让连接 fail closed。
 */
export interface HostKeyDecision {
  approved: boolean
  reason?: 'rejected' | 'timeout' | 'mismatch' | 'cancelled'
  /** 仅 `approved: true` 时有意义：`false` = 仅本次运行信任（不落盘）；缺省 = 永久保存 */
  remember?: boolean
}

// ---------------------------------------------------------------------------
// globalThis 单例：第一次加载（无论 tsx 还是 Turbopack）初始化，之后复用
// ---------------------------------------------------------------------------

interface FizzState {
  envFile: EnvFileResult | null
  stateBus: EventEmitter
  eventBus: EventEmitter
  store: JsonStore
  domain: AgentDomain
  /** 模型厂商 OAuth 登录会话（交互式流程，内存态） */
  modelOAuthLogins: ModelOAuthLoginManager
  triggerDomain: TriggerDomain
  /**
   * 对话 run 注册表（见 `chat-run.ts`：那里的 Map 不能是模块级 ——
   * run 由 Route Handler 建、却被 tsx 侧的状态 WS 读，两份缓存互不可见）。
   *
   * 这里用 type-only 的 `ChatRun` 反向引用 `chat-run.ts`，编译期擦除，不构成运行时循环。
   */
  chatRuns: {
    /** requestId → run */
    runs: Map<string, ChatRun>
    /** conversationId → requestId（同一会话同时只跑一轮） */
    activeByConversation: Map<string, string>
    /** startTurn 的异步准备阶段占位，防止并发请求同时通过活跃 run 检查。 */
    startingByConversation: Set<string>
    /** requestId → finishRun 时要 resolve 的那个函数 */
    doneResolves: Map<string, () => void>
  }
  /** 正在由服务端从队列启动的会话；跨 tsx / Turbopack 模块缓存共享，防止重复派发。 */
  conversationQueueDispatching: Set<string>
  /**
   * ACP 会话的**进程内视图快照**：conversationId → 已折叠好的消息。
   *
   * ACP 的历史在 agent 侧、本地不落盘，但「刷新时这一轮还在跑」不能去 `session/load`
   * —— 那个入口会 teardown 掉正在跑的子进程。所以每轮开始 / 收尾时把用户消息与
   * 助手消息同步进这份内存快照，跑动中的刷新只读它 + attach 帧日志，不碰 agent 进程。
   * 空闲时的刷新仍以 `session/load` 为准，并顺手用它重建这份快照。
   *
   * 与 `chatRuns` 一样挂 globalThis：run 由 Route Handler 建、状态 WS 由 tsx 读。
   */
  acpTranscripts: Map<string, AgentChatMessage[]>
  token: string
  pendingConfirms: Map<
    string,
    {
      requestId: string
      resolve: (reply: { approved: boolean; optionId?: string }) => void
      timer?: NodeJS.Timeout
    }
  >
  pendingFollowups: Map<string, { requestId: string; resolve: (answer: AskFollowupAnswer | null) => void }>
  pendingClientTools: Map<
    string,
    {
      requestId: string
      resolve: (payload: { ok: boolean; result?: unknown; error?: string }) => void
    }
  >
  /**
   * 等待用户答复的 SSH 主机密钥确认（TOFU）：id → 解铃回调 + 超时定时器。
   *
   * 与 `pendingConfirms` 同构但**不挂 ChatRun**（SSH 连接不属任何一轮对话），
   * 答复走独立的 `POST /api/ssh/host-key-check`。同样必须挂 globalThis：
   * 待决由 tsx 侧的 connect.ts 注册，答复由 Turbopack 侧的 Route Handler 解铃。
   */
  pendingHostKeyChecks: Map<
    string,
    {
      /** 所有等待这次确认的连接（并发首连同一主机时复用一个对话框，故有多个 waiter） */
      waiters: Array<(decision: HostKeyDecision) => void>
      timer?: NodeJS.Timeout
      host: string
      port: number
      /** 原始确认事件：WS 重连 / 新端接入时按它补发，避免刷新后弹窗丢失只能等超时 */
      event: SshHostKeyCheckEvent
    }
  >
  /** host:port → 在途确认 id：并发首连同一主机时复用同一个待决请求，避免弹窗堆叠 */
  inflightHostKeyChecks: Map<string, string>
  /**
   * 已被拒绝 / 取消 / 超时的主机密钥身份（`host:port`）。
   *
   * 监控轮询、SFTP、工作区巡检等后台调用会反复重连未信任主机；没有这份记录时
   * 每次重连都会重新弹确认框，用户点了「拒绝」也停不下来。记录后同一次运行内
   * 这些自动重试直接 fail closed，不再弹窗；显式打开 SSH 终端或用户信任后清除。
   */
  rejectedHostKeys: Set<string>
  /**
   * 仅本次服务运行期有效的主机密钥信任（`host:port` → 指纹），不落盘。
   *
   * 用户在确认框选「仅本次运行」时写入；连接层比对指纹时与永久信任同等对待，
   * 但重启后即消失。必须放 globalThis：连接层与监控 / 路由分属两个模块缓存。
   */
  sessionTrustedHostKeys: Map<string, { fingerprint: string; algorithm: string }>
  /**
   * 终端内 CLI agent 的托管身份：terminalId → hook token 与终端元信息。
   *
   * PTY 打开时签发 token 并注入环境变量；hook 回调路由拿请求里的 token 与这里比对。
   * 与 SSH 状态一样挂 globalThis：PTY 由 tsx 侧创建，hook 路由由 Turbopack 侧处理。
   */
  terminalHookTokens: Map<string, string>
  terminalHookMeta: Map<
    string,
    {
      terminalId: string
      conversationId?: string
      workspaceId?: string
      agentId?: string
      agentName?: string
      /** 身份证据来源（launch / hook / process / title / osc），用于避免弱证据覆盖强证据 */
      agentSource?: string
      launchId?: string
      completionMode?: import('@fizz/workspace/terminal-agent').CliAgentConfig['completionMode']
      /** 收到过 hook / OSC 7501 的显式状态：输出活跃度兜底不再覆盖状态 */
      statusExplicit?: boolean
      /** 用户 / 编排向终端写过输入：有输入后的输出才算开始干活，启动画面不算 */
      inputPending?: boolean
      cwd?: string
      createdAt: number
    }
  >
  /** 终端内 CLI agent 的实时状态（快照域 terminalAgents 的真源） */
  terminalAgentStatuses: Map<string, TerminalAgentStatus>
  /** 编排层 worker 的运行态句柄（dispatchId → 往终端写 / 关终端）；只在进程内有效 */
  orchestrationWorkers: Map<
    string,
    {
      terminalId: string
      /** 返回 false = 终端已不在（进程退出 / 服务重启后会话丢失） */
      write(text: string): boolean
      kill(): void
      /** adopted = 接管已有终端；worker_stop 只摘除观察关系，不杀用户的终端进程 */
      adopted?: boolean
      /** completed 的 dispatch 再次 worker_send 时调用：重置本轮输出缓冲并把终端状态拨回 working */
      beginRound?(message?: string): void
    }
  >
}

const GLOBAL_KEY = '__FIZZ_STATE__'

async function getState(): Promise<FizzState> {
  // 已初始化：直接复用（tsx / Turbopack 谁后到都走这里）
  const existing = (globalThis as Record<string, unknown>)[GLOBAL_KEY] as FizzState | undefined
  if (existing) return existing

  // ---------- 第一次加载：初始化全部共享状态 ----------

  /**
   * 读 `.env`（Node 不会自动读，见 `@fizz/workspace` 的 env.ts）。
   * 候选顺序：当前工作目录 → 仓库根；**真实环境变量优先于文件**。
   *
   * ⚠️ 不再用 `import.meta.url` 推导 `__dirname`：Turbopack 打包后该值不可靠。
   * Next.js 自定义 server 始终从项目根（= 仓库根）启动，`process.cwd()` 即可。
   */
  const envFile = loadEnvFile([
    process.cwd(),
    join(process.cwd(), '..')
  ])

  /**
   * 状态变更总线：服务端任何「可被前端轮询到」的数据变化都往这里 emit `'dirty'`，
   * 由 `server/state-ws.ts` 收下、去重、批量把新快照推给所有前端（见那里的说明）。
   * 这是「全局一条 WS 推送」的关键：前端不再轮询，服务端改了就推。
   */
  const stateBus = new EventEmitter()

  /**
   * 瞬时事件总线：与上面的 `stateBus` 是**一对互补的通道**。
   *
   * - `stateBus` 的 `'dirty'` = 「某个域的数据变了」，前端去取新快照（状态，幂等，错过没事）；
   * - `eventBus` 的 `'event'` = 「刚刚发生了这件事」，前端立刻反应（通知、角标）。
   *
   * 为什么事件也要挂 globalThis：事件的**产生方**是 Route Handlers（Turbopack），
   * **消费方**是 `server/state-ws.ts`（tsx）。两个加载器模块缓存不通，只有挂上去
   * 才收得到。同理，`eventBus` 只在 state-ws 里挂**一个**监听器。
   */
  const eventBus = new EventEmitter()

  /**
   * 这些快照全部直接读自 `domain` / `triggerDomain`（同一份 JsonStore），所以任意一次
   * `store.mutate` 都会让它们全部失效 —— 一并标脏最省事，推送时再各自重算。
   */
  const STORE_KEYS = [
    'health',
    'models',
    'acpAgents',
    'mcpServers',
    'sshHosts',
    'hostGroups',
    'sshTunnels',
    'scripts',
    'scriptGroups',
    'workspaces',
    'conversations',
    'skills',
    'taskTriggers',
    // 容器型项目的「有哪些项目 / 各自的配置」也在这份 store 里（`AgentWorkspace.container`）：
    // 新建 / 改名 / 换镜像 / 删项目都会动它，所以一并标脏，前端不必等下一次轮询
    'containerProjects',
    // 客户端偏好（`CoreData.prefs`）：`POST /api/prefs` 改一个 key 就要让所有端看到
    'prefs'
  ] as const

  /**
   * 把 `JsonStore` 包一层 Proxy：每次 `mutate` 落地后自动 `markDirty(STORE_KEYS)`。
   * 这样所有经领域对象（`AgentDomain` / `TriggerDomain`）的写入都会触发前端状态推送，
   * 而不用在每个路由里手动标记。读（`snapshot` / `dataDir`）原样转发。
   */
  function makeLiveStore(base: JsonStore, onChange: (conversationOnly: boolean, countChanged: boolean) => void): JsonStore {
    return new Proxy(base, {
      get(target, prop, receiver) {
        if (prop === 'mutate') {
          return (fn: (data: CoreData) => void, options?: { conversationOnly?: boolean }): CoreData => {
            const count = target.snapshot().conversations.length
            const result = target.mutate(fn, options)
            onChange(!!options?.conversationOnly, count !== result.conversations.length)
            return result
          }
        }
        return Reflect.get(target, prop, receiver)
      }
    }) as unknown as JsonStore
  }

  const store = makeLiveStore(await JsonStore.open(), (conversationOnly, countChanged) =>
    stateBus.emit('dirty', conversationOnly ? (countChanged ? ['conversations', 'health'] : ['conversations']) : STORE_KEYS))
  if (store.snapshot().orchestrationDispatches?.some(d =>
    d.status === 'running' || (d.detachedAt === undefined && d.processEndedAt === undefined)
  )) {
    store.mutate(recoverInterruptedWorkers)
    await store.flushCore()
  }
  const domain = new AgentDomain(store)
  const modelOAuthLogins = new ModelOAuthLoginManager({
    resolveOAuth: resolveBuiltinOAuthAuth,
    saveCredential: async (providerId, credential) => {
      domain.saveModelOAuthCredential(providerId, credential)
    }
  })
  // 队列会话数据跨服务进程持久化；重启后旧的运行轮次已不存在，待发送消息保留但暂停，
  // 由用户在会话页显式恢复，避免首次打开时把它们当作自然收尾后的下一条自动发送。
  domain.pausePendingConversationQueues()
  // 登录安全设置（验证码 / 限流 / token 有效期）以 prefs 为真源，底层鉴权模块读这份镜像
  configureAuthSecurity(domain.getPrefs())
  /**
   * 工具描述 / 系统提示词按界面语言生成：进程启动时先把语言同步进 i18n 单例，
   * 之后设置页改动由 `/api/system/language` 的 POST 再同步一次。
   */
  setLanguage(domain.getLanguage())
  /**
   * 定时任务领域（cron / 一次性规则）。
   *
   * 与 `domain` 共用同一个 store，但**刻意分成两个实例**：这一套与「工作区 / 会话 / 模型」
   * 在概念上并列、互不依赖（见 `packages/workspace/src/trigger-domain.ts` 的说明）。
   */
  const triggerDomain = new TriggerDomain(store)

  /** 容器回连宿主机的事件回传用的固定 token：随机生成、挂到 globalThis 固定下来（不依赖环境变量） */
  const token = randomBytes(24).toString('base64url')

  /**
   * 等待用户答复的审批：审批 id → 该轮的 requestId + 解铃回调。
   *
   * 一轮对话本身（中止器 / 帧日志 / 订阅者）在 `chat-run.ts` 里，不在这里 ——
   * 那份状态是「跟着 run 走」的，粒度比这里的 map 粗一层。
   * 审批是**一轮对话里的多次**（每条破坏性命令一次），所以粒度细一层；
   * `requestId` 只用来在整轮结束/中止时把它们一起清掉。
   */
  const pendingConfirms = new Map<
    string,
    {
      requestId: string
      resolve: (reply: { approved: boolean; optionId?: string }) => void
      /** 超时定时器（confirmTimeoutMs > 0 时才有）：解铃时要清掉 */
      timer?: NodeJS.Timeout
    }
  >()

  /**
   * 等待用户答复的 ask 提问：提问 id → 该轮的 requestId + 解铃回调。
   * 与 `pendingConfirms` 同构，但答复体是 `AskFollowupAnswer | null`（null = 跳过）。
   */
  const pendingFollowups = new Map<
    string,
    {
      requestId: string
      resolve: (answer: AskFollowupAnswer | null) => void
    }
  >()

  const pendingClientTools = new Map<
    string,
    {
      requestId: string
      resolve: (payload: { ok: boolean; result?: unknown; error?: string }) => void
    }
  >()

  const pendingHostKeyChecks = new Map<
    string,
    {
      waiters: Array<(decision: HostKeyDecision) => void>
      timer?: NodeJS.Timeout
      host: string
      port: number
      /** 原始确认事件：WS 重连 / 新端接入时按它补发，避免刷新后弹窗丢失只能等超时 */
      event: SshHostKeyCheckEvent
    }
  >()
  const inflightHostKeyChecks = new Map<string, string>()
  const rejectedHostKeys = new Set<string>()
  const sessionTrustedHostKeys = new Map<string, { fingerprint: string; algorithm: string }>()

  const state: FizzState = {
    envFile,
    stateBus,
    eventBus,
    chatRuns: {
      runs: new Map(),
      activeByConversation: new Map(),
      startingByConversation: new Set(),
      doneResolves: new Map()
    },
    conversationQueueDispatching: new Set(),
    acpTranscripts: new Map(),
    store,
    domain,
    modelOAuthLogins,
    triggerDomain,
    token,
    pendingConfirms,
    pendingFollowups,
    pendingClientTools,
    pendingHostKeyChecks,
    inflightHostKeyChecks,
    rejectedHostKeys,
    sessionTrustedHostKeys,
    terminalHookTokens: new Map(),
    terminalHookMeta: new Map(),
    terminalAgentStatuses: new Map(),
    orchestrationWorkers: new Map()
  }
  ;(globalThis as Record<string, unknown>)[GLOBAL_KEY] = state
  return state
}

const _state = await getState()
_state.chatRuns.startingByConversation ??= new Set()
_state.conversationQueueDispatching ??= new Set()
_state.pendingClientTools ??= new Map()
_state.pendingHostKeyChecks ??= new Map()
_state.inflightHostKeyChecks ??= new Map()
_state.rejectedHostKeys ??= new Set()
_state.sessionTrustedHostKeys ??= new Map()
_state.terminalHookTokens ??= new Map()
_state.terminalHookMeta ??= new Map()
_state.terminalAgentStatuses ??= new Map()
_state.orchestrationWorkers ??= new Map()

// ---------------------------------------------------------------------------
// 对外导出：全部从 globalThis 单例取，保证跨加载器一致
// ---------------------------------------------------------------------------

export const ENV_FILE = _state.envFile
export const stateBus = _state.stateBus

/** 瞬时事件总线（见上面 `eventBus` 的说明）：广播「刚刚发生了什么」 */
export const eventBus = _state.eventBus

/** 广播一条瞬时事件（`server/state-ws.ts` 收下后推给所有前端连接） */
export function emitServerEvent(event: ServerEvent): void {
  _state.eventBus.emit('event', event)
}

/** 对话 run 注册表（跨加载器共享，见 `FizzState.chatRuns` 的说明） */
export const chatRuns = _state.chatRuns
export const conversationQueueDispatching = _state.conversationQueueDispatching

/** ACP 会话的进程内视图快照（见 `FizzState.acpTranscripts` 的说明） */
export const acpTranscripts = _state.acpTranscripts

/**
 * 标记若干状态域「已变更」，需要推给前端。
 *
 * - store 支持的域（`domain` / `triggerDomain` 共用同一份 `JsonStore`）由 `makeLiveStore`
 *   在每次 `mutate` 后自动 `markDirty(STORE_KEYS)`，不用手动调；
 * - 不走 JsonStore 的域（流程项目走文件系统、docker 探测、模型探活）在各自的
 *   写入点手动 `markDirty([...])`。
 */
export function markDirty(keys: Iterable<string>): void {
  _state.stateBus.emit('dirty', keys)
}

/**
 * 这些快照全部直接读自 `domain` / `triggerDomain`（同一份 JsonStore），所以任意一次
 * `store.mutate` 都会让它们全部失效 —— 一并标脏最省事，推送时再各自重算。
 */
export const STORE_KEYS = [
  'health',
  'models',
  'acpAgents',
  'mcpServers',
  'sshHosts',
  'hostGroups',
  'sshTunnels',
  'workspaces',
  'conversations',
  'skills',
  'taskTriggers',
  'containerProjects',
  // 客户端偏好：任何 `savePrefs` 都要推给所有端（见 `POST /api/prefs`）
  'prefs'
] as const

export const store = _state.store
export const domain = _state.domain
_state.modelOAuthLogins ??= new ModelOAuthLoginManager({
  resolveOAuth: resolveBuiltinOAuthAuth,
  saveCredential: async (providerId, credential) => {
    _state.domain.saveModelOAuthCredential(providerId, credential)
  }
})
export const modelOAuthLogins = _state.modelOAuthLogins
export const triggerDomain = _state.triggerDomain

/** 容器回连宿主机的事件回传用的固定 token（随机生成，见上方 `token`） */
export const TOKEN = _state.token

export const pendingConfirms = _state.pendingConfirms
export const pendingFollowups = _state.pendingFollowups
export const pendingClientTools = _state.pendingClientTools
export const pendingHostKeyChecks = _state.pendingHostKeyChecks
export const inflightHostKeyChecks = _state.inflightHostKeyChecks
export const rejectedHostKeys = _state.rejectedHostKeys
export const sessionTrustedHostKeys = _state.sessionTrustedHostKeys
export const terminalHookTokens = _state.terminalHookTokens
export const terminalHookMeta = _state.terminalHookMeta
export const terminalAgentStatuses = _state.terminalAgentStatuses
export const orchestrationWorkers = _state.orchestrationWorkers
