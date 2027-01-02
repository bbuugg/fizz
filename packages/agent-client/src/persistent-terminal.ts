import { TERMINAL_WS_PATH, sshTerminalWsPath } from '@fizz/workspace/terminal-paths'
import type { SshConnectProgress, TerminalServerMessage } from '@fizz/workspace'
import type { TerminalOpenOptions, TerminalProcess, WorkbenchSocket } from './host'
import { createManagedSocket } from './managed-socket'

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
  onGrid?(cols: number, rows: number): void
  onInputOverflow?(): void
  onControl(state: TerminalControl | null): void
}

/** 桌面 IPC 桥与浏览器共用重连策略。只缓存新建时的输入，断线期间不重放按键。 */
export function connectTerminal(o: PersistentOptions, open: (path: string) => WorkbenchSocket): TerminalProcess {
  const data = new Set<(chunk: Uint8Array) => void>()
  const exit = new Set<(code: number, reason?: string) => void>()
  const progress = new Set<(event: SshConnectProgress) => void>()
  const initial: (string | Uint8Array)[] = []
  let { conversationId, cols, rows, resume } = o
  // 是否允许暂存取决于本次是否新建，不能被 snapshot 对下次连接的 resume 标记改变。
  const initiallyCreating = !o.resume
  let firstConnection = true
  let shellReady = !o.sshHostId
  let controlKnown = false
  let queuedSize = 0
  let overflowed = false
  function clearInitial() {
    initial.length = 0
    queuedSize = 0
  }
  function flushInitial() {
    if (!writable || !shellReady) return
    initial.forEach(input)
    clearInitial()
  }
  let boundAtOpen = false
  let writable = false
  let closed = false
  const send = (message: import('@fizz/workspace').TerminalClientMessage) => connection.current?.send(JSON.stringify(message))
  const input = (chunk: string | Uint8Array) => {
    if (typeof chunk === 'string') send({ type: 'input', data: chunk })
    else connection.current?.send(chunk)
  }
  function detach() {
    closed = true
    clearInitial()
    connection.close()
  }
  function finish(code: number, reason?: string) {
    detach()
    o.onControl(null)
    exit.forEach(cb => cb(code, reason))
  }
  function connect() {
    boundAtOpen = !!conversationId
    const params = new URLSearchParams({ terminalId: o.terminalId, workspaceId: o.workspaceId })
    if (conversationId) params.set('conversationId', conversationId)
    if (resume) params.set('resume', '1')
    if (o.shellId) params.set('shell', o.shellId)
    if (o.localHostId) params.set('localHostId', o.localHostId)
    if (o.containerWorkspaceId) params.set('container', o.containerWorkspaceId)
    if (o.containerShell) params.set('containerShell', o.containerShell)
    if (o.agentId) params.set('agent', o.agentId)
    if (!resume && o.prompt) params.set('prompt', o.prompt)
    // 接回只引用已有进程，不能再携带一次性启动输入。
    if (!resume && o.args?.length) params.set('args', JSON.stringify(o.args))
    if (!resume && o.autoCommand) params.set('auto', o.autoCommand)
    const path = o.sshHostId
      ? sshTerminalWsPath({ hostId: o.sshHostId, cols, rows, cwd: o.cwd }) + '&'
      : `${TERMINAL_WS_PATH}?cols=${cols}&rows=${rows}&cwd=${encodeURIComponent(o.cwd)}&`
    return open(path + params)
  }
  const connection = createManagedSocket({
    open: connect,
    probeOnResume: true,
    onRetry() {
      firstConnection = false
      resume = true
      clearInitial()
      shellReady = !o.sshHostId
      controlKnown = false
      writable = false
      o.onControl('reconnecting')
    },
    onMessage(raw, binary, ready) {
      if (binary) {
        const bytes = new Uint8Array(raw as ArrayBufferLike)
        data.forEach(cb => cb(bytes))
        return
      }
      const msg = JSON.parse(raw as string) as TerminalServerMessage
      if (msg.type === 'exit') finish(msg.exitCode)
      else if (msg.type === 'failure') finish(-1, msg.reason)
      else if (msg.type === 'grid') {
        if (!writable) o.onGrid?.(msg.cols, msg.rows)
      } else if (msg.type === 'progress') {
        if (msg.stage === 'ready') {
          shellReady = true
          flushInitial()
        }
        progress.forEach(cb => cb(msg))
      } else if (msg.type === 'snapshot') {
        resume = true
        ready()
        o.onSnapshot(msg.screen, msg.cols, msg.rows)
      } else if (msg.type === 'control') {
        // 接管时先让面板量出本端最新尺寸，再发一次 resize，避免先发旧网格。
        o.onControl(msg)
        if (msg.writable && !writable) {
          if (conversationId && !boundAtOpen) send({ type: 'bind', conversationId })
          send({ type: 'resize', cols, rows })
        }
        controlKnown = true
        writable = msg.writable
        if (!writable) clearInitial()
        else flushInitial()
      }
    }
  })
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
      if (writable && shellReady) input(chunk)
      else if (!overflowed && firstConnection && (writable || (!controlKnown && initiallyCreating))) {
        // 整段拒绝超限输入，避免只执行粘贴命令的前半段。
        if (queuedSize + chunk.length > 64 * 1024 || initial.length >= 1024) {
          clearInitial()
          overflowed = true
          o.onInputOverflow?.()
          return
        }
        initial.push(chunk)
        queuedSize += chunk.length
      }
    },
    resize(c, r) {
      cols = c
      rows = r
      if (writable) send({ type: 'resize', cols, rows })
    },
    onData(cb) { data.add(cb); return () => data.delete(cb) },
    onExit(cb) { exit.add(cb); return () => exit.delete(cb) },
    onProgress(cb) { progress.add(cb); return () => progress.delete(cb) }
  }
}
