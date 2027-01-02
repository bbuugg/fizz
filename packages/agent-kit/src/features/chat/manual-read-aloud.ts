/**
 * 手动朗读会话（按会话保存断点）：
 * - 切换会话时暂停并保留断点，切回来从断点继续；
 * - 用户点停止 / 播完 / 出错才清空会话与断点；
 * - 全局只有一个播放器，手动朗读接管自动朗读（同会话停掉、其它会话暂停保留断点）。
 */
import { t } from '@fizz/i18n'
import { toast } from 'sonner'
import { TTS_BROWSER_PROVIDER_ID } from '@fizz/plugin/tts'
import {
  browserTtsSupported, resolveTtsProvider, synthesizeTtsAudio, ttsPlayback,
  type TtsPlaybackCheckpoint, type TtsPrepareOptions, type TtsPreparedSpeech
} from '@fizz/agent-client/tts'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { getTtsProviders, refreshTtsProviders } from '@fizz/agent-kit/shared/lib/tts-status'
import { pauseAutoReadAloud, stopAutoReadAloud } from './auto-read-aloud'

export interface ManualReadAloudState {
  /** 正在朗读（非暂停） */
  active: boolean
  /** 因切会话 / 组件卸载暂停，断点仍保留 */
  paused: boolean
  conversationId: string | null
  messageId: string | null
}

export const IDLE_MANUAL_READ_ALOUD_STATE: ManualReadAloudState = {
  active: false,
  paused: false,
  conversationId: null,
  messageId: null
}

interface ManualSession {
  conversationId: string
  messageId: string
  text: string
  providerId: string
  /** 插件音频已合成好的分段素材：暂停恢复时复用，避免重新合成。 */
  prepared: TtsPreparedSpeech | null
  checkpoint: TtsPlaybackCheckpoint | null
  controller: AbortController | null
  paused: boolean
}

let current: ManualSession | null = null
let snapshot: ManualReadAloudState = IDLE_MANUAL_READ_ALOUD_STATE
const listeners = new Set<() => void>()

function publishFromCurrent(): void {
  const next: ManualReadAloudState = current
    ? {
        active: !current.paused,
        paused: current.paused,
        conversationId: current.conversationId,
        messageId: current.messageId
      }
    : IDLE_MANUAL_READ_ALOUD_STATE
  if (
    snapshot.active === next.active &&
    snapshot.paused === next.paused &&
    snapshot.conversationId === next.conversationId &&
    snapshot.messageId === next.messageId
  ) return
  snapshot = next
  for (const listener of listeners) listener()
}

export function subscribeManualReadAloud(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getManualReadAloudState(): ManualReadAloudState {
  return snapshot
}

export function isManualReadAloudActiveFor(
  state: ManualReadAloudState,
  conversationId: string | undefined,
  messageId: string
): boolean {
  return state.active && state.conversationId === (conversationId ?? '') && state.messageId === messageId
}

function synthesize(options: Omit<TtsPrepareOptions, 'synthesize'>): Promise<TtsPreparedSpeech> {
  return synthesizeTtsAudio({
    ...options,
    synthesize: (input, signal) => {
      const api = useAgentStore.getState().getApi()
      if (!api) return Promise.reject(new Error(t('API 不可用')))
      return api.ttsSynthesize(input, signal)
    }
  })
}

async function runSession(session: ManualSession, resume?: TtsPlaybackCheckpoint): Promise<void> {
  const controller = new AbortController()
  session.controller = controller
  publishFromCurrent()
  try {
    const providers = getTtsProviders()?.providers ?? []
    const resolved = resolveTtsProvider(session.providerId, providers, browserTtsSupported())
    if (resolved === TTS_BROWSER_PROVIDER_ID) {
      await ttsPlayback.speak({
        text: session.text,
        providerId: session.providerId,
        providers,
        signal: controller.signal,
        resume,
        synthesize: (input, signal) => {
          const api = useAgentStore.getState().getApi()
          if (!api) return Promise.reject(new Error(t('API 不可用')))
          return api.ttsSynthesize(input, signal)
        }
      })
    } else {
      const prepared = session.prepared ?? await synthesize({
        text: session.text,
        providerId: session.providerId,
        providers,
        signal: controller.signal
      })
      if (controller.signal.aborted) throw new DOMException('朗读已停止', 'AbortError')
      session.prepared = prepared
      await ttsPlayback.playPrepared(prepared, { signal: controller.signal, resume })
    }
  } catch (error) {
    if (!controller.signal.aborted && !(error instanceof Error && error.name === 'AbortError')) {
      toast.error(t('朗读失败：{error}', { error: error instanceof Error ? error.message : String(error) }))
    }
  } finally {
    if (session.controller === controller) {
      session.controller = null
      if (current === session && !session.paused) {
        current = null
        publishFromCurrent()
      }
    }
  }
}

export function startManualReadAloud(args: {
  conversationId?: string
  messageId: string
  text: string
  providerId: string
}): void {
  const conversationId = args.conversationId ?? ''
  if (current && current.conversationId === conversationId && current.messageId === args.messageId) {
    if (current.paused) resumeManualReadAloud(conversationId)
    return
  }
  // 同一会话里手动朗读接管自动朗读；其它会话的自动朗读只暂停、保留断点。
  stopAutoReadAloud(conversationId)
  pauseAutoReadAloud()
  stopManualReadAloud()
  void refreshTtsProviders()
  const session: ManualSession = {
    conversationId,
    messageId: args.messageId,
    text: args.text,
    providerId: args.providerId,
    prepared: null,
    checkpoint: null,
    controller: null,
    paused: false
  }
  current = session
  void runSession(session)
}

function pauseSession(session: ManualSession): void {
  if (session.paused) return
  const checkpoint = ttsPlayback.pause()
  if (checkpoint) session.checkpoint = checkpoint
  session.paused = true
  const controller = session.controller
  session.controller = null
  controller?.abort()
  publishFromCurrent()
}

/** 暂停当前手动朗读并保留断点（切会话 / 卸载时调用）。 */
export function pauseManualReadAloud(conversationId?: string): void {
  const session = current
  if (!session || session.paused) return
  if (conversationId !== undefined && session.conversationId !== conversationId) return
  pauseSession(session)
}

/** 从断点恢复指定会话的手动朗读；没有暂停中的会话时返回 false。 */
export function resumeManualReadAloud(conversationId: string): boolean {
  const session = current
  if (!session || !session.paused || session.conversationId !== conversationId) return false
  session.paused = false
  const checkpoint = session.checkpoint ?? undefined
  session.checkpoint = null
  void runSession(session, checkpoint)
  return true
}

/** 用户点停止（或开始读别的消息）：清空会话与断点。 */
export function stopManualReadAloud(conversationId?: string): void {
  const session = current
  if (!session) return
  if (conversationId !== undefined && session.conversationId !== conversationId) return
  current = null
  const controller = session.controller
  session.controller = null
  session.paused = false
  controller?.abort()
  publishFromCurrent()
}
