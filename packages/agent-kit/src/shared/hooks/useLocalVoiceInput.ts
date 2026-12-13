/**
 * 本机语音输入：麦克风 → PCM → 服务端本地模型 → 文本。
 *
 * 与 `useVoiceInput`（浏览器 Web Speech）**对外形状一致**（`supported / listening /
 * interim / start / stop`），所以 `Composer` 可以在两者之间无感切换：
 * 桌面端用这个（Electron 里浏览器识别永远收不到音频），浏览器端两个都能用。
 *
 * ## 数据流
 *
 * ```
 * getUserMedia → AudioWorklet(1024 帧) → 降采样 16k → WS 二进制帧（约 20ms 一片）
 *                                                   ↓
 *                                       服务端 speech 服务（本地 GGUF 模型）
 *                                                   ↓
 *                     text 帧（committed + tentative，边说边显）/ final 帧（最终文本）
 * ```
 *
 * ## 与浏览器版的三个行为差异
 *
 * 1. **中间结果来自模型**：流式模型给 committed / tentative；非流式模型只会在
 *    `take()` 切块后才给一段「已识别」的文本，所以 `interim` 可能一直为空 —— 那是正常的，
 *    别为了「看起来在动」去编假字。
 * 2. **静音超时看响度**：浏览器版靠识别结果的新鲜度判停顿；这里只有音频，就用
 *    `onLevel` 的 RMS 阈值（`SILENCE_LEVEL`）+ 用户设的超时时间。
 * 3. **5 分钟上限**：契约里的 `SPEECH_MAX_DURATION_SECONDS`，到点自动收尾（服务端也会拦）。
 */
import { useEffect, useRef, useState } from 'react'
import {
  encodeSpeechPcm,
  SPEECH_MAX_BYTES,
  type SpeechClientMessage,
  type SpeechServerMessage
} from '@fizz/contracts'
import type { WorkbenchSocket } from '@fizz/agent-client/host'
import { openSpeechSocket } from '@fizz/agent-client/web-host'
import { pcmLevel, startPcmCapture, type PcmCapture } from '../lib/pcm-capture'
import { isLocalVoiceReady, useSpeechStatus } from '../lib/speech-status'
import { usePreferredMicrophone } from '../lib/mic-prefs'

/** 响度低于它就算「没在说话」（正常说话 RMS 远高于 0.02，环境噪声在 0.005 附近） */
const SILENCE_LEVEL = 0.02

/**
 * 点了停止后最多等多久的 final（超时说明服务端卡住了，别让按钮一直亮着）。
 *
 * 给到 2 分钟：**非流式模型**（Whisper）是把整段音频一次跑完的，CPU 上 60 秒录音
 * 可能要跑十几到几十秒 —— 卡在 20 秒会让用户「明明说完了却报超时」，文本直接丢掉。
 */
const FINAL_TIMEOUT_MS = 120_000

/** 静音检测的轮询间隔 */
const SILENCE_CHECK_MS = 500

export interface UseLocalVoiceInputOptions {
  onTranscript: (text: string) => void
  /** 失败原因（麦克风没权限 / 模型没下载 / 服务端报错），交给调用方弹 toast */
  onError?: (message: string) => void
  /** 静音多少毫秒后自动停（0 / 不传 = 不自动停） */
  silenceTimeoutMs?: number
  /** 语言：`auto` / `zh` / `en` …（服务端会按所选模型能认的语言裁剪） */
  language?: string
  /** false = 这个 hook 完全不参与（自动模式里选了浏览器引擎时） */
  enabled?: boolean
}

export interface UseLocalVoiceInputResult {
  /** 这台机器的平台能跑本机转写（与「模型装了没」无关，见 `ready`） */
  supported: boolean
  /** 选中的模型已安装（没装时点麦克风会被引导去设置页下载） */
  ready: boolean
  listening: boolean
  interim: string
  start: () => boolean
  stop: () => void
  /** 立即释放采集与连接，不再等待或接收最终文本 */
  cancel: () => void
}

export function useLocalVoiceInput({
  onTranscript,
  onError,
  silenceTimeoutMs,
  language,
  enabled = true
}: UseLocalVoiceInputOptions): UseLocalVoiceInputResult {
  const status = useSpeechStatus()
  const supported = enabled && (status?.supported ?? false)
  const ready = enabled && isLocalVoiceReady(status)
  /** 用户在设置里选的输入设备（空串 = 系统默认） */
  const microphoneId = usePreferredMicrophone()

  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  /** 同步镜像：`start` 的重入守卫要在同一 tick 内准（state 更新是异步的） */
  const listeningRef = useRef(false)
  const socketRef = useRef<WorkbenchSocket | null>(null)
  const captureRef = useRef<PcmCapture | null>(null)
  /** 服务端 `ready` 之前收到的音频先攒着（模型的加载要几秒，不能把开头几个字丢掉） */
  const bufferedRef = useRef<Float32Array[]>([])
  const readyRef = useRef(false)
  const sentBytesRef = useRef(0)
  const finalTimerRef = useRef<number | null>(null)
  /** 最后一次「听到声音」的时间戳（静音超时的判据） */
  const lastVoiceAtRef = useRef(0)
  const startedAtRef = useRef(0)
  const silenceTimerRef = useRef<number | null>(null)

  const onTranscriptRef = useRef(onTranscript)
  const onErrorRef = useRef(onError)
  useEffect(() => {
    onTranscriptRef.current = onTranscript
    onErrorRef.current = onError
  })

  const clearTimers = (): void => {
    if (finalTimerRef.current !== null) {
      clearTimeout(finalTimerRef.current)
      finalTimerRef.current = null
    }
    if (silenceTimerRef.current !== null) {
      clearInterval(silenceTimerRef.current)
      silenceTimerRef.current = null
    }
  }

  /** 收场：断开连接、停麦克风、清状态（幂等） */
  const teardown = (): void => {
    clearTimers()
    listeningRef.current = false
    readyRef.current = false
    bufferedRef.current = []
    sentBytesRef.current = 0
    setListening(false)
    setInterim('')
    const capture = captureRef.current
    captureRef.current = null
    capture?.stop()
    const socket = socketRef.current
    socketRef.current = null
    socket?.close()
  }

  /** 停止收听：发 `stop` 让服务端 finalize，final 回来（或超时）再收场 */
  const stop = (): void => {
    if (!listeningRef.current) return
    const socket = socketRef.current
    const message: SpeechClientMessage = { type: 'stop' }
    try {
      socket?.send(JSON.stringify(message))
    } catch {
      teardown()
      return
    }
    captureRef.current?.stop()
    captureRef.current = null
    if (finalTimerRef.current === null) {
      finalTimerRef.current = window.setTimeout(() => {
        finalTimerRef.current = null
        onErrorRef.current?.('语音转写超时（服务端没有返回结果）')
        teardown()
      }, FINAL_TIMEOUT_MS)
    }
  }

  const fail = (message: string): void => {
    onErrorRef.current?.(message)
    teardown()
  }

  /** 把攒下的 / 新到的音频发出去（服务端 ready 之前只攒不发） */
  const flushAudio = (): void => {
    const socket = socketRef.current
    if (!socket || !readyRef.current) return
    const pending = bufferedRef.current
    bufferedRef.current = []
    for (const pcm of pending) {
      sentBytesRef.current += pcm.byteLength
      socket.send(encodeSpeechPcm(pcm))
    }
  }

  const handleServerMessage = (raw: string): void => {
    let message: SpeechServerMessage
    try {
      message = JSON.parse(raw) as SpeechServerMessage
    } catch {
      return
    }
    if (message.type === 'ready') {
      readyRef.current = true
      flushAudio()
      return
    }
    if (message.type === 'text') {
      setInterim(`${message.committed}${message.tentative}`)
      return
    }
    if (message.type === 'final') {
      const text = message.text.trim()
      teardown()
      if (text) onTranscriptRef.current(text)
      return
    }
    if (message.type === 'error') {
      fail(message.message)
    }
  }

  /**
   * 开始收听。返回是否**真的**开启了（false = 本来就在听 / 不可用，没接管）。
   */
  const start = (): boolean => {
    if (listeningRef.current) return false
    if (!supported) {
      onErrorRef.current?.('当前环境不支持本机语音转写')
      return false
    }
    if (!ready) {
      onErrorRef.current?.('还没有可用的语音模型：请到「设置 → 语音」里下载并选择一个模型')
      return false
    }

    listeningRef.current = true
    setListening(true)
    setInterim('')
    readyRef.current = false
    bufferedRef.current = []
    sentBytesRef.current = 0
    startedAtRef.current = Date.now()
    lastVoiceAtRef.current = Date.now()

    const socket = openSpeechSocket()
    socketRef.current = socket
    socket.onMessage((data, binary) => {
      if (binary || socketRef.current !== socket) return
      handleServerMessage(String(data))
    })
    socket.onClose((reason) => {
      // 服务端主动断开（进程重启 / 鉴权失败）：只要还在收就报错收场
      if (!listeningRef.current || socketRef.current !== socket) return
      fail(reason || '语音通道已断开')
    })
    const startMessage: SpeechClientMessage = {
      type: 'start',
      ...(language ? { language } : {})
    }
    socket.send(JSON.stringify(startMessage))

    void (async () => {
      try {
        const capture = await startPcmCapture({
          ...(microphoneId ? { deviceId: microphoneId } : {}),
          onChunk: (pcm) => {
            if (!listeningRef.current || socketRef.current !== socket) return
            if (sentBytesRef.current > SPEECH_MAX_BYTES) {
              fail('单次录音不能超过 5 分钟')
              return
            }
            bufferedRef.current.push(pcm)
            flushAudio()
          },
          onLevel: (level) => {
            if (socketRef.current !== socket) return
            if (level >= SILENCE_LEVEL) lastVoiceAtRef.current = Date.now()
          },
          onEnded: () => {
            if (listeningRef.current && socketRef.current === socket) stop()
          }
        })
        // 采集是异步就绪的：这中间用户可能已经松手了
        if (!listeningRef.current || socketRef.current !== socket) {
          capture.stop()
          return
        }
        captureRef.current = capture
      } catch (error) {
        if (socketRef.current !== socket) return
        fail(error instanceof Error ? error.message : String(error))
      }
    })()

    const timeout = silenceTimeoutMs ?? 0
    if (timeout > 0) {
      const tick = (): void => {
        if (!listeningRef.current) return
        if (Date.now() - lastVoiceAtRef.current >= timeout) stop()
      }
      silenceTimerRef.current = window.setInterval(tick, SILENCE_CHECK_MS)
    }
    return true
  }

  useEffect(() => {
    return () => {
      teardown()
    }
  }, [])

  return { supported, ready, listening, interim, start, stop, cancel: teardown }
}

/** 提供给调用方判断音量阈值（设置页的「测试麦克风」也用它） */
export { pcmLevel, SILENCE_LEVEL }
