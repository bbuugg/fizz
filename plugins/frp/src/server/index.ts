/** FRP 面板：复用宿主 RPC / 设置 / 后台任务，不另开管理 HTTP 端口。 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Context, PluginObject } from '@fizz/plugin-sdk/server'
import type { RpcHandlers } from '@fizz/plugin-sdk/rpc'
import { messages } from '../locales'
import { parseProxies } from '../shared/proxies'
import { ROLES, type Role, type RoleStatus, type FrpSettings, type InstallProgress, type Methods, type StatusInfo } from '../shared/types'
import { binaryVersion, compareVersions, latestRelease, resolveBinary } from './binary'
import { createConfig, readSettings, redact } from './config'
import { FrpDaemon, type DaemonLogLevel } from './daemon'
import { installRelease } from './install'

const exec = promisify(execFile)
export default {
  name: 'frp',
  async apply(ctx: Context, config?: FrpSettings) {
    if (ctx.has('i18n')) ctx.i18n.provide(messages)
    const settings = readSettings(config)
    const hasLegacySettings = (['role', 'autoStart', 'binaryPath', 'token'] as const).some(key => config?.[key] !== undefined)
    const tokens = [...new Set([settings.frpc.token, settings.frps.token, config?.token ?? ''])].sort((a, b) => b.length - a.length)
    const safe = (text: string) => tokens.reduce((value, token) => redact(value, token), text)
    // 日志只进宿主日志（应用日志「插件」页与插件运行日志），不再维护插件内日志面板。
    const log = (text: string, role?: Role, level: DaemonLogLevel = 'info') => {
      for (const part of safe(text).split(/\r?\n/)) {
        if (!part.trim()) continue
        const line = `${role ? `[${role}] ` : ''}${part}`.slice(0, 2000)
        ctx.logger[level](`[frp] ${line}`)
      }
    }
    function runtime(role: Role) {
      return {
        daemon: new FrpDaemon((level, text) => log(text, role, level), safe),
        file: null as string | null,
        queue: Promise.resolve(),
        lastError: null as string | null
      }
    }
    const runtimes = { frpc: runtime('frpc'), frps: runtime('frps') }
    let installId: string | null = null
    let installProgress: InstallProgress | null = null
    let closing = false

    function requestedRole(input: unknown): Role {
      const role = (input as { role?: unknown } | null)?.role
      if (role !== 'frpc' && role !== 'frps') throw new Error('运行模式无效')
      return role
    }
    function serialized<T>(role: Role, action: () => Promise<T>): Promise<T> {
      const state = runtimes[role]
      const pending = state.queue.then(() => {
        if (ctx.disposed || closing) throw new Error('插件已停用')
        return action()
      })
      state.queue = pending.then(() => {}, () => {})
      return pending
    }
    async function removeRuntime(role: Role): Promise<void> {
      const state = runtimes[role]
      if (state.file) { await rm(state.file, { force: true }); state.file = null }
    }
    function failure(role: Role, error: unknown): Error {
      const message = safe(error instanceof Error ? error.message : String(error))
      runtimes[role].lastError = message
      log(message, role, 'warn')
      return new Error(message)
    }
    async function stop(role: Role): Promise<void> {
      try {
        await runtimes[role].daemon.stop()
        await removeRuntime(role)
        runtimes[role].lastError = null
        runtimes[role].daemon.lastError = null
      } catch (error) { throw failure(role, error) }
    }
    async function start(role: Role): Promise<void> {
      const state = runtimes[role]
      if (state.daemon.running) return
      state.lastError = null
      try {
        const selected = settings[role]
        const content = createConfig(selected)
        const binary = await resolveBinary(ctx.storage.dir, role, selected.binaryPath)
        if (!binary) throw new Error('未找到 FRP 二进制，请先安装或检查自定义路径')
        await removeRuntime(role)
        const dir = join(ctx.storage.dir, 'runtime')
        await mkdir(dir, { recursive: true, mode: 0o700 })
        if (process.platform !== 'win32') await chmod(dir, 0o700)
        state.file = join(dir, `${role}-${randomUUID()}.json`)
        await writeFile(state.file, content, { mode: 0o600, flag: 'wx' })
        const args = ['verify', '-c', state.file]
        log(`$ ${JSON.stringify(binary.path)} ${args.map(arg => JSON.stringify(arg)).join(' ')}`, role)
        await exec(binary.path, args, { timeout: 8_000, maxBuffer: 64 * 1024, windowsHide: true })
        if (ctx.disposed || closing) throw new Error('插件已停用')
        await state.daemon.start(binary.path, state.file)
      } catch (error) {
        const reported = failure(role, error)
        if (!state.daemon.running) await removeRuntime(role)
        throw reported
      }
    }
    async function roleStatus(role: Role): Promise<RoleStatus> {
      const selected = settings[role]
      const state = runtimes[role]
      const binary = await resolveBinary(ctx.storage.dir, role, selected.binaryPath)
      let proxies: RoleStatus['proxies'] = []
      let configError: string | null = null
      try { if (role === 'frpc') proxies = parseProxies(selected.proxies) }
      catch (error) { configError = safe(error instanceof Error ? error.message : String(error)) }
      return {
        role, autoStart: selected.autoStart, running: state.daemon.running, pid: state.daemon.pid,
        binaryPath: state.daemon.binaryPath ?? binary?.path ?? null, binarySource: binary?.source ?? null,
        endpoint: role === 'frpc' ? `${selected.serverAddr}:${selected.serverPort}` : `${selected.bindAddr}:${selected.bindPort}`,
        hasToken: !!selected.token.trim(), proxies,
        lastError: state.lastError ?? state.daemon.lastError ?? configError
      }
    }
    async function status(): Promise<StatusInfo> {
      const [frpc, frps] = await Promise.all(ROLES.map(roleStatus))
      return { frpc, frps, hasLegacySettings, installing: installId !== null, installProgress }
    }
    function control(input: unknown, method: 'start' | 'stop' | 'restart') {
      const role = requestedRole(input)
      return serialized(role, async () => {
        if (method !== 'start') await stop(role)
        if (method !== 'stop') await start(role)
        return roleStatus(role)
      })
    }
    const handlers: RpcHandlers<Methods> = {
      status,
      checkUpdate: async () => {
        const release = await latestRelease()
        const versions = await Promise.all(ROLES.map(async role => {
          const binary = await resolveBinary(ctx.storage.dir, role, settings[role].binaryPath)
          return binary ? binaryVersion(binary.path) : null
        }))
        const currentVersions = { frpc: versions[0], frps: versions[1] }
        return { currentVersions, latestVersion: release.version, asset: release.asset, updateAvailable: versions.some(version => compareVersions(version, release.version) < 0) }
      },
      start: input => control(input, 'start'),
      stop: input => control(input, 'stop'),
      restart: input => control(input, 'restart'),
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
              const taskLine = (text: string, level: DaemonLogLevel = 'info') => { taskLog(safe(text)); log(text, undefined, level) }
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
                taskLine(message, signal.aborted ? 'info' : 'warn')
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
        // 方法表已静态限定；RPC 边界的任务 id 和进程角色在处理器里校验。
        c.rpc.handle(method, (payload, call) => handlers[method](payload, call), { timeoutMs: 30_000 })
      }
    })
    // 先启动本机服务端；任一端失败都不能阻止另一端自动启动。
    for (const role of ['frps', 'frpc'] as const) {
      if (settings[role].autoStart) {
        try { await serialized(role, () => start(role)) } catch (error) { log(String(error), role, 'warn') }
      }
    }
    return async () => {
      closing = true
      // 即便某个清理失败，也必须尝试停止另一端和取消共享下载。
      const results = await Promise.allSettled([
        ...(installId ? [ctx.tasks.cancel(installId)] : []),
        ...ROLES.map(async role => { await runtimes[role].queue; await stop(role) })
      ])
      const failure = results.find(result => result.status === 'rejected')
      if (failure?.status === 'rejected') throw failure.reason
    }
  }
} satisfies PluginObject<FrpSettings>
