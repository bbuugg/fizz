import { Terminal } from '@xterm/headless'
import { SerializeAddon } from '@xterm/addon-serialize'
import type { ConversationTerminal, TerminalServerMessage, TerminalSessionDetail, TerminalSessionList, TerminalSessionSummary } from '@fizz/contracts/agent-api'
import type { TerminalChannelOptions, TerminalChannelSession, TerminalChannelSink } from './channel'
import { readTerminalBufferText } from './screen-text'

type Peer = TerminalChannelSink & { send(message: TerminalServerMessage): void }
export interface Attachment extends TerminalChannelSession {
  detach(): void
  takeover(): void
  bind(conversationId: string): void
  /** 渲染后的终端屏幕文本（退出后返回退出前的最后一屏），供编排层取 worker 结果 */
  screenText(): Promise<string>
}

const DAY = 86_400_000
const MAX_SESSIONS = 20

function validSize(cols: number, rows: number): boolean {
  return Number.isInteger(cols) && cols >= 2 && cols <= 800 &&
    Number.isInteger(rows) && rows >= 1 && rows <= 400
}

/** 传输时只给控制端发原始字节。屏幕不记录 ZMODEM 文件块或握手，快照也不经过客户端嗅探器。 */
class Screen {
  private readonly decoder?: TextDecoder
  readonly term: Terminal
  private readonly serializer = new SerializeAddon()
  private tail = ''
  transferring = false

  constructor(cols: number, rows: number, charset?: string) {
    if (charset === 'gbk') this.decoder = new TextDecoder('gbk')
    this.term = new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true })
    this.term.loadAddon(this.serializer)
  }

  write(data: Buffer): boolean {
    const marker = this.tail + data.toString('latin1')
    this.tail = marker.slice(-8)
    if (/\*\*\x18B0[01]/.test(marker)) this.transferring = true
    if (this.transferring) {
      if (/\*\*\x18B08|\x18{5}/.test(marker)) this.transferring = false
      return false
    }
    this.term.write(this.decoder ? this.decoder.decode(data, { stream: true }) : data)
    return true
  }

  snapshot(peer: Peer): void {
    peer.send({ type: 'snapshot', cols: this.term.cols, rows: this.term.rows, screen: this.serializer.serialize() })
  }
}

class Session {
  private ready = false
  readonly startedAt = Date.now()
  label?: string
  get clientCount(): number { return this.clients.size - this.observers.size }
  get hostId(): string | undefined { return this.workspaceId ? undefined : this.tab.sshHostId }
  get localHostId(): string | undefined { return this.workspaceId ? undefined : this.tab.localHostId }
  get indexed(): boolean { return !!(this.conversationId || this.hostId || this.localHostId) }
  private readonly clients = new Map<Peer, Buffer[] | null>()
  /** 只读观察者（编排层 / 后台脚本）：接收输出与退出，但不算控制端、不参与 owner 选择 */
  private readonly observers = new Set<Peer>()
  private owner?: Peer
  private timer?: ReturnType<typeof setTimeout>
  private ended = false
  private finalScreenText?: Promise<string>
  private readonly screen: Screen
  private readonly proc: TerminalChannelSession

  constructor(
    readonly tab: ConversationTerminal,
    public conversationId: string,
    readonly workspaceId: string,
    cols: number, rows: number,
    create: TerminalChannelOptions['create'],
    private readonly remove: () => void,
    private readonly changed: () => void,
    charset?: string
  ) {
    this.screen = new Screen(cols, rows, charset)
    try {
      this.proc = create({
        onProgress: progress => {
          if (progress.stage === 'ready') {
            this.markReady()
          } else {
            this.clients.forEach((_, peer) => peer.onProgress(progress))
          }
        },
        onData: data => {
          if (this.ended) return
          // 本机即使在无人接入时输出提示符，也要记住就绪。SSH 错误行不是 ready。
          if (!tab.sshHostId) this.markReady()
          const visible = this.screen.write(data)
          this.clients.forEach((pending, peer) => {
            if (!visible && peer !== this.owner) return
            if (pending) pending.push(data)
            else peer.onData(data)
          })
        },
        onExit: code => this.finish(code)
      })
      if (this.ended) throw new Error('终端已退出')
    } catch (error) {
      this.screen.term.dispose()
      throw error
    }
  }

  /**
   * 等 xterm 把已排队的输出解析完后读最终屏幕，再释放终端。
   * NUL 作屏障（与 attach 里同一个写法）：write 是异步解析的，直接读缓冲会拿到旧帧。
   */
  private captureFinalScreenText(): Promise<string> {
    if (!this.finalScreenText) {
      this.finalScreenText = new Promise((resolve) => {
        this.screen.term.write('\x00', () => {
          const text = readTerminalBufferText(this.screen.term)
          this.screen.term.dispose()
          resolve(text)
        })
      })
    }
    return this.finalScreenText
  }

  screenText(): Promise<string> {
    if (this.ended) return this.captureFinalScreenText()
    return new Promise((resolve) => {
      this.screen.term.write('\x00', () => resolve(readTerminalBufferText(this.screen.term)))
    })
  }

  private finish(code: number, killed = false): void {
    if (this.ended) return
    this.ended = true
    clearTimeout(this.timer)
    this.remove()
    // 退出回调仍同步通知；最终屏幕文本在屏障回调里缓存，随后再释放终端
    void this.captureFinalScreenText()
    this.clients.forEach((_, peer) => killed ? peer.onExit(code, true) : peer.onExit(code))
    this.clients.clear()
    this.owner = undefined
  }

  kill(): void {
    if (this.ended) return
    // 关标签 / 停止终端 / 删会话走本机主动结束：带 killed 标记，编排层据此静默取消，不把用户手动停掉的 worker 当失败唤醒主 Agent
    this.finish(-1, true)
    this.proc.kill()
  }

  /** 运行时直接写 PTY（不要求调用方是 owner），给编排 / AgentRuntime 发消息用 */
  writeInput(data: string | Uint8Array): void {
    if (!this.ended) this.proc.write(data)
  }

  get detached(): boolean { return this.clients.size === 0 }

  private markReady(): void {
    if (this.ready || this.ended) return
    this.ready = true
    // 快照屏障内的客户端等 control 下发后再补 ready，否则脚本可能被丢弃。
    this.clients.forEach((pending, peer) => {
      if (!pending) peer.onProgress({ stage: 'ready' })
    })
  }

  private broadcast(): void {
    const writableClients = this.clientCount
    this.clients.forEach((pending, peer) => {
      if (!pending) peer.send({ type: 'control', writable: this.owner === peer, clients: writableClients })
    })
  }

  attach(peer: Peer, observer = false): Attachment {
    clearTimeout(this.timer)
    if (observer) this.observers.add(peer)
    else this.owner ??= peer
    const pending: Buffer[] = []
    this.clients.set(peer, pending)
    // xterm.write 异步解析。NUL 在解析队列里作屏障，之后的字节按 WS 顺序补发一次。
    this.screen.term.write('\x00', () => {
      if (!this.clients.has(peer)) return
      this.screen.snapshot(peer)
      this.clients.set(peer, null)
      this.broadcast()
      if (this.ready) peer.onProgress({ stage: 'ready' })
      pending.forEach(data => peer.onData(data))
    })
    return {
      write: data => { if (peer === this.owner) this.proc.write(data) },
      resize: (cols, rows) => {
        if (peer !== this.owner || !validSize(cols, rows)) return
        const changed = cols !== this.screen.term.cols || rows !== this.screen.term.rows
        this.screen.term.resize(cols, rows)
        this.proc.resize(cols, rows)
        if (changed) this.clients.forEach((queue, other) => {
          if (!queue && other !== peer) other.send({ type: 'grid', cols, rows })
        })
      },
      kill: () => { if (peer === this.owner) this.kill() },
      bind: id => {
        if (peer !== this.owner || this.indexed) return
        this.conversationId = id
        this.changed()
      },
      takeover: () => {
        if (!this.clients.has(peer) || this.observers.has(peer) || this.screen.transferring) return
        this.owner = peer
        this.broadcast()
      },
      screenText: () => this.screenText(),
      detach: () => {
        if (!this.clients.delete(peer)) return
        const wasObserver = this.observers.delete(peer)
        if (this.owner === peer) {
          if (this.screen.transferring) {
            this.screen.transferring = false
            this.proc.write(Buffer.alloc(8, 0x18))
          }
          this.owner = undefined
        }
        if (!wasObserver && this.owner === undefined) {
          this.owner = [...this.clients.keys()].find((candidate) => !this.observers.has(candidate))
        }
        this.broadcast()
        if (!this.clients.size && !this.ended) {
          this.timer = setTimeout(() => this.kill(), this.indexed ? DAY : 60_000)
          this.timer.unref()
        }
      }
    }
  }
}

export class TerminalSessions {
  private readonly sessions = new Map<string, Session>()
  private readonly listeners = new Set<() => void>()

  onChange(listener: () => void): void {
    this.listeners.add(listener)
  }

  private readonly changed = () => this.listeners.forEach(listener => listener())

  /** 全局状态只推索引（统一列表）。草稿无跨端身份，工作目录等详情由会话接口返回。 */
  summary(): TerminalSessionSummary[] {
    const result: TerminalSessionSummary[] = []
    for (const session of this.sessions.values()) {
      const { id } = session.tab
      if (session.conversationId) {
        result.push({ id, kind: 'conversation', ownerId: session.conversationId })
      } else if (session.hostId) {
        result.push({ id, kind: 'ssh', ownerId: session.hostId })
      } else if (session.localHostId) {
        result.push({ id, kind: 'local', ownerId: session.localHostId })
      }
    }
    return result
  }

  rename(id: string, label: string): boolean {
    const session = this.sessions.get(id)
    if (!session?.indexed) return false
    session.label = label.trim().slice(0, 64) || undefined
    return true
  }

  /** 仅保活列表展开时读取；工作目录不进入全局推送。 */
  details(): TerminalSessionList {
    const sessions: TerminalSessionDetail[] = []
    for (const s of this.sessions.values()) {
      if (!s.indexed) continue
      const { id, cwd, shellId } = s.tab
      sessions.push({ id, label: s.label, cwd, shellId: shellId ?? null, startedAt: s.startedAt, clients: s.clientCount })
    }
    return { limit: MAX_SESSIONS, used: this.sessions.size, sessions }
  }

  closeHost(id: string): void {
    for (const session of this.sessions.values()) {
      if (session.tab.sshHostId === id || session.tab.localHostId === id) session.kill()
    }
  }

  /** 结束单条主机 / 本机保活终端（状态栏面板手动停止）；会话终端仍走按会话校验的 close */
  closeHostTerminal(id: string): boolean {
    const session = this.sessions.get(id)
    if (!session || session.conversationId) return false
    if (!session.tab.sshHostId && !session.tab.localHostId) return false
    session.kill()
    return true
  }

  connect(
    url: URL,
    create: TerminalChannelOptions['create'],
    peer: Peer,
    charset?: string,
    options: { observer?: boolean } = {}
  ): Attachment {
    const q = url.searchParams
    const id = q.get('terminalId') ?? ''
    const conversationId = q.get('conversationId') ?? ''
    const workspaceId = q.get('workspaceId') ?? ''
    const cols = Number(q.get('cols'))
    const rows = Number(q.get('rows'))
    const hostId = q.get('hostId') || undefined
    const localHostId = q.get('localHostId') || undefined
    const standalone = !workspaceId
    if (
      !/^term-[a-f0-9]{32}$/.test(id) ||
      !validSize(cols, rows) ||
      (standalone && ((!hostId && !localHostId) || !!conversationId)) ||
      (hostId && localHostId) ||
      (workspaceId && localHostId)
    ) {
      throw new Error('无效的终端参数')
    }
    let session = this.sessions.get(id)
    if (session) {
      if (
        session.workspaceId !== workspaceId ||
        session.conversationId !== conversationId ||
        session.tab.sshHostId !== hostId ||
        session.tab.localHostId !== localHostId
      ) {
        throw new Error('终端不属于当前会话')
      }
    } else {
      if (q.has('resume')) throw new Error('终端已结束或已过期')
      if (this.sessions.size >= MAX_SESSIONS) throw new Error('已达到 20 条保活终端上限，请先关闭不用的终端')
      const tab: ConversationTerminal = {
        id, cwd: q.get('cwd') ?? '', shellId: q.get('shell'),
        containerWorkspaceId: q.get('container') || undefined,
        containerShell: q.get('containerShell') || undefined,
        sshHostId: hostId,
        localHostId,
        ...(q.get('agent') ? { agentId: q.get('agent') ?? undefined } : {})
      }
      session = new Session(tab, conversationId, workspaceId, cols, rows, create, () => {
        if (this.sessions.delete(id) && session?.indexed) this.changed()
      }, this.changed, charset)
      this.sessions.set(id, session)
      if (session.indexed) this.changed()
    }
    return session.attach(peer, options.observer === true)
  }

  list(id: string, workspaceId: string): ConversationTerminal[] {
    return [...this.sessions.values()].filter(s => s.conversationId === id && s.workspaceId === workspaceId).map(s => s.tab)
  }

  close(id: string, workspaceId: string, terminalId: string, options: { force?: boolean } = {}): boolean {
    const session = this.sessions.get(terminalId)
    if (!session || session.conversationId !== id || session.workspaceId !== workspaceId) return false
    // 缺省只回收断线后无人接入的进程（HTTP 误调用不该杀别人正在用的终端）；
    // 用户显式关标签 / 点停止走 `force`，在线终端也立刻结束。
    if (!session.detached && !options.force) return false
    session.kill()
    return true
  }

  closeConversation(id: string): void {
    for (const session of this.sessions.values()) if (session.conversationId === id) session.kill()
  }

  /** 查一条保活终端的归属与会话信息（worker_adopt 校验用） */
  info(id: string): { tab: ConversationTerminal; conversationId: string; workspaceId: string } | undefined {
    const session = this.sessions.get(id)
    if (!session) return undefined
    return { tab: session.tab, conversationId: session.conversationId, workspaceId: session.workspaceId }
  }

  /** 以只读观察者身份接入一条已存在的终端（编排接管手动启动的 agent，不创建新进程） */
  observe(id: string, peer: Peer): Attachment | null {
    const session = this.sessions.get(id)
    if (!session) return null
    return session.attach(peer, true)
  }

  /** 直接往某条保活终端里写输入（编排 / 运行时消息注入） */
  write(id: string, data: string | Uint8Array): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    session.writeInput(data)
    return true
  }

  interrupt(id: string): boolean {
    return this.write(id, '\x03')
  }

  /** 直接结束某条终端（不要求无客户端） */
  kill(id: string): boolean {
    const session = this.sessions.get(id)
    if (!session) return false
    session.kill()
    return true
  }
}

export const terminalSessions = new TerminalSessions()
