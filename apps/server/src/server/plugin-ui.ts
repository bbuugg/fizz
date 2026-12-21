/**
 * 插件界面的运行时：**列出所有面** + 处理插件 RPC。
 *
 * 插件 UI 只有前端半一条路（`plugin.json` 的 `client`），界面内容由插件自己的 bundle
 * 在浏览器里渲染；服务端这里只负责：
 * - 把各插件声明的面（`client.surfaces`）汇总成清单；
 * - 给前端半提供 `ctx.rpc.handle(...)` 的数据入口。
 *
 * RPC 走 `plugin-runtime.ts` 的长驻运行时（跨调用保留连接 / 缓存，指纹变化自动重建）；
 * 界面清单仍用一次性的临时 context 收集声明，读完即拆。
 */
import {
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
  createAppContext
} from '@fizz/plugin'
import { loadPluginModule } from '@fizz/plugin/loader'
import type { PluginSurfaceView } from '@fizz/contracts/agent-api'
import {
  clientBundleRev,
  discoverServerPlugins,
  pluginDataDir,
  surfaceKeyOf,
  withRuntimeConfig
} from './plugin-roots'
import { domain, emitServerEvent } from './state'
import { agentPrefs } from './prefs'
import { getPluginRuntime, invalidatePluginRuntime } from './plugin-runtime'

/**
 * 调一次插件注册的 RPC 方法（`ctx.rpc.handle`）。
 *
 * 方法不存在 → `notFound`（路由映射 404）；处理器抛错 → `error`（映射 400，原话回给前端）。
 * 超时优先用方法自己的 `timeoutMs`（0 = 不限制），否则用设置里的全局超时；超时会 abort
 * 传给处理器的 AbortSignal。
 */
export async function invokePluginRpc(opts: {
  pluginId: string
  method: string
  payload?: unknown
  workspaceId?: string
}): Promise<{ ok: true; data: unknown } | { ok: false; status: 404 | 400; error: string }> {
  try {
    const workspace = opts.workspaceId ? domain.getWorkspace(opts.workspaceId) : undefined
    const all = await discoverServerPlugins({
      ...(opts.workspaceId ? { workspaceId: opts.workspaceId } : {}),
      ...(workspace?.path ? { workspacePath: workspace.path } : {})
    })
    const descriptor = all.find((p) => p.id === opts.pluginId)
    if (!descriptor) {
      await invalidatePluginRuntime(opts.pluginId)
      return { ok: false, status: 404, error: `找不到插件 ${opts.pluginId}（可能已被删除 / 停用）` }
    }
    if (!descriptor.enabled) {
      await invalidatePluginRuntime(opts.pluginId)
      return { ok: false, status: 404, error: `插件「${descriptor.name}」已停用，先在设置里开启它` }
    }
    const runtime = await getPluginRuntime(descriptor, {
      ...(opts.workspaceId ? { workspaceId: opts.workspaceId } : {}),
      ...(workspace?.path ? { workspacePath: workspace.path } : {})
    })
    if (!runtime.rpc.methods().length) {
      return {
        ok: false,
        status: 404,
        error: `插件「${descriptor.name}」没有注册任何 RPC 方法（服务端半要写 ctx.rpc.handle(...)）`
      }
    }
    const controller = new AbortController()
    const timeoutMs = runtime.rpc.timeoutMsOf(opts.method) ?? agentPrefs().pluginRpcTimeoutMs
    const data = await runWithTimeout(
      'rpc',
      Promise.resolve(
        runtime.rpc.invoke(opts.method, opts.payload, {
          ...(workspace?.path ? { workspacePath: workspace.path } : {}),
          origin: 'surface',
          signal: controller.signal
        })
      ),
      timeoutMs,
      () => controller.abort()
    )
    return { ok: true, data: data ?? null }
  } catch (err) {
    return { ok: false, status: 400, error: err instanceof Error ? err.message : String(err) }
  }
}

/** 带超时地跑一个插件回调；超时 / 取消时触发 onAbort 让处理器中断外部请求 */
async function runWithTimeout<T>(
  label: string,
  run: Promise<T>,
  timeoutMs: number,
  onAbort: () => void
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return await run
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      run,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          try {
            onAbort()
          } catch {
            // 取消回调失败不影响超时错误
          }
          reject(new Error(`${label}超时（>${timeoutMs}ms）`))
        }, timeoutMs)
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * 列出当前可见插件声明的所有界面（只来自 `plugin.json` 的 `client.surfaces`）。
 *
 * 只列**已启用**的（停用的插件不该出现在界面清单里）。
 * 单个插件加载失败只进 `errors`，不影响其它插件 —— 界面清单挂掉比它慢更糟。
 */
export async function listPluginSurfaces(opts: {
  workspaceId?: string
}): Promise<{ surfaces: PluginSurfaceView[]; errors: string[] }> {
  const workspaceId = opts.workspaceId || undefined
  const workspace = workspaceId ? domain.getWorkspace(workspaceId) : undefined
  const all = await discoverServerPlugins({
    ...(workspaceId ? { workspaceId } : {}),
    ...(workspace?.path ? { workspacePath: workspace.path } : {})
  })
  const enabled = withRuntimeConfig(all.filter((p) => p.enabled))
  // 用户在插件设置里关掉的活动栏入口：内置 / 用户级认全局那份，项目级认项目那份
  const globalHidden = new Set(domain.getGlobalPluginSettings().hiddenActivities ?? [])
  const workspaceHidden = new Set(
    workspaceId ? (domain.getPluginSettings(workspaceId).hiddenActivities ?? []) : []
  )
  const surfaces: PluginSurfaceView[] = []
  const errors: string[] = []

  for (const item of enabled) {
    const clientSurfaces = item.manifest.client?.surfaces ?? []
    // 没有前端面的插件不占界面清单，不必为了它跑一遍 apply
    if (!clientSurfaces.length) continue
    const clientRev = await clientBundleRev(item.clientFile)
    if (!clientRev) {
      errors.push(`${item.name}：plugin.json 声明了 client.surfaces，但 client.entry 文件不存在`)
      continue
    }
    const ctx = createAppContext(`plugin-ui:list:${item.name}`)
    ctx.set('tools', new ToolsService(ctx))
    ctx.set('prompt', new PromptService(ctx))
    ctx.set('hooks', new HooksService(ctx))
    const ui = new UiService(ctx)
    ctx.set('ui', ui)
    ctx.set('models', new ModelsService(ctx))
    ctx.set('rpc', new RpcService(ctx))
    ctx.set('ws', new PluginWsService(ctx))
    ctx.set('storage', new PluginStorageService(ctx, pluginDataDir(item.id)))
    ctx.set(
      'stream',
      new PluginStreamService(ctx, (event, data) => {
        emitServerEvent({
          type: 'plugin-event',
          pluginId: item.id,
          event,
          data,
          at: Date.now()
        })
      })
    )
    if (workspace?.path) {
      ctx.set(
        'workspace',
        new WorkspaceService(ctx, {
          path: workspace.path,
          ...(workspace.name ? { name: workspace.name } : {})
        })
      )
    }
    try {
      const plugin = await loadPluginModule(item.file)
      const fork = ctx.plugin(plugin, item.config)
      /**
       * 显示名优先用**插件自己声明的** `name`：文件发现的 `item.name` 只是文件名
       * （`demo.ts` → `demo`），而插件里常写中文名（「演示插件」）。函数式插件没有
       * 声明名，`plugin.name` 会是函数名，也够用。
       */
      const declared = (plugin as { name?: unknown } | null)?.name
      const pluginName = typeof declared === 'string' && declared ? declared : item.name
      /** 插件级图标：清单里写的优先，否则用 `apply()` 里 `ctx.ui.icon(...)` 声明的那个 */
      const pluginIcon = item.manifest.icon ?? ui.iconValue
      const hiddenActivity = (item.source === 'workspace' ? workspaceHidden : globalHidden).has(item.id)
      const activityDecl = hiddenActivity ? undefined : item.manifest.client?.activity
      const pluginActivity = activityDecl
        ? {
            id: activityDecl.id?.trim() || item.id,
            title: activityDecl.title,
            ...(activityDecl.icon ?? pluginIcon
              ? { icon: (activityDecl.icon ?? pluginIcon) as string }
              : {}),
            surfaceId: activityDecl.surfaceId
          }
        : undefined
      /** 插件级信息在每个面上都塞同一份，侧栏列表行按插件分组时随便取一个面就够 */
      const pluginMeta = {
        ...(pluginIcon ? { pluginIcon } : {}),
        ...(item.manifest.description ? { pluginDescription: item.manifest.description } : {}),
        ...(item.manifest.version ? { pluginVersion: item.manifest.version } : {}),
        ...(pluginActivity ? { pluginActivity } : {})
      }
      for (const decl of clientSurfaces) {
        surfaces.push({
          key: surfaceKeyOf(item.id, decl),
          pluginId: item.id,
          pluginName,
          kind: decl.kind,
          id: decl.id,
          title: decl.title,
          ...(decl.placement ? { placement: decl.placement } : {}),
          ...(decl.icon ? { icon: decl.icon } : {}),
          ...pluginMeta,
          order: typeof decl.order === 'number' ? decl.order : 0,
          clientRev
        })
      }
      await fork.dispose()
    } catch (err) {
      errors.push(`${item.name}（${item.file}）：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      await ctx.dispose()
    }
  }

  // 稳定顺序：按 order（小在前）→ 插件名 → 面 id；同名同序时保持声明顺序。
  // 「点插件默认打开哪一面」也靠它（插件列表取该插件里 order 最小的面）
  surfaces.sort(
    (a, b) =>
      a.order - b.order ||
      a.pluginName.localeCompare(b.pluginName) ||
      a.id.localeCompare(b.id)
  )
  return { surfaces, errors }
}
