/**
 * 语音输入的**适配器门面**：按偏好与运行时状态挑一个适配器（浏览器识别 / 服务端 provider）。
 *
 * 调用方（Composer）只关心「有没有麦克风、点下去会不会出字」，不关心背后是哪家识别服务：
 * - `browser`：客户端内置的 Web Speech API 适配器（音频不出本机）；
 * - `server`：客户端通用服务端适配器（采 16kHz PCM → WS `/api/speech/stream` → 插件 provider）。
 *
 * 选择规则在 `voice-adapters/select.ts`（纯函数，有单测）。这里负责 React 状态
 * （`listening` / `interim`）与把回调转给最新一次渲染传入的选项。
 */
import { useEffect, useRef, useState } from 'react'
import { usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { useSpeechProviders } from '@fizz/agent-kit/shared/lib/speech-status'
import { usePreferredMicrophone } from '@fizz/agent-kit/shared/lib/mic-prefs'
import {
  createBrowserVoiceAdapter,
  createServerVoiceAdapter,
  resolveVoiceEngine,
  voiceEngineNoneMessage,
  type VoiceAdapter,
  type VoiceEngine,
  type VoiceSession
} from '@fizz/agent-kit/shared/lib/voice-adapters'

export type { VoiceEngine } from '@fizz/agent-kit/shared/lib/voice-adapters'

export interface UseVoiceCaptureOptions {
  /** 最终文本（一段话的结束点触发一次） */
  onTranscript: (text: string) => void
  /** 静音超时（毫秒，0 = 不自动停） */
  silenceTimeoutMs?: number
  /** 浏览器识别引擎没能接管麦克风（只在浏览器适配器下可能发生） */
  onUnavailable?: () => void
  /** 识别失败的具体原因（麦克风没权限 / 服务没配置 / 服务端报错） */
  onError?: (message: string) => void
}

export interface UseVoiceCaptureResult {
  /** 当前有没有可用的语音入口 */
  supported: boolean
  listening: boolean
  /** 未确认的中间结果（浏览器 = 临时识别；流式 provider = 模型 tentative） */
  interim: string
  /** 返回 false = 没接管（本来就在听 / 不可用） */
  start: () => boolean
  stop: () => void
  /** 消息已提交：立即关麦并丢弃尚未返回的识别结果 */
  cancel: () => void
  /** 当前选中的适配器类型（排障与界面提示用） */
  engine: VoiceEngine
}

/** 语言偏好：`auto` 落成 `undefined`（交给适配器自己判） */
function engineLanguage(pref: string): string | undefined {
  const value = pref.trim()
  return value === '' || value === 'auto' ? undefined : value
}

/** 浏览器适配器是进程级单例（无状态；每次 start 新建识别实例） */
const browserAdapter = createBrowserVoiceAdapter()

export function useVoiceCapture(options: UseVoiceCaptureOptions): UseVoiceCaptureResult {
  const providerPref = usePreference('fizz.agent.speechProvider', 'auto')
  const languagePref = usePreference('fizz.web.voiceLanguage', 'auto')
  const providersResult = useSpeechProviders()
  const microphoneId = usePreferredMicrophone()
  const language = engineLanguage(languagePref)

  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')

  const browserSupported = browserAdapter.isSupported()
  const selection = resolveVoiceEngine(
    providerPref,
    providersResult?.providers ?? [],
    browserSupported,
    providersResult !== null
  )

  interface ActiveSession {
    session: VoiceSession
    /** 会话令牌：取消 / 重开后旧回调（迟到的 final / error）一律丢弃 */
    token: object
    /** 已经调过 stop、正在等适配器收尾（final 可能很慢甚至丢回包） */
    stopping: boolean
  }
  const activeRef = useRef<ActiveSession | null>(null)

  /**
   * 最新一次渲染的输入。`start` 会被 composer 的快捷键 effect 闭包捕获（旧闭包也要能用），
   * 所以不能直接读 render 变量 —— 全部放 ref 现读。
   */
  const latestRef = useRef({
    providerPref,
    language,
    providersResult,
    microphoneId,
    options
  })
  latestRef.current = { providerPref, language, providersResult, microphoneId, options }

  const cancel = (): void => {
    const active = activeRef.current
    activeRef.current = null
    try {
      active?.session.cancel()
    } catch {
      // 取消失败不影响状态复位
    }
    setListening(false)
    setInterim('')
  }

  // 组件卸载（切标签 / 关面板）时一定要把麦关掉，别让系统托盘一直亮着「正在使用麦克风」
  useEffect(() => {
    return () => {
      const active = activeRef.current
      activeRef.current = null
      try {
        active?.session.cancel()
      } catch {
        // ignore
      }
    }
  }, [])

  const start = (): boolean => {
    const previous = activeRef.current
    if (previous) {
      // 还在收音 = 已在听（例如按钮开着的麦），不接管；但已经 stop、只在等
      // final 的旧会话不能挡住新一次按下 —— 快速按住/松开时 final 可能几百毫秒
      // 甚至更久不回来，继续等会表现为「再按打不开」。直接取消旧会话开新的。
      if (!previous.stopping) return false
      activeRef.current = null
      try {
        previous.session.cancel()
      } catch {
        // 旧会话取消失败不影响开新会话
      }
    }
    const latest = latestRef.current
    const currentSelection = resolveVoiceEngine(
      latest.providerPref,
      latest.providersResult?.providers ?? [],
      browserAdapter.isSupported(),
      latest.providersResult !== null
    )
    if (currentSelection.kind === 'none') {
      latest.options.onError?.(voiceEngineNoneMessage(currentSelection))
      return false
    }

    const token = {}
    /** adapter.start() 返回前也可能同步回调（例如开 socket 失败）：那一段不按 activeRef 拦 */
    let returned = false
    const isCurrent = (): boolean => activeRef.current?.token === token
    const acceptEvent = (): boolean => !returned || isCurrent()

    const session = (() => {
      const adapter: VoiceAdapter =
        currentSelection.kind === 'browser'
          ? browserAdapter
          : createServerVoiceAdapter(currentSelection.adapterId)
      try {
        return adapter.start(
          {
            ...(latest.language ? { language: latest.language } : {}),
            ...(latest.options.silenceTimeoutMs === undefined
              ? {}
              : { silenceTimeoutMs: latest.options.silenceTimeoutMs }),
            ...(latest.microphoneId ? { microphoneId: latest.microphoneId } : {}),
            ...(currentSelection.kind === 'server'
              ? {
                  providerId: currentSelection.adapterId,
                  maxDurationSec: currentSelection.provider.capabilities.maxDurationSec
                }
              : {})
          },
          {
            onInterim: (text) => {
              if (acceptEvent()) setInterim(text)
            },
            onTranscript: (text) => {
              if (acceptEvent()) latest.options.onTranscript(text)
            },
            onError: (message) => {
              if (acceptEvent()) latest.options.onError?.(message)
            },
            onUnavailable: () => {
              if (acceptEvent()) latest.options.onUnavailable?.()
            },
            onEnd: () => {
              if (!returned || !isCurrent()) return
              activeRef.current = null
              setListening(false)
              setInterim('')
            }
          }
        )
      } catch (error) {
        latest.options.onError?.(error instanceof Error ? error.message : String(error))
        return null
      }
    })()

    returned = true
    if (!session) {
      // 适配器内部可能已经调过 onEnd（它看到 activeRef 为空就忽略了），这里只复位界面
      setListening(false)
      setInterim('')
      return false
    }

    activeRef.current = { session, token, stopping: false }
    setListening(true)
    setInterim('')
    return true
  }

  const stop = (): void => {
    const active = activeRef.current
    if (!active) return
    active.stopping = true
    // 界面立刻退回未在听；会话等 final 回来（非流式厂商要几秒）后由 onEnd 清引用
    setListening(false)
    setInterim('')
    try {
      active.session.stop()
    } catch (error) {
      latestRef.current.options.onError?.(error instanceof Error ? error.message : String(error))
      activeRef.current = null
    }
  }

  return {
    supported: selection.kind !== 'none',
    listening,
    interim,
    start,
    stop,
    cancel,
    engine: selection.kind
  }
}
