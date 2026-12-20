/**
 * 插件服务端半的**长驻运行时**。
 *
 * 以前每次 `invokePluginRpc` 都现挂一次插件、调用完立即 dispose：对纯查询没问题，但
 * 插件一旦持有跨调用状态（进行中的 HTTP 请求、WebSocket 中继连接、事件订阅），
 * 每次 RPC 结束就回收 effect 会让这些资源失去归属；插件停用 / 改源码时也没有统一清理。
 *
 * 这里按 `pluginId + workspaceId` 缓存一份运行时：
 * - 源码指纹或设置值变化 → 自动重建（旧连接统一关掉）；
 * - 插件被停用 / 删除 / 卸载 / 改配置 → 显式 `invalidatePluginRuntime`；
 * - 所有长驻服务（tools / prompt / hooks / ui / models / rpc / ws / storage / stream）
 *   都在这里提供，插件不需要关心当前是 RPC 挂载还是 WS 挂载。
 */
import {
  createAppContext,
  HooksService,
  ModelsService,
  PluginStorageService,
  PluginStreamService,
  PluginWsService,
  PromptService,
  RpcService,
  ToolsService,
  UiService,
  WorkspaceService,
  type Context,
  type Fork,
  type PluginDescriptor
} from '@fizz/plugin'
import { loadPluginModule, pluginSourceSignature } from '@fizz/plugin/loader'
import { domain, emitServerEvent } from './state'
import { pluginDataDir, withRuntimeConfig } from './plugin-roots'
import { createPluginTasksService } from './plugin-tasks'

export interface PluginRuntime {
  key: string
  pluginId: string
  workspaceId?: string
  fingerprint: string
  descriptor: PluginDescriptor
  ctx: Context
  fork: Fork
  rpc: RpcService
  ws: PluginWsService
  ui: UiService
}

const runtimes = new Map<string, PluginRuntime>()
const pending = new Map<string, Promise<PluginRuntime>>()

function runtimeKey(pluginId: string, workspaceId?: string): string {
  return `${pluginId}|${workspaceId ?? ''}`
}

export async function pluginRuntimeFingerprint(descriptor: PluginDescriptor): Promise<string> {
  const source = await pluginSourceSignature(descriptor.dir)
  const values = domain.pluginValuesFingerprint(descriptor.id)
  return `${source}|${values}`
}

async function disposeRuntime(entry: PluginRuntime): Promise<void> {
  try {
    entry.ws.closeAll()
  } catch {
    // 清理失败不影响后续回收
  }
  await entry.fork.dispose().catch(() => undefined)
  await entry.ctx.dispose().catch(() => undefined)
}

/** 作废某个插件（或全部）的长驻运行时；停用 / 卸载 / 改设置后调用 */
export async function invalidatePluginRuntime(pluginId?: string): Promise<void> {
  const targets = [...runtimes.values()].filter(
    (entry) => !pluginId || entry.pluginId === pluginId
  )
  for (const entry of targets) {
    runtimes.delete(entry.key)
    await disposeRuntime(entry)
  }
}

async function mountRuntime(
  descriptor: PluginDescriptor,
  workspaceId: string | undefined,
  workspacePath: string | undefined,
  fingerprint: string
): Promise<PluginRuntime> {
  const [withConfig] = withRuntimeConfig([descriptor])
  const config = withConfig.config
  const plugin = await loadPluginModule(descriptor.file)

  const ctx = createAppContext(`plugin-runtime:${descriptor.name}`)
  ctx.set('tools', new ToolsService(ctx))
  ctx.set('prompt', new PromptService(ctx))
  ctx.set('hooks', new HooksService(ctx))
  const ui = new UiService(ctx)
  ctx.set('ui', ui)
  ctx.set('models', new ModelsService(ctx))
  const rpc = new RpcService(ctx)
  ctx.set('rpc', rpc)
  ctx.set('tasks', createPluginTasksService(descriptor, workspaceId))
  const ws = new PluginWsService(ctx)
  ctx.set('ws', ws)
  ctx.set('storage', new PluginStorageService(ctx, pluginDataDir(descriptor.id)))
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
  if (workspacePath) {
    const workspace = workspaceId ? domain.getWorkspace(workspaceId) : undefined
    ctx.set(
      'workspace',
      new WorkspaceService(ctx, {
        path: workspacePath,
        ...(workspace?.name ? { name: workspace.name } : {})
      })
    )
  }

  let fork: Fork
  try {
    fork = ctx.plugin(plugin, config)
  } catch (err) {
    await ctx.dispose().catch(() => undefined)
    throw err
  }
  return {
    key: runtimeKey(descriptor.id, workspaceId),
    pluginId: descriptor.id,
    ...(workspaceId ? { workspaceId } : {}),
    fingerprint,
    descriptor,
    ctx,
    fork,
    rpc,
    ws,
    ui
  }
}

/**
 * 取（或重建）插件长驻运行时。
 *
 * 同一插件并发发起多个 RPC / WS 时共用一次挂载；指纹变了就换新实例，旧实例先 dispose。
 */
export async function getPluginRuntime(
  descriptor: PluginDescriptor,
  opts: { workspaceId?: string; workspacePath?: string } = {}
): Promise<PluginRuntime> {
  const key = runtimeKey(descriptor.id, opts.workspaceId)
  const fingerprint = await pluginRuntimeFingerprint(descriptor)
  const cached = runtimes.get(key)
  if (cached && cached.fingerprint === fingerprint) return cached

  const running = pending.get(key)
  if (running) {
    const entry = await running
    if (entry.fingerprint === fingerprint) return entry
  }

  const task = (async () => {
    const previous = runtimes.get(key)
    if (previous) {
      runtimes.delete(key)
      await disposeRuntime(previous)
    }
    const entry = await mountRuntime(
      descriptor,
      opts.workspaceId,
      opts.workspacePath,
      fingerprint
    )
    runtimes.set(key, entry)
    return entry
  })()
  pending.set(key, task)
  try {
    return await task
  } finally {
    if (pending.get(key) === task) pending.delete(key)
  }
}
