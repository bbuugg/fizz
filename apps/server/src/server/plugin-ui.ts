/**
 * 插件界面的运行时：**列出所有面** + 处理插件 RPC。
 *
 * 插件 UI 只有前端半一条路（`plugin.json` 的 `client`），界面内容由插件自己的 bundle
 * 在浏览器里渲染；服务端这里只负责：
 * - 把各插件声明的面（`client.surfaces`）汇总成清单；
 * - 给前端半提供 `ctx.rpc.handle(...)` 的数据入口。
 *
 * RPC 走 `plugin-runtime.ts` 的长驻运行时（跨调用保留连接 / 缓存，指纹变化自动重建）；
 * 界面清单完全来自静态 manifest，不加载插件模块、不执行 apply。
 */
import { createHash } from 'node:crypto'
import { parsePaletteQuery, parsePaletteResult, type PluginPaletteProviderView } from '@fizz/contracts'
import type { PluginClientEntryView, PluginCommandView, PluginFileOpenerView, PluginSurfaceView } from '@fizz/contracts/agent-api'
import {
  clientBundleRev,
  discoverServerPlugins,
  surfaceKeyOf,
  withRuntimeConfig
} from './plugin-roots'
import { enabledPluginCommands, sortPluginCandidates } from '@fizz/plugin/loader'
import { withPluginCallContext, type PluginCallContext, type WorkspaceInfo } from '@fizz/plugin'
import { domain } from './state'
import { agentPrefs } from './prefs'
import { getPluginRuntime, invalidatePluginRuntime, trackPluginRpc } from './plugin-runtime'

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
  /** 命令面板只读查询：方法必须在 manifest 声明，宿主强制 5s 截止。 */
  paletteSearch?: boolean
}): Promise<{ ok: true; data: unknown } | { ok: false; status: 404 | 400; error: string }> {
  try {
    const workspace = opts.workspaceId ? domain.getWorkspace(opts.workspaceId) : undefined
    const callContext: PluginCallContext = {
      language: domain.getLanguage() === 'en' ? 'en' : 'zh',
      ...(workspace ? { workspace: workspaceInfo(workspace) } : {})
    }
    return await withPluginCallContext(callContext, async () => {
      const all = await discoverServerPlugins()
      const descriptor = all.find((p) => p.id === opts.pluginId)
      if (!descriptor) {
        await invalidatePluginRuntime(opts.pluginId)
        return { ok: false, status: 404, error: `找不到插件 ${opts.pluginId}（可能已被删除 / 停用）` }
      }
      if (!descriptor.enabled) {
        await invalidatePluginRuntime(opts.pluginId)
        return { ok: false, status: 404, error: `插件「${descriptor.name}」已停用，先在设置里开启它` }
      }
      let paletteQuery: ReturnType<typeof parsePaletteQuery> | undefined
      if (opts.paletteSearch) {
        paletteQuery = parsePaletteQuery(opts.payload)
        const provider = descriptor.manifest.client?.palette?.find(p => p.id === paletteQuery!.providerId)
        if (!provider?.rpc || provider.rpc !== opts.method) throw new Error('palette：未声明的搜索方法')
      }
      const runtime = await getPluginRuntime(descriptor)
      if (!runtime.rpc.methods().length) {
        return {
          ok: false,
          status: 404,
          error: `插件「${descriptor.name}」没有注册任何 RPC 方法（服务端半要写 ctx.rpc.handle(...)）`
        }
      }
      const controller = new AbortController()
      const configuredTimeout = runtime.rpc.timeoutMsOf(opts.method) ?? agentPrefs().pluginRpcTimeoutMs
      const timeoutMs = opts.paletteSearch ? Math.min(configuredTimeout || 5000, 5000) : configuredTimeout
      const data = await trackPluginRpc(runtime, opts.method, () => runWithTimeout(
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
      ))
      return { ok: true, data: paletteQuery ? parsePaletteResult(data, paletteQuery, descriptor.manifest.client?.surfaces ?? []) : data ?? null }
    })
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
export async function listPluginSurfaces(): Promise<{ surfaces: PluginSurfaceView[]; fileOpeners: PluginFileOpenerView[]; commands: PluginCommandView[]; palette: PluginPaletteProviderView[]; errors: string[]; enabledPluginIds: string[]; pluginClients: PluginClientEntryView[] }> {
  const all = await discoverServerPlugins()
  // 新安装的插件排前面：侧栏 / 手机插件页按安装时间倒序展示
  const enabled = withRuntimeConfig(sortPluginCandidates(all.filter((p) => p.enabled)))
  const globalHidden = new Set(domain.getGlobalPluginSettings().hiddenActivities ?? [])
  const surfaces: PluginSurfaceView[] = []
  const fileOpeners: PluginFileOpenerView[] = []
  const commands: PluginCommandView[] = []
  const palette: PluginPaletteProviderView[] = []
  const errors: string[] = []
  const pluginClients: PluginClientEntryView[] = []

  for (const item of enabled) {
    const clientSurfaces = item.manifest.client?.surfaces ?? []
    const clientCommands = enabledPluginCommands(item.manifest, item.config)
    const clientPalette = item.manifest.client?.palette ?? []
    const clientRev = item.clientFile ? await clientBundleRev(item.clientFile) : undefined
    // 任何带前端 bundle 的插件都进 pluginClients：可能只有工具渲染扩展、没有面 / 命令
    if (clientRev) pluginClients.push({ pluginId: item.id, rev: clientRev })
    // 没有前端面也没有命令的插件不占界面清单，不必为了它跑一遍 apply
    if (!clientSurfaces.length && !clientCommands.length && !clientPalette.length) continue
    if (clientSurfaces.length && !clientRev) {
      errors.push(`${item.name}：plugin.json 声明了 client.surfaces，但 client.entry 文件不存在`)
      continue
    }
    try {
      const pluginName = item.manifest.name
      /** 列表不为取图标执行任意插件代码。 */
      const pluginIcon = item.manifest.icon
      const hiddenActivity = globalHidden.has(item.id)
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
        ...(item.manifest.i18n ? { pluginI18n: item.manifest.i18n } : {}),
        ...(item.manifest.version ? { pluginVersion: item.manifest.version } : {}),
        ...(item.installedAt ? { pluginInstalledAt: item.installedAt } : {}),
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
          ...(decl.statusBarSide ? { statusBarSide: decl.statusBarSide } : {}),
          ...(decl.widget ? { widget: decl.widget } : {}),
          ...(decl.replacesSettings ? { replacesSettings: decl.replacesSettings } : {}),
          ...(decl.icon ? { icon: decl.icon } : {}),
          ...pluginMeta,
          order: typeof decl.order === 'number' ? decl.order : 0,
          clientRev: clientRev ?? ''
        })
      }
      for (const decl of clientPalette) {
        palette.push({ ...decl, ...(decl.icon ?? pluginIcon ? { icon: decl.icon ?? pluginIcon } : {}), pluginId: item.id, pluginName, revision: `${item.manifest.version}:${clientRev ?? ''}:${createHash('sha256').update(JSON.stringify(decl)).digest('hex')}`,
          ...(item.manifest.i18n ? { pluginI18n: item.manifest.i18n } : {}) })
      }
      for (const decl of clientCommands) {
        commands.push({
          pluginId: item.id,
          pluginName,
          name: decl.name,
          title: decl.title,
          description: decl.description,
          ...(decl.argsHint ? { argsHint: decl.argsHint } : {}),
          ...(decl.noArgs !== undefined ? { noArgs: decl.noArgs } : {}),
          ...(decl.noAttachments !== undefined ? { noAttachments: decl.noAttachments } : {}),
          ...(decl.requiresFullAccess !== undefined ? { requiresFullAccess: decl.requiresFullAccess } : {}),
          ...(decl.requiresBuiltinAgent !== undefined ? { requiresBuiltinAgent: decl.requiresBuiltinAgent } : {}),
          ...(decl.requiresWorkspacePath !== undefined ? { requiresWorkspacePath: decl.requiresWorkspacePath } : {}),
          ...(decl.confirm ? { confirm: decl.confirm } : {}),
          rpc: decl.rpc ?? decl.name,
          ...(decl.statusRpc ? { statusRpc: decl.statusRpc } : {}),
          ...(decl.createConversation !== undefined ? { createConversation: decl.createConversation } : {}),
          ...(item.manifest.i18n ? { pluginI18n: item.manifest.i18n } : {})
        })
      }
      for (const decl of item.manifest.client?.fileOpeners ?? []) {
        const targetSurface = clientSurfaces.find((s) => s.id === decl.surfaceId)
        fileOpeners.push({
          pluginId: item.id,
          pluginName,
          id: decl.id,
          surfaceId: decl.surfaceId,
          extensions: decl.extensions,
          priority: decl.priority ?? 0,
          ...(decl.preview === undefined ? {} : { preview: decl.preview }),
          placement: targetSurface?.placement === 'sidePanel' ? 'sidePanel' : 'tab',
          ...(item.manifest.i18n ? { pluginI18n: item.manifest.i18n } : {})
        })
      }
    } catch (err) {
      errors.push(`${item.name}（${item.file}）：${err instanceof Error ? err.message : String(err)}`)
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
  fileOpeners.sort(
    (a, b) =>
      b.priority - a.priority ||
      a.pluginName.localeCompare(b.pluginName) ||
      a.id.localeCompare(b.id)
  )
  return {
    surfaces,
    fileOpeners,
    commands,
    palette,
    errors,
    enabledPluginIds: enabled.map((item) => item.id),
    pluginClients
  }
}

/** 把工作区领域对象转成插件调用期上下文的工作区信息 */
export function workspaceInfo(workspace: {
  path?: string | null
  name?: string
  remote?: unknown
}): WorkspaceInfo {
  return {
    path: workspace.path ?? '',
    ...(workspace.name ? { name: workspace.name } : {}),
    ...(workspace.remote ? { remote: true } : {})
  }
}
