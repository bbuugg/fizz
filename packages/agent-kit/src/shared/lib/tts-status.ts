/**
 * 语音合成服务的运行时缓存（`GET /api/tts/providers`）。
 *
 * 与 `speech-status.ts` 同一套模块级缓存 + 订阅：设置页、插件配置页的「测试连接」与后续
 * 语音输出入口共用一份清单，避免各自重复请求。
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { TtsProvidersResult } from '@fizz/plugin/tts'
import { createApi } from '@fizz/agent-client/api'
import { loadConnection } from '@fizz/agent-client/web-host'

let snapshot: TtsProvidersResult | null = null
let inflight: Promise<TtsProvidersResult | null> | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function setSnapshot(next: TtsProvidersResult | null): void {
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
export function getTtsProviders(): TtsProvidersResult | null {
  return snapshot
}

/** 把新鲜清单发布到缓存（设置页自己拉完之后调） */
export function publishTtsProviders(next: TtsProvidersResult | null): void {
  setSnapshot(next)
}

/** 拉一次 provider 清单；并发共用同一条请求，失败保留上一次快照 */
export function refreshTtsProviders(force = false): Promise<TtsProvidersResult | null> {
  if (!force && snapshot) return Promise.resolve(snapshot)
  if (inflight) {
    if (!force) return inflight
    return inflight.then(() => refreshTtsProviders(true))
  }

  inflight = (async () => {
    try {
      const connection = loadConnection()
      if (!connection) {
        setSnapshot(null)
        return null
      }
      const next = await createApi(connection).ttsProviders()
      setSnapshot(next)
      return next
    } catch {
      return snapshot
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** 订阅合成服务清单（首次挂载时刷新一次；已有缓存先用缓存，后台再对账） */
export function useTtsProviders(): TtsProvidersResult | null {
  const current = useSyncExternalStore(subscribe, getTtsProviders, () => null)
  useEffect(() => {
    const refreshFromPlugin = (): void => {
      void refreshTtsProviders(true)
    }
    window.addEventListener('fizz:tts-providers-refresh', refreshFromPlugin)
    void refreshTtsProviders(true)
    return () => window.removeEventListener('fizz:tts-providers-refresh', refreshFromPlugin)
  }, [])
  return current
}
