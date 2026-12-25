/** 自动朗读队列：一段文本完成后按顺序播放，播放当前段时按设置预合成后续若干段。 */
import { TTS_BROWSER_PROVIDER_ID, ttsPrefetchCountFromPref } from '@fizz/contracts'
import {
  browserTtsSupported, resolveTtsProvider, synthesizeTtsAudio, ttsPlayback
} from '@fizz/agent-client/tts'
import { getTtsProviders, refreshTtsProviders } from '@fizz/agent-kit/shared/lib/tts-status'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { subscribePrefs } from '@fizz/agent-kit/shared/lib/prefs-sync'
import { getPreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { AutoReadAloudQueue } from './auto-read-aloud-queue'

function getAutoTtsProvider(): string {
  // 偏好总线的读取不依赖 React，自动队列可在渲染外稳定取当前设置。
  return getPreference('fizz.agent.ttsProvider', 'auto')
}

export interface AutoReadAloudState {
  /** 是否正在自动朗读（排队中 / 预合成中 / 播放中） */
  active: boolean
  /** 当前段的 segmentKey（`<messageId>:<partIndex>`）；空闲时为 null */
  key: string | null
}

const IDLE_STATE: AutoReadAloudState = { active: false, key: null }
let activeKey: string | null = null
let stateSnapshot: AutoReadAloudState = IDLE_STATE
const stateListeners = new Set<() => void>()

function publishActiveKey(key: string | null): void {
  if (activeKey === key) return
  activeKey = key
  stateSnapshot = key === null ? IDLE_STATE : { active: true, key }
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

const autoQueue = new AutoReadAloudQueue({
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
  playPrepared: (prepared, signal) => ttsPlayback.playPrepared(prepared, { signal }),
  async speakDirect(item, providerId, signal) {
    const providers = (await refreshTtsProviders())?.providers ?? getTtsProviders()?.providers ?? []
    if (signal.aborted) throw new DOMException('朗读已停止', 'AbortError')
    await ttsPlayback.speak({
      text: item.text,
      providerId,
      providers,
      signal,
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
  stopPlayback: () => ttsPlayback.stop(),
  onActiveChange: publishActiveKey
})

// 服务端下行同步（另一窗口改了设置 / 跨端同步）时立即调整预取窗口。
subscribePrefs(['fizz.agent.ttsPrefetchCount', 'fizz.agent.ttsProvider'], () => autoQueue.syncSettings())

/** 本窗口通过 setPreference 改完预取段数 / 合成服务后调用，立即收缩或补齐预取。 */
export function notifyAutoReadAloudSettingsChanged(): void {
  autoQueue.syncSettings()
}

export function stopAutoReadAloud(): void {
  autoQueue.stop()
}

export function enqueueAutoReadAloud(text: string, segmentKey: string): void {
  // 非 force 刷新有缓存直接复用，顺带在首次朗读前预热 provider 清单供预取判断。
  void refreshTtsProviders()
  autoQueue.enqueue(text, segmentKey)
}
