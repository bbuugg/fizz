/**
 * 本机语音的**运行时状态缓存**（`GET /api/speech/status`）。
 *
 * 谁需要它：输入框那颗麦克风（要不要显示 / 点了会不会有反应）、设置页的语音面板
 * （模型装没装、下载到几成）。
 *
 * 为什么是模块级缓存 + 订阅，而不是每处各拉一次：
 * - 输入框在页面上可能有多个（分屏两栏、容器工作台），各拉一次就是同一秒打好几次；
 * - 状态里的「安装了哪个模型」不常变，但**下载进度**在变 —— 设置页轮询时把新值写回这里，
 *   输入框那边也就能同步看到「刚下完」。
 *
 * 拉取用 `useAgentStore.getState().getApi()`（与其它非 React 模块同一套取法）：
 * 还没连上服务端时它返回 null，这里就当「本机语音不可用」，不抛错 —— 麦克风按钮不显示，
 * 比点下去弹「请求失败」友好。
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { SpeechStatus } from '@fizz/contracts'
import { createApi } from '@fizz/agent-client/api'
import { loadConnection } from '@fizz/agent-client/web-host'

let snapshot: SpeechStatus | null = null
let inflight: Promise<SpeechStatus | null> | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function setSnapshot(next: SpeechStatus | null): void {
  snapshot = next
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 当前缓存（没拉过 = null） */
export function getSpeechStatus(): SpeechStatus | null {
  return snapshot
}

/**
 * 把新鲜状态**发布**到缓存（设置页自己拉完之后调）。
 *
 * 设置页需要自己的错误处理（拉失败要提示），所以它用 `app.api` 自己请求；
 * 请求成功后调这里，输入框那边（读同一份缓存）才能立刻看到「刚下完 / 刚删掉」。
 */
export function publishSpeechStatus(next: SpeechStatus | null): void {
  setSnapshot(next)
}

/**
 * 拉一次状态。
 *
 * 并发调用共用同一条请求（设置页挂载 + 输入框首次渲染常常同时发生）；
 * `force` 用于「刚下完 / 刚删完」这类需要立刻对账的场景。
 */
export function refreshSpeechStatus(force = false): Promise<SpeechStatus | null> {
  if (inflight) return inflight
  if (snapshot && !force) return Promise.resolve(snapshot)

  /*
   * 这里**自己建一个 api 实例**，而不是从 `stores/agent-store` 取。
   *
   * 原因有二：
   * 1. `agent-store` 在模块初始化时就会 `bindCrossWindowPrefs()`（订阅语言 / 权限档 /
   *    会话偏好）——本模块被 `Composer` 间接引入，会把那串副作用带进一些只 mock 了半个
   *    `shared/lib/language` 的单测里，整文件直接失败；
   * 2. 状态查询是**只读的一次性请求**，不需要 store 那套缓存与 401 收场
   *    （失败就当「本机语音不可用」，界面自会退回浏览器识别那条路）。
   *
   * `loadConnection()` 在 desktop = 宿主持有的连接，在 web = localStorage；
   * 都没有（还没登录 / 还没连上）就返回 null，不抛错。
   */
  inflight = (async () => {
    try {
      const connection = loadConnection()
      if (!connection) {
        setSnapshot(null)
        return null
      }
      const next = await createApi(connection).speechStatus()
      setSnapshot(next)
      return next
    } catch {
      // 旧服务端没有这条路由 / 网络抖动：保持 null（界面按「本机语音不可用」处理）
      setSnapshot(null)
      return null
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** 订阅状态（首次挂载时自动拉一次；已有缓存就复用） */
export function useSpeechStatus(): SpeechStatus | null {
  const current = useSyncExternalStore(subscribe, getSpeechStatus, () => null)
  useEffect(() => {
    if (!getSpeechStatus()) void refreshSpeechStatus()
  }, [])
  return current
}

/**
 * 这台机器上「本机转写」现在能不能用：平台支持 + 选中的模型已安装。
 *
 * 只判这两条，**不判是否已加载** —— 加载是第一次转写时才发生的事，
 * 拿它当门槛会让「刚下完模型」的用户以为功能没生效。
 */
export function isLocalVoiceReady(status: SpeechStatus | null): boolean {
  if (!status || !status.supported) return false
  return status.models.some((model) => model.selected && model.installed)
}
