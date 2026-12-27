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
    const webPort = typeof config?.webPort === 'number' && Number.isFinite(config.webPort)
      ? Math.min(65535, Math.max(1024, Math.floor(config.webPort))) : 3430
    const webUi = config?.webUi === true
    const enabled = config?.enabled !== false
    const webKey = typeof config?.webKey === 'string' ? config.webKey.trim() : undefined
    const baseURL = `http://127.0.0.1:${port}/v1`
    const webURL = webUi ? `http://127.0.0.1:${webPort}` : null
    const storageDir = ctx.storage.dir
    const daemon = new MagpieDaemon(tr, (level, line) => {
      if (level === 'warn') ctx.logger.warn(line)
      else ctx.logger.info(line)
    })
    let models: AiModelEntry[] = []
    let installing = false
    let installProgress: InstallProgress | null = null
    let installController: AbortController | null = null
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

    async function probeGateway(): Promise<boolean> {
      try {
        await fetchGatewayModels(baseURL, AbortSignal.timeout(800))
        return true
      } catch {
        return false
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
      daemon.start({ binary: current.path, port, webPort, webUi, webKey })
      await pullModels(8_000)
      return true
    }

    async function performInstall(): Promise<void> {
      if (installing) return
      installing = true
      const controller = new AbortController()
      installController = controller
      let terminal: InstallProgress | null = null
      try {
        if (daemon.running) await daemon.stop()
        const release = await latestRelease(controller.signal)
        controller.signal.throwIfAborted()
        await installRelease({
          release,
          targetDir: dataBinaryDir(storageDir),
          signal: controller.signal,
          onProgress(progress) {
            installProgress = progress
            // done 要等 daemon 接回、模型重新注册、installing 复位后再广播，
            // 否则前端收到 done 立刻刷新状态时会读到旧的 installing=true 并卡在取消按钮。
            if (progress.phase === 'done') {
              terminal = progress
              return
            }
            ctx.stream.emit('download', progress)
          }
        })
        // 下载 / 校验 / 替换阶段结束后不可再取消，避免和启动服务交错。
        installController = null
        if (ctx.disposed) return
        if (enabled) await ensureDaemon()
        registerModels()
      } catch (error) {
        if (controller.signal.aborted) {
          terminal = { phase: 'canceled', version: '', asset: '', bytes: 0, total: 0 }
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        ctx.logger.warn(`[magpie] ${tr('安装失败：{error}', { error: message })}`)
        terminal = {
          phase: 'error', version: '', asset: '', bytes: 0, total: 0, message
        }
      } finally {
        if (installController === controller) installController = null
        installing = false
        if (terminal && !ctx.disposed) {
          installProgress = terminal
          try {
            ctx.stream.emit('download', terminal)
          } catch {
            // 事件通道不可用不影响安装结果
          }
        }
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
        running: daemon.running || await probeGateway(),
        pid: daemon.pid,
        port,
        baseURL,
        webUi,
        webURL,
        managed: daemon.running,
        modelCount: models.length,
        models: models.map(m => m.id),
        installing,
        installProgress,
        lastError: daemon.lastMessage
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
      cancelInstall: () => {
        const controller = installController
        if (!controller || controller.signal.aborted) return { canceled: false }
        controller.abort()
        return { canceled: true }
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
      c.rpc.handle('cancelInstall', handlers.cancelInstall, { timeoutMs: 20_000 })
      c.rpc.handle('start', handlers.start, { timeoutMs: 20_000 })
      c.rpc.handle('stop', handlers.stop, { timeoutMs: 20_000 })
      c.rpc.handle('restart', handlers.restart, { timeoutMs: 20_000 })
      c.rpc.handle('refreshModels', handlers.refreshModels, { timeoutMs: 20_000 })
    })

    return () => {
      installController?.abort()
      unregisterModels?.()
      void daemon.stop()
    }
  }
} satisfies PluginObject<MagpieSettings>
