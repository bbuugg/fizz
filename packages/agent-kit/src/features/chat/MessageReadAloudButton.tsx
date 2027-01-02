/** AI 消息手动朗读：与设置页共用全局播放队列；会话级断点由 manual-read-aloud 保存。 */
import { useEffect, useSyncExternalStore } from 'react'
import { Loader2, Square, Volume2 } from 'lucide-react'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { ttsPlayback } from '@fizz/agent-client/tts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { refreshTtsProviders } from '@fizz/agent-kit/shared/lib/tts-status'
import {
  getAutoReadAloudState,
  isAutoReadAloudActiveFor,
  stopAutoReadAloud,
  subscribeAutoReadAloud,
  type AutoReadAloudState
} from './auto-read-aloud'
import { IDLE_AUTO_READ_ALOUD_STATE } from './auto-read-aloud-state'
import {
  getManualReadAloudState,
  IDLE_MANUAL_READ_ALOUD_STATE,
  isManualReadAloudActiveFor,
  startManualReadAloud,
  stopManualReadAloud,
  subscribeManualReadAloud,
  type ManualReadAloudState
} from './manual-read-aloud'
import { canReadMessage, messageSpeechText } from './message-speech'

const IDLE_AUTO_STATE: AutoReadAloudState = IDLE_AUTO_READ_ALOUD_STATE
const IDLE_MANUAL_STATE: ManualReadAloudState = IDLE_MANUAL_READ_ALOUD_STATE

export function MessageReadAloudButton({ message, conversationId }: { message: AgentChatMessage; conversationId?: string }) {
  const providerId = usePreference('fizz.agent.ttsProvider', 'auto')
  if (!canReadMessage(message, providerId)) return null
  return <ReadAloudButton key={`${message.id}:${providerId}`} message={message} providerId={providerId} conversationId={conversationId} />
}

function ReadAloudButton({ message, providerId, conversationId }: { message: AgentChatMessage; providerId: string; conversationId?: string }) {
  const tr = useT()
  const state = useSyncExternalStore(ttsPlayback.subscribe, ttsPlayback.getState, () => 'idle')
  const autoState = useSyncExternalStore(subscribeAutoReadAloud, getAutoReadAloudState, () => IDLE_AUTO_STATE)
  const autoReading = isAutoReadAloudActiveFor(autoState, conversationId, message.id)
  const manualState = useSyncExternalStore(subscribeManualReadAloud, getManualReadAloudState, () => IDLE_MANUAL_STATE)
  const manualReading = isManualReadAloudActiveFor(manualState, conversationId, message.id)

  useEffect(() => {
    // 历史消息可能有数百条：复用缓存 / 同一条 in-flight 请求，不能每行 force 刷新。
    void refreshTtsProviders()
  }, [])

  const showingStop = manualReading || autoReading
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
        else if (manualReading) stopManualReadAloud(conversationId)
        else {
          startManualReadAloud({
            conversationId,
            messageId: message.id,
            text: messageSpeechText(message),
            providerId
          })
        }
      }}
    >
      {showingStop && state === 'preparing' ? <Loader2 aria-hidden="true" className="size-4 motion-safe:animate-spin" />
        : showingStop ? <Square aria-hidden="true" className="size-4" /> : <Volume2 aria-hidden="true" className="size-4" />}
    </button>
  )
}
