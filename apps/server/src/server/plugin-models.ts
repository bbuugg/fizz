/**
 * 插件注册的模型配置：**发现 → 挂载一遍 → 把 `ctx.models.register()` 的声明灌进领域层**。
 *
 * ## 为什么需要这一层（而不是在 `listModels()` 里现扫）
 *
 * `AgentDomain.listModels()` / `resolveModelConfig()` 是**同步**的（会话创建、状态推送、
 * 定时任务都在同步路径上读它）。插件的发现与 apply 是异步的，所以只能在后台把结果先算好，
 * 塞给领域层一个内存快照（`domain.setExternalModels`）。
 *
 * ## 刷新时机与成本
 *
 * - 服务端启动（`background.ts`）；
 * - 每一轮对话 / 定时任务 / 助手回合开始前（`refreshPluginModels()` 内部按指纹短路，
 *   文件与设置值都没变时只是几次 stat）；
 * - 插件安装 / 卸载 / 启停 / 保存设置（由 `invalidatePluginRuntime` 统一调 `invalidatePluginModels()` 清指纹）；
 * - `GET /api/models`（设置页打开时顺带刷新）。
 *
 * 指纹 = 插件目录源码（递归路径 + mtime + size + 启用态）+ 设置页里存的值（含密钥密文），
 * 统一由 `pluginFingerprint` 计算 —— 改插件源码 / 填完 token 下一次对话就生效。
 *
 * 模型列表由全局已安装插件提供，插件库不参与加载。
 */
import type { ModelsService } from '@fizz/plugin'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { activates, discoverServerPlugins, pluginFingerprint } from './plugin-roots'
import { domain, markDirty } from './state'
import type { PluginModelEntry } from '@fizz/workspace'
import { appLog } from '@fizz/workspace'
import { getPluginRuntime } from './plugin-runtime'

/**
 * 宿主给插件配置 id 加的前缀。用**插件 manifest 的 id**（稳定、跨安装）做命名空间：
 * 两个插件都声明 `id: 'main'` 不会撞；卸载后会话里拼好的 id 悬空时会得到明确的
 * 「配置不存在」。
 */
const ID_PREFIX = 'plugin:'

let appliedFingerprint: string | null = null
let pending: Promise<void> | null = null
let refreshAgain = false

/** 插件声明 → 领域层的只读配置（补时间戳与来源；apiKey 保持明文，解析时不再解密） */
function toEntry(
  pluginId: string,
  pluginName: string,
  reg: ReturnType<ModelsService['list']>[number]
): PluginModelEntry {
  const now = Date.now()
  const model = reg.models[0]?.id ?? ''
  const config: AiModelConfig = {
    id: `${ID_PREFIX}${pluginId}:${reg.id}`,
    name: reg.name || reg.id,
    kind: reg.kind,
    models: reg.models,
    model,
    createdAt: now,
    updatedAt: now,
    ...(reg.baseURL ? { baseURL: reg.baseURL } : {}),
    ...(reg.apiKey ? { apiKey: reg.apiKey } : {}),
    ...(reg.apiStyle ? { apiStyle: reg.apiStyle } : {}),
    ...(reg.temperature !== undefined ? { temperature: reg.temperature } : {}),
    ...(reg.maxTokens !== undefined ? { maxTokens: reg.maxTokens } : {}),
    ...(reg.contextMessages !== undefined ? { contextMessages: reg.contextMessages } : {})
  }
  return { ...config, pluginId, sourceName: pluginName }
}

/**
 * 重建插件模型配置。指纹没变时直接返回（幂等、可高频调用）。
 *
 * 失败只记日志并**保留上一次的清单**：一个插件写坏了不该让所有插件模型凭空消失，
 * 更不该让正在用它们的会话突然报「配置不存在」。
 */
export async function refreshPluginModels(): Promise<void> {
  if (pending) return pending
  const task = (async () => {
    while (true) {
      // 本轮读取期间若配置 / 运行时有变更（invalidatePluginModels），结束前再按新指纹跑一轮，
      // 否则保存设置恰好撞上在途刷新时会返回旧快照，调用方也没有下一次重跑机会。
      refreshAgain = false
      const descriptors = await discoverServerPlugins()
      const enabled = descriptors.filter((d) => activates(d, 'onModelDiscovery'))
      const fingerprint = await pluginFingerprint(enabled)
      if (fingerprint === appliedFingerprint) return

      const entries: PluginModelEntry[] = []
      try {
        for (const descriptor of enabled) {
          try {
            const runtime = await getPluginRuntime(descriptor)
            for (const reg of runtime.models.list()) {
              entries.push(toEntry(descriptor.id, descriptor.name, reg))
            }
          } catch (err) {
            console.warn(`[models] 插件挂载失败（已跳过）：${descriptor.id}`, err)
            appLog.warn(
              'plugin',
              `插件挂载失败（已跳过）：${descriptor.id}`,
              err instanceof Error ? (err.stack ?? err.message) : String(err)
            )
          }
        }
        domain.setExternalModels(entries)
        appliedFingerprint = fingerprint
        // 插件模型不进 JsonStore，不会触发 makeLiveStore 的自动标脏；不推快照前端会一直停在旧清单。
        markDirty(['models', 'health'])
      } catch (err) {
        console.warn('[models] 刷新插件模型配置失败（保留上一次的清单）：', err)
        appLog.warn(
          'plugin',
          '刷新插件模型配置失败（保留上一次的清单）',
          err instanceof Error ? (err.stack ?? err.message) : String(err)
        )
      }
      if (!refreshAgain) return
    }
  })().finally(() => {
    pending = null
    if (refreshAgain) {
      refreshAgain = false
      void refreshPluginModels().catch((err) => {
        console.warn('[models] 再次刷新插件模型配置失败：', err)
      })
    }
  })
  pending = task
  return task
}

/**
 * 作废缓存：安装 / 卸载 / 启停 / 保存插件设置后调用。
 *
 * 不立即重建 —— 下一次 `GET /api/models` 或下一轮对话会按需重建，避免安装流程里
 * 多挂一次插件。
 */
export function invalidatePluginModels(): void {
  appliedFingerprint = null
  if (pending) refreshAgain = true
}
