/** Magpie 网关插件：进程操作串行，下载登记宿主后台任务，配置密钥只留在服务端。 */
import type { Context, PluginObject } from '@fizz/plugin-sdk/server'
import type { RpcHandlers } from '@fizz/plugin-sdk/rpc'
import type { AiModelEntry } from '@fizz/workspace/model-settings'
import { messages } from '../locales'
import type { InstallProgress, MagpieSettings, Methods, StatusInfo, UpdateInfo } from '../shared/types'
import { binaryVersion, compareVersions, dataBinaryDir, latestRelease, resolveBinary } from './binary'
import { MagpieDaemon, validateDaemonOptions, type Translate } from './daemon'
import { fetchGatewayModels, waitForGateway } from './gateway'
import { installRelease } from './install'

export default {
  name: 'magpie',
  async apply(ctx: Context, config?: MagpieSettings) {
    if (ctx.has('i18n')) ctx.i18n.provide(messages)
    const tr: Translate = (key, vars) => {
      if (ctx.has('i18n')) return ctx.i18n.t(key, vars)
      const template = (messages.zh as Record<string, string>)[key] ?? key
      return template.replace(/\{(\w+)\}/g, (match, name: string) => String(vars?.[name] ?? match))
    }
    // 无效值不夹取、不取整；启动时明确报错，避免实际端口与设置不一致。
    const port = config?.port ?? 3425
    const webPort = config?.webPort ?? 3430
    const webUi = config?.webUi === true
    const enabled = config?.enabled !== false
    const webKey = config?.webKey
    const launch = { port, webPort, webUi, webKey }
    const baseURL = `http://127.0.0.1:${port}/v1`
    const webURL = webUi ? `http://127.0.0.1:${webPort}` : null
    const storageDir = ctx.storage.dir
    const lifetime = new AbortController()
    const daemon = new MagpieDaemon(tr, (level, line) => ctx.logger[level](line), () => clearModels())
    let models: AiModelEntry[] = []
    let lastError: string | null = null
    let installing = false
    let installTaskId: string | null = null
    let installProgress: InstallProgress | null = null
    let unregisterModels: (() => void) | null = null
    let operations: Promise<unknown> = Promise.resolve()
    let versionCache: { path: string; checkedAt: number; value: Promise<string | null> } | null = null

    function errorMessage(error: unknown): string {
      let text = error instanceof Error ? error.message : String(error)
      if (webKey) text = text.split(webKey).join('[REDACTED]')
      return text.replace(/([?&#](?:k|key|token)=)[^\s&#"'<>]+/gi, '$1[REDACTED]')
    }
    function recordError(error: unknown): Error {
      lastError = errorMessage(error)
      ctx.logger.warn(`[magpie] ${lastError}`)
      return new Error(lastError)
    }
    function alive(): void {
      lifetime.signal.throwIfAborted()
      if (ctx.disposed) throw new Error(tr('插件已停止'))
    }
    function registerModels(): void {
      unregisterModels?.(); unregisterModels = null
      if (ctx.disposed || lifetime.signal.aborted) return
      if (models.length) unregisterModels = ctx.models.register({
        id: 'magpie', name: 'Magpie', kind: 'openai-compatible', baseURL, apiKey: 'magpie', models
      }, { source: 'magpie' })
      ctx.models.refresh()
    }
    function clearModels(): void { models = []; registerModels() }
    function enqueue<T>(run: () => Promise<T>): Promise<T> {
      const task = operations.then(() => { alive(); return run() })
      operations = task.catch(() => undefined)
      return task
    }
    function mutate<T>(run: () => Promise<T>): Promise<T> {
      if (installing) return Promise.reject(new Error(tr('正在安装 Magpie，请等待完成或先取消')))
      return enqueue(async () => {
        try { const result = await run(); lastError = null; return result }
        catch (error) { throw recordError(error) }
      })
    }
    async function currentVersion(path: string | undefined): Promise<string | null> {
      if (!path) return null
      if (versionCache?.path !== path || Date.now() - versionCache.checkedAt > 60_000) {
        versionCache = { path, checkedAt: Date.now(), value: binaryVersion(path, lifetime.signal) }
      }
      return versionCache.value
    }
    async function pullModels(timeoutMs: number, signal = lifetime.signal): Promise<void> {
      try {
        const next = await waitForGateway(baseURL, timeoutMs, signal)
        alive(); models = next
      } catch (error) { clearModels(); throw error }
    }
    async function probeGateway(): Promise<boolean> {
      try {
        await fetchGatewayModels(baseURL, AbortSignal.any([lifetime.signal, AbortSignal.timeout(800)]))
        return true
      } catch { return false }
    }
    async function ensureDaemon(signal = lifetime.signal): Promise<void> {
      alive(); signal.throwIfAborted()
      validateDaemonOptions(launch, tr)
      const readinessSignal = () => daemon.exitSignal ? AbortSignal.any([signal, daemon.exitSignal]) : signal
      if (daemon.running) { await pullModels(8_000, readinessSignal()); return }
      try {
        models = await fetchGatewayModels(baseURL, AbortSignal.any([signal, AbortSignal.timeout(1_500)]))
        alive(); signal.throwIfAborted()
        return // 只接回现有网关，不冒领它的进程，也不修改它的 Web key。
      } catch { alive(); signal.throwIfAborted() }
      const current = await resolveBinary(storageDir, config?.binaryPath)
      alive(); signal.throwIfAborted()
      if (!current) throw new Error(tr('未找到 Magpie 二进制，请先安装或检查自定义路径'))
      await daemon.start({ ...launch, binary: current.path })
      try {
        alive(); signal.throwIfAborted()
        await pullModels(8_000, readinessSignal())
        if (!daemon.running) throw new Error(daemon.lastMessage ?? tr('Magpie 在就绪前已退出'))
      } catch (error) {
        await daemon.stop()
        clearModels()
        throw error
      }
    }
    async function status(): Promise<StatusInfo> {
      let current: Awaited<ReturnType<typeof resolveBinary>> = null
      try { current = await resolveBinary(storageDir, config?.binaryPath) }
      catch (error) { recordError(error) }
      const running = daemon.running || await probeGateway()
      if (!running && models.length) clearModels()
      return {
        binaryPath: current?.path ?? null, binarySource: current?.source ?? null,
        version: await currentVersion(current?.path), running, managed: daemon.running, pid: daemon.pid,
        port, baseURL, webUi, webURL,
        webKeyConfigured: typeof webKey === 'string' && /^[A-Za-z0-9._~-]{16,}$/.test(webKey),
        modelCount: models.length, models: models.map(m => m.id), installing, installProgress,
        lastError: lastError ?? daemon.lastMessage
      }
    }
    async function stopDaemon(): Promise<void> {
      await daemon.stop()
      clearModels()
    }
    function report(progress: InstallProgress): void {
      installProgress = progress
      if (!ctx.disposed && !lifetime.signal.aborted) {
        try { ctx.stream.emit('download', progress) }
        catch { /* 订阅断开不能让下载失败或绕过清理。 */ }
      }
    }
    async function performInstall(taskSignal: AbortSignal, log: (line: string) => void): Promise<void> {
      const signal = AbortSignal.any([taskSignal, lifetime.signal])
      const wasRunning = daemon.running
      let terminal: InstallProgress = { phase: 'error', version: '', asset: '', bytes: 0, total: 0 }
      try {
        signal.throwIfAborted()
        log(tr('检查 Magpie 发布版本'))
        const release = await latestRelease(signal)
        signal.throwIfAborted()
        if (daemon.running) { log(tr('停止托管的 Magpie 进程')); await stopDaemon() }
        await installRelease({
          release, targetDir: dataBinaryDir(storageDir), signal,
          onProgress(progress) {
            if (progress.phase === 'done') { terminal = progress; return }
            if (progress.phase === 'error') return // 统一在清理 / 恢复后发终态。
            if (progress.phase !== installProgress?.phase) log(`[magpie] ${progress.phase}: ${progress.asset}`)
            report(progress)
          }
        })
        versionCache = null
        alive(); signal.throwIfAborted()
        if (enabled) { log(tr('启动并连接 Magpie 网关')); await ensureDaemon(signal) }
        registerModels()
        lastError = null
      } catch (error) {
        const message = errorMessage(error)
        terminal = { phase: signal.aborted ? 'canceled' : 'error', version: '', asset: '', bytes: 0, total: 0,
          ...(signal.aborted ? {} : { message }) }
        if (!signal.aborted) recordError(error)
        log(signal.aborted ? tr('已取消下载') : message)
        // 下载失败 / 取消不能把原来托管中的网关永久关掉；卸载时则绝不重启。
        if (wasRunning && !daemon.running && !ctx.disposed && !lifetime.signal.aborted) {
          try { log(tr('恢复原有 Magpie 网关')); await ensureDaemon(); registerModels() }
          catch (restoreError) { recordError(restoreError) }
        }
        if (!signal.aborted) throw new Error(message)
      } finally {
        installing = false; installTaskId = null
        report(terminal)
      }
    }

    // 在任何异步启动之前登记清理；宿主必须等进程真正停止后才能挂载下一份实例。
    ctx.effect(() => async () => {
      lifetime.abort(new Error(tr('插件已停止')))
      try { if (installTaskId) await ctx.tasks.cancel(installTaskId) }
      finally {
        await operations
        unregisterModels?.(); unregisterModels = null
        await daemon.stop()
      }
    })

    try {
      await enqueue(async () => {
        if (enabled) await ensureDaemon()
        else await pullModels(1_500)
        registerModels()
      })
    } catch (error) { if (!ctx.disposed) recordError(error) }
    if (ctx.disposed) return

    const handlers: RpcHandlers<Methods> = {
      status,
      checkUpdate: async (): Promise<UpdateInfo> => {
        const release = await latestRelease(lifetime.signal)
        const current = await resolveBinary(storageDir, config?.binaryPath)
        const version = await currentVersion(current?.path)
        return {
          currentVersion: version, latestVersion: release.latestVersion, asset: release.asset,
          downloadUrl: release.downloadUrl, releaseUrl: release.releaseUrl, targetDir: dataBinaryDir(storageDir),
          updateAvailable: compareVersions(version, release.latestVersion) < 0
        }
      },
      install: async input => {
        alive()
        if (installing) return { started: false }
        const id = input && typeof input === 'object' && 'id' in input && typeof input.id === 'string' ? input.id : ''
        if (!/^[a-zA-Z0-9-]{8,80}$/.test(id)) throw new Error(tr('安装任务 id 非法'))
        installing = true; installTaskId = id; installProgress = null
        try {
          await ctx.tasks.start({
            id, kind: 'magpie-install', title: tr('安装 / 更新 Magpie'),
            run: ({ signal, log }) => enqueue(() => performInstall(signal, log))
          })
        } catch (error) { installing = false; installTaskId = null; throw recordError(error) }
        return { started: true }
      },
      cancelInstall: async () => {
        const id = installTaskId
        if (!id) return { canceled: false }
        await ctx.tasks.cancel(id)
        return { canceled: true }
      },
      start: () => mutate(async () => { await ensureDaemon(); registerModels(); lastError = null; return status() }),
      stop: () => mutate(async () => { await stopDaemon(); lastError = null; return status() }),
      restart: () => mutate(async () => {
        // 非托管实例无法被插件重启，不能把“重新连接”谎报成“重启成功”。
        if (!daemon.running && await probeGateway()) throw new Error(tr('无法重启非托管网关，请在启动它的位置操作'))
        await stopDaemon(); await ensureDaemon(); registerModels(); lastError = null; return status()
      }),
      refreshModels: () => mutate(async () => { await pullModels(5_000); registerModels(); lastError = null; return status() })
    }
    ctx.inject(['rpc'], c => {
      for (const name of Object.keys(handlers) as Array<keyof Methods>) {
        // 所有方法共用相同的 RPC 超时；处理器类型在上面的映射上逐一校验。
        c.rpc.handle(name, handlers[name] as (input: unknown) => Promise<unknown>, { timeoutMs: 20_000 })
      }
    })
  }
} satisfies PluginObject<MagpieSettings>
