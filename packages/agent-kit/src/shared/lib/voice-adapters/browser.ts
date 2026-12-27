/**
 * 浏览器识别适配器（Web Speech API）。
 *
 * 只用 `SpeechRecognition` / `webkitSpeechRecognition`，不引入第三方依赖 ——
 * Chrome / Edge / Safari 都内置了。桌面 Electron 里没有可用的识别服务，所以这个适配器
 * 在那边 `isSupported()` 为 false，由服务端适配器接管。
 *
 * 行为要点（从原 `useVoiceInput` 原样搬来，都是踩过的坑）：
 * - `continuous: true`：一段话说完不停，继续收，直到用户点停或静音超时；
 * - `interimResults: true`：边说边显临时结果，`onTranscript` 只在最终确认时触发；
 * - 启动看门狗：`start()` 成功不代表引擎真的接了麦克风。`START_TIMEOUT_MS` 内没等到
 *   `audiostart` / `speechstart` / `result` 就 abort 并回调 `onUnavailable`；
 * - 非主动 `onend` 自动续听（Chrome 对停顿很敏感，常在半句后 onend）；
 * - 致命错误不续听（否则无限重启），能翻译成人话的报给用户。
 */
import type {
  VoiceAdapter,
  VoiceSession,
  VoiceSessionCallbacks,
  VoiceStartOptions
} from './types'

// ---------------------------------------------------------------------------
// Web Speech API 最小类型声明（项目 TS lib 不带；只覆盖真正用到的几个成员）
// ---------------------------------------------------------------------------
interface SpeechRecognitionAlternative {
  readonly transcript: string
  readonly confidence: number
}

interface SpeechRecognitionResult {
  readonly length: number
  readonly isFinal: boolean
  item(index: number): SpeechRecognitionAlternative
  [index: number]: SpeechRecognitionAlternative
}

interface SpeechRecognitionResultList {
  readonly length: number
  item(index: number): SpeechRecognitionResult
  [index: number]: SpeechRecognitionResult
}

interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number
  readonly results: SpeechRecognitionResultList
}

interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string
}

interface SpeechRecognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onaudiostart: ((this: SpeechRecognition, ev: Event) => void) | null
  onspeechstart: ((this: SpeechRecognition, ev: Event) => void) | null
  onresult: ((this: SpeechRecognition, ev: SpeechRecognitionEvent) => void) | null
  onend: ((this: SpeechRecognition, ev: Event) => void) | null
  onerror: ((this: SpeechRecognition, ev: SpeechRecognitionErrorEvent) => void) | null
  start(): void
  stop(): void
  abort(): void
}

type SpeechRecognitionCtor = new () => SpeechRecognition

/**
 * 点开麦后多久没有收到「引擎真的开始收声音」的事件就判定识别服务没接管音频（ms）。
 *
 * 只看 `onstart` 不够：它只说明服务接受了请求，不代表音频被采集。`onaudiostart`
 * / `onspeechstart` / `onresult` 才认（有人说话 / 出了结果，显然已经在收）。
 */
const START_TIMEOUT_MS = 6000

/** 续听重启延迟：onend 后立刻 start 在部分浏览器会抛 InvalidStateError / 报 network */
const RESTART_DELAY_MS = 120

/** start() 抛 InvalidStateError（刚 stop 过还没 settle）时的重试延迟 */
const START_RETRY_DELAY_MS = 150

/** 致命错误：不再续听，否则会无限重启 */
const FATAL_ERRORS = new Set([
  'network',
  'not-allowed',
  'service-not-allowed',
  'audio-capture',
  'language-not-supported',
  'bad-grammar'
])

/** 能直接说清原因的致命错误 → 给用户看的话 */
const FATAL_MESSAGES: Record<string, string> = {
  'not-allowed': '麦克风权限被拒绝：请在系统 / 浏览器的站点设置里允许后重试',
  'service-not-allowed': '麦克风权限被拒绝：请在系统 / 浏览器的站点设置里允许后重试',
  'audio-capture': '没有可用的麦克风（设备被占用或未接入）'
}

/** 语言代码 → 浏览器认识的 BCP 47 标签（`zh` 直接传也能用，但 `zh-CN` 更稳） */
const LANG_TAGS: Record<string, string> = {
  zh: 'zh-CN',
  en: 'en-US',
  yue: 'zh-HK',
  ja: 'ja-JP',
  ko: 'ko-KR'
}

/**
 * Electron 渲染进程虽然暴露了 `webkitSpeechRecognition`，但构建里没有 Chromium 识别依赖的
 * 云服务凭据：`start()` 可以调用，却永远收不到音频（或直接报 network），不能当作可用。
 */
function isElectronRenderer(): boolean {
  return typeof navigator !== 'undefined' && /\bElectron\//i.test(navigator.userAgent ?? '')
}

function resolveRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined' || isElectronRenderer()) return null
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null
}

/** 麦克风权限是否还在等用户确认（浏览器不支持查询时按「不在等」处理） */
async function micPermissionPending(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName })
    return status.state === 'prompt'
  } catch {
    return false
  }
}

function browserLang(language?: string): string {
  const key = (language ?? '').trim().toLowerCase()
  if (key && LANG_TAGS[key]) return LANG_TAGS[key]!
  if (key) return key
  return (typeof navigator !== 'undefined' && navigator.language) || 'zh-CN'
}

export function createBrowserVoiceAdapter(): VoiceAdapter {
  return {
    id: 'browser',
    isSupported(): boolean {
      return resolveRecognitionCtor() !== null
    },
    start(options: VoiceStartOptions, callbacks: VoiceSessionCallbacks): VoiceSession | null {
      const SR = resolveRecognitionCtor()
      if (!SR) return null

      const rec = new SR()
      rec.continuous = true
      rec.interimResults = true
      rec.lang = browserLang(options.language)

      let stopRequested = false
      let cancelled = false
      let listening = false
      let ended = false
      let startExtended = false
      let restartTimer: number | null = null
      let silenceTimer: number | null = null
      let startTimer: number | null = null
      let retryTimer: number | null = null
      let stopFallbackTimer: number | null = null

      const clearRestartTimer = (): void => {
        if (restartTimer !== null) {
          clearTimeout(restartTimer)
          restartTimer = null
        }
      }
      const clearSilenceTimer = (): void => {
        if (silenceTimer !== null) {
          clearTimeout(silenceTimer)
          silenceTimer = null
        }
      }
      const clearStartTimer = (): void => {
        if (startTimer !== null) {
          clearTimeout(startTimer)
          startTimer = null
        }
      }
      const clearRetryTimer = (): void => {
        if (retryTimer !== null) {
          clearTimeout(retryTimer)
          retryTimer = null
        }
      }
      const clearTimers = (): void => {
        clearRestartTimer()
        clearSilenceTimer()
        clearStartTimer()
        clearRetryTimer()
      }

      const finish = (): void => {
        if (ended) return
        ended = true
        listening = false
        clearTimers()
        if (stopFallbackTimer !== null) {
          clearTimeout(stopFallbackTimer)
          stopFallbackTimer = null
        }
        callbacks.onEnd()
      }

      /** 看门狗到点后的收尾：收掉「录音中」，并把失败告诉调用方 */
      const failStart = (): void => {
        stopRequested = true
        clearTimers()
        try {
          rec.abort()
        } catch {
          // ignore
        }
        finish()
        callbacks.onUnavailable?.()
      }

      /**
       * 武装启动看门狗。已有看门狗时不重置：onend 自动续听的链路会频繁重建识别
       * （有的环境一句都没开始就立刻 onend），每重建一次就往后推计时的话永远等不到触发。
       */
      const armStartTimer = (): void => {
        if (startTimer !== null) return
        startTimer = window.setTimeout(() => {
          startTimer = null
          if (!listening) return
          void (async () => {
            /*
             * 麦克风权限弹窗还开着时先不判失败：用户可能只是还没点到「允许」。
             * 只延长一轮，免得某个权限状态永远停在 prompt 的环境把看门狗架空。
             */
            const pending = !startExtended && (await micPermissionPending())
            // 等权限查询的这一下里用户可能已经点了停：别再补一次失败提示
            if (!listening) return
            if (pending) {
              startExtended = true
              armStartTimer()
              return
            }
            failStart()
          })()
        }, START_TIMEOUT_MS)
      }

      /** 重新武装静音超时：每次开始 / 每来一次识别结果都重置 */
      const armSilenceTimer = (): void => {
        clearSilenceTimer()
        const ms = options.silenceTimeoutMs ?? 0
        if (!ms || ms <= 0) return
        silenceTimer = window.setTimeout(() => {
          silenceTimer = null
          // 到点 = 用户不想再说了：标记成「主动停」，让 onend 走收尾分支而不是续听
          stopRequested = true
          clearRestartTimer()
          clearStartTimer()
          try {
            rec.stop()
          } catch {
            // ignore
          }
          finish()
        }, ms)
      }

      const engineAlive = (): void => {
        clearStartTimer()
      }
      rec.onaudiostart = engineAlive
      rec.onspeechstart = engineAlive
      rec.onresult = (e: SpeechRecognitionEvent) => {
        if (cancelled || ended) return
        clearStartTimer()
        let final = ''
        let interimText = ''
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const result = e.results[i]!
          const last = result[result.length - 1]
          if (!last) continue
          if (result.isFinal) final += last.transcript
          else interimText += last.transcript
        }
        if (final.trim()) callbacks.onTranscript(final.trim())
        callbacks.onInterim(interimText)
        // 来结果 = 人在说：重置静音闸门
        armSilenceTimer()
      }
      rec.onend = () => {
        if (stopRequested || ended) {
          finish()
          return
        }
        // 隔一小会儿再 start：onend 后立刻 start 在部分浏览器会抛错，给一点喘息更稳
        clearRestartTimer()
        restartTimer = window.setTimeout(() => {
          restartTimer = null
          if (stopRequested || ended) return
          try {
            rec.start()
            listening = true
            armSilenceTimer()
            armStartTimer()
          } catch {
            // 重启失败（极端）：当作结束
            finish()
          }
        }, RESTART_DELAY_MS)
      }
      rec.onerror = (e: SpeechRecognitionErrorEvent) => {
        if (!FATAL_ERRORS.has(e.error)) return
        stopRequested = true
        clearTimers()
        const message = FATAL_MESSAGES[e.error]
        finish()
        if (message) callbacks.onError(message)
      }

      const attempt = (): void => {
        try {
          rec.start()
          listening = true
          armSilenceTimer()
          armStartTimer()
        } catch {
          // 多半是「刚 stop() 过、识别还没 settle」（Chrome 抛 InvalidStateError）。
          // 「按住说话」场景下这是常态（松手再按），等一会儿重试一次；用户若已松手就不再重试。
          if (stopRequested) return
          retryTimer = window.setTimeout(() => {
            retryTimer = null
            if (stopRequested || listening) return
            attempt()
          }, START_RETRY_DELAY_MS)
        }
      }

      stopRequested = false
      cancelled = false
      startExtended = false
      attempt()

      return {
        stop() {
          // 先标记主动停，再停识别：onend 回来后才会走收尾、不会又给续听起来。
          // 不在这里直接 finish：浏览器在 stop() 之后还会补一帧最终结果（onresult），
          // 提前收尾会把那半句丢掉。
          stopRequested = true
          clearTimers()
          if (listening) {
            try {
              rec.stop()
            } catch {
              // ignore
            }
          }
          // 兜底：个别环境 stop() 后不派 onend，别让会话永远挂着
          if (stopFallbackTimer === null) {
            stopFallbackTimer = window.setTimeout(() => {
              stopFallbackTimer = null
              finish()
            }, 1500)
          }
        },
        cancel() {
          cancelled = true
          stopRequested = true
          clearTimers()
          try {
            rec.abort()
          } catch {
            // ignore
          }
          finish()
        }
      }
    }
  }
}
