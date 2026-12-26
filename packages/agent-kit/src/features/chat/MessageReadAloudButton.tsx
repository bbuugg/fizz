/** AI 消息手动朗读：与设置页共用全局播放队列；每个按钮只取消自己发起的播放。 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Loader2, Square, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import type { AgentChatMessage } from '@fizz/contracts/agent-api'
import { ttsPlayback } from '@fizz/agent-client/tts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { getTtsProviders, refreshTtsProviders } from '@fizz/agent-kit/shared/lib/tts-status'
import {
  getAutoReadAloudState,
  isAutoReadAloudActiveFor,
  stopAutoReadAloud,
  subscribeAutoReadAloud,
  type AutoReadAloudState
} from './auto-read-aloud'
import { IDLE_AUTO_READ_ALOUD_STATE } from './auto-read-aloud-state'
import { canReadMessage, messageSpeechText } from './message-speech'

const IDLE_AUTO_STATE: AutoReadAloudState = IDLE_AUTO_READ_ALOUD_STATE

export function MessageReadAloudButton({ message, conversationId }: { message: AgentChatMessage; conversationId?: string }) {
  const providerId = usePreference('fizz.agent.ttsProvider', 'auto')
  if (!canReadMessage(message, providerId)) return null
  return <ReadAloudButton key={`${message.id}:${providerId}`} message={message} providerId={providerId} conversationId={conversationId} />
}

function ReadAloudButton({ message, providerId, conversationId }: { message: AgentChatMessage; providerId: string; conversationId?: string }) {
  const tr = useT()
  const [active, setActive] = useState(false)
  const requestRef = useRef<AbortController | null>(null)
  const state = useSyncExternalStore(ttsPlayback.subscribe, ttsPlayback.getState, () => 'idle')
  const autoState = useSyncExternalStore(subscribeAutoReadAloud, getAutoReadAloudState, () => IDLE_AUTO_STATE)
  const autoReading = isAutoReadAloudActiveFor(autoState, conversationId, message.id)

  useEffect(() => {
    // 历史消息可能有数百条：复用缓存 / 同一条 in-flight 请求，不能每行 force 刷新。
    void refreshTtsProviders()
    return () => { requestRef.current?.abort(); requestRef.current = null }
  }, [])

  const play = async (): Promise<void> => {
    const controller = new AbortController()
    stopAutoReadAloud()
    requestRef.current = controller
    setActive(true)
    try {
      // 浏览器服务要在这次用户点击内同步发起，避免 await 后丢失用户激活。
      await ttsPlayback.speak({
        text: messageSpeechText(message),
        providerId,
        providers: getTtsProviders()?.providers ?? [],
        signal: controller.signal,
        synthesize: (input, signal) => {
          const api = useAgentStore.getState().getApi()
          if (!api) return Promise.reject(new Error(tr('API 不可用')))
          return api.ttsSynthesize(input, signal)
        }
      })
    } catch (error) {
      if (!controller.signal.aborted && !(error instanceof Error && error.name === 'AbortError')) {
        toast.error(tr('朗读失败：{error}', { error: error instanceof Error ? error.message : String(error) }))
      }
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null
        setActive(false)
      }
    }
  }

  const showingStop = active || autoReading
  const label = showingStop ? tr('停止朗读') : tr('朗读消息')
  return (
    <button
      type="button"
      data-reading={showingStop || undefined}
      title={label}
      aria-label={label}
      className="rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-auto"
      onClick={() => {
        if (autoReading) stopAutoReadAloud(conversationId)
        else if (requestRef.current) requestRef.current.abort()
        else void play()
      }}
    >
      {showingStop && state === 'preparing' ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
        : showingStop ? <Square aria-hidden="true" className="size-4" /> : <Volume2 aria-hidden="true" className="size-4" />}
    </button>
  )
}
