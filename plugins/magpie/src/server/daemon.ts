/** 托管单个 magpie 网关进程：启动、日志、退出归因与停止。 */
import { spawn, type ChildProcess } from 'node:child_process'

const MAX_LOGS = 40

export interface DaemonOptions {
  binary: string
  port: number
  webUi: boolean
  webKey?: string
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string

export class MagpieDaemon {
  constructor(private readonly tr: Translate) {}

  private proc: ChildProcess | null = null
  private logs: string[] = []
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

  get recentLogs(): string[] {
    return [...this.logs]
  }

  private log(line: string): void {
    const text = line.trimEnd()
    if (!text) return
    this.logs.push(text.slice(0, 500))
    if (this.logs.length > MAX_LOGS) this.logs.splice(0, this.logs.length - MAX_LOGS)
  }

  start(options: DaemonOptions): void {
    if (this.running) return
    this.stopping = false
    this.lastError = null
    this.logs = []
    const args = ['web', '--no-open', '--addr', `127.0.0.1:${options.port}`]
    if (!options.webUi) args.push('--gateway')
    const env: NodeJS.ProcessEnv = { ...process.env }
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
      this.log(`error: ${error.message}`)
    })
    child.on('exit', (code, signal) => {
      if (this.proc === child) this.proc = null
      if (!this.stopping) {
        this.lastError = this.tr('magpie 退出（code={code}，signal={signal}）', {
          code: code ?? 'null', signal: signal ?? 'null'
        })
        this.log(this.lastError)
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
