/**
 * 插件列表的**共享装配**：`GET`（列）、`POST`（改启停）、安装、卸载四处都要它。
 *
 * 为什么单独放一份：这四个入口返回**同一份 `PluginsResponse` 形状**，前端于是可以直接
 * 拿响应覆盖当前状态（`setData(result)`），不必再拉一次 —— 装 / 卸之后列表立刻是对的，
 * 这就是「热重载」在界面那一半的落点。各写一遍迟早出现「某个入口少返回一个字段，
 * 面板上那一块就空了」。
 *
 * ⚠️ 放在 `_lib` 而不是 `route.ts`：路由是 `app.ts` 里用 Vite 的 `import.meta.glob`
 * **编译期**收集的（只收 `api` 下那些 `route.ts`），这个目录里的文件不会变成路由，
 * 纯属共享代码。
 */
import { pluginRuntimeStatus } from '@/lib/server/plugin-runtime'
import { inspectPluginUi, pluginBreaker, pluginProcessRss, pluginsSafeMode, sortPluginCandidates } from '@fizz/plugin/loader'

import {
  discoverServerPlugins,
  pluginVersionError,
  serverPluginRoots,
  toPluginUiView
} from '@/lib/server/plugin-roots'
import { domain } from '@/lib/server/state'

/**
 * **可写**的插件根目录：固定为用户级（`~/.fizz/plugins`）。
 *
 * **插件库只读**：它随产品分发（进 git、打包后进 resourcesPath 还可能只读），
 * 往里写等于污染仓库。目录由服务端推导，**不接受客户端传绝对路径**。
 */
export function writableRoot(): { dir: string; source: string } | null {
  return serverPluginRoots()[0] ?? null
}

/**
 * 扫一遍全局插件根，返回列表 + 全局启停设置 + 已启用插件声明的 UI。
 */
export async function listGlobal() {
  const settings = domain.getGlobalPluginSettings()
  const roots = serverPluginRoots()
  // 新安装的插件排在前面（安装时间倒序），已安装插件列表按这份顺序渲染
  const plugins = sortPluginCandidates(await discoverServerPlugins({ refresh: true }))
  return respond(plugins, settings, roots)
}

/**
 * 共用响应装配。
 *
 * 声明（设置项 / 面板 / 界面）**只收已启用**的插件：停用的插件不该在列表里
 * 显示「它给了我什么能力」，更不该占着「配置」入口。
 *
 * 图标不在这里收集：统一写在 `plugin.json` 的 `icon`（发现时已转成 data URI），
 * 停用后列表仍能直接显示，不需要执行插件代码。
 *
 * 设置项来自 `plugin.json` 的静态 `settings`（不执行插件代码）。
 *
 * `ui` 还要再过一道 `toPluginUiView`：把**当前值**挂上去（密钥项只给 `hasValue`，值不出网），
 * 设置页才是一个能编辑的表单而不是只读清单。
 */
async function respond(
  plugins: Awaited<ReturnType<typeof discoverServerPlugins>>,
  settings: { disabled: string[]; hiddenActivities: string[] },
  roots: Array<{ source: string; dir: string }>
) {
  const enabled = plugins.filter((p) => p.enabled)
  const { ui, errors } = await inspectPluginUi(enabled)
  for (const plugin of plugins) {
    const error = pluginVersionError(plugin)
    if (error) errors.push(error)
  }
  if (pluginsSafeMode()) errors.push('当前处于安全模式：插件代码不会加载；可在这里停用故障插件，然后正常重启应用')
  const breakers = pluginBreaker.status()
  for (const status of breakers) {
    if (status.retryAt > Date.now() && plugins.some(plugin => plugin.id === status.id)) {
      errors.push(`插件「${status.id}」连续失败 ${status.failures} 次，已暂时隔离；稍后重试或停用后重新启用`)
    }
  }

  for (const err of errors) console.warn('[server] 插件加载/校验失败：', err)
  return Response.json({
    plugins,
    runtimeStatus: Object.fromEntries(plugins.map(plugin => {
      const runtime = pluginRuntimeStatus(plugin.id)
      const breaker = breakers.find(item => item.id === plugin.id)
      const state = !plugin.enabled ? 'disabled' : breaker && breaker.retryAt > Date.now() ? 'circuit-open' : runtime.state
      return [plugin.id, { ...runtime, state, rss: pluginProcessRss(plugin.id), retryAt: breaker?.retryAt }]
    })),
    settings,
    roots,
    ui: toPluginUiView(ui),
    errors
  })
}
