/** AI 文本段完成后的自动朗读触发器；初次挂载历史消息时不追播。 */
import { useEffect, useRef } from 'react'
import { TTS_NONE_PROVIDER_ID } from '@fizz/plugin/tts'
import { usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { enqueueAutoReadAloud } from './auto-read-aloud'

export function AutoReadAloud({ conversationId, text, segmentKey, complete, streamingMessage }: {
  conversationId?: string
  text: string
  segmentKey: string
  complete: boolean
  streamingMessage: boolean
}) {
  const enabled = usePreference('fizz.agent.ttsAutoPlay', '0') !== '0'
  const providerId = usePreference('fizz.agent.ttsProvider', 'auto')
  const mountedRef = useRef(false)
  const completeRef = useRef(false)

  useEffect(() => {
    // 历史消息首次挂载时 complete=true，不能因为打开会话就把旧回复全部读一遍。
    if (!mountedRef.current) {
      mountedRef.current = true
      completeRef.current = complete
      if (conversationId && streamingMessage && complete && enabled && providerId !== TTS_NONE_PROVIDER_ID) {
        enqueueAutoReadAloud(conversationId, text, segmentKey)
      }
      return
    }
    if (!conversationId || !enabled || providerId === TTS_NONE_PROVIDER_ID || !complete || completeRef.current) {
      completeRef.current = complete
      return
    }
    completeRef.current = true
    enqueueAutoReadAloud(conversationId, text, segmentKey)
  }, [complete, conversationId, enabled, providerId, segmentKey, streamingMessage, text])

  return null
}
