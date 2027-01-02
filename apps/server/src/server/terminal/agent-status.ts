/**
 * 终端内 CLI agent 的状态观测与托管身份。
 *
 * 证据通道：托管 hook（最全）、OSC 7501 状态协议（终端输出内嵌协议帧）、终端标题（OSC 0/2）、
 * 以及启动时的目录身份（`FIZZ_AGENT_ID`）。进程树识别由 `agent-monitor.ts` 调 `observeTerminalAgent`
 * 写入同一张表。状态落在 globalThis 的 `terminalAgentStatuses`，由 state-ws 的 `terminalAgents`
 * 快照推给所有端。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { AgentHookEventInput, TerminalAgentState, TerminalAgentStatus } from '@fizz/workspace/terminal-agent'
import {
  markDirty,
  terminalAgentStatuses,
  terminalHookMeta,
  terminalHookTokens
} from '../state'
import {
  agentDisplayName,
  mapProgramStatusApp,
  recognizeAgentFromTitle
} from './agent-detect'

export interface TerminalIdentityInput {
  terminalId: string
  conversationId?: string
  workspaceId?: string
  agentId?: string
  agentName?: string
  cwd?: string
  /** 启动时带的首条 prompt（记进状态，方便侧栏展示） */
  prompt?: string
  /** 终端直接由 CLI agent 启动（不是用户手动敲进去）→ 初始状态就是 working */
  launchedAgent?: boolean
  initializing?: boolean
  completionMode?: import('@fizz/workspace/terminal-agent').CliAgentConfig['completionMode']
}

export type AgentEvidenceSource = 'launch' | 'hook' | 'process' | 'osc' | 'title'

export interface ObservedTerminalAgent {
  agentId: string
  agentName?: string
  source: Exclude<AgentEvidenceSource, 'launch'>
}

/** 证据强度：强证据的身份 / 退出不被弱证据改写；进程退出（process）是独立证据，永远可清 */
const SOURCE_RANK: Record<AgentEvidenceSource, number> = {
  title: 1,
  process: 2,
  osc: 3,
  hook: 4,
  launch: 4
}

function sourceRank(source: string | undefined): number {
  return source && Object.hasOwn(SOURCE_RANK, source) ? SOURCE_RANK[source as AgentEvidenceSource] : 0
}

/** 终端 hook 回调的监听基址：由 `hook-server.ts` 启动时登记（每次启动一个独立端口） */
let terminalHookBaseUrl: string | undefined

export function setTerminalHookBaseUrl(baseUrl: string | null): void {
  const normalized = baseUrl?.trim().replace(/\/+$/, '')
  terminalHookBaseUrl = normalized || undefined
}

/**
 * 终端 hook 回调基址。hook 监听器没起来时（单测 / 未走标准入口）退回主服务端口，
 * 与旧行为一致；不再读环境变量（多实例下环境变量只会指向错误的实例）。
 */
export function getTerminalHookBaseUrl(): string {
  return (
    terminalHookBaseUrl ??
    `http://127.0.0.1:${process.env.FIZZ_PORT ?? process.env.PORT ?? '7801'}`
  )
}

/** PTY 进程启动前签发的终端身份：返回注入 spawn env 的变量（全部字符串） */
export function registerTerminalIdentity(input: TerminalIdentityInput): Record<string, string> {
  const token = randomBytes(24).toString('base64url')
  terminalHookTokens.set(input.terminalId, token)
  const meta = {
    terminalId: input.terminalId,
    ...(input.conversationId ? { conversationId: input.conversationId } : {}),
    ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.agentName ? { agentName: input.agentName } : {}),
    ...(input.agentId ? { agentSource: 'launch' } : {}),
    ...(input.launchedAgent ? { launchId: input.agentId, completionMode: input.completionMode } : {}),
    ...(input.cwd ? { cwd: input.cwd } : {}),
    // 启动时直接带的 prompt 等价于一次输入：没有 hook / OSC 的 agent 仍要靠输出活跃度兜底
    ...(input.prompt ? { inputPending: true } : {}),
    createdAt: Date.now()
  }
  terminalHookMeta.set(input.terminalId, meta)
  if (input.agentId) {
    const status: TerminalAgentStatus = {
      terminalId: input.terminalId,
      agentId: input.agentId,
      agentName: input.agentName ?? input.agentId,
      state: input.prompt ? 'working' : input.launchedAgent ? 'waiting' : 'idle',
      instanceId: randomBytes(12).toString('hex'),
      ...(input.initializing ? { initializing: true } : {}),
      active: true,
      ...(input.prompt ? { prompt: input.prompt } : {}),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      updatedAt: Date.now()
    }
    terminalAgentStatuses.set(input.terminalId, status)
    markDirty(['terminalAgents'])
  }
  const hookBase = getTerminalHookBaseUrl()
  const env: Record<string, string> = {
    FIZZ_TERMINAL_ID: input.terminalId,
    FIZZ_AGENT_HOOK_TOKEN: token,
    FIZZ_AGENT_HOOK_URL: `${hookBase}/api/agent-hooks/${encodeURIComponent(input.terminalId)}`,
    // Pi 的 OSC 7501 上报默认要先收到终端对探测（`ESC]7501;?`）的应答才启用。
    // Windows ConPTY 会把写回 PTY 输入的 OSC 应答吞掉（实测：回完 Pi 仍只发探测、
    // 不发状态帧），所以直接声明终端支持状态协议，让 Pi 不等握手就上报
    // working / done / error。其他程序不读这个变量。
    PI_PROGRAM_STATUS: '1'
  }
  if (input.conversationId) env.FIZZ_CONVERSATION_ID = input.conversationId
  if (input.workspaceId) env.FIZZ_WORKSPACE_ID = input.workspaceId
  if (input.agentId) {
    env.FIZZ_AGENT_ID = input.agentId
    env.FIZZ_AGENT_NAME = input.agentName ?? input.agentId
  }
  return env
}

export function unregisterTerminalIdentity(terminalId: string): void {
  terminalHookTokens.delete(terminalId)
  terminalHookMeta.delete(terminalId)
  clearActivityTimer(terminalId)
  OSC_TAILS.delete(terminalId)
  TITLE_TAILS.delete(terminalId)
  titleAgents.delete(terminalId)
}

export function verifyTerminalHookToken(terminalId: string, token: string | undefined): boolean {
  if (!token) return false
  const expected = terminalHookTokens.get(terminalId)
  if (!expected) return false
  const a = Buffer.from(expected)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

function stateFromEvent(event: AgentHookEventInput['event']): TerminalAgentState {
  switch (event) {
    case 'working':
    case 'prompt':
    case 'tool':
      return 'working'
    case 'waiting':
      return 'waiting'
    case 'idle':
      return 'idle'
    case 'done':
      return 'done'
    case 'error':
      return 'error'
    default:
      return 'idle'
  }
}

function clearActivityTimer(terminalId: string): void {
  const pending = activityTimers.get(terminalId)
  if (pending) {
    clearTimeout(pending)
    activityTimers.delete(terminalId)
  }
}

/** 标记终端里的 CLI agent 进程已经退出（回到 shell / PTY 结束），但保留记录供历史与编排读取 */
function markTerminalAgentExited(
  terminalId: string,
  input: { exitCode?: number; message?: string } = {}
): TerminalAgentStatus | null {
  clearActivityTimer(terminalId)
  const meta = terminalHookMeta.get(terminalId)
  const previous = terminalAgentStatuses.get(terminalId)
  const agentId = previous?.agentId ?? meta?.agentId
  if (!agentId) return null
  const agentName = previous?.agentName ?? meta?.agentName ?? (agentId === 'cli' ? 'CLI Agent' : agentId)
  const failed = typeof input.exitCode === 'number' && input.exitCode !== 0
  const status: TerminalAgentStatus = {
    terminalId,
    agentId,
    agentName,
    state: failed ? 'error' : 'done',
    active: false,
    exitedAt: Date.now(),
    ...(previous?.prompt ? { prompt: previous.prompt } : {}),
    ...(previous?.model ? { model: previous.model } : {}),
    ...(previous?.sessionId ? { sessionId: previous.sessionId } : {}),
    ...(input.message
      ? { message: input.message }
      : failed
        ? { message: `进程退出码 ${input.exitCode}` }
        : {}),
    ...(meta?.conversationId ?? previous?.conversationId
      ? { conversationId: meta?.conversationId ?? previous?.conversationId }
      : {}),
    ...(meta?.workspaceId ?? previous?.workspaceId
      ? { workspaceId: meta?.workspaceId ?? previous?.workspaceId }
      : {}),
    updatedAt: Date.now()
  }
  terminalAgentStatuses.set(terminalId, status)
  markDirty(['terminalAgents'])
  return status
}

/**
 * 发现终端里正在跑某个 agent（进程树 / 标题 / OSC app）后登记身份。
 * 同一 agent 的重复发现是幂等的，不会反复推送快照；换 agent 会重置状态。
 */
export function observeTerminalAgent(
  terminalId: string,
  input: ObservedTerminalAgent
): TerminalAgentStatus | null {
  const meta = terminalHookMeta.get(terminalId)
  const previous = terminalAgentStatuses.get(terminalId)
  const activePrevious = previous && previous.active !== false ? previous : undefined
  if (meta?.launchId && activePrevious) return activePrevious
  const agentName = input.agentName ?? agentDisplayName(input.agentId)
  const incomingRank = SOURCE_RANK[input.source]
  const currentRank = sourceRank(meta?.agentSource)
  // 强证据已经在位时，弱证据不覆盖身份（终端标题不能把进程 / hook 认出的 agent 改掉）
  if (activePrevious && input.source === 'title' && currentRank > incomingRank) {
    return activePrevious
  }
  if (meta) {
    const identityChanged = Boolean(activePrevious && activePrevious.agentId !== input.agentId)
    meta.agentId = input.agentId
    meta.agentName = agentName
    // 同一身份不让弱证据把来源降级；换 agent 时新身份以当前证据来源为准
    if (identityChanged || incomingRank >= currentRank) meta.agentSource = input.source
    // 新身份 / 退出后重启：清掉上一轮 agent 的显式状态与待发输入标记
    if (identityChanged || !activePrevious) {
      delete meta.statusExplicit
      delete meta.inputPending
    }
  }
  if (activePrevious && activePrevious.agentId === input.agentId) {
    if (activePrevious.agentName !== agentName) {
      const updated = { ...activePrevious, agentName, updatedAt: Date.now() }
      terminalAgentStatuses.set(terminalId, updated)
      markDirty(['terminalAgents'])
      return updated
    }
    return activePrevious
  }
  const status: TerminalAgentStatus = {
    terminalId,
    agentId: input.agentId,
    agentName,
    state: 'idle',
    instanceId: randomBytes(12).toString('hex'),
    active: true,
    ...(meta?.conversationId ?? previous?.conversationId
      ? { conversationId: meta?.conversationId ?? previous?.conversationId }
      : {}),
    ...(meta?.workspaceId ?? previous?.workspaceId
      ? { workspaceId: meta?.workspaceId ?? previous?.workspaceId }
      : {}),
    updatedAt: Date.now()
  }
  terminalAgentStatuses.set(terminalId, status)
  markDirty(['terminalAgents'])
  return status
}

/**
 * agent 进程退出 / 回到 shell 后撤销活跃身份。
 *
 * 退出是**失活证据**，不再按身份来源等级拦截：强身份（hook / launch / osc）未必有显式
 * 退出事件，如果弱退出信号（标题复位、shell 提示符）也被等级挡住，标签就会一直挂着
 * agent 名字。等级只用于 `observeTerminalAgent` 防弱证据改写身份；这里调用方已各自
 * 做好确认（标题要连续两次不匹配、shell 提示符本身是显式标记）。
 * `source` 仅保留作语义标识，方便调用方/测试说明退出信号来自哪条通道。
 */
export function markTerminalAgentGone(
  terminalId: string,
  source?: AgentEvidenceSource
): TerminalAgentStatus | null {
  const meta = terminalHookMeta.get(terminalId)
  // 标题复位仍是弱证据：不能清掉进程 / OSC / hook / launch 认出的身份（Pi 切换 context
  // 时标题会短暂不匹配，误清后标签会一直退回普通终端）；退出由更强通道负责
  if (source === 'title' && sourceRank(meta?.agentSource) > SOURCE_RANK.title) {
    return terminalAgentStatuses.get(terminalId) ?? null
  }
  const previous = terminalAgentStatuses.get(terminalId)
  if (!previous || previous.active === false) {
    if (meta) {
      delete meta.agentId
      delete meta.agentName
      delete meta.agentSource
      delete meta.statusExplicit
      delete meta.inputPending
    }
    return null
  }
  const status = markTerminalAgentExited(terminalId)
  if (meta) {
    delete meta.agentId
    delete meta.agentName
    delete meta.agentSource
    delete meta.statusExplicit
    delete meta.inputPending
  }
  return status
}

/** 把一条 hook 事件（或 OSC 7501 投影出来的同形状对象）写进状态表 */
export function applyTerminalHookEvent(
  terminalId: string,
  input: AgentHookEventInput,
  source: AgentEvidenceSource = 'hook',
  options: { explicit?: boolean } = {}
): TerminalAgentStatus | null {
  if (input.event === 'agent-exit') {
    const status = markTerminalAgentExited(terminalId, {
      ...(typeof input.exitCode === 'number' ? { exitCode: input.exitCode } : {}),
      ...(input.message ? { message: input.message } : {})
    })
    const meta = terminalHookMeta.get(terminalId)
    if (meta) {
      delete meta.agentId
      delete meta.agentName
      delete meta.agentSource
      delete meta.statusExplicit
      delete meta.inputPending
    }
    return status
  }
  const meta = terminalHookMeta.get(terminalId)
  const previous = terminalAgentStatuses.get(terminalId)
  if (options.explicit !== false && input.event !== 'waiting' && input.event !== 'error') {
    if (previous?.initializing) return previous
    // 严格模式不能让另一条通道紧随其后的 idle / done 覆盖选中的完成信号。
    if ((meta?.completionMode === 'hook' || meta?.completionMode === 'osc') && source !== meta.completionMode) {
      return previous ?? null
    }
  }
  clearActivityTimer(terminalId)
  if (meta?.completionMode === 'idle' && (input.event === 'done' || input.event === 'idle')) {
    noteOutputActivity(terminalId)
    return previous ?? null
  }
  const agentId = meta?.launchId ?? input.agentId ?? previous?.agentId ?? meta?.agentId ?? 'cli'
  // 只有同一 agent 才沿用上一轮的状态细节；换 agent（同一终端里 claude → codex）不能带旧名字/旧 prompt
  const sameAgentPrevious = previous?.agentId === agentId && previous.active !== false ? previous : undefined
  const sameAgentMeta = meta?.agentId === agentId ? meta : undefined
  const agentName =
    (meta?.launchId ? meta.agentName : input.agentName) ??
    sameAgentPrevious?.agentName ??
    sameAgentMeta?.agentName ??
    (agentId === 'cli' ? 'CLI Agent' : agentDisplayName(agentId))
  if (meta) {
    meta.agentId = agentId
    meta.agentName = agentName
    if (sourceRank(source) >= sourceRank(meta.agentSource)) meta.agentSource = source
    // hook / OSC 7501 是显式状态通道：之后终端重绘、动画输出不再用「有输出=工作中」兜底。
    // 编排层自己拨回 working（beginRound）不算显式通道，否则没有 hook / OSC 的 agent
    // （Pi / gemini / opencode 等）在 worker_send 第二轮开始后输出兜底被永久关掉、永远等不到完成。
    if (options.explicit !== false && (source === 'hook' || source === 'osc') && meta.completionMode !== 'idle') {
      meta.statusExplicit = true
    }
    // 编排层在提交回车后重置轮次，保留刚写入的输入标记供无 hook CLI 使用。
    if (options.explicit !== false && meta.completionMode !== 'idle') delete meta.inputPending
  }
  const status: TerminalAgentStatus = {
    terminalId,
    agentId,
    agentName,
    state: stateFromEvent(input.event),
    ...(source === 'hook' || source === 'osc' ? { signalSource: source } : {}),
    instanceId: sameAgentPrevious?.instanceId ?? randomBytes(12).toString('hex'),
    ...(input.event === 'waiting' ? { waitingForInput: true } : {}),
    active: true,
    ...(input.prompt ?? sameAgentPrevious?.prompt ? { prompt: input.prompt ?? sameAgentPrevious?.prompt } : {}),
    ...(input.tool ?? sameAgentPrevious?.tool ? { tool: input.tool ?? sameAgentPrevious?.tool } : {}),
    ...(input.model ?? sameAgentPrevious?.model ? { model: input.model ?? sameAgentPrevious?.model } : {}),
    ...(input.message ? { message: input.message } : {}),
    ...(input.sessionId ?? sameAgentPrevious?.sessionId
      ? { sessionId: input.sessionId ?? sameAgentPrevious?.sessionId }
      : {}),
    ...(meta?.conversationId ?? previous?.conversationId
      ? { conversationId: meta?.conversationId ?? previous?.conversationId }
      : {}),
    ...(meta?.workspaceId ?? previous?.workspaceId
      ? { workspaceId: meta?.workspaceId ?? previous?.workspaceId }
      : {}),
    updatedAt: Date.now()
  }
  terminalAgentStatuses.set(terminalId, status)
  markDirty(['terminalAgents'])
  return status
}

export function finishTerminalAgentStatus(terminalId: string, exitCode: number): void {
  clearActivityTimer(terminalId)
  const previous = terminalAgentStatuses.get(terminalId)
  unregisterTerminalIdentity(terminalId)
  if (!previous || previous.active === false) return
  markTerminalAgentExited(terminalId, {
    exitCode,
    ...(exitCode === 0 ? {} : { message: `进程退出码 ${exitCode}` })
  })
}

export function listTerminalAgentStatuses(): TerminalAgentStatus[] {
  return [...terminalAgentStatuses.values()].map((status) => ({ ...status }))
}

export function getTerminalAgentStatus(terminalId: string): TerminalAgentStatus | undefined {
  const status = terminalAgentStatuses.get(terminalId)
  return status ? { ...status } : undefined
}

/** 删除某个终端的 agent 状态（终端被关闭 / 清理时） */
export function clearTerminalAgentStatus(terminalId: string): void {
  clearActivityTimer(terminalId)
  OSC_TAILS.delete(terminalId)
  TITLE_TAILS.delete(terminalId)
  titleAgents.delete(terminalId)
  if (terminalAgentStatuses.delete(terminalId)) markDirty(['terminalAgents'])
}

// ---------------------------------------------------------------------------
// OSC 7501 Program Status Protocol 解析（终端输出通道）
//
// 线上格式（Program Status Protocol）：
//   ESC ] 7501 ; state=working:app=claude-code:msg=<base64> BEL|ST
// 探测：程序先发 `ESC ] 7501 ; ?`，终端必须回
//   ESC ] 7501 ; ?:states=idle,working,done,blocked,error:kinds=permission,question,auth ST
// 否则 Claude Code / Grok / Pi 等不会上报。旧的 JSON 形式保留兼容。
// ---------------------------------------------------------------------------

/** 终端唯一允许写回的 OSC 7501 字节（与协议探测方约定的能力声明） */
export const PROGRAM_STATUS_QUERY_REPLY =
  '\u001b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\u001b\\'

const PROGRAM_STATUS_PREFIX = '\u001b]7501;'
const OSC_TAILS = new Map<string, string>()
const TITLE_TAILS = new Map<string, string>()
const titleAgents = new Map<string, { agentId: string; misses: number }>()
const activityTimers = new Map<string, ReturnType<typeof setTimeout>>()
const OUTPUT_IDLE_MS = 1800
const MAX_OSC_TAIL = 4096

const TITLE_PATTERN = /\u001b\](?:0|2);([^\u0007\u001b]*)(?:\u0007|\u001b\\)/g

/**
 * 没有 hook / OSC 时的兜底：终端有输出 = 正在干活，安静 1.8s = 回到等待输入。
 * 只在已经认识 agent 的终端上生效（普通 shell 不制造状态）。
 *
 * 两条约束，否则刚打开的 CLI（启动画面 / TUI 重绘 / 标题动画）会被误标成「工作中」：
 * - 收到过 hook / OSC 显式状态后，以显式通道为准，不再用输出活跃度覆盖；
 * - 没有用户 / 编排输入时，输出只是启动画面或空闲重绘，不改变状态。
 */
function noteOutputActivity(terminalId: string): void {
  const current = terminalAgentStatuses.get(terminalId)
  if (!current || current.active === false || current.waitingForInput || current.initializing) return
  const meta = terminalHookMeta.get(terminalId)
  if (!meta || meta.statusExplicit || !meta.inputPending) return
  if (current.state !== 'working') {
    terminalAgentStatuses.set(terminalId, { ...current, state: 'working', updatedAt: Date.now() })
    markDirty(['terminalAgents'])
  }
  const previous = activityTimers.get(terminalId)
  if (previous) clearTimeout(previous)
  const timer = setTimeout(() => {
    activityTimers.delete(terminalId)
    const latest = terminalAgentStatuses.get(terminalId)
    const latestMeta = terminalHookMeta.get(terminalId)
    if (latestMeta) delete latestMeta.inputPending
    if (!latest || latest.state !== 'working') return
    terminalAgentStatuses.set(terminalId, { ...latest, state: 'waiting', signalSource: 'idle', updatedAt: Date.now() })
    markDirty(['terminalAgents'])
  }, OUTPUT_IDLE_MS)
  timer.unref?.()
  activityTimers.set(terminalId, timer)
}

/** 用户 / 编排向终端写入输入：下一次输出才能算「开始干活」 */
export function noteTerminalAgentInput(terminalId: string, data?: string | Uint8Array): void {
  if (data && data.length === 0) return
  const meta = terminalHookMeta.get(terminalId)
  if (meta) meta.inputPending = true
}

/** 输出里去掉 OSC / CSI / 其它转义序列后是否还有可见内容（纯标题动画不算干活） */
function hasVisibleTerminalOutput(chunk: string): boolean {
  const stripped = chunk
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b[@-_]/g, '')
  return /[^\s\u0000-\u001f\u007f-\u009f]/.test(stripped)
}

/** OSC 7501 里的 msg / title 是 base64；解码失败或含控制字符就丢弃 */
function decodeOscText(encoded: string | undefined, maxBytes: number): string | undefined {
  if (!encoded) return undefined
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) return undefined
  if (encoded.length > Math.ceil((maxBytes * 4) / 3) + 4) return undefined
  try {
    const buf = Buffer.from(encoded, 'base64')
    if (!buf.length || buf.length > maxBytes) return undefined
    const text = buf.toString('utf8').trim()
    if (!text || /[\u0000-\u001f\u007f-\u009f]/.test(text)) return undefined
    return text
  } catch {
    return undefined
  }
}

function mapOscState(stateRaw: string): AgentHookEventInput['event'] | 'clear' | undefined {
  const state = stateRaw.toLowerCase()
  if (state === 'working' || state === 'busy' || state === 'tool') return 'working'
  if (state === 'waiting' || state === 'blocked' || state === 'ask') return 'waiting'
  // idle 与 done 必须区分：Pi 启动时（还没收到任何输入）就会上报 `state=idle`，
  // 中断/中止后也报 idle；若并入 done 会让新开的 agent 立刻显示「已完成」，
  // 编排层还会把它当成一轮正常收尾。只有 done / completed 才是「这一轮完成了」。
  if (state === 'idle') return 'idle'
  if (state === 'done' || state === 'completed') return 'done'
  if (state === 'error' || state === 'failed') return 'error'
  if (state === 'clear') return 'clear'
  if (
    state === 'agent-exit' ||
    state === 'agent_exit' ||
    state === 'exited' ||
    state === 'exit'
  ) {
    return 'agent-exit'
  }
  return undefined
}

function applyOscFields(
  terminalId: string,
  stateRaw: string,
  fields: {
    agentId?: string
    agentName?: string
    message?: string
    prompt?: string
    tool?: string
    model?: string
    sessionId?: string
    exitCode?: number
  }
): void {
  const mapped = mapOscState(stateRaw)
  if (!mapped) return
  if (mapped === 'clear') {
    markTerminalAgentGone(terminalId, 'osc')
    return
  }
  applyTerminalHookEvent(
    terminalId,
    {
      event: mapped,
      ...(fields.agentId ? { agentId: fields.agentId } : {}),
      ...(fields.agentName ? { agentName: fields.agentName } : {}),
      ...(fields.message ? { message: fields.message } : {}),
      ...(fields.prompt ? { prompt: fields.prompt } : {}),
      ...(fields.tool ? { tool: fields.tool } : {}),
      ...(fields.model ? { model: fields.model } : {}),
      ...(fields.sessionId ? { sessionId: fields.sessionId } : {}),
      ...(mapped === 'agent-exit' && typeof fields.exitCode === 'number' ? { exitCode: fields.exitCode } : {})
    },
    'osc'
  )
}

function parseOscPayload(raw: string, terminalId: string): void {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '?') return

  let jsonPayload: Record<string, unknown> | undefined
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (parsed && typeof parsed === 'object') jsonPayload = parsed as Record<string, unknown>
    } catch {
      // 不是 JSON，继续按协议格式解析
    }
  }
  if (jsonPayload) {
    const str = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)
    const exitRaw = jsonPayload.exitCode ?? jsonPayload.exit_code
    const exitCode =
      typeof exitRaw === 'number' && Number.isFinite(exitRaw)
        ? exitRaw
        : typeof exitRaw === 'string' && /^-?\d+$/.test(exitRaw)
          ? Number(exitRaw)
          : undefined
    applyOscFields(terminalId, String(jsonPayload.state ?? jsonPayload.status ?? jsonPayload.event ?? ''), {
      agentId: str(jsonPayload.agentId) ?? str(jsonPayload.agent),
      agentName: str(jsonPayload.agentName) ?? str(jsonPayload.agent),
      message: str(jsonPayload.message),
      prompt: str(jsonPayload.prompt),
      tool: str(jsonPayload.tool),
      model: str(jsonPayload.model),
      sessionId: str(jsonPayload.sessionId),
      ...(exitCode !== undefined ? { exitCode } : {})
    })
    return
  }

  // 协议正文：冒号分隔的 key=value（msg / title 为 base64）
  if (trimmed.includes('=')) {
    const pairs = new Map<string, string>()
    for (const segment of trimmed.split(':')) {
      const equals = segment.indexOf('=')
      if (equals <= 0) continue
      pairs.set(segment.slice(0, equals).trim().toLowerCase(), segment.slice(equals + 1).trim())
    }
    // 子记录（subagent 等）不改变根状态
    if (pairs.has('id')) return
    const state = pairs.get('state') ?? ''
    const app = mapProgramStatusApp(pairs.get('app'))
    const message = decodeOscText(pairs.get('msg'), 2048) ?? decodeOscText(pairs.get('title'), 192)
    applyOscFields(terminalId, state, {
      ...(app ? { agentId: app, agentName: agentDisplayName(app) } : {}),
      ...(message ? { message } : {})
    })
    return
  }

  // 更早的极简格式 `state:message`
  const [state, ...rest] = trimmed.split(':')
  applyOscFields(terminalId, state ?? '', { message: rest.join(':') || undefined })
}

/** 扫描 OSC 7501 帧（跨 chunk 拼接），返回需要写回 PTY 的探测应答 */
function scanProgramStatusFrames(terminalId: string, chunk: string): string | undefined {
  const combined = (OSC_TAILS.get(terminalId) ?? '') + chunk
  let cursor = 0
  let reply: string | undefined
  for (;;) {
    const start = combined.indexOf(PROGRAM_STATUS_PREFIX, cursor)
    if (start < 0) break
    const bodyStart = start + PROGRAM_STATUS_PREFIX.length
    let end = -1
    let terminatorLength = 0
    for (let i = bodyStart; i < combined.length; i += 1) {
      const code = combined.charCodeAt(i)
      if (code === 0x07) {
        end = i
        terminatorLength = 1
        break
      }
      if (code === 0x1b) {
        if (i + 1 >= combined.length) break
        if (combined.charCodeAt(i + 1) === 0x5c) {
          end = i
          terminatorLength = 2
          break
        }
      }
    }
    if (end < 0) {
      OSC_TAILS.set(terminalId, combined.slice(start).slice(-MAX_OSC_TAIL))
      return reply
    }
    const body = combined.slice(bodyStart, end)
    cursor = end + terminatorLength
    if (body.trim() === '?') {
      reply = PROGRAM_STATUS_QUERY_REPLY
      continue
    }
    parseOscPayload(body, terminalId)
  }
  const remainder = combined.slice(cursor)
  const partial = remainder.lastIndexOf(PROGRAM_STATUS_PREFIX)
  if (partial >= 0) {
    OSC_TAILS.set(terminalId, remainder.slice(partial).slice(-MAX_OSC_TAIL))
  } else {
    const esc = remainder.lastIndexOf('\u001b')
    if (esc >= 0 && remainder.length - esc < PROGRAM_STATUS_PREFIX.length) {
      OSC_TAILS.set(terminalId, remainder.slice(esc))
    } else {
      OSC_TAILS.delete(terminalId)
    }
  }
  return reply
}

function handleTitle(terminalId: string, rawTitle: string): void {
  const title = rawTitle.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  const detected = recognizeAgentFromTitle(title)
  if (detected) {
    titleAgents.set(terminalId, { agentId: detected, misses: 0 })
    observeTerminalAgent(terminalId, { agentId: detected, source: 'title' })
    return
  }
  const current = titleAgents.get(terminalId)
  if (!current) return
  current.misses += 1
  if (current.misses >= 2) {
    titleAgents.delete(terminalId)
    markTerminalAgentGone(terminalId, 'title')
  }
}

function scanTerminalTitles(terminalId: string, chunk: string): void {
  const combined = (TITLE_TAILS.get(terminalId) ?? '') + chunk
  TITLE_PATTERN.lastIndex = 0
  let consumed = 0
  let match: RegExpExecArray | null
  while ((match = TITLE_PATTERN.exec(combined))) {
    consumed = TITLE_PATTERN.lastIndex
    handleTitle(terminalId, match[1] ?? '')
  }
  const remainder = combined.slice(consumed)
  const marker = Math.max(remainder.lastIndexOf('\u001b]0;'), remainder.lastIndexOf('\u001b]2;'))
  if (marker >= 0) {
    TITLE_TAILS.set(terminalId, remainder.slice(marker).slice(-MAX_OSC_TAIL))
    return
  }
  const esc = remainder.lastIndexOf('\u001b')
  if (esc >= 0 && remainder.length - esc < 5) TITLE_TAILS.set(terminalId, remainder.slice(esc))
  else TITLE_TAILS.delete(terminalId)
}

/**
 * 扫描终端输出：OSC 0/2 标题识别 agent、OSC 7501 状态协议、输出空闲兜底。
 * 返回需要写回 PTY / SSH 流的 OSC 7501 探测应答（没有则 undefined）。
 */
export function feedTerminalOutput(terminalId: string, data: Buffer | string): string | undefined {
  const chunk = typeof data === 'string' ? data : data.toString('latin1')
  // 先按输出活跃度兜底（只在已有状态、有输入、且没有显式通道时生效），
  // 再让标题 / OSC 显式事件覆盖它
  if (hasVisibleTerminalOutput(chunk)) noteOutputActivity(terminalId)
  scanTerminalTitles(terminalId, chunk)
  const reply = scanProgramStatusFrames(terminalId, chunk)
  // shell 回到提示符（OSC 133;A）说明前台程序已结束；launch/hook 身份不被它清掉
  if (chunk.includes('\u001b]133;A')) {
    const current = terminalAgentStatuses.get(terminalId)
    if (current && current.active !== false) markTerminalAgentGone(terminalId, 'osc')
  }
  return reply
}
