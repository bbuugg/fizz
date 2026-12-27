/** 托管单个 magpie 网关进程；只有 exit 才表示停止，日志先按行重组再脱敏。 */
import { spawn, type ChildProcess } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

export type DaemonLogLevel = 'info' | 'warn'
export type DaemonLog = (level: DaemonLogLevel, line: string) => void
export type Translate = (key: string, vars?: Record<string, string | number>) => string
export interface DaemonOptions {
  binary: string
  port: number
  webPort: number
  webUi: boolean
  webKey?: string
}

export function validateDaemonOptions(options: Omit<DaemonOptions, 'binary'>, tr: Translate): void {
  const portValid = (port: number) => Number.isInteger(port) && port >= 1024 && port <= 65535
  if (!portValid(options.port) || (options.webUi && !portValid(options.webPort))) {
    throw new Error(tr('端口必须是 1024–65535 的整数'))
  }
  if (!options.webUi) return
  if (options.port === options.webPort) throw new Error(tr('网关端口与 Web 管理端口不能相同'))
  if (!options.webKey) throw new Error(tr('开启 Web 管理界面前，请先在插件设置中配置固定访问密钥'))
  if (!/^[A-Za-z0-9._~-]{16,}$/.test(options.webKey)) {
    throw new Error(tr('Web 访问密钥至少 16 位，且只能包含字母、数字或 -._~'))
  }
}

interface ProcessState {
  child: ChildProcess
  controller: AbortController
  stopping: boolean
  exited: Promise<void>
  stoppingTask?: Promise<void>
}

export class MagpieDaemon {
  constructor(
    private readonly tr: Translate,
    private readonly onLog?: DaemonLog,
    private readonly onExit?: () => void
  ) {}
  private state: ProcessState | null = null
  private starting: Promise<void> | null = null
  private lastError: string | null = null
  private readonly secrets = new Set<string>()

  get running(): boolean {
    // child.killed 只表示 kill 信号发送成功，不能作为存活依据。
    return this.state !== null
  }
  get pid(): number | null { return this.state?.child.pid ?? null }
  get lastMessage(): string | null { return this.lastError }
  get exitSignal(): AbortSignal | undefined { return this.state?.controller.signal }

  private redact(text: string): string {
    for (const secret of this.secrets) text = text.split(secret).join('[REDACTED]')
    return text
      .replace(/([?&#](?:k|key|token)=)[^\s&#"'<>]+/gi, '$1[REDACTED]')
      .replace(/(MAGPIE_WEB_(?:KEY|RUNKEY)\s*[=:]\s*)\S+/gi, '$1[REDACTED]')
  }
  private log(line: string, level: DaemonLogLevel = 'info'): void {
    const text = this.redact(line).trimEnd()
    if (text) this.onLog?.(level, text.slice(0, 2000))
  }

  start(options: DaemonOptions): Promise<void> {
    if (this.starting) return this.starting
    if (this.state?.stoppingTask) return this.state.stoppingTask.then(() => this.start(options))
    if (this.state) return Promise.resolve()
    this.starting = this.spawnProcess(options).finally(() => { this.starting = null })
    return this.starting
  }

  private async spawnProcess(options: DaemonOptions): Promise<void> {
    this.lastError = null
    if (options.webKey) this.secrets.add(options.webKey)
    try {
      validateDaemonOptions(options, this.tr)
      const args = ['serve']
      if (options.webUi) args.push(`--web=127.0.0.1:${options.webPort}`)
      // 不让宿主的 Magpie 配置（包括随机 run key / 登录方式）成为第二个配置真源。
      const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('MAGPIE_')))
      env.MAGPIE_ADDR = `127.0.0.1:${options.port}`
      if (options.webUi) env.MAGPIE_WEB_KEY = options.webKey!
      const child = spawn(options.binary, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      let resolveExit!: () => void
      const state: ProcessState = { child, controller: new AbortController(), stopping: false, exited: new Promise(resolve => { resolveExit = resolve }) }
      this.state = state
      this.log(`$ ${JSON.stringify(options.binary)} ${args.join(' ')}`)
      const flushers: Array<() => void> = []
      for (const stream of [child.stdout, child.stderr]) {
        const decoder = new StringDecoder('utf8')
        let pending = ''
        let dropping = false
        const consume = (text: string) => {
          for (const piece of text.split(/(?<=[\r\n])/)) {
            if (!piece) continue
            if (!dropping) pending += piece
            // 超长无换行输出直接丢弃整行，不能截断到密钥中间后把残片写出去。
            if (pending.length > 16_384) { pending = ''; dropping = true }
            if (/[\r\n]$/.test(piece)) {
              if (!dropping) this.log(pending)
              pending = ''; dropping = false
            }
          }
        }
        stream?.on('data', (chunk: Buffer) => consume(decoder.write(chunk)))
        flushers.push(() => { consume(decoder.end()); if (!dropping) this.log(pending); pending = '' })
      }
      await new Promise<void>((resolve, reject) => {
        let spawned = false
        child.once('spawn', () => { spawned = true; resolve() })
        child.on('error', error => {
          const message = this.redact(error.message)
          if (this.state === state) this.lastError = message
          this.log(`error: ${message}`, 'warn')
          // 未创建成功不会有 exit，但会有 close；不要留下假存活状态。
          if (!spawned) {
            if (this.state === state) this.state = null
            state.controller.abort(new Error(message))
            resolveExit()
            reject(new Error(message))
          }
        })
        child.once('exit', (code, signal) => {
          if (this.state === state) {
            this.state = null
            if (!state.stopping) {
              this.lastError = this.tr('magpie 退出（code={code}，signal={signal}）', {
                code: code ?? 'null', signal: signal ?? 'null'
              })
              this.log(this.lastError, 'warn')
              try { this.onExit?.() } catch (error) { this.log(String(error), 'warn') }
            }
          }
          state.controller.abort(new Error(this.lastError ?? this.tr('Magpie 已停止')))
          resolveExit()
          if (!spawned) reject(new Error(this.lastError ?? 'magpie exited before spawn'))
        })
        child.once('close', () => { for (const flush of flushers) flush() })
      })
    } catch (error) {
      this.lastError = this.redact(error instanceof Error ? error.message : String(error))
      throw new Error(this.lastError)
    }
  }

  async stop(): Promise<void> {
    // 等待 spawn 的成功或失败，避免 stop 与尚未启动完成的进程交错。
    await this.starting?.catch(() => undefined)
    const state = this.state
    if (!state) return
    if (!state.stoppingTask) {
      state.stopping = true
      state.stoppingTask = this.stopProcess(state)
    }
    return state.stoppingTask
  }

  private async stopProcess(state: ProcessState): Promise<void> {
    const { child } = state
    const kill = (signal: NodeJS.Signals) => { try { child.kill(signal) } catch { /* 由 exit / 超时确认 */ } }
    const timers: ReturnType<typeof setTimeout>[] = []
    try {
      if (process.platform === 'win32' && child.pid) {
        try {
          const killer = spawn('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true })
          // taskkill 自身的 error 必须消费，否则 Windows 缺少它时会成为未处理事件。
          killer.once('error', () => kill('SIGTERM'))
          killer.once('exit', code => { if (code !== 0 && this.state === state) kill('SIGTERM') })
        } catch { kill('SIGTERM') }
      } else kill('SIGTERM')
      timers.push(setTimeout(() => { if (this.state === state) kill('SIGKILL') }, 1_000))
      await Promise.race([
        state.exited,
        new Promise<never>((_, reject) => timers.push(setTimeout(() => reject(new Error(this.tr('停止 Magpie 超时，请检查进程后重试'))), 5_000)))
      ])
    } catch (error) {
      state.stopping = false
      state.stoppingTask = undefined
      this.lastError = error instanceof Error ? error.message : String(error)
      throw error
    } finally { for (const timer of timers) clearTimeout(timer) }
  }
}
