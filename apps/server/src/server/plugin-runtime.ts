/**
 * 插件服务端半的**长驻运行时**。
 *
 * 以前每次 `invokePluginRpc` 都现挂一次插件、调用完立即 dispose：对纯查询没问题，但
 * 插件一旦持有跨调用状态（进行中的 HTTP 请求、WebSocket 中继连接、事件订阅），
 * 每次 RPC 结束就回收 effect 会让这些资源失去归属；插件停用 / 改源码时也没有统一清理。
 *
 * 这里按 `pluginId` 缓存**全局唯一**的运行时（不按工作区区分；工作区 / 语言 / 会话证据由调用期上下文提供）：
 * - 源码指纹或设置值变化 → 自动重建（旧连接统一关掉）；
 * - 插件被停用 / 删除 / 卸载 / 改配置 → 显式 `invalidatePluginRuntime`；
 * - 所有长驻服务（tools / prompt / hooks / models / rpc / ws / storage / stream）
 *   都在这里提供，插件不需要关心当前是 RPC 挂载还是 WS 挂载。
 */
import {
  createAppContext,
  createManagedTasks,
  HooksService,
  I18nService,
  LocaleService,
  ModelsService,
  PluginDataTransferService,
  PluginStorageService,
  PluginStreamService,
  PluginWsService,
  PromptService,
  RpcService,
  SpeechService,
  TtsService,
  ToolsService,
  TraceService,
  WorkspaceService,
  SessionsService,
  type Context,
  type Fork,
  type PluginDescriptor,
  type PluginObject,
  type PluginTasksService,
  type PluginTurnsService
} from '@fizz/plugin'
import { loadPluginDescriptor, withDeadline, pluginBreaker, stopPluginProcesses } from '@fizz/plugin/loader'
import { domain, emitServerEvent } from './state'
import { createPluginDiagnostics } from './plugin-diagnostics'
import { discoverServerPlugins, invalidatePluginRegistry, pluginDataDir, pluginRegistryGeneration, serverRevision, withRuntimeConfig } from './plugin-roots'
import { pluginMountBlocked, PluginLifecycle } from './plugin-lifecycle'
import { createHostSessionsBridge } from './plugin-sessions-bridge'
import { cancelPluginTasks, createPluginTasksService } from './plugin-tasks'
import { createPluginTurnsService } from './plugin-turns'
import { invalidateSpeechProviders } from './speech/providers'
import { invalidateTtsProviders } from './tts/providers'
import { invalidatePluginModels, refreshPluginModels } from './plugin-models'

export interface PluginRuntime {
  diagnostics: ReturnType<typeof createPluginDiagnostics>
  key: string
  pluginId: string
  fingerprint: string
  descriptor: PluginDescriptor
  ctx: Context
  fork: Fork
  tools: ToolsService
  prompt: PromptService
  hooks: HooksService
  models: ModelsService
  dataTransfer: PluginDataTransferService
  rpc: RpcService
  ws: PluginWsService
  speech: SpeechService
  tts: TtsService
  tasks: PluginTasksService & { close(): Promise<void> }
  turns: PluginTurnsService
  activity: { calls: number; failures: number; active: number; lastMs?: number; timer?: ReturnType<typeof setTimeout> }
}

const lifecycle = new PluginLifecycle<PluginRuntime>()
const stopping = new Map<string, number>()

export function pluginRuntimeStatus(id: string) {
  const entry = lifecycle.get(id)
  const activity = entry?.value.activity
  const state = stopping.has(id) || pluginMountBlocked(id) ? 'stopping' : entry?.value.fork.ctx.disposed ? 'failed' : lifecycle.state(id)
  return { state, started: entry?.started, mountMs: entry?.mountMs, calls: activity?.calls ?? 0,
    failures: activity?.failures ?? 0, active: activity?.active ?? 0, lastMs: activity?.lastMs }
}

function scheduleIdle(runtime: PluginRuntime) {
  const ms = runtime.descriptor.manifest.idleTimeoutMs
  const activity = runtime.activity
  clearTimeout(activity.timer)
  if (!ms || activity.active || lifecycle.get(runtime.pluginId)?.value !== runtime) return
  activity.timer = setTimeout(() => {
    if (!activity.active && lifecycle.get(runtime.pluginId)?.value === runtime) {
      void lifecycle.stop(runtime.pluginId, disposeRuntime).catch(err => console.warn('[plugin] idle cleanup', err))
    }
  }, ms)
  activity.timer.unref?.()
}

export async function trackPluginRpc<T>(runtime: PluginRuntime, method: string, run: () => Promise<T>): Promise<T> {
  const activity = runtime.activity
  clearTimeout(activity.timer)
  activity.calls++
  activity.active++
  const start = Date.now()
  try { return await runtime.diagnostics.trace('rpc', run, method) }
  catch (error) { activity.failures++; throw error }
  finally {
    activity.lastMs = Date.now() - start
    activity.active--
    scheduleIdle(runtime)
  }
}

export async function pluginRuntimeFingerprint(descriptor: PluginDescriptor): Promise<string> {
  const source = await serverRevision(descriptor)
  const values = domain.pluginValuesFingerprint(descriptor.id)
  return `${source}|${values}`
}

async function disposeRuntime(entry: PluginRuntime): Promise<void> {
  clearTimeout(entry.activity.timer)
  try {
    entry.ws.closeAll()
  } catch {
    // 清理失败不影响后续回收
  }
  // 运行时重建 / 插件停用或卸载：该插件启动的后台任务不能继续用旧上下文跑
  // 当前轮可能正在 getPluginRuntime 里触发指纹重挂，不能循环等待该轮结束。
  // 先封住旧调度器并排空在途写入，残留 running 记录由新实例恢复成 paused。
  void cancelPluginTasks(entry.pluginId).catch(() => undefined)
  await entry.tasks.close()
  await entry.fork.dispose().catch(() => undefined)
  await entry.ctx.dispose().catch(() => undefined)
}

/** 作废某个插件（或全部）的长驻运行时；停用 / 卸载 / 改设置后调用 */
export async function invalidatePluginRuntime(pluginId?: string, options?: { restart?: boolean; strict?: boolean }): Promise<void> {
  invalidatePluginRegistry()
  const ids = pluginId ? [pluginId] : [...lifecycle.ids()]
  for (const id of ids) stopping.set(id, (stopping.get(id) ?? 0) + 1)
  try {
    const stops = ids.map(id => lifecycle.stop(id, disposeRuntime))
    pluginBreaker.reset(pluginId)
    stopPluginProcesses(pluginId)
    const results = await Promise.allSettled([...stops, cancelPluginTasks(pluginId)])
    const failure = results.find(result => result.status === 'rejected')
    if (failure) throw failure.reason
  } finally {
    for (const id of ids) {
      const remaining = (stopping.get(id) ?? 1) - 1
      if (remaining) stopping.set(id, remaining)
      else stopping.delete(id)
    }
  }
  // 所有插件能力清单（模型 / 语音识别 / 语音合成）共用这一个失效入口，路由不再手工三连。
  invalidatePluginModels()
  invalidateSpeechProviders(pluginId)
  invalidateTtsProviders(pluginId)
  // 声明了 manifest.eager 的常驻插件（任意 id）：配置改变或停用时按同一通用声明重挂 / 摘除，
  // 不等下一次打开插件页面。动态 import 避免与 plugin-observability 形成静态环。
  // 覆盖安装先释放旧目录，等新目录就绪或旧目录恢复后才允许重挂。
  if (options?.restart === false) return
  const { refreshEagerPlugins } = await import('./plugin-observability')
  await refreshEagerPlugins(pluginId, options)
}

async function mountRuntime(
  descriptor: PluginDescriptor,
  fingerprint: string
): Promise<PluginRuntime> {
  const [withConfig] = withRuntimeConfig([descriptor])
  const config = withConfig.config
  const diagnostics = createPluginDiagnostics(descriptor.id, config, descriptor.manifest.settings,
    domain.pluginSettingStates(descriptor.id).secretIds)
  const plugin = await diagnostics.trace('load', () =>
    withDeadline(`插件 ${descriptor.id} 加载`, () => loadPluginDescriptor(withConfig), 15_000))

  const ctx = createAppContext(`plugin-runtime:${descriptor.name}`)
  ctx.logger.setLocalSink(diagnostics.log)
  // 供底层 net.Server.prototype.listen 观察器按 ALS 归属插件来源（监听服务状态栏面板用）
  ctx.set('pluginListenOrigin', { pluginId: descriptor.id, pluginName: descriptor.name })
  const tools = new ToolsService(ctx)
  ctx.set('tools', tools)
  const prompt = new PromptService(ctx)
  ctx.set('prompt', prompt)
  const hooks = new HooksService(ctx)
  ctx.set('hooks', hooks)
  const models = new ModelsService(ctx, () => {
    invalidatePluginModels()
    // 插件运行时自己刷新模型（下载完成 / 网关起停等）：立刻重建全局清单并推送给前端，
    // 不等下一次 GET / 对话。挂载期间的调用会复用当前 pending，待其收尾后按新指纹重跑。
    void refreshPluginModels().catch((error) => {
      console.warn(`[plugin] 刷新插件模型配置失败：${descriptor.id}`, error)
    })
  })
  ctx.set('models', models)
  // 插件调 `ctx.speech.refresh()`（如本地模型下载完成）时作废全局清单，下一次读取重建。
  const speech = new SpeechService(ctx, () => {
    invalidateSpeechProviders(descriptor.id)
  })
  ctx.set('speech', speech)
  // 插件调 `ctx.tts.refresh()` 时同款作废语音合成 provider 清单。
  const tts = new TtsService(ctx, () => {
    invalidateTtsProviders(descriptor.id)
  })
  ctx.set('tts', tts)
  const rpc = new RpcService(ctx)
  ctx.set('rpc', rpc)
  const turns = createPluginTurnsService(descriptor)
  ctx.set('turns', turns)
  const ws = new PluginWsService(ctx)
  ctx.set('ws', ws)
  ctx.set('storage', new PluginStorageService(ctx, pluginDataDir(descriptor.id)))
  const dataTransfer = new PluginDataTransferService(ctx, descriptor.manifest.dataTransfer ?? [])
  ctx.set('dataTransfer', dataTransfer)
  ctx.set(
    'stream',
    new PluginStreamService(ctx, (event, data) => {
      emitServerEvent({
        type: 'plugin-event',
        pluginId: descriptor.id,
        event,
        data,
        at: Date.now()
      })
    })
  )
  const tasks = createManagedTasks(descriptor.id, createPluginTasksService(descriptor), turns,
    ctx.storage, conversationId => ctx.stream.emit('task', { conversationId }))
  ctx.set('tasks', tasks)
  // 全局 runtime 跨工作区 / 跨轮次共用：工作区、语言按调用期上下文现读。
  ctx.set('workspace', new WorkspaceService(ctx))
  // 长驻 runtime 跨调用复用：调用期有 ALS 语言优先；后台任务 / 启动钩子没有调用期时
  // 回落到宿主当前界面语言 getter（否则英文用户的后台通知会退回中文）。
  ctx.set('locale', new LocaleService(ctx, () => (domain.getLanguage() === 'en' ? 'en' : 'zh')))
  ctx.set('i18n', new I18nService(ctx))
  ctx.set('sessions', new SessionsService(ctx, createHostSessionsBridge()))
  ctx.set('trace', new TraceService(ctx))

  let fork: Fork
  try {
    fork = await diagnostics.trace('mount', async () => {
      const child = ctx.plugin(plugin, config)
      await withDeadline(`插件 ${descriptor.id} 挂载`, () => child.ready, 20_000)
      if (descriptor.manifest.idleTimeoutMs && ws.getHandler()) throw new Error('启用空闲回收的插件不能注册 WS')
      return child
    })
  } catch (err) {
    await tasks.close().catch(() => undefined)
    await ctx.dispose().catch(() => undefined)
    throw err
  }
  return {
    diagnostics,
    key: descriptor.id,
    activity: { calls: 0, failures: 0, active: 0 },
    pluginId: descriptor.id,
    fingerprint,
    descriptor,
    ctx,
    fork,
    tools,
    prompt,
    hooks,
    models,
    rpc,
    ws,
    speech,
    tts,
    tasks,
    turns,
    dataTransfer
  }
}

/**
 * 取（或重建）插件长驻运行时：**每个插件全局只有一份**（不按工作区区分）。
 *
 * 同一插件并发发起多个 RPC / WS / 对话时共用一次挂载；指纹变了就换新实例，旧实例先 dispose。
 */
export async function getPluginRuntime(descriptor: PluginDescriptor): Promise<PluginRuntime> {
  const id = descriptor.id
  const generation = pluginRegistryGeneration()
  const available = () => !stopping.has(id) && !pluginMountBlocked(id) && pluginRegistryGeneration() === generation
  if (!available()) throw new Error('插件正在变更，请稍后重试')
  // 长驻 provider 可能还持有旧描述符；以当前注册中心的启用状态和版本为准。
  const current = (await discoverServerPlugins()).find(item => item.id === id && item.enabled)
  if (!current) throw new Error('插件已停用或卸载')
  const fingerprint = await pluginRuntimeFingerprint(current)
  const latest = (await discoverServerPlugins()).find(item => item.id === id && item.enabled)
  // 刷新清单会重建描述符，不能用引用相等判断插件是否变化。
  // 显式失效代号防止停用再启用的 ABA；源码 / 设置指纹防止换代期间加载旧配置。
  if (!latest || latest.dir !== current.dir || latest.file !== current.file ||
      JSON.stringify(latest.config) !== JSON.stringify(current.config) ||
      await pluginRuntimeFingerprint(latest) !== fingerprint || !available()) {
    throw new Error('插件配置已变更，请重试')
  }

  const runtime = await lifecycle.ensure(id, fingerprint, () => mountRuntime(current, fingerprint), disposeRuntime,
    entry => available() && !entry.fork.ctx.disposed)

  scheduleIdle(runtime)
  return runtime
}

const turnContributions = new WeakMap<PluginRuntime, PluginObject | null>()

/**
 * 把全局 runtime 的能力投影成每轮 turn context 上的一个轻量插件（按 runtime 实例缓存）。
 *
 * 插件只在全局 runtime `apply` 一次，每轮只复用这份投影模板挂进 turn context；对工具 /
 * 提示词 / 装饰器 / 钩子**全部为空**的纯 RPC / UI / 语音插件返回 `null`，每轮直接跳过投影。
 */
export function pluginRuntimeContribution(runtime: PluginRuntime): PluginObject | null {
  if (turnContributions.has(runtime)) return turnContributions.get(runtime) ?? null
  const tools = runtime.tools.list()
  const decorators = runtime.tools.decorators()
  const sections = runtime.prompt.list()
  const hooks = runtime.hooks.entries()
  if (!tools.length && !decorators.length && !sections.length && !hooks.length) {
    turnContributions.set(runtime, null)
    return null
  }
  const contribution: PluginObject = {
    name: `plugin:${runtime.pluginId}`,
    apply(ctx) {
      for (const reg of tools) {
        ctx.tools.register(reg.name, reg.tool, {
          priority: reg.priority,
          origin: reg.origin,
          source: reg.source,
          mutating: reg.mutating,
          ...(reg.label ? { label: reg.label } : {}),
          ...(reg.icon ? { icon: reg.icon } : {}),
          ...(reg.pluginId ? { pluginId: reg.pluginId } : { pluginId: runtime.pluginId })
        })
      }
      for (const decorate of decorators) ctx.tools.decorate(decorate)
      for (const section of sections) {
        ctx.prompt.section(section.id, section.text, {
          priority: section.priority,
          source: section.source
        })
      }
      for (const entry of hooks) ctx.hooks.on(entry.name, entry.listener)
    }
  }
  turnContributions.set(runtime, contribution)
  return contribution
}
