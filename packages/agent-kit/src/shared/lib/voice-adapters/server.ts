/**
 * 服务端识别适配器：麦克风 → 16kHz PCM → WS `/api/speech/stream` → 插件 provider → 文本。
 *
 * 这是「通用服务端适配器」：不关心具体厂商，只在 `start` 帧里告诉服务端用哪个 provider
 * （`plugin:<pluginId>:<id>`）。厂商能力差异（是否流式、时长上限、语言）来自
 * `SpeechProviderInfo.capabilities`，由 `useVoiceCapture` 传进来。
 *
 * ## 数据流
 *
 * ```
 * getUserMedia → AudioWorklet(1024 帧) → 降采样 16k → WS 二进制帧（约 20ms 一片）
 *                                                   ↓
 *                                       服务端调度层 → 插件 provider（腾讯云 / …）
 *                                                   ↓
 *                     text 帧（committed + tentative，流式 provider 才有）/ final 帧
 * ```
 *
 * ## 行为要点（从原 `useLocalVoiceInput` 搬来）
 *
 * 1. `ready` 之前收到的音频先攒着（服务端要选 provider / 建厂商会话，别丢开头几个字）；
 * 2. 静音超时看响度：只有音频，没有识别结果的新鲜度可用，用 RMS 阈值 + 轮询；
 * 3. 时长上限：到点自动收尾（发 `stop` 让服务端 finalize），不把整段录音丢掉；
 * 4. `stop` 之后等 `final`（非流式厂商要跑几秒），超时（2 分钟）才报错收场。
 */
import {
  encodeSpeechPcm,
  SPEECH_MAX_DURATION_SECONDS,
  SPEECH_SAMPLE_RATE,
  type SpeechClientMessage,
  type SpeechServerMessage
} from '@fizz/contracts'
import { createLiveness } from '@fizz/agent-client/socket-liveness'
import type { WorkbenchSocket } from '@fizz/agent-client/host'
import { openSpeechSocket } from '@fizz/agent-client/web-host'
import { startPcmCapture, type PcmCapture } from '../pcm-capture'
import type {
  VoiceAdapter,
  VoiceSession,
  VoiceSessionCallbacks,
  VoiceStartOptions
} from './types'

/** 响度低于它就算「没在说话」（正常说话 RMS 远高于 0.02，环境噪声在 0.005 附近） */
const SILENCE_LEVEL = 0.02

/**
 * 点了停止后最多等多久的 final（超时说明服务端 / 厂商卡住了，别让按钮一直亮着）。
 *
 * 给到 2 分钟：非流式厂商是把整段音频一次上传再识别，网络慢时可能要十几秒。
 */
const FINAL_TIMEOUT_MS = 120_000

/** 静音检测的轮询间隔 */
const SILENCE_CHECK_MS = 500

/** 一个 provider 对应的服务端适配器 */
export function createServerVoiceAdapter(providerId: string): VoiceAdapter {
  return {
    id: providerId,
    isSupported(): boolean {
      // 真正的可用性由调用方按「provider 已配置 + 能拿到 provider 清单」判断；
      // 这里只说明它不依赖浏览器识别能力
      return true
    },
    start(options: VoiceStartOptions, callbacks: VoiceSessionCallbacks): VoiceSession | null {
      const activeProviderId = options.providerId || providerId
      let maxDurationSec =
        options.maxDurationSec && options.maxDurationSec > 0
          ? options.maxDurationSec
          : SPEECH_MAX_DURATION_SECONDS
      let maxBytes = Math.min(
        SPEECH_SAMPLE_RATE * 4 * maxDurationSec,
        SPEECH_SAMPLE_RATE * 4 * SPEECH_MAX_DURATION_SECONDS
      )

      let socket: WorkbenchSocket | null = null
      let capture: PcmCapture | null = null
      const buffered: Float32Array[] = []
      let ready = false
      let stopRequested = false
      let sentBytes = 0
      let listening = true
      let ended = false
      let finalTimer: number | null = null
      let silenceTimer: number | null = null
      let maxTimer: number | null = null
      /** 最后一次「听到声音」的时间戳（静音超时的判据） */
      let lastVoiceAt = Date.now()

      const heartbeat = createLiveness({
        ping: () => socket?.send(JSON.stringify({ type: 'ping' })),
        declareDead: () => fail('语音通道已断开')
      })
      const clearTimers = (): void => {
        heartbeat.stop()
        if (finalTimer !== null) {
          clearTimeout(finalTimer)
          finalTimer = null
        }
        if (silenceTimer !== null) {
          clearInterval(silenceTimer)
          silenceTimer = null
        }
        if (maxTimer !== null) {
          clearTimeout(maxTimer)
          maxTimer = null
        }
      }

      /** 收场：断开连接、停麦克风、清状态（幂等） */
      const teardown = (): void => {
        if (ended) return
        ended = true
        listening = false
        ready = false
        buffered.length = 0
        clearTimers()
        callbacks.onInterim('')
        const currentCapture = capture
        capture = null
        currentCapture?.stop()
        const currentSocket = socket
        socket = null
        currentSocket?.close()
        callbacks.onEnd()
      }

      const fail = (message: string): void => {
        callbacks.onError(message)
        teardown()
      }

      /** 把攒下的 / 新到的音频发出去（服务端 ready 之前只攒不发） */
      const flushAudio = (): void => {
        const current = socket
        if (!current || !ready || ended) return
        const pending = buffered.splice(0, buffered.length)
        for (const pcm of pending) {
          sentBytes += pcm.byteLength
          current.send(encodeSpeechPcm(pcm))
        }
      }

      /** 停止收听：发 `stop` 让服务端 finalize，final 回来（或超时）再收场 */
      const stop = (): void => {
        if (!listening || ended) return
        listening = false
        stopRequested = true
        callbacks.onProcessing?.()
        clearTimers()
        const currentCapture = capture
        capture = null
        currentCapture?.stop()
        if (!ready) {
          // Keep pre-ready PCM buffered. The server processes frames in order and stop
          // finalizes immediately, so send buffered audio before stop once `ready` arrives.
          if (finalTimer === null) {
            finalTimer = window.setTimeout(() => {
              finalTimer = null
              fail('语音转写超时（服务端没有返回结果）')
            }, FINAL_TIMEOUT_MS)
          }
          return
        }
        sendStop()
      }

      const sendStop = (): void => {
        const current = socket
        if (!current || ended || !stopRequested) return
        stopRequested = false
        const message: SpeechClientMessage = { type: 'stop' }
        try {
          current.send(JSON.stringify(message))
        } catch {
          fail('语音通道已断开')
          return
        }
        if (finalTimer === null) {
          finalTimer = window.setTimeout(() => {
            finalTimer = null
            fail('语音转写超时（服务端没有返回结果）')
          }, FINAL_TIMEOUT_MS)
        }
      }

      const armMaxTimer = (): void => {
        if (maxTimer !== null) {
          clearTimeout(maxTimer)
          maxTimer = null
        }
        if (maxDurationSec <= 0) return
        maxTimer = window.setTimeout(() => {
          maxTimer = null
          // 到时长上限：自动收尾拿回已说内容的文本，而不是把整段录音判成失败
          stop()
        }, maxDurationSec * 1000)
      }

      const handleServerMessage = (raw: string): void => {
        let message: SpeechServerMessage
        try {
          message = JSON.parse(raw) as SpeechServerMessage
        } catch {
          return
        }
        if (message.type === 'ready') {
          ready = true
          if (typeof message.maxDurationSec === 'number' && message.maxDurationSec > 0) {
            maxDurationSec = message.maxDurationSec
            maxBytes = Math.min(
              SPEECH_SAMPLE_RATE * 4 * maxDurationSec,
              SPEECH_SAMPLE_RATE * 4 * SPEECH_MAX_DURATION_SECONDS
            )
          }
          armMaxTimer()
          flushAudio()
          if (stopRequested) sendStop()
          return
        }
        if (message.type === 'text') {
          callbacks.onInterim(`${message.committed}${message.tentative}`)
          return
        }
        if (message.type === 'final') {
          const text = message.text.trim()
          // 先交文本再收尾：收尾会触发 onEnd，调用方可能据此清掉会话引用
          if (text) callbacks.onTranscript(text)
          teardown()
          return
        }
        if (message.type === 'error') {
          fail(message.message)
        }
      }

      let created: WorkbenchSocket
      try {
        created = openSpeechSocket()
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        callbacks.onError(message)
        callbacks.onEnd()
        return null
      }
      socket = created
      heartbeat.start()

      created.onMessage((data, binary) => {
        if (socket !== created) return
        heartbeat.noteFrame()
        if (binary) return
        handleServerMessage(String(data))
      })
      created.onClose((reason) => {
        // 等 final 期间断线也要立即报错；主动清理前已将 socket 置空。
        if (ended || socket !== created) return
        fail(reason || '语音通道已断开')
      })
      const startMessage: SpeechClientMessage = {
        type: 'start',
        providerId: activeProviderId,
        ...(options.language ? { language: options.language } : {}),
        ...(options.hints && options.hints.length > 0 ? { hints: [...options.hints] } : {})
      }
      try {
        created.send(JSON.stringify(startMessage))
      } catch {
        fail('语音通道已断开')
        return null
      }

      const bufferedBytes = (): number => buffered.reduce((sum, pcm) => sum + pcm.byteLength, 0)

      void (async () => {
        try {
          const started = await startPcmCapture({
            ...(options.microphoneId ? { deviceId: options.microphoneId } : {}),
            onChunk: (pcm) => {
              if (!listening || ended || socket !== created) return
              // 到时长上限：自动收尾（服务端也会按 provider 上限拦）
              if (sentBytes + bufferedBytes() + pcm.byteLength > maxBytes) {
                stop()
                return
              }
              buffered.push(pcm)
              flushAudio()
            },
            onLevel: (level) => {
              if (socket !== created) return
              if (level >= SILENCE_LEVEL) {
                lastVoiceAt = Date.now()
                callbacks.onSpeech?.()
              }
            },
            onEnded: () => {
              if (listening && socket === created) stop()
            }
          })
          // 采集是异步就绪的：这中间用户可能已经松手 / 取消了
          if (!listening || ended || socket !== created) {
            started.stop()
            return
          }
          capture = started
          callbacks.onListening?.()
        } catch (error) {
          if (socket !== created) return
          fail(error instanceof Error ? error.message : String(error))
        }
      })()

      const timeout = options.silenceTimeoutMs ?? 0
      if (timeout > 0) {
        lastVoiceAt = Date.now()
        silenceTimer = window.setInterval(() => {
          if (!listening || ended) return
          if (Date.now() - lastVoiceAt >= timeout) stop()
        }, SILENCE_CHECK_MS)
      }

      return {
        stop,
        cancel() {
          teardown()
        }
      }
    }
  }
}
