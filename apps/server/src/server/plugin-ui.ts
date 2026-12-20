/**
 * 插件界面的运行时：**列出所有面** + 处理插件 RPC。
 *
 * ## 为什么是「一次性挂载」而不是长驻 context
 *
 * 插件 UI 只有前端半一条路（`plugin.json` 的 `client`），界面内容由插件自己的 bundle
 * 在浏览器里渲染；服务端这里只负责：
 * - 把各插件声明的面（`client.surfaces`）汇总成清单；
 * - 给前端半提供 `ctx.rpc.handle(...)` 的数据入口（每次调用现挂一次插件、调用完即拆）。
 *
 * 每次请求现挂一次就够了：挂载只是「跑一遍 apply + 读注册表」，jiti 的模块缓存在进程级
 * （热重载照样生效），也免掉一整套指纹 / 重建 / 并发去重的代码。
 */
import {
  HooksService,
  PromptService,
  RpcService,
  ToolsService,
  UiService,
  ModelsService,
  createAppContext
} from '@fizz/plugin'
import { loadPluginModule } from '@fizz/plugin/loader'
import type { PluginDescriptor } from '@fizz/plugin'
import type { PluginSurfaceView } from '@fizz/contracts/agent-api'
import { clientBundleRev, discoverServerPlugins, surfaceKeyOf, withRuntimeConfig } from './plugin-roots'
import { domain } from './state'
import { agentPrefs } from './prefs'
import { createPluginTasksService } from './plugin-tasks'

/**
 * `ctx.rpc.handle` 的超时来自设置（`agentPrefs()` 现取，改完下一轮生效）：
 * 插件吊死不能把请求挂住（界面会转圈）。缺省比界面渲染时代长得多 —— RPC 往往真在干活
 * （查一次数据库、跑一次命令）。
 */

/**
 * 按**已解析好的描述符**挂一次插件（RPC 与界面清单共用）。
 *
 * 服务全给齐（tools / prompt / hooks / ui / models / rpc / tasks）：插件的 `inject`
 * 声明了其中某个却被推迟的话，`apply` 就不会跑，注册表也就是空的。
 */
async function mountDescriptor(descriptor: PluginDescriptor, workspacePath?: string, workspaceId?: string) {
  const [withConfig] = withRuntimeConfig([descriptor])
  const plugin = await loadPluginModule(descriptor.file)

  const ctx = createAppContext(`plugin-ui:${descriptor.name}`)
  ctx.set('tools', new ToolsService(ctx))
  ctx.set('prompt', new PromptService(ctx))
  ctx.set('hooks', new HooksService(ctx))
  const ui = new UiService(ctx)
  ctx.set('ui', ui)
  ctx.set('models', new ModelsService(ctx))
  const rpc = new RpcService(ctx)
  ctx.set('rpc', rpc)
  ctx.set('tasks', createPluginTasksService(descriptor, workspaceId))
  const fork = ctx.plugin(plugin, withConfig.config)
  return {
    ctx,
    fork,
    ui,
    rpc,
    descriptor,
    name: descriptor.name,
    workspacePath
  }
}

/**
 * 调一次插件注册的 RPC 方法（`ctx.rpc.handle`）。
 *
 * **每次请求现挂一次**（见文件头的说明），调用完就拆。
 * 拆分口径：方法不存在 → `notFound`（路由映射 404）；处理器抛错 → `error`（映射 400，
 * 原话回给前端 —— 插件写的「请先配置 API key」要能被用户看见）。
 */
export async function invokePluginRpc(opts: {
  pluginId: string
  method: string
  payload?: unknown
  workspaceId?: string
}): Promise<{ ok: true; data: unknown } | { ok: false; status: 404 | 400; error: string }> {
  let mounted: Awaited<ReturnType<typeof mountDescriptor>> | null = null
  try {
    const workspace = opts.workspaceId ? domain.getWorkspace(opts.workspaceId) : undefined
    const all = await discoverServerPlugins({
      workspaceId: opts.workspaceId,
      workspacePath: workspace?.path
    })
    const descriptor = all.find((p) => p.id === opts.pluginId)
    if (!descriptor) {
      return { ok: false, status: 404, error: `找不到插件 ${opts.pluginId}（可能已被删除 / 停用）` }
    }
    if (!descriptor.enabled) {
      return { ok: false, status: 404, error: `插件「${descriptor.name}」已停用，先在设置里开启它` }
    }
    mounted = await mountDescriptor(descriptor, workspace?.path, opts.workspaceId)
    if (!mounted.rpc.methods().length) {
      return {
        ok: false,
        status: 404,
        error: `插件「${descriptor.name}」没有注册任何 RPC 方法（服务端半要写 ctx.rpc.handle(...)）`
      }
    }
    const data = await withTimeout(
      'rpc',
      Promise.resolve(
        mounted.rpc.invoke(opts.method, opts.payload, {
          ...(workspace?.path ? { workspacePath: workspace.path } : {}),
          origin: 'surface'
        })
      ),
      agentPrefs().pluginRpcTimeoutMs
    )
    return { ok: true, data: data ?? null }
  } catch (err) {
    return { ok: false, status: 400, error: err instanceof Error ? err.message : String(err) }
  } finally {
    if (mounted) {
      await mounted.fork.dispose().catch(() => undefined)
      await mounted.ctx.dispose().catch(() => undefined)
    }
  }
}

/** 带超时地跑一个插件回调（插件是自己写的代码，吊死要能兜住） */
async function withTimeout<T>(label: string, run: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      run,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}超时（>${timeoutMs}ms）`)), timeoutMs)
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
    workspaceId,
    workspacePath: workspace?.path
  })
  const enabled = withRuntimeConfig(all.filter((p) => p.enabled))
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
      /** 插件级信息在每个面上都塞同一份，侧栏列表行按插件分组时随便取一个面就够 */
      const pluginMeta = {
        ...(pluginIcon ? { pluginIcon } : {}),
        ...(item.manifest.description ? { pluginDescription: item.manifest.description } : {}),
        ...(item.manifest.version ? { pluginVersion: item.manifest.version } : {})
      }
      for (const decl of clientSurfaces) {
        surfaces.push({
          key: surfaceKeyOf(item.id, decl),
          pluginId: item.id,
          pluginName,
          kind: decl.kind,
          id: decl.id,
          title: decl.title,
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
