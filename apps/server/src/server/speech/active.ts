/**
 * 进行中的语音识别会话登记表。
 *
 * 为什么单独一份：插件运行时被回收（停用 / 卸载 / 改设置）时，旧 provider 名下还挂着
 * 的 WS 会话不能继续用旧凭据 / 旧适配器跑下去 —— 宿主统一取消它们。登记表不依赖
 * 注册表或调度器，两边都能引，避免循环依赖。
 */

export interface ActiveSpeechSession {
  pluginId: string
  /** 取消这次转写（释放厂商连接 / 计时器，不返回文本） */
  cancel(reason?: string): Promise<void> | void
}

const active = new Set<ActiveSpeechSession>()

/** 登记一个进行中的会话；返回 disposer（结束 / 取消后调用） */
export function registerActiveSpeechSession(session: ActiveSpeechSession): () => void {
  active.add(session)
  return () => {
    active.delete(session)
  }
}

/** 取消指定插件的会话；服务端停止时不传 id，取消全部。 */
export async function cancelAllActiveSpeechSessions(reason: string, pluginId?: string): Promise<void> {
  const list = [...active].filter(item => pluginId === undefined || item.pluginId === pluginId)
  for (const item of list) active.delete(item)
  await Promise.all(
    list.map(async (session) => {
      try {
        await session.cancel(reason)
      } catch {
        // 取消失败不影响其余会话
      }
    })
  )
}
