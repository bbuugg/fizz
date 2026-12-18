/**
 * 终端内 CLI agent 的状态观测与托管身份。
 *
 * 三条证据通道：托管 hook（最全）、OSC 7501 状态协议（终端输出内嵌 JSON）、以及启动时的
 * 目录身份（`FIZZ_AGENT_ID`）。状态落在 globalThis 的 `terminalAgentStatuses`，由
 * state-ws 的 `terminalAgents` 快照推给所有端。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type {
  AgentHookEventInput,
  TerminalAgentState,
  TerminalAgentStatus
} from '@fizz/contracts'
import {
  markDirty,
  terminalAgentStatuses,
  terminalHookMeta,
  terminalHookTokens
} from '../state'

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
    ...(input.cwd ? { cwd: input.cwd } : {}),
    createdAt: Date.now()
  }
  terminalHookMeta.set(input.terminalId, meta)
  if (input.agentId) {
    const status: TerminalAgentStatus = {
      terminalId: input.terminalId,
      agentId: input.agentId,
      agentName: input.agentName ?? input.agentId,
      state: input.prompt ? 'working' : input.launchedAgent ? 'waiting' : 'idle',
      active: true,
      ...(input.prompt ? { prompt: input.prompt } : {}),
      ...(input.conversationId ? { conversationId: input.conversationId } : {}),
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      updatedAt: Date.now()
    }
    terminalAgentStatuses.set(input.terminalId, status)
    markDirty(['terminalAgents'])
  }
  const hookBase = (process.env.FIZZ_HOOK_BASE_URL ?? `http://127.0.0.1:${process.env.FIZZ_PORT ?? process.env.PORT ?? '7801'}`).replace(/\/+$/, '')
  const env: Record<string, string> = {
    FIZZ_TERMINAL_ID: input.terminalId,
    FIZZ_AGENT_HOOK_TOKEN: token,
    FIZZ_AGENT_HOOK_URL: `${hookBase}/api/agent-hooks/${encodeURIComponent(input.terminalId)}`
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

/** 把一条 hook 事件（或 OSC 7501 投影出来的同形状对象）写进状态表 */
export function applyTerminalHookEvent(terminalId: string, input: AgentHookEventInput): TerminalAgentStatus | null {
  if (input.event === 'agent-exit') {
    return markTerminalAgentExited(terminalId, {
      ...(typeof input.exitCode === 'number' ? { exitCode: input.exitCode } : {}),
      ...(input.message ? { message: input.message } : {})
    })
  }
  clearActivityTimer(terminalId)
  const meta = terminalHookMeta.get(terminalId)
  const previous = terminalAgentStatuses.get(terminalId)
  const agentId = input.agentId ?? previous?.agentId ?? meta?.agentId ?? 'cli'
  const agentName =
    input.agentName ?? previous?.agentName ?? meta?.agentName ?? (agentId === 'cli' ? 'CLI Agent' : agentId)
  const status: TerminalAgentStatus = {
    terminalId,
    agentId,
    agentName,
    state: stateFromEvent(input.event),
    active: true,
    ...(input.prompt ?? previous?.prompt ? { prompt: input.prompt ?? previous?.prompt } : {}),
    ...(input.tool ?? previous?.tool ? { tool: input.tool ?? previous?.tool } : {}),
    ...(input.model ?? previous?.model ? { model: input.model ?? previous?.model } : {}),
    ...(input.message ? { message: input.message } : {}),
    ...(input.sessionId ?? previous?.sessionId ? { sessionId: input.sessionId ?? previous?.sessionId } : {}),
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
  unregisterTerminalIdentity(terminalId)
  const previous = terminalAgentStatuses.get(terminalId)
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
  if (terminalAgentStatuses.delete(terminalId)) markDirty(['terminalAgents'])
}

// ---------------------------------------------------------------------------
// OSC 7501 Program Status Protocol 解析（终端输出兜底）
// ---------------------------------------------------------------------------

const OSC_TAILS = new Map<string, string>()
const OSC_PATTERN = /\u001b\]7501;([^\u0007\u001b]*)(?:\u0007|\u001b\\)/g
const activityTimers = new Map<string, ReturnType<typeof setTimeout>>()
const OUTPUT_IDLE_MS = 1800

/**
 * 没有 hook / OSC 时的兜底：终端有输出 = 正在干活，安静 1.8s = 回到等待输入。
 * 只在已经认识 agent 的终端上生效（普通 shell 不制造状态）。
 */
function noteOutputActivity(terminalId: string): void {
  const current = terminalAgentStatuses.get(terminalId)
  if (!current || current.active === false) return
  if (current.state !== 'working') {
    terminalAgentStatuses.set(terminalId, { ...current, state: 'working', updatedAt: Date.now() })
    markDirty(['terminalAgents'])
  }
  const previous = activityTimers.get(terminalId)
  if (previous) clearTimeout(previous)
  const timer = setTimeout(() => {
    activityTimers.delete(terminalId)
    const latest = terminalAgentStatuses.get(terminalId)
    if (!latest || latest.state !== 'working') return
    terminalAgentStatuses.set(terminalId, { ...latest, state: 'waiting', updatedAt: Date.now() })
    markDirty(['terminalAgents'])
  }, OUTPUT_IDLE_MS)
  timer.unref?.()
  activityTimers.set(terminalId, timer)
}

function parseOscPayload(raw: string, terminalId: string): void {
  let payload: Record<string, unknown> | undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object') payload = parsed as Record<string, unknown>
  } catch {
    // 也接受 `state:message` 这种极简格式
    const [state, ...rest] = raw.split(':')
    payload = { state, message: rest.join(':') }
  }
  if (!payload) return
  const stateRaw = String(payload.state ?? payload.status ?? payload.event ?? '').toLowerCase()
  const str = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)
  if (
    stateRaw === 'agent-exit' ||
    stateRaw === 'agent_exit' ||
    stateRaw === 'exited' ||
    stateRaw === 'exit'
  ) {
    const exitRaw = payload.exitCode ?? payload.exit_code
    const exitCode =
      typeof exitRaw === 'number' && Number.isFinite(exitRaw)
        ? exitRaw
        : typeof exitRaw === 'string' && /^-?\d+$/.test(exitRaw)
          ? Number(exitRaw)
          : undefined
    applyTerminalHookEvent(terminalId, {
      event: 'agent-exit',
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(str(payload.message) ? { message: str(payload.message) } : {})
    })
    return
  }
  const mapped: AgentHookEventInput['event'] | undefined =
    stateRaw === 'working' || stateRaw === 'busy' || stateRaw === 'tool'
      ? 'working'
      : stateRaw === 'waiting' || stateRaw === 'blocked' || stateRaw === 'ask'
        ? 'waiting'
        : stateRaw === 'idle' || stateRaw === 'done' || stateRaw === 'completed'
          ? 'done'
          : stateRaw === 'error' || stateRaw === 'failed'
            ? 'error'
            : undefined
  if (!mapped) return
  applyTerminalHookEvent(terminalId, {
    event: mapped,
    ...(str(payload.agentId) ? { agentId: str(payload.agentId) } : {}),
    ...(str(payload.agentName) ? { agentName: str(payload.agentName) } : {}),
    ...(str(payload.agent) ? { agentId: str(payload.agent), agentName: str(payload.agent) } : {}),
    ...(str(payload.tool) ? { tool: str(payload.tool) } : {}),
    ...(str(payload.model) ? { model: str(payload.model) } : {}),
    ...(str(payload.message) ? { message: str(payload.message) } : {}),
    ...(str(payload.sessionId) ? { sessionId: str(payload.sessionId) } : {}),
    ...(str(payload.prompt) ? { prompt: str(payload.prompt) } : {})
  })
}

/** 扫描终端输出里的 OSC 7501 状态帧（残片跨 chunk 拼接，不破坏终端流本身） */
export function feedTerminalOutput(terminalId: string, data: Buffer | string): void {
  const chunk = typeof data === 'string' ? data : data.toString('latin1')
  noteOutputActivity(terminalId)
  const tail = OSC_TAILS.get(terminalId) ?? ''
  if (!chunk.includes('\u001b]7501;') && !tail) return
  const combined = tail + chunk
  OSC_PATTERN.lastIndex = 0
  let consumed = 0
  let match: RegExpExecArray | null
  while ((match = OSC_PATTERN.exec(combined))) {
    parseOscPayload(match[1] ?? '', terminalId)
    consumed = OSC_PATTERN.lastIndex
  }
  const remainder = combined.slice(consumed)
  const marker = remainder.lastIndexOf('\u001b]7501;')
  if (marker >= 0) OSC_TAILS.set(terminalId, remainder.slice(marker).slice(-2048))
  else {
    const esc = remainder.lastIndexOf('\u001b')
    if (esc >= 0) OSC_TAILS.set(terminalId, remainder.slice(esc).slice(-2048))
    else OSC_TAILS.delete(terminalId)
  }
}
