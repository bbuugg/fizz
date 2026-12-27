/** Magpie 网关插件：托管 magpie 进程，把 /v1/models 注册为 Fizz 模型配置；二进制由用户点按钮下载。 */
import type { Context, PluginObject } from '@fizz/plugin-sdk/server'
import type { RpcHandlers } from '@fizz/plugin-sdk/rpc'
import type { AiModelEntry } from '@fizz/contracts'
import { messages } from '../locales'
import type { InstallProgress, MagpieSettings, Methods, StatusInfo, UpdateInfo } from '../shared/types'
import { binaryVersion, compareVersions, dataBinaryDir, latestRelease, resolveBinary } from './binary'
import { MagpieDaemon, type Translate } from './daemon'
import { fetchGatewayModels, waitForGateway } from './gateway'
import { installRelease } from './install'

const CONFIG_ID = 'magpie'
const CONFIG_NAME = 'Magpie'
const GATEWAY_KEY = 'magpie'

export default {
  name: 'magpie',
  async apply(ctx: Context, config?: MagpieSettings) {
    if (ctx.has('i18n')) ctx.i18n.provide(messages)
    const tr: Translate = (key, vars) => ctx.has('i18n') ? ctx.i18n.t(key, vars)
      : (messages.zh as Record<string, string>)[key] ?? key
    const port = typeof config?.port === 'number' && Number.isFinite(config.port)
      ? Math.min(65535, Math.max(1024, Math.floor(config.port))) : 3425
    const webUi = config?.webUi === true
    const enabled = config?.enabled !== false
    const webKey = typeof config?.webKey === 'string' ? config.webKey.trim() : undefined
    const baseURL = `http://127.0.0.1:${port}/v1`
    const storageDir = ctx.storage.dir
    const daemon = new MagpieDaemon(tr)
    let models: AiModelEntry[] = []
    let managed = false
    let installing = false
    let installProgress: InstallProgress | null = null
    let unregisterModels: (() => void) | null = null

    /** 模型注册是真源的一份投影：重复注册同 id 会被宿主忽略，先释放旧的再注册。 */
    function registerModels(): void {
      unregisterModels?.()
      unregisterModels = ctx.models.register({
        id: CONFIG_ID,
        name: CONFIG_NAME,
        kind: 'openai-compatible',
        baseURL,
        apiKey: GATEWAY_KEY,
        models
      }, { source: 'magpie' })
      ctx.models.refresh()
    }

    async function pullModels(timeoutMs: number): Promise<AiModelEntry[]> {
      try {
        models = await waitForGateway(baseURL, timeoutMs)
        return models
      } catch (error) {
        ctx.logger.warn(`[magpie] ${tr('无法连接网关：{error}', { error: String(error) })}`)
        return models
      }
    }

    /** 返回 true 表示已有可用网关（既有现成服务，也有刚托管的进程）。 */
    async function ensureDaemon(): Promise<boolean> {
      // 端口上已有可用网关（如系统服务或手动启动的 magpie）时直接接回，不抢端口。
      try {
        models = await fetchGatewayModels(baseURL, AbortSignal.timeout(1_500))
        return true
      } catch { /* 没有现成网关，继续托管 */ }
      const current = await resolveBinary(storageDir, config?.binaryPath)
      if (!current) return false
      daemon.start({ binary: current.path, port, webUi, webKey })
      managed = daemon.running
      await pullModels(8_000)
      return true
    }

    async function performInstall(): Promise<void> {
      if (installing) return
      installing = true
      try {
        if (managed) {
          await daemon.stop()
          managed = false
        }
        const release = await latestRelease()
        await installRelease({
          release,
          targetDir: dataBinaryDir(storageDir),
          onProgress(progress) {
            installProgress = progress
            ctx.stream.emit('download', progress)
          }
        })
        if (ctx.disposed) return
        if (enabled) await ensureDaemon()
        registerModels()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`[magpie] ${tr('安装失败：{error}', { error: message })}`)
        installProgress = {
          phase: 'error', version: '', asset: '', bytes: 0, total: 0, message
        }
        ctx.stream.emit('download', installProgress)
      } finally {
        installing = false
      }
    }

    // 挂载时只接回 / 启动已有二进制，不自动下载；下载完全由用户点按钮触发。
    if (enabled) await ensureDaemon()
    else await pullModels(1_500)

    registerModels()

    async function status(): Promise<StatusInfo> {
      const current = await resolveBinary(storageDir, config?.binaryPath)
      const currentVersion = current ? await binaryVersion(current.path) : null
      return {
        binaryPath: current?.path ?? null,
        binarySource: current?.source ?? null,
        version: currentVersion,
        running: daemon.running,
        pid: daemon.pid,
        port,
        baseURL,
        webUi,
        managed,
        modelCount: models.length,
        models: models.map(m => m.id),
        installing,
        installProgress,
        lastError: daemon.lastMessage,
        logs: daemon.recentLogs
      }
    }

    async function checkUpdate(): Promise<UpdateInfo> {
      const release = await latestRelease()
      const current = await resolveBinary(storageDir, config?.binaryPath)
      const currentVersion = current ? await binaryVersion(current.path) : null
      return {
        currentVersion,
        latestVersion: release.latestVersion,
        asset: release.asset,
        downloadUrl: release.downloadUrl,
        releaseUrl: release.releaseUrl,
        targetDir: dataBinaryDir(storageDir),
        updateAvailable: compareVersions(currentVersion, release.latestVersion) < 0
      }
    }

    async function startDaemon(): Promise<StatusInfo> {
      await ensureDaemon()
      registerModels()
      return status()
    }

    async function stopDaemon(): Promise<StatusInfo> {
      await daemon.stop()
      managed = false
      registerModels()
      return status()
    }

    const handlers: RpcHandlers<Methods> = {
      status,
      checkUpdate,
      install: () => {
        if (!installing) void performInstall()
        return { started: true }
      },
      start: startDaemon,
      stop: stopDaemon,
      restart: async () => { await stopDaemon(); return startDaemon() },
      refreshModels: async () => { await pullModels(5_000); registerModels(); return status() }
    }

    ctx.inject(['rpc'], (c) => {
      c.rpc.handle('status', handlers.status, { timeoutMs: 20_000 })
      c.rpc.handle('checkUpdate', handlers.checkUpdate, { timeoutMs: 20_000 })
      c.rpc.handle('install', handlers.install, { timeoutMs: 20_000 })
      c.rpc.handle('start', handlers.start, { timeoutMs: 20_000 })
      c.rpc.handle('stop', handlers.stop, { timeoutMs: 20_000 })
      c.rpc.handle('restart', handlers.restart, { timeoutMs: 20_000 })
      c.rpc.handle('refreshModels', handlers.refreshModels, { timeoutMs: 20_000 })
    })

    return () => {
      unregisterModels?.()
      void daemon.stop()
    }
  }
} satisfies PluginObject<MagpieSettings>
