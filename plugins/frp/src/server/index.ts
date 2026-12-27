/** FRP 面板：复用宿主 RPC / 设置 / 后台任务，不另开管理 HTTP 端口。 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Context, PluginObject } from '@fizz/plugin-sdk/server'
import type { RpcHandlers } from '@fizz/plugin-sdk/rpc'
import { messages } from '../locales'
import type { FrpSettings, InstallProgress, Methods, StatusInfo } from '../shared/types'
import { binaryVersion, compareVersions, latestRelease, resolveBinary } from './binary'
import { createConfig, readSettings, redact } from './config'
import { FrpDaemon } from './daemon'
import { installRelease } from './install'

const exec = promisify(execFile)
export default {
  name: 'frp',
  async apply(ctx: Context, config?: FrpSettings) {
    if (ctx.has('i18n')) ctx.i18n.provide(messages)
    const settings = readSettings(config)
    const safe = (text: string) => redact(text, settings.token)
    const lines: string[] = []
    const log = (text: string) => {
      for (const part of safe(text).split(/\r?\n/)) {
        if (!part.trim()) continue
        const line = part.slice(0, 2000)
        lines.push(line)
        if (lines.length > 400) lines.shift()
        ctx.logger.info(`[frp] ${line}`)
        if (!ctx.disposed) ctx.stream.emit('log', line)
      }
    }
    const daemon = new FrpDaemon(log, safe)
    let runtimeFile: string | null = null
    let installId: string | null = null
    let installProgress: InstallProgress | null = null
    let queue = Promise.resolve()

    function serialized<T>(action: () => Promise<T>): Promise<T> {
      const pending = queue.then(() => {
        if (ctx.disposed) throw new Error('插件已停用')
        return action()
      })
      queue = pending.then(() => {}, () => {})
      return pending
    }
    async function removeRuntime(): Promise<void> {
      if (runtimeFile) { await rm(runtimeFile, { force: true }); runtimeFile = null }
    }
    async function stop(): Promise<void> {
      await daemon.stop()
      await removeRuntime()
    }
    async function start(): Promise<void> {
      if (daemon.running) return
      const content = createConfig(settings)
      const binary = await resolveBinary(ctx.storage.dir, settings.role, settings.binaryPath)
      if (!binary) throw new Error('未找到 FRP 二进制，请先安装或检查自定义路径')
      await removeRuntime()
      const dir = join(ctx.storage.dir, 'runtime')
      await mkdir(dir, { recursive: true, mode: 0o700 })
      if (process.platform !== 'win32') await chmod(dir, 0o700)
      runtimeFile = join(dir, `${settings.role}-${randomUUID()}.json`)
      await writeFile(runtimeFile, content, { mode: 0o600, flag: 'wx' })
      try {
        const args = ['verify', '-c', runtimeFile]
        log(`$ ${JSON.stringify(binary.path)} ${args.map(arg => JSON.stringify(arg)).join(' ')}`)
        await exec(binary.path, args, { timeout: 8_000, maxBuffer: 64 * 1024, windowsHide: true })
        if (ctx.disposed) throw new Error('插件已停用')
        await daemon.start(binary.path, runtimeFile)
      } catch (error) {
        if (!daemon.running) await removeRuntime()
        const message = safe(error instanceof Error ? error.message : String(error))
        log(message)
        throw new Error(message)
      }
    }
    async function status(): Promise<StatusInfo> {
      const binary = await resolveBinary(ctx.storage.dir, settings.role, settings.binaryPath)
      return {
        role: settings.role, running: daemon.running, pid: daemon.pid,
        binaryPath: daemon.binaryPath ?? binary?.path ?? null, binarySource: binary?.source ?? null,
        endpoint: settings.role === 'frpc' ? `${settings.serverAddr}:${settings.serverPort}` : `${settings.bindAddr}:${settings.bindPort}`,
        hasToken: !!settings.token.trim(), proxies: settings.role === 'frpc' ? settings.proxies : [],
        lastError: daemon.lastError, installing: installId !== null, installProgress
      }
    }
    const handlers: RpcHandlers<Methods> = {
      status,
      logs: () => [...lines],
      checkUpdate: async () => {
        const release = await latestRelease()
        const binary = await resolveBinary(ctx.storage.dir, settings.role, settings.binaryPath)
        const currentVersion = binary ? await binaryVersion(binary.path) : null
        return { currentVersion, latestVersion: release.version, asset: release.asset, updateAvailable: compareVersions(currentVersion, release.version) < 0 }
      },
      start: () => serialized(async () => { await start(); return status() }),
      stop: () => serialized(async () => { await stop(); return status() }),
      restart: () => serialized(async () => { await stop(); await start(); return status() }),
      install: async (input) => {
        if (!input || typeof input !== 'object' || !('id' in input) || typeof input.id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.id)) throw new Error('任务 id 非法')
        if (installId) return { started: false }
        const id = input.id
        installId = id
        installProgress = { phase: 'downloading', bytes: 0, total: 0 }
        try {
          await ctx.tasks.start({
            id, kind: 'plugin-download', title: 'FRP',
            async run({ signal, log: taskLog }) {
              let terminal: InstallProgress = { phase: 'done', bytes: 0, total: 0 }
              const taskLine = (text: string) => { taskLog(safe(text)); log(text) }
              try {
                taskLine('GET https://api.github.com/repos/fatedier/frp/releases/latest')
                const release = await latestRelease(signal)
                await installRelease({ release, storageDir: ctx.storage.dir, signal, log: taskLine, report(progress) {
                  installProgress = progress
                  if (!ctx.disposed) ctx.stream.emit('download', progress)
                } })
                terminal = { phase: 'done', bytes: installProgress?.bytes ?? 0, total: installProgress?.total ?? 0 }
              } catch (error) {
                const message = safe(error instanceof Error ? error.message : String(error))
                terminal = { phase: signal.aborted ? 'canceled' : 'error', bytes: 0, total: 0, message }
                taskLine(message)
                throw new Error(message)
              } finally {
                installId = null
                installProgress = terminal
                if (!ctx.disposed) ctx.stream.emit('download', terminal)
              }
            }
          })
        } catch (error) {
          installId = null
          installProgress = null
          throw error
        }
        return { started: true }
      },
      cancelInstall: async () => {
        const id = installId
        if (!id) return { canceled: false }
        await ctx.tasks.cancel(id)
        return { canceled: true }
      }
    }
    ctx.inject(['rpc', 'tasks'], c => {
      for (const method of Object.keys(handlers) as Array<keyof Methods>) {
        // 方法表已静态限定；RPC 边界的 install 输入在处理器里校验。
        c.rpc.handle(method, (payload, call) => handlers[method](payload, call), { timeoutMs: 30_000 })
      }
    })
    if (settings.autoStart) {
      try { await serialized(start) } catch (error) { log(String(error)) }
    }
    return async () => {
      if (installId) await ctx.tasks.cancel(installId)
      await queue
      await stop()
    }
  }
} satisfies PluginObject<FrpSettings>
