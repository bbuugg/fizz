/** 托管单个 magpie 网关进程：启动、日志、退出归因与停止。 */
import { spawn, type ChildProcess } from 'node:child_process'

export type DaemonLogLevel = 'info' | 'warn'
export type DaemonLog = (level: DaemonLogLevel, line: string) => void

export interface DaemonOptions {
  binary: string
  /** 网关（OpenAI 兼容接口）端口 */
  port: number
  /** Web 管理页面端口（与网关端口分开） */
  webPort: number
  webUi: boolean
  webKey?: string
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string

export class MagpieDaemon {
  constructor(
    private readonly tr: Translate,
    private readonly onLog?: DaemonLog
  ) {}

  private proc: ChildProcess | null = null
  private lastError: string | null = null
  private stopping = false

  get running(): boolean {
    return !!this.proc && this.proc.exitCode === null && !this.proc.killed
  }

  get pid(): number | null {
    return this.running ? this.proc?.pid ?? null : null
  }

  get lastMessage(): string | null {
    return this.lastError
  }

  private log(line: string, level: DaemonLogLevel = 'info'): void {
    const text = line.trimEnd()
    if (!text) return
    this.onLog?.(level, text.slice(0, 500))
  }

  start(options: DaemonOptions): void {
    if (this.running) return
    this.stopping = false
    this.lastError = null
    // `magpie serve` 只跑网关；`--web=host:port` 额外托管 Web 页面（默认 3430，与网关端口分开）。
    // 网关监听地址由 MAGPIE_ADDR 指定，否则会沿用 magpie 自己 Settings 里的网关端口。
    const args = ['serve']
    if (options.webUi) args.push(`--web=127.0.0.1:${options.webPort}`)
    const env: NodeJS.ProcessEnv = { ...process.env, MAGPIE_ADDR: `127.0.0.1:${options.port}` }
    if (options.webUi && options.webKey && options.webKey.length >= 16) env.MAGPIE_WEB_KEY = options.webKey
    let child: ChildProcess
    try {
      child = spawn(options.binary, args, {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
      })
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      return
    }
    this.proc = child
    this.log(`$ ${options.binary} ${args.join(' ')}`)
    child.stdout?.on('data', (chunk: Buffer) => this.log(chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => this.log(chunk.toString('utf8')))
    child.on('error', (error) => {
      if (this.proc === child) {
        this.proc = null
        this.lastError = error.message
      }
      this.log(`error: ${error.message}`, 'warn')
    })
    child.on('exit', (code, signal) => {
      if (this.proc === child) this.proc = null
      if (!this.stopping) {
        this.lastError = this.tr('magpie 退出（code={code}，signal={signal}）', {
          code: code ?? 'null', signal: signal ?? 'null'
        })
        this.log(this.lastError, 'warn')
      }
    })
  }

  async stop(): Promise<void> {
    const child = this.proc
    if (!child || child.exitCode !== null) {
      this.proc = null
      return
    }
    this.stopping = true
    this.proc = null
    const pid = child.pid
    if (pid) {
      if (process.platform === 'win32') {
        try {
          spawn('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true })
        } catch { /* 进程可能已经退出 */ }
      } else {
        try { child.kill('SIGTERM') } catch { /* 已经退出 */ }
        await new Promise<void>(resolve => {
          if (child.exitCode !== null) return resolve()
          const timer = setTimeout(() => {
            try { child.kill('SIGKILL') } catch { /* 已经退出 */ }
            resolve()
          }, 1_000)
          timer.unref()
          child.once('exit', () => { clearTimeout(timer); resolve() })
        })
      }
    }
  }
}
