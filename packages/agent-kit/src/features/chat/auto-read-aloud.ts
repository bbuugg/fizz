/** 自动朗读队列：每个会话各一份，段完成后按顺序播放，播放当前段时按设置预合成后续若干段。 */
import { TTS_BROWSER_PROVIDER_ID } from '@fizz/plugin/tts'
import { ttsPrefetchCountFromPref } from '@fizz/workspace/prefs'
import {
  browserTtsSupported, resolveTtsProvider, synthesizeTtsAudio, ttsPlayback,
  type TtsPreparedSpeech
} from '@fizz/agent-client/tts'
import { getTtsProviders, refreshTtsProviders } from '@fizz/agent-kit/shared/lib/tts-status'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { subscribePrefs } from '@fizz/agent-kit/shared/lib/prefs-sync'
import { getPreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { AutoReadAloudQueue, type AutoReadAloudQueueDeps } from './auto-read-aloud-queue'
import {
  IDLE_AUTO_READ_ALOUD_STATE,
  isAutoReadAloudActiveFor,
  type AutoReadAloudState
} from './auto-read-aloud-state'

export { isAutoReadAloudActiveFor }
export type { AutoReadAloudState }

function getAutoTtsProvider(): string {
  // 偏好总线的读取不依赖 React，自动队列可在渲染外稳定取当前设置。
  return getPreference('fizz.agent.ttsProvider', 'auto')
}

const IDLE_STATE = IDLE_AUTO_READ_ALOUD_STATE
let activeConversationId: string | null = null
let stateSnapshot: AutoReadAloudState = IDLE_STATE
const stateListeners = new Set<() => void>()

function publish(conversationId: string | null, key: string | null): void {
  const next = conversationId !== null && key !== null
    ? { active: true, key, conversationId }
    : IDLE_STATE
  if (
    stateSnapshot.active === next.active &&
    stateSnapshot.key === next.key &&
    stateSnapshot.conversationId === next.conversationId
  ) return
  stateSnapshot = next
  for (const listener of stateListeners) listener()
}

/** 订阅自动朗读状态（界面据此显示「停止朗读」入口）。 */
export function subscribeAutoReadAloud(listener: () => void): () => void {
  stateListeners.add(listener)
  return () => { stateListeners.delete(listener) }
}

/** 读取自动朗读状态快照（useSyncExternalStore 用；引用在状态不变时保持稳定）。 */
export function getAutoReadAloudState(): AutoReadAloudState {
  return stateSnapshot
}

function queueDeps(conversationId: string): AutoReadAloudQueueDeps<TtsPreparedSpeech> {
  return {
    async prepare(item, providerId, signal) {
      const providers = (await refreshTtsProviders())?.providers ?? getTtsProviders()?.providers ?? []
      const api = useAgentStore.getState().getApi()
      if (!api) throw new Error('API 不可用')
      return synthesizeTtsAudio({
        text: item.text,
        providerId,
        providers,
        signal,
        synthesize: (input, reqSignal) => api.ttsSynthesize(input, reqSignal)
      })
    },
    playPrepared: (prepared, signal, resume) => ttsPlayback.playPrepared(prepared, { signal, resume }),
    async speakDirect(item, providerId, signal, resume) {
      const providers = (await refreshTtsProviders())?.providers ?? getTtsProviders()?.providers ?? []
      if (signal.aborted) throw new DOMException('朗读已停止', 'AbortError')
      await ttsPlayback.speak({
        text: item.text,
        providerId,
        providers,
        signal,
        resume,
        synthesize: (input, reqSignal) => {
          const api = useAgentStore.getState().getApi()
          if (!api) return Promise.reject(new Error('API 不可用'))
          return api.ttsSynthesize(input, reqSignal)
        }
      })
    },
    isPrefetchable(providerId) {
      try {
        const providers = getTtsProviders()?.providers ?? []
        return resolveTtsProvider(providerId, providers, browserTtsSupported()) !== TTS_BROWSER_PROVIDER_ID
      } catch {
        return false
      }
    },
    getProviderId: getAutoTtsProvider,
    getPrefetchCount: () => ttsPrefetchCountFromPref(getPreference('fizz.agent.ttsPrefetchCount', '1')),
    pausePlayback: () => ttsPlayback.pause(),
    stopPlayback: () => ttsPlayback.stop(),
    onActiveChange(key) {
      if (key !== null) {
        activeConversationId = conversationId
        publish(conversationId, key)
        return
      }
      if (activeConversationId !== conversationId) return
      activeConversationId = null
      publish(null, null)
    }
  }
}

const queues = new Map<string, AutoReadAloudQueue<TtsPreparedSpeech>>()

function queueOf(conversationId: string): AutoReadAloudQueue<TtsPreparedSpeech> {
  let queue = queues.get(conversationId)
  if (!queue) {
    queue = new AutoReadAloudQueue(queueDeps(conversationId))
    queues.set(conversationId, queue)
  }
  return queue
}

// 服务端下行同步（另一窗口改了设置 / 跨端同步）时立即调整预取窗口。
subscribePrefs(['fizz.agent.ttsPrefetchCount', 'fizz.agent.ttsProvider'], () => {
  for (const queue of queues.values()) queue.syncSettings()
})

/** 本窗口通过 setPreference 改完预取段数 / 合成服务后调用，立即收缩或补齐预取。 */
export function notifyAutoReadAloudSettingsChanged(): void {
  for (const queue of queues.values()) queue.syncSettings()
}

/**
 * 停止自动朗读。
 * - 传 `conversationId`：只停这一条会话的朗读队列，其它会话不受影响；
 * - 不传：清空全部会话的自动朗读（手动播放前要让出全局播放器时用）。
 */
export function stopAutoReadAloud(conversationId?: string): void {
  if (conversationId === undefined) {
    for (const queue of [...queues.values()]) queue.stop()
    queues.clear()
    activeConversationId = null
    publish(null, null)
    return
  }
  const queue = queues.get(conversationId)
  if (!queue) return
  queue.stop()
  queues.delete(conversationId)
  if (activeConversationId === conversationId) {
    activeConversationId = null
    publish(null, null)
  }
}

/**
 * 暂停自动朗读并保留断点（切会话 / 让出手动朗读时调用，不清空队列）。
 * - 传 `conversationId`：只暂停这一条会话；
 * - 不传：暂停全部会话的队列。
 */
export function pauseAutoReadAloud(conversationId?: string): void {
  if (conversationId === undefined) {
    for (const [id, queue] of queues) {
      queue.pause()
      if (activeConversationId === id) activeConversationId = null
    }
    publish(null, null)
    return
  }
  const queue = queues.get(conversationId)
  if (!queue) return
  queue.pause()
  if (activeConversationId === conversationId) {
    activeConversationId = null
    publish(null, null)
  }
}

/** 除指定会话外，其它会话的自动朗读队列全部暂停并保留断点。 */
export function pauseAutoReadAloudExcept(keepConversationId: string): void {
  for (const [id, queue] of queues) {
    if (id === keepConversationId) continue
    queue.pause()
    if (activeConversationId === id) activeConversationId = null
  }
  if (activeConversationId !== null && activeConversationId !== keepConversationId) {
    activeConversationId = null
  }
  if (activeConversationId === null) publish(null, null)
}

/** 从暂停处继续播放指定会话的自动朗读队列。 */
export function resumeAutoReadAloud(conversationId: string): void {
  if (activeConversationId !== null && activeConversationId !== conversationId) {
    pauseAutoReadAloud(activeConversationId)
  }
  queues.get(conversationId)?.resume()
}

export function enqueueAutoReadAloud(conversationId: string, text: string, segmentKey: string): void {
  if (!conversationId) return
  // 全局只有一个播放器：另一条会话开始自动朗读时先暂停它正在播的队列（保留断点），避免互相抢音频。
  if (activeConversationId !== null && activeConversationId !== conversationId) {
    pauseAutoReadAloud(activeConversationId)
  }
  void refreshTtsProviders()
  queueOf(conversationId).enqueue(text, segmentKey)
}
