/** 只管理本插件创建的进程；退出以 close 为准，不查杀任何外部实例。 */
import { spawn, type ChildProcess } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

export type DaemonLogLevel = 'info' | 'warn'
export type DaemonLog = (level: DaemonLogLevel, line: string) => void

export class FrpDaemon {
  private child: ChildProcess | null = null
  private stopping = false
  lastError: string | null = null
  binaryPath: string | null = null
  constructor(private readonly log: DaemonLog, private readonly safe: (text: string) => string) {}
  get running(): boolean { return this.child !== null }
  get pid(): number | null { return this.child?.pid ?? null }

  async start(binary: string, config: string): Promise<void> {
    if (this.child) return
    this.lastError = null
    this.stopping = false
    const args = ['-c', config]
    this.log('info', `$ ${JSON.stringify(binary)} ${args.map(arg => JSON.stringify(arg)).join(' ')}`)
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    this.binaryPath = binary
    for (const stream of [child.stdout, child.stderr]) {
      const decoder = new StringDecoder('utf8')
      let pending = ''
      let dropping = false
      stream?.on('data', (chunk: Buffer) => {
        let text = decoder.write(chunk)
        if (dropping) {
          const end = text.indexOf('\n')
          if (end < 0) return
          text = text.slice(end + 1)
          dropping = false
        }
        pending += text
        let newline: number
        while ((newline = pending.indexOf('\n')) >= 0) {
          if (newline <= 32 * 1024) this.log('info', pending.slice(0, newline))
          pending = pending.slice(newline + 1)
        }
        // 不拆开尚未换行的 token；超长行整行丢弃，避免分片后绕过脱敏。
        if (pending.length > 32 * 1024) { pending = ''; dropping = true }
      })
      stream?.on('end', () => { pending += decoder.end(); if (!dropping && pending) this.log('info', pending) })
    }
    child.on('error', error => {
      this.lastError = this.safe(error.message)
      this.log('warn', this.lastError)
    })
    child.once('close', (code, signal) => {
      if (this.child !== child) return
      this.child = null
      this.binaryPath = null
      if (!this.stopping && !this.lastError) {
        this.lastError = `FRP 退出（code=${code}, signal=${signal}）`
        this.log('warn', this.lastError)
      }
    })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
  }

  async stop(): Promise<void> {
    const child = this.child
    if (!child) return
    this.stopping = true
    await new Promise<void>((resolve, reject) => {
      const finish = () => { clearTimeout(term); clearTimeout(kill); resolve() }
      child.once('close', finish)
      const term = setTimeout(() => { child.kill('SIGKILL') }, 3_000)
      const kill = setTimeout(() => {
        child.off('close', finish)
        reject(new Error('停止 FRP 超时，进程仍在清理'))
      }, 7_000)
      child.kill('SIGTERM')
    })
  }
}
