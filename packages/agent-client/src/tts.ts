/** 客户端 TTS：浏览器直接发声、插件返回音频，共用一个可取消的播放队列（后一次替换前一次）。 */
import {
  TTS_AUTO_PROVIDER_ID, TTS_BROWSER_PROVIDER_ID, TTS_NONE_PROVIDER_ID,
  ttsTimeoutSecFromPref,
  type TtsProviderInfo, type TtsSynthesizeInput, type TtsSynthesizeResult
} from '@fizz/contracts'

/** 客户端比服务端晚 5 秒收手，优先把服务端带请求 ID 的超时错误透出来 */
function synthesisTimeoutMs(): number {
  let raw: string | null = null
  try { raw = localStorage.getItem('fizz.agent.ttsTimeout') } catch { /* 存储不可用 */ }
  return ttsTimeoutSecFromPref(raw) * 1000 + 5000
}

export type TtsPlaybackState = 'idle' | 'preparing' | 'speaking' | 'ended' | 'error'
export interface BrowserTtsSettings {
  voiceURI: string
  language: string
  rate: number
  pitch: number
  volume: number
}
export const DEFAULT_BROWSER_TTS_SETTINGS: BrowserTtsSettings = {
  voiceURI: '', language: '', rate: 1, pitch: 1, volume: 1
}
const SETTINGS_KEY = 'fizz.device.browserTts'

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value)) : fallback
}
export function normalizeBrowserTtsSettings(value: Partial<BrowserTtsSettings>): BrowserTtsSettings {
  return {
    voiceURI: typeof value.voiceURI === 'string' ? value.voiceURI : '',
    language: typeof value.language === 'string' ? value.language : '',
    rate: clamp(value.rate, 1, 0.1, 10), pitch: clamp(value.pitch, 1, 0, 2),
    volume: clamp(value.volume, 1, 0, 1)
  }
}
/** 设备偏好不进跨端 prefs-sync；禁用存储时仍可正常试听。 */
export function readBrowserTtsSettings(): BrowserTtsSettings {
  try { return normalizeBrowserTtsSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') ?? {}) }
  catch { return { ...DEFAULT_BROWSER_TTS_SETTINGS } }
}
export function saveBrowserTtsSettings(value: BrowserTtsSettings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeBrowserTtsSettings(value))) } catch { /* 存储不可用 */ }
}
export function browserTtsSupported(): boolean {
  return typeof window !== 'undefined' && !!window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined'
}
export function browserTtsVoices(): SpeechSynthesisVoice[] {
  return browserTtsSupported() ? window.speechSynthesis.getVoices() : []
}
export function subscribeBrowserTtsVoices(listener: () => void): () => void {
  if (!browserTtsSupported()) return () => {}
  const synth = window.speechSynthesis
  synth.addEventListener('voiceschanged', listener)
  return () => synth.removeEventListener('voiceschanged', listener)
}
export function selectBrowserTtsVoice<T extends { voiceURI: string; lang: string; default: boolean }>(
  voices: T[], settings: BrowserTtsSettings
): T | undefined {
  const language = settings.language.toLowerCase()
  return voices.find(v => v.voiceURI === settings.voiceURI)
    ?? (language ? voices.find(v => v.lang.toLowerCase() === language)
      ?? voices.find(v => v.lang.toLowerCase().split('-')[0] === language.split('-')[0]) : undefined)
    ?? voices.find(v => v.default) ?? voices[0]
}
export function resolveTtsProvider(id: string, providers: readonly TtsProviderInfo[], browserAvailable: boolean): string {
  if (id === TTS_NONE_PROVIDER_ID) throw new Error('语音输出已关闭')
  if (id === TTS_BROWSER_PROVIDER_ID) {
    if (!browserAvailable) throw new Error('当前设备不支持浏览器语音')
    return id
  }
  if (id === TTS_AUTO_PROVIDER_ID) {
    const plugin = providers.find(p => p.configured)
    if (plugin) return plugin.id
    if (browserAvailable) return TTS_BROWSER_PROVIDER_ID
    throw new Error('没有可用的语音输出服务')
  }
  if (!providers.some(p => p.id === id && p.configured)) throw new Error('已选择的合成服务不可用或尚未配置')
  return id
}

export interface TtsSpeakOptions {
  text: string
  providerId: string
  providers: readonly TtsProviderInfo[]
  synthesize: (input: TtsSynthesizeInput, signal: AbortSignal) => Promise<TtsSynthesizeResult>
  browserSettings?: BrowserTtsSettings
  /** 插件覆盖参数与浏览器参数分开，避免把 Hz 偏移当成浏览器音调倍率。 */
  pluginOptions?: Omit<TtsSynthesizeInput, 'text' | 'providerId'>
  /** 暂停后恢复播放的断点 */
  resume?: TtsPlaybackCheckpoint
  signal?: AbortSignal
}
export interface TtsPreparedAudio {
  bytes: Uint8Array<ArrayBuffer>
  mime: string
  providerId: string
}

/** 暂停时的播放断点：插件音频记秒数，浏览器语音记句下标。 */
export interface TtsPlaybackCheckpoint {
  /** 插件合成音频已播放到的秒数（恢复时从该位置继续） */
  seconds?: number
  /** 浏览器语音当前句下标（恢复时从该句重新朗读） */
  sentenceIndex?: number
}

/** 把文本按句子边界切开，供浏览器语音按句记录断点。 */
export function splitSpeechSentences(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const isBoundary = (ch: string, index: number): boolean => {
    if (ch === '.') {
      return !/\d/.test(normalized[index - 1] ?? '') && !/\d/.test(normalized[index + 1] ?? '')
    }
    return '。！？!?；;\n…'.includes(ch)
  }
  const sentences: string[] = []
  let current = ''
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!
    current += ch
    if (isBoundary(ch, i) && !isBoundary(normalized[i + 1] ?? '', i + 1)) {
      const trimmed = current.trim()
      if (trimmed) sentences.push(trimmed)
      current = ''
    }
  }
  const rest = current.trim()
  if (rest) sentences.push(rest)
  return sentences
}

export interface TtsPrepareOptions {
  text: string
  providerId: string
  providers: readonly TtsProviderInfo[]
  synthesize: (input: TtsSynthesizeInput, signal: AbortSignal) => Promise<TtsSynthesizeResult>
  pluginOptions?: Omit<TtsSynthesizeInput, 'text' | 'providerId'>
  signal?: AbortSignal
}

/** 只合成、不播放：供自动朗读预取下一段使用，不占用播放器、不打断正在播的音频。 */
export async function synthesizeTtsAudio(options: TtsPrepareOptions): Promise<TtsPreparedAudio> {
  const text = options.text.trim()
  if (!text) throw new Error('朗读文本不能为空')
  if (options.signal?.aborted) throw abortError()
  if (options.providerId === TTS_BROWSER_PROVIDER_ID) throw new Error('浏览器语音不支持预合成')
  const id = resolveTtsProvider(options.providerId, options.providers, browserTtsSupported())
  if (id === TTS_BROWSER_PROVIDER_ID) throw new Error('浏览器语音不支持预合成')

  const controller = new AbortController()
  let timedOut = false
  const onAbort = (): void => controller.abort()
  options.signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, synthesisTimeoutMs())
  try {
    const result = await options.synthesize({ ...options.pluginOptions, text, providerId: id }, controller.signal)
    if (controller.signal.aborted) throw abortError()
    const bytes = Uint8Array.from(atob(result.audioBase64), c => c.charCodeAt(0))
    return { bytes, mime: result.mime, providerId: id }
  } catch (error) {
    if (timedOut && !options.signal?.aborted) throw new Error('语音合成超时')
    throw error
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

const abortError = (): DOMException => new DOMException('朗读已停止', 'AbortError')

export class TtsPlaybackController {
  private cancelCurrent?: () => void
  private pauseHandler?: () => TtsPlaybackCheckpoint | null
  private listeners = new Set<() => void>()
  private state: TtsPlaybackState = 'idle'
  readonly getState = (): TtsPlaybackState => this.state
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private publish(state: TtsPlaybackState): void {
    this.state = state
    for (const listener of this.listeners) listener()
  }
  stop(): void { this.cancelCurrent?.() }

  /** 暂停当前播放并返回断点（无播放时返回 null）；调用方负责在恢复时把断点传回。 */
  pause(): TtsPlaybackCheckpoint | null {
    const checkpoint = this.pauseHandler?.() ?? null
    this.cancelCurrent?.()
    return checkpoint
  }

  /** 播放预先合成好的音频，跳过网络合成等待；播放结束或取消时释放 Blob URL。 */
  playPrepared(
    prepared: TtsPreparedAudio,
    options?: { signal?: AbortSignal; resume?: TtsPlaybackCheckpoint }
  ): Promise<void> {
    this.stop()
    if (options?.signal?.aborted) return Promise.reject(abortError())
    this.publish('preparing')
    return new Promise<void>((resolve, reject) => {
      let finished = false
      let cleanup = (): void => {}
      let pauseHandler: (() => TtsPlaybackCheckpoint) | undefined
      const finish = (error?: unknown): void => {
        if (finished) return
        finished = true
        options?.signal?.removeEventListener('abort', cancel)
        if (this.cancelCurrent === cancel) this.cancelCurrent = undefined
        if (pauseHandler && this.pauseHandler === pauseHandler) this.pauseHandler = undefined
        cleanup()
        const cancelled = error instanceof Error && error.name === 'AbortError'
        this.publish(error && !cancelled ? 'error' : cancelled ? 'idle' : 'ended')
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => finish(abortError())
      this.cancelCurrent = cancel
      options?.signal?.addEventListener('abort', cancel, { once: true })
      try {
        const url = URL.createObjectURL(new Blob([prepared.bytes], { type: prepared.mime }))
        const audio = new Audio(url)
        const timer = setTimeout(() => finish(new Error('语音播放超时')), 600000)
        let started = false
        const begin = (): void => {
          if (started || finished) return
          started = true
          const seconds = options?.resume?.seconds
          if (typeof seconds === 'number' && seconds > 0) {
            try { audio.currentTime = seconds } catch { /* 内核暂不允许 seek 时从头播放 */ }
          }
          void audio.play().catch((error: unknown) => finish(error))
        }
        cleanup = () => {
          clearTimeout(timer)
          audio.removeEventListener?.('loadedmetadata', begin)
          audio.onended = audio.onerror = audio.onplaying = null
          audio.pause(); audio.removeAttribute('src'); audio.load()
          URL.revokeObjectURL(url)
        }
        pauseHandler = () => ({ seconds: audio.currentTime })
        this.pauseHandler = pauseHandler
        audio.onplaying = () => this.publish('speaking')
        audio.onended = () => finish()
        audio.onerror = () => finish(new Error('音频播放失败'))
        if (audio.readyState < 1) audio.addEventListener('loadedmetadata', begin, { once: true })
        else begin()
      } catch (error) { finish(error) }
    })
  }

  speak(options: TtsSpeakOptions): Promise<void> {
    this.stop()
    if (options.signal?.aborted) return Promise.reject(abortError())
    this.publish('preparing')
    return new Promise<void>((resolve, reject) => {
      const abort = new AbortController()
      let finished = false
      let cleanup = (): void => {}
      let pauseHandler: (() => TtsPlaybackCheckpoint) | undefined
      const finish = (error?: unknown): void => {
        if (finished) return
        finished = true
        options.signal?.removeEventListener('abort', cancel)
        if (this.cancelCurrent === cancel) this.cancelCurrent = undefined
        if (pauseHandler && this.pauseHandler === pauseHandler) this.pauseHandler = undefined
        cleanup()
        abort.abort()
        const cancelled = error instanceof Error && error.name === 'AbortError'
        this.publish(error && !cancelled ? 'error' : cancelled ? 'idle' : 'ended')
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => finish(abortError())
      this.cancelCurrent = cancel
      options.signal?.addEventListener('abort', cancel, { once: true })
      try {
        const text = options.text.trim()
        if (!text) throw new Error('朗读文本不能为空')
        const id = resolveTtsProvider(options.providerId, options.providers, browserTtsSupported())
        if (id === TTS_BROWSER_PROVIDER_ID) {
          const synth = window.speechSynthesis
          const settings = normalizeBrowserTtsSettings(options.browserSettings ?? readBrowserTtsSettings())
          const sentences = splitSpeechSentences(text)
          if (sentences.length === 0) throw new Error('朗读文本不能为空')
          const startIndex = Math.min(
            Math.max(0, Math.floor(options.resume?.sentenceIndex ?? 0)),
            sentences.length - 1
          )
          let currentIndex = startIndex
          let utterance: SpeechSynthesisUtterance | null = null
          let startTimer: ReturnType<typeof setTimeout> | undefined
          let hardTimer: ReturnType<typeof setTimeout> | undefined
          const clearTimers = (): void => {
            if (startTimer !== undefined) clearTimeout(startTimer)
            if (hardTimer !== undefined) clearTimeout(hardTimer)
            startTimer = hardTimer = undefined
          }
          const detachUtterance = (): void => {
            if (!utterance) return
            utterance.onstart = utterance.onend = utterance.onerror = null
            utterance = null
          }
          const speakSentence = (index: number): void => {
            clearTimers()
            detachUtterance()
            currentIndex = index
            const next = new SpeechSynthesisUtterance(sentences[index]!)
            const voice = selectBrowserTtsVoice(synth.getVoices(), settings)
            if (voice) next.voice = voice
            next.lang = settings.language || voice?.lang || ''
            next.rate = settings.rate
            next.pitch = settings.pitch
            next.volume = settings.volume
            next.onend = () => {
              if (finished) return
              if (index + 1 < sentences.length) speakSentence(index + 1)
              else finish()
            }
            next.onerror = event => finish(new Error(`浏览器语音播放失败：${event.error}`))
            // 用户手势限制或平台故障可能导致没有任何事件，不让调用永久挂起。
            startTimer = setTimeout(() => finish(new Error('语音播放未能启动，请点击试听或检查设备音色')), 15000)
            hardTimer = setTimeout(() => finish(new Error('语音播放超时')), 600000)
            next.onstart = () => {
              if (startTimer !== undefined) { clearTimeout(startTimer); startTimer = undefined }
              this.publish('speaking')
            }
            utterance = next
            synth.speak(next)
          }
          cleanup = () => {
            clearTimers()
            detachUtterance()
            synth.cancel()
          }
          pauseHandler = () => ({ sentenceIndex: currentIndex })
          this.pauseHandler = pauseHandler
          speakSentence(startIndex)
        } else {
          const synthesisTimer = setTimeout(() => finish(new Error('语音合成超时')), synthesisTimeoutMs())
          cleanup = () => clearTimeout(synthesisTimer)
          void options.synthesize({ ...options.pluginOptions, text, providerId: id }, abort.signal)
            .then(result => {
              clearTimeout(synthesisTimer)
              if (finished) return
              const bytes = Uint8Array.from(atob(result.audioBase64), c => c.charCodeAt(0))
              const url = URL.createObjectURL(new Blob([bytes], { type: result.mime }))
              const audio = new Audio(url)
              const timer = setTimeout(() => finish(new Error('语音播放超时')), 600000)
              let started = false
              const begin = (): void => {
                if (started || finished) return
                started = true
                const seconds = options.resume?.seconds
                if (typeof seconds === 'number' && seconds > 0) {
                  try { audio.currentTime = seconds } catch { /* 内核暂不允许 seek 时从头播放 */ }
                }
                void audio.play().catch((error: unknown) => finish(error))
              }
              cleanup = () => {
                clearTimeout(timer)
                audio.removeEventListener?.('loadedmetadata', begin)
                audio.onended = audio.onerror = audio.onplaying = null
                audio.pause(); audio.removeAttribute('src'); audio.load()
                URL.revokeObjectURL(url)
              }
              pauseHandler = () => ({ seconds: audio.currentTime })
              this.pauseHandler = pauseHandler
              audio.onplaying = () => this.publish('speaking')
              audio.onended = () => finish()
              audio.onerror = () => finish(new Error('音频播放失败'))
              if (audio.readyState < 1) audio.addEventListener('loadedmetadata', begin, { once: true })
              else begin()
            }).catch(error => finish(error))
        }
      } catch (error) { finish(error) }
    })
  }
}
/** 所有面板共用，避免同一页面多个对话叠音。 */
export const ttsPlayback = new TtsPlaybackController()
