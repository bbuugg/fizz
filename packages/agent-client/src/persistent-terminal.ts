import { TERMINAL_WS_PATH, sshTerminalWsPath, type SshConnectProgress, type TerminalServerMessage } from '@fizz/contracts/agent-api'
import type { TerminalOpenOptions, TerminalProcess, WorkbenchSocket } from './host'
import { createLiveness } from './terminal-liveness'

export type TerminalControl = { writable: boolean; clients: number } | 'reconnecting'
export interface PersistentOptions extends TerminalOpenOptions {
  terminalId: string
  conversationId: string | null
  workspaceId: string
  resume?: boolean
  sshHostId?: string | null
  /** 独立本机终端：对应 `kind: 'local'` 的主机配置 id（与 `sshHostId` 互斥） */
  localHostId?: string | null
  /** CLI agent 终端：服务端按目录 id 自动执行启动命令并注入 agent 身份 */
  agentId?: string | null
  /** 可选首条 prompt（仅 CLI agent 终端新建时消费） */
  prompt?: string | null
  onSnapshot(screen: string, cols: number, rows: number): void
  onControl(state: TerminalControl | null): void
}

/** 桌面 IPC 桥与浏览器共用重连策略。只缓存新建时的输入，断线期间不重放按键。 */
export function connectTerminal(o: PersistentOptions, open: (path: string) => WorkbenchSocket): TerminalProcess {
  const data = new Set<(chunk: Uint8Array) => void>()
  const exit = new Set<(code: number, reason?: string) => void>()
  const progress = new Set<(event: SshConnectProgress) => void>()
  const initial: (string | Uint8Array)[] = []
  let { conversationId, cols, rows, resume } = o
  let current: WorkbenchSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let attempts = 0
  let writable = false
  let closed = false
  const send = (message: import('@fizz/contracts/agent-api').TerminalClientMessage) => current?.send(JSON.stringify(message))
  const input = (chunk: string | Uint8Array) => {
    if (typeof chunk === 'string') send({ type: 'input', data: chunk })
    else current?.send(chunk)
  }
  const heartbeat = createLiveness({ ping: () => send({ type: 'ping' }), declareDead: () => reconnect() })
  function detach() {
    closed = true
    clearTimeout(retry)
    heartbeat.stop()
    const socket = current
    current = undefined
    socket?.close()
  }
  function finish(code: number, reason?: string) {
    detach()
    o.onControl(null)
    exit.forEach(cb => cb(code, reason))
  }
  function reconnect() {
    if (closed) return
    const socket = current
    current = undefined
    socket?.close()
    heartbeat.stop()
    writable = false
    o.onControl('reconnecting')
    retry = setTimeout(connect, Math.min(15_000, 500 * 2 ** attempts++))
  }
  function connect() {
    const params = new URLSearchParams({ terminalId: o.terminalId, workspaceId: o.workspaceId })
    if (conversationId) params.set('conversationId', conversationId)
    if (resume) params.set('resume', '1')
    if (o.shellId) params.set('shell', o.shellId)
    if (o.localHostId) params.set('localHostId', o.localHostId)
    if (o.containerWorkspaceId) params.set('container', o.containerWorkspaceId)
    if (o.containerShell) params.set('containerShell', o.containerShell)
    if (o.agentId) params.set('agent', o.agentId)
    if (o.prompt) params.set('prompt', o.prompt)
    // 本机独立终端的启动参数 / 自动命令只在新建会话时由服务端消费；resume 时服务端直接接回原会话
    if (o.args?.length) params.set('args', JSON.stringify(o.args))
    if (o.autoCommand) params.set('auto', o.autoCommand)
    const path = o.sshHostId
      ? sshTerminalWsPath({ hostId: o.sshHostId, cols, rows, cwd: o.cwd }) + '&'
      : `${TERMINAL_WS_PATH}?cols=${cols}&rows=${rows}&cwd=${encodeURIComponent(o.cwd)}&`
    let socket: WorkbenchSocket
    try { socket = open(path + params) } catch { reconnect(); return }
    current = socket
    heartbeat.start()
    socket.onClose(() => { if (current === socket) reconnect() })
    socket.onMessage((raw, binary) => {
      if (current !== socket) return
      heartbeat.noteFrame()
      if (binary) {
        const bytes = new Uint8Array(raw as ArrayBufferLike)
        data.forEach(cb => cb(bytes))
        return
      }
      const msg = JSON.parse(raw as string) as TerminalServerMessage
      if (msg.type === 'exit') finish(msg.exitCode)
      else if (msg.type === 'failure') finish(-1, msg.reason)
      else if (msg.type === 'progress') progress.forEach(cb => cb(msg))
      else if (msg.type === 'snapshot') {
        resume = true
        attempts = 0
        o.onSnapshot(msg.screen, msg.cols, msg.rows)
      } else if (msg.type === 'control') {
        if (msg.writable && !writable) {
          if (conversationId && !params.has('conversationId')) send({ type: 'bind', conversationId })
          send({ type: 'resize', cols, rows })
          initial.forEach(input)
        }
        initial.length = 0
        writable = msg.writable
        o.onControl(msg)
      }
    })
  }
  connect()
  return {
    detach,
    kill() { if (writable) send({ type: 'kill' }); detach() },
    takeover() { send({ type: 'takeover' }) },
    terminate() { if (writable) send({ type: 'kill' }) },
    bindConversation(id) {
      if (conversationId) return
      conversationId = id
      if (writable) send({ type: 'bind', conversationId: id })
    },
    write(chunk) {
      if (closed) return
      if (writable) input(chunk)
      else if (!resume && !attempts) initial.push(chunk)
    },
    resize(c, r) {
      cols = c
      rows = r
      if (writable) send({ type: 'resize', cols, rows })
    },
    stop: o.sshHostId ? undefined : () => { if (writable) send({ type: 'stop' }) },
    onData(cb) { data.add(cb); return () => data.delete(cb) },
    onExit(cb) { exit.add(cb); return () => exit.delete(cb) },
    onProgress(cb) { progress.add(cb); return () => progress.delete(cb) }
  }
}
