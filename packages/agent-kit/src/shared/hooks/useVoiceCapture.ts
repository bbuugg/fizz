/** 语音输入的适配器门面：选择引擎，按会话生命周期而非厂商或流式能力驱动界面。 */
import { useEffect, useRef, useState } from 'react'
import { usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { useSpeechProviders } from '@fizz/agent-kit/shared/lib/speech-status'
import { usePreferredMicrophone } from '@fizz/agent-kit/shared/lib/mic-prefs'
import { createCaptureQueue, idleCapture, type CaptureState } from '../lib/voice-adapters/capture-queue'
import {
  createBrowserVoiceAdapter,
  createServerVoiceAdapter,
  resolveVoiceEngine,
  voiceEngineNoneMessage,
  type VoiceEngine
} from '@fizz/agent-kit/shared/lib/voice-adapters'

export type { VoiceEngine } from '@fizz/agent-kit/shared/lib/voice-adapters'

export interface UseVoiceCaptureOptions {
  onTranscript: (text: string) => void
  silenceTimeoutMs?: number
  onUnavailable?: () => void
  onError?: (message: string) => void
}

export interface UseVoiceCaptureResult extends CaptureState {
  supported: boolean
  listening: boolean
  processing: boolean
  showSpinner: boolean
  /** 快捷键与提交守卫必须同步读取，不能依赖上一帧 React 状态。 */
  busy: () => boolean
  start: () => boolean
  stop: () => void
  cancel: () => void
  engine: VoiceEngine
}

const browserAdapter = createBrowserVoiceAdapter()

export function useVoiceCapture(options: UseVoiceCaptureOptions): UseVoiceCaptureResult {
  const providerPref = usePreference('fizz.agent.speechProvider', 'auto')
  const language = usePreference('fizz.web.voiceLanguage', 'auto').trim()
  const providers = useSpeechProviders()
  const microphoneId = usePreferredMicrophone()
  const selection = resolveVoiceEngine(providerPref, providers?.providers ?? [], browserAdapter.isSupported(), providers !== null)
  const latest = useRef({ options, selection, language, microphoneId })
  latest.current = { options, selection, language, microphoneId }

  const [state, setState] = useState(idleCapture)
  const [queue] = useState(() => createCaptureQueue(setState, {
    onTranscript: text => latest.current.options.onTranscript(text),
    onError: message => latest.current.options.onError?.(message),
    onUnavailable: () => latest.current.options.onUnavailable?.()
  }))
  useEffect(() => queue.cancel, [queue])
  useEffect(() => {
    if (!['success', 'silent', 'empty', 'error'].includes(state.phase)) return
    const timer = window.setTimeout(() => setState(current => current === state ? idleCapture : current),
      state.phase === 'success' ? 800 : 2200)
    return () => window.clearTimeout(timer)
  }, [state])

  // 等待本身立即生效（可取消、阻止误发），只延后旋转动画，避免快模型闪烁。
  const [visibleSince, setVisibleSince] = useState<number | null>(null)
  useEffect(() => {
    const since = state.processingSince
    if (since === null) return
    const timer = window.setTimeout(() => setVisibleSince(since), Math.max(0, since + 200 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [state.processingSince])

  const start = (): boolean => {
    const { options, selection, language, microphoneId } = latest.current
    if (selection.kind === 'none') {
      options.onError?.(voiceEngineNoneMessage(selection))
      return false
    }
    return queue.start(callbacks => {
      const adapter = selection.kind === 'browser' ? browserAdapter : createServerVoiceAdapter(selection.adapterId)
      return adapter.start({
        ...(language && language !== 'auto' ? { language } : {}),
        ...(options.silenceTimeoutMs === undefined ? {} : { silenceTimeoutMs: options.silenceTimeoutMs }),
        ...(microphoneId ? { microphoneId } : {}),
        ...(selection.kind === 'server' ? {
          providerId: selection.adapterId,
          maxDurationSec: selection.provider.capabilities.maxDurationSec
        } : {})
      }, callbacks)
    })
  }
  return {
    ...state,
    supported: selection.kind !== 'none' || queue.busy(),
    listening: state.phase === 'listening',
    processing: state.pendingCount > 0,
    showSpinner: state.processingSince !== null && state.processingSince === visibleSince,
    busy: queue.busy,
    start,
    stop: queue.stop,
    cancel: queue.cancel,
    engine: selection.kind
  }
}
