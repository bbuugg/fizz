/**
 * 进行中的语音合成请求登记表。
 *
 * 插件运行时被回收（停用 / 卸载 / 改设置）时，旧 provider 名下还在跑的合成请求不能继续
 * 用旧凭据 / 旧适配器跑下去 —— 宿主统一取消它们。与 `speech/active.ts` 同一做法。
 */

export interface ActiveTtsRequest {
  pluginId: string
  cancel(reason?: string): Promise<void> | void
}

const active = new Set<ActiveTtsRequest>()

/** 登记一个进行中的合成请求；返回 disposer（结束 / 取消后调用） */
export function registerActiveTtsRequest(request: ActiveTtsRequest): () => void {
  active.add(request)
  return () => {
    active.delete(request)
  }
}

/** 取消指定插件的请求；服务端停止时不传 id，取消全部。 */
export async function cancelAllActiveTtsRequests(reason: string, pluginId?: string): Promise<void> {
  const list = [...active].filter(item => pluginId === undefined || item.pluginId === pluginId)
  for (const item of list) active.delete(item)
  await Promise.all(
    list.map(async (request) => {
      try {
        await request.cancel(reason)
      } catch {
        // 取消失败不影响其余请求
      }
    })
  )
}
