/**
 * 服务端视角的已安装插件根：「一次插件发现」的统一组装口。
 *
 * 只扫用户级根 `~/.fizz/plugins`；随产品分发的 `plugins/` 目录是插件**候选目录**
 * （位置由 `builtin-dirs.ts` 探测），不自动安装，须经 `plugin-catalog.ts` /
 * `api/plugins/install-task` 安装进用户级根后才会出现在这里。
 */
import { homedir } from 'node:os'
import { discoverPlugins, pluginSourceSignature, pluginsSafeMode, standardPluginRoots } from '@fizz/plugin/loader'
import type {
  PluginDescriptor,
  PluginRoot,
  PluginUiDeclaration,
  PluginUiView,
  StandardPluginSource
} from '@fizz/plugin'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import semver from 'semver'
import { version as hostVersion } from '../../package.json'
import { domain, store } from './state'

/** 独立的受信任 Pi 代码目录，绝不从项目、远端主机或请求参数推导。 */
export function serverPiExtensionDir() {
  return join(homedir(), '.fizz', 'pi-extensions')
}

/** 插件数据根目录：`<服务端数据目录>/plugins`（所有插件的 `ctx.storage` 都在它下面） */
export function pluginDataRoot(): string {
  return join(store.dataDir, 'plugins')
}

/** 插件数据目录：`<服务端数据目录>/plugins/<pluginId>`（全局共用一份） */
export function pluginDataDir(pluginId: string): string {
  return join(pluginDataRoot(), pluginId)
}

/**
 * 前端 bundle 的版本指纹：`<mtimeMs>-<size>`（36 进制，短一点）。
 *
 * 用 stat 而不是文件内容：界面清单**每次刷新都调它**，插件的 bundle 动辄几百 KB，
 * 每次读一遍纯属浪费；mtime + size 足以识别「插件作者改过 client.js」。
 * 文件被人删了返回 `undefined`（前端就不会去加载它，也不会一直报错）。
 */
export async function clientBundleRev(clientFile?: string): Promise<string | undefined> {
  if (!clientFile) return undefined
  const info = await fs.stat(clientFile).catch(() => null)
  if (!info?.isFile()) return undefined
  return `${Math.floor(info.mtimeMs).toString(36)}-${info.size.toString(36)}`
}

/**
 * 插件的**运行时配置** = `plugins.yml` 里的 config **叠加**设置页里存的值（后者优先：
 * 界面上显式改过的更新）。挂载时作为 `apply(ctx, config)` 的第二个参数交给插件。
 *
 * 约定：设置项的 `id` 就是 config 里的键名（见 `plugin.json` `settings` 的说明），所以两者能直接合并。
 * 返回值在没有配置时是 `undefined`（与「这个插件没配过任何东西」逐字节一致，老插件无感）。
 *
 * 密钥项在这里已经是**明文**（来自 `resolvePluginConfigValues`）—— 它只交给插件进程内存，
 * 绝不出网；要发给浏览器的走 `pluginSettingStates`（那份不含密钥值）。
 */
export function pluginRuntimeConfig(pluginId: string, ymlConfig?: unknown): unknown {
  const stored = domain.resolvePluginConfigValues(pluginId)
  if (Object.keys(stored).length === 0) return ymlConfig
  if (ymlConfig && typeof ymlConfig === 'object' && !Array.isArray(ymlConfig)) {
    return { ...(ymlConfig as Record<string, unknown>), ...stored }
  }
  // yml 没配（或配了非映射的值）：设置页里那些值就是配置本身
  return stored
}

/**
 * 把描述符的 `config` 换成运行时配置（供 `plugin-runtime` / `inspectPluginUi` 直接用）。
 *
 * 每轮对话、模型收集与设置页 inspect 都要这一道 —— 各写一遍的话，早晚
 * 出现「设置页里填的值，某条路径上没生效」，而那种漏法完全不报错。
 */
export function withRuntimeConfig(descriptors: PluginDescriptor[]): PluginDescriptor[] {
  return descriptors.map((item) => ({ ...item, config: pluginRuntimeConfig(item.id, item.config) }))
}

/**
 * 容器请求体要带的插件设置：容器里没有插件加载器、也读不到宿主设置存储，但内联挂载的插件
 * （如 `todowrite` 的可编辑提示词）需要用户改过的值。只带插件自己声明过的**非密钥**设置项，
 * 避免把密钥类配置带进容器请求体。
 */
export function containerPluginSettings(
  descriptors: PluginDescriptor[]
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const descriptor of descriptors) {
    if (!descriptor.enabled) continue
    const settings = descriptor.manifest?.settings ?? []
    const allowed = new Set(
      settings.filter((item) => !item.secret && item.type !== 'action').map((item) => item.id)
    )
    if (allowed.size === 0) continue
    const stored = domain.resolvePluginConfigValues(descriptor.id)
    const values: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(stored)) {
      if (allowed.has(key) && value !== undefined) values[key] = value
    }
    if (Object.keys(values).length > 0) out[descriptor.id] = values
  }
  return out
}

/**
 * 把「声明」合成「给前端的视图」：挂上当前值。
 *
 * - 非密钥项：带 `value`（没设过就不带，前端回落到 `default` / 占位提示）；
 * - 密钥项：**只带 `hasValue`**，明文绝不出网（与模型配置的 `hasApiKey` 同款，见
 *   `docs`/AGENTS.md 的「发往浏览器的视图不含明文密钥」）。
 */
export function toPluginUiView(
  ui: Record<string, PluginUiDeclaration>
): Record<string, PluginUiView> {
  const out: Record<string, PluginUiView> = {}
  for (const [pluginId, decl] of Object.entries(ui)) {
    const { values, secretIds, secretKeyNames } = domain.pluginSettingStates(pluginId)
    const secrets = new Set(secretIds)
    out[pluginId] = {
      settings: decl.settings.map((item) => {
        if (item.secret) {
          if (item.type === 'keyvalue') {
            // 加密的键值表只回传键名，值一律留空（留空 = 保持原值）
            const keys = secretKeyNames[item.id] ?? []
            const value = Object.fromEntries(keys.map((key) => [key, '']))
            return { ...item, value, hasValue: secrets.has(item.id) }
          }
          return { ...item, hasValue: secrets.has(item.id) }
        }
        const value = values[item.id]
        return value === undefined ? { ...item } : { ...item, value }
      })
    }
  }
  return out
}

/**
 * 一个界面项的前端 key：`插件id:类型:id`。
 *
 * 与前端标签登记（`pluginId + kind + id`）保持同一拼法；集中在这里算，免得两边写歪。
 */
export function surfaceKeyOf(
  pluginId: string,
  item: { kind: string; id: string }
): string {
  return `${pluginId}:${item.kind}:${item.id}`
}

/**
 * 「插件清单 + 设置值」的指纹：任一变化就说明**该重新 mount 了**。
 *
 * - 源码：目录内每个文件的相对路径 + `mtimeMs` + `size`（与 `@fizz/plugin/loader` 的模块缓存同一判据）；
 * - 配置：`domain.pluginValuesFingerprint`（含密钥**密文**，不含明文）。
 *
 * ⚠️ 配置必须进来：模型配置使用**内存快照**，只在插件文件变化时刷新的话，用户在设置页
 * 填完 token 也得重启才生效 —— 那种「填了没用」的 bug 极难自查。指纹里用密文而不是明文，
 * 是为了不把明文密钥拼进一个可能被日志/调试打出来的字符串。
 */
export async function pluginFingerprint(descriptors: PluginDescriptor[]): Promise<string> {
  const parts: string[] = []
  for (const item of descriptors) {
    const signature = await serverRevision(item)
    parts.push(
      `${item.id}|${item.enabled ? 1 : 0}|${signature}|${domain.pluginValuesFingerprint(item.id)}`
    )
  }
  return parts.sort().join('\n')
}

/**
 * 已安装插件的根列表：**只有用户级 `~/.fizz/plugins`**。
 *
 * 随产品分发的 `plugins/`（`resolvePluginCatalogDir()`）只是「插件库」，
 * 里面的插件不自动安装、不参与扫描挂载；用户在设置页选中后复制到用户级根里才会生效
 * （候选目录列表见 `plugin-catalog.ts`）。
 */
export function serverPluginRoots(): Array<PluginRoot<StandardPluginSource>> {
  return standardPluginRoots({ home: homedir() })
}

/**
 * 发现已安装插件：用户级根 + **全局**启停偏好。
 *
 * 每轮对话、插件路由与模型收集都用它 —— 组装规则只有一份，才不会出现
 * 「对话侧扫了插件、模型侧没扫」这种只在某一处少一个参数的 bug。
 */
let snapshot: { key: string; expires: number; plugins: Promise<PluginDescriptor[]> } | undefined
const revisions = new WeakMap<PluginDescriptor, Promise<string>>()

let registryGeneration = 0
/** 显式生命周期变更才推进代号；列表刷新和缓存过期不使在途调用失效。 */
export function pluginRegistryGeneration(): number { return registryGeneration }
export function invalidatePluginRegistry(): void {
  registryGeneration++
  snapshot = undefined
}

/** 描述符只属于一代目录快照，按需计算服务端指纹并合并并发读取。 */
export function serverRevision(item: PluginDescriptor): Promise<string> {
  let revision = revisions.get(item)
  if (!revision) {
    revision = pluginSourceSignature(item.dir, item)
    revisions.set(item, revision)
    void revision.catch(() => revisions.delete(item))
  }
  return revision
}

export async function discoverServerPlugins(options: { refresh?: boolean } = {}): Promise<PluginDescriptor[]> {
  const settings = domain.getGlobalPluginSettings()
  const safeMode = pluginsSafeMode()
  const key = JSON.stringify([settings.disabled, safeMode])
  if (options.refresh || !snapshot || snapshot.key !== key || Date.now() >= snapshot.expires) {
    const plugins = discoverPlugins({ home: homedir(), settings }).then(items =>
      items.map(item => safeMode || pluginVersionError(item) ? { ...item, enabled: false } : item))
    snapshot = { key, plugins, expires: Date.now() + (process.env.NODE_ENV === 'development' ? 1000 : 30_000) }
    void plugins.catch(() => { if (snapshot?.plugins === plugins) invalidatePluginRegistry() })
  }
  const current = snapshot
  const items = await current.plugins
  if (snapshot !== current) return discoverServerPlugins()
  return [...items]
}

export function activates(item: PluginDescriptor, event: import('@fizz/plugin').PluginActivation): boolean {
  return item.enabled && (item.manifest?.activationEvents?.includes(event) ?? true)
}

/** 保留在管理列表里，但在执行任何插件代码之前禁用。 */
export function pluginVersionError(item: PluginDescriptor): string | undefined {
  const range = item.manifest?.engines?.fizz
  if (range && !semver.satisfies(hostVersion, range)) {
    return `插件「${item.id}」要求 Fizz ${range}，当前版本 ${hostVersion}，请更新宿主或安装兼容的插件版本。`
  }
}

/** 远端只挂声明了 `manifest.supportsRemote` 的插件（与本地目录无关、可在远端环境工作）。 */
export async function discoverChatPlugins(opts: { remote?: boolean } = {}): Promise<PluginDescriptor[]> {
  const descriptors = await discoverServerPlugins()
  return descriptors.filter((plugin) => activates(plugin, 'onAgentTurn') && (!opts.remote || plugin.manifest?.supportsRemote === true))
}
