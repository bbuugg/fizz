/**
 * 通用 `eager` 插件后台挂载（与具体插件 id 无关）：按 manifest 的 `eager: true` 在后台启动时
 * 挂载启用的长驻插件，并在运行时失效后按同一声明重挂。
 *
 * 会话追踪事件统一由 `chat-run.ts` 的 SSE 入帧出口与引擎 `emitCurrentTrace` 产生；这里不再
 * 另订阅一份 `eventBus` 重复发 `conversation:*` / 拼接 `assistant-message`（没有消费方还白拼全文）。
 *
 * 不硬编码任何插件 id；任何一个 eager 插件挂载失败只记日志，不影响其它插件与正常对话。
 */
import { discoverServerPlugins } from './plugin-roots'
import { getPluginRuntime } from './plugin-runtime'

let started = false

/** 挂载所有（或指定）已启用且声明了 `manifest.eager` 的插件长驻运行时。 */
export async function refreshEagerPlugins(pluginId?: string, options?: { strict?: boolean }): Promise<void> {
  if (!started) return
  try {
    const descriptors = await discoverServerPlugins()
    const targets = descriptors.filter(
      (p) => p.enabled && p.manifest.eager === true && (!pluginId || p.id === pluginId)
    )
    for (const descriptor of targets) {
      try {
        await getPluginRuntime(descriptor)
      } catch (error) {
        if (options?.strict) throw error
        console.warn(
          `[plugin-observability] eager 插件 ${descriptor.id} 挂载失败：`,
          error instanceof Error ? error.message : String(error)
        )
      }
    }
  } catch (error) {
    if (options?.strict) throw error
    console.warn('[plugin-observability] 刷新 eager 插件失败：', error instanceof Error ? error.message : String(error))
  }
}

export async function startPluginObservability(): Promise<void> {
  if (started) return
  started = true
  await refreshEagerPlugins()
}

export function stopPluginObservability(): void {
  started = false
}
