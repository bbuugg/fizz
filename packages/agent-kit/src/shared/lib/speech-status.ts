/**
 * 语音识别服务的**运行时缓存**（`GET /api/speech/providers`）。
 *
 * 谁需要它：输入框那颗麦克风（有没有可用的识别服务、当前选的是哪个）、设置页的语音面板
 * （provider 列表 / 配置状态 / 插件设置项）。
 *
 * 为什么是模块级缓存 + 订阅，而不是每处各拉一次：
 * - 输入框在页面上可能有多个（分屏两栏、容器工作台），各拉一次就是同一秒打好几次；
 * - 服务端按插件源码 / 设置值的指纹缓存，读取很轻，但也没必要每帧都问。
 *
 * 拉取用 `loadConnection()` 自己建 api（与旧版同一理由：不把 `agent-store` 的副作用
 * 拖进只 mock 了半个 store 的单测）。还没连上服务端时返回 null —— 输入框按「服务端适配器
 * 不可用」处理，不抛错。
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { SpeechProvidersResult } from '@fizz/plugin/speech'
import { createApi } from '@fizz/agent-client/api'
import { loadConnection } from '@fizz/agent-client/web-host'

let snapshot: SpeechProvidersResult | null = null
let inflight: Promise<SpeechProvidersResult | null> | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function setSnapshot(next: SpeechProvidersResult | null): void {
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
export function getSpeechProviders(): SpeechProvidersResult | null {
  return snapshot
}

/**
 * 把新鲜清单**发布**到缓存（设置页自己拉完之后调）。
 *
 * 设置页需要自己的错误处理（拉失败要提示），所以它用 `app.api` 自己请求；
 * 请求成功后调这里，输入框那边（读同一份缓存）才能立刻看到「刚配置好 / 刚停用」。
 */
export function publishSpeechProviders(next: SpeechProvidersResult | null): void {
  setSnapshot(next)
}

/**
 * 拉一次 provider 清单。
 *
 * 并发调用共用同一条请求；`force` 用于「刚保存插件设置 / 刚测试完」这类需要立刻对账的
 * 场景。网络抖动时**保留上一次的清单**（别让界面瞬间退回「没有可用服务」）。
 */
export function refreshSpeechProviders(force = false): Promise<SpeechProvidersResult | null> {
  if (!force && snapshot) return Promise.resolve(snapshot)
  if (inflight) {
    if (!force) return inflight
    // 强制刷新时若已有请求在途（可能是保存配置 / 启停前发出的旧结果），
    // 不能把旧结果当最终答案：等它落地后再拉一次
    return inflight.then(() => refreshSpeechProviders(true))
  }

  inflight = (async () => {
    try {
      const connection = loadConnection()
      if (!connection) {
        setSnapshot(null)
        return null
      }
      const next = await createApi(connection).speechProviders()
      setSnapshot(next)
      return next
    } catch {
      // 旧服务端没有这条路由 / 网络抖动：保留上一次的清单（没有就是 null）
      return snapshot
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** 订阅 provider 清单（首次挂载时刷新一次；已有缓存先用缓存，后台再对账） */
export function useSpeechProviders(): SpeechProvidersResult | null {
  const current = useSyncExternalStore(subscribe, getSpeechProviders, () => null)
  useEffect(() => {
    const refreshFromPlugin = (): void => { void refreshSpeechProviders(true) }
    window.addEventListener('fizz:speech-providers-refresh', refreshFromPlugin)
    void refreshSpeechProviders(true)
    return () => window.removeEventListener('fizz:speech-providers-refresh', refreshFromPlugin)
  }, [])
  return current
}
