/** 客户端 TTS：浏览器直接发声、插件返回音频，共用一个可取消的播放队列（后一次替换前一次）。 */
import { TTS_AUTO_PROVIDER_ID, TTS_BROWSER_PROVIDER_ID, TTS_NONE_PROVIDER_ID, type TtsProviderInfo, type TtsSynthesizeInput, type TtsSynthesizeResult } from '@fizz/plugin/tts'
import { ttsTimeoutSecFromPref } from '@fizz/workspace/prefs'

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

/** 暂停时的播放断点：插件音频记分段下标与秒数，浏览器语音记句下标。 */
export interface TtsPlaybackCheckpoint {
  /** 插件合成音频已播放到的秒数（恢复时从该位置继续） */
  seconds?: number
  /** 插件合成音频已播放到的分段下标（缺省为 0） */
  chunkIndex?: number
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

/** 每段目标上限（字符）：按句子边界合并到 150–250 字左右，兼顾首音延迟与韵律。 */
export const TTS_SEGMENT_MAX_CHARS = 240

/** 单句超长时优先在这些从句标点后切开，尽量不把一句话从中间硬断。 */
const CLAUSE_BOUNDARY_RE = /[，,、：:；;]/

/** 拼接相邻片段：英文 / 数字相邻且没有标点时补一个空格，避免单词粘连。 */
function joinSpeechPieces(a: string, b: string): string {
  if (!a) return b
  if (!b) return a
  const last = a[a.length - 1] ?? ''
  const first = b[0] ?? ''
  if (/[A-Za-z0-9]/.test(last) && /[A-Za-z0-9]/.test(first)) return `${a} ${b}`
  return a + b
}

/** 无标点的超长文本按长度硬切，避免拆开代理对 / 英文单词。 */
function hardSplitSpeechText(text: string, limit: number): string[] {
  const pieces: string[] = []
  let rest = text
  while (rest.length > limit) {
    let cut = limit
    const code = rest.charCodeAt(cut - 1)
    if (code >= 0xd800 && code <= 0xdbff && cut > 1) cut -= 1
    // 不把句末标点甩成单独一段（例如切在「。」前面时往回让一个字）
    if (cut > 1 && /[，,、。！？!?；;：:…]/.test(rest[cut] ?? '')) cut -= 1
    const windowStart = Math.floor(limit * 0.6)
    const window = rest.slice(windowStart, cut)
    const space = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\t'))
    if (space > 0) cut = windowStart + space + 1
    const piece = rest.slice(0, cut).trim()
    if (piece) pieces.push(piece)
    rest = rest.slice(cut).trimStart()
  }
  const tail = rest.trim()
  if (tail) pieces.push(tail)
  return pieces
}

/** 把单句超过上限的句子按从句标点拆开，再合并到不超过 limit 的片段。 */
function splitLongSentence(sentence: string, limit: number): string[] {
  if (sentence.length <= limit) return [sentence]
  const clauses: string[] = []
  let current = ''
  for (let i = 0; i < sentence.length; i++) {
    const ch = sentence[i]!
    current += ch
    if (CLAUSE_BOUNDARY_RE.test(ch)) {
      const trimmed = current.trim()
      if (trimmed) clauses.push(trimmed)
      current = ''
    }
  }
  const rest = current.trim()
  if (rest) clauses.push(rest)
  const pieces: string[] = []
  for (const clause of clauses) {
    if (clause.length <= limit) pieces.push(clause)
    else pieces.push(...hardSplitSpeechText(clause, limit))
  }
  const merged: string[] = []
  let buffer = ''
  for (const piece of pieces) {
    if (!buffer) {
      buffer = piece
      continue
    }
    const candidate = joinSpeechPieces(buffer, piece)
    if (candidate.length <= limit) buffer = candidate
    else {
      merged.push(buffer)
      buffer = piece
    }
  }
  if (buffer) merged.push(buffer)
  return merged
}

/**
 * 把朗读文本切成适合逐段合成的片段（插件 / 服务端合成路径使用）。
 *
 * 先按句子边界切（复用 `splitSpeechSentences`），再把相邻句子合并到 `maxChars` 以内；
 * 单句超过上限时按从句标点再拆，仍超长才硬切。短文本（不超过上限）保持单段不变。
 */
export function splitSpeechChunks(text: string, maxChars = TTS_SEGMENT_MAX_CHARS): string[] {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []
  const limit =
    typeof maxChars === 'number' && Number.isFinite(maxChars) && maxChars >= 1
      ? Math.floor(maxChars)
      : TTS_SEGMENT_MAX_CHARS
  const pieces = splitSpeechSentences(normalized).flatMap((sentence) =>
    splitLongSentence(sentence, limit)
  )
  const chunks: string[] = []
  let buffer = ''
  for (const piece of pieces) {
    if (!buffer) {
      buffer = piece
      continue
    }
    const candidate = joinSpeechPieces(buffer, piece)
    if (candidate.length <= limit) buffer = candidate
    else {
      chunks.push(buffer)
      buffer = piece
    }
  }
  if (buffer) chunks.push(buffer)
  return chunks
}

/** 每个分段的目标上限：默认 240 字，provider 自报更小的 maxTextChars 时按它来。 */
function resolveSegmentMaxChars(
  providerId: string,
  providers: readonly TtsProviderInfo[]
): number {
  const provider = providers.find((item) => item.id === providerId)
  const declared = provider?.capabilities?.maxTextChars
  if (typeof declared === 'number' && Number.isFinite(declared) && declared >= 1) {
    return Math.min(TTS_SEGMENT_MAX_CHARS, Math.floor(declared))
  }
  return TTS_SEGMENT_MAX_CHARS
}

export interface TtsPrepareOptions {
  text: string
  providerId: string
  providers: readonly TtsProviderInfo[]
  synthesize: (input: TtsSynthesizeInput, signal: AbortSignal) => Promise<TtsSynthesizeResult>
  pluginOptions?: Omit<TtsSynthesizeInput, 'text' | 'providerId'>
  /** 首段合成的起始分段下标（断点续播时直接从目标段开始，不必先合成第 0 段） */
  startChunkIndex?: number
  signal?: AbortSignal
}

/**
 * 分段后的朗读素材：首段已合成（可以立即开播），后续段按需合成并缓存。
 *
 * 这样长文本不必等整段合成完才出声：播放第一段的同时预取下一段，暂停恢复时已合成的分段直接复用。
 */
export interface TtsPreparedSpeech {
  providerId: string
  /** 切分后的文本分段，与音频分段一一对应 */
  segments: string[]
  /** 已合成的首段音频 */
  first: TtsPreparedAudio
  /** `first` 对应的分段下标（缺省为 0；断点续播时可能是起始段） */
  firstChunkIndex?: number
  /** 按需合成第 index 段（带缓存与并发去重） */
  chunkAt: (index: number, signal: AbortSignal) => Promise<TtsPreparedAudio>
}

/** 只合成首段、不播放：供自动朗读预取下一段使用，不占用播放器、不打断正在播的音频。 */
export async function synthesizeTtsAudio(options: TtsPrepareOptions): Promise<TtsPreparedSpeech> {
  const text = options.text.trim()
  if (!text) throw new Error('朗读文本不能为空')
  if (options.signal?.aborted) throw abortError()
  if (options.providerId === TTS_BROWSER_PROVIDER_ID) throw new Error('浏览器语音不支持预合成')
  const id = resolveTtsProvider(options.providerId, options.providers, browserTtsSupported())
  if (id === TTS_BROWSER_PROVIDER_ID) throw new Error('浏览器语音不支持预合成')
  const segments = splitSpeechChunks(text, resolveSegmentMaxChars(id, options.providers))
  if (segments.length === 0) throw new Error('朗读文本不能为空')

  const runChunk = async (segmentText: string, outerSignal: AbortSignal): Promise<TtsPreparedAudio> => {
    if (outerSignal.aborted) throw abortError()
    const controller = new AbortController()
    let timedOut = false
    const onAbort = (): void => controller.abort()
    outerSignal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, synthesisTimeoutMs())
    try {
      const result = await options.synthesize(
        { ...options.pluginOptions, text: segmentText, providerId: id },
        controller.signal
      )
      if (controller.signal.aborted) {
        if (timedOut) throw new Error('语音合成超时')
        throw abortError()
      }
      const bytes = Uint8Array.from(atob(result.audioBase64), c => c.charCodeAt(0))
      return { bytes, mime: result.mime, providerId: id }
    } catch (error) {
      if (timedOut && !outerSignal.aborted) throw new Error('语音合成超时')
      throw error
    } finally {
      clearTimeout(timer)
      outerSignal.removeEventListener('abort', onAbort)
    }
  }

  const cache = new Map<number, TtsPreparedAudio>()
  const inflight = new Map<number, { promise: Promise<TtsPreparedAudio>; signal: AbortSignal }>()
  const synthesizeIndex = (index: number, outerSignal: AbortSignal): Promise<TtsPreparedAudio> => {
    const cached = cache.get(index)
    if (cached) return Promise.resolve(cached)
    if (outerSignal.aborted) return Promise.reject(abortError())
    const existing = inflight.get(index)
    // 暂停会中止上一次播放的 signal：不能复用已中止的请求，否则恢复时立刻失败
    if (existing && !existing.signal.aborted) return existing.promise
    const segmentText = segments[index]
    if (segmentText === undefined) return Promise.reject(new Error('朗读分段不存在'))
    const promise = runChunk(segmentText, outerSignal).then(
      (chunk) => {
        cache.set(index, chunk)
        if (inflight.get(index)?.promise === promise) inflight.delete(index)
        return chunk
      },
      (error: unknown) => {
        if (inflight.get(index)?.promise === promise) inflight.delete(index)
        throw error
      }
    )
    inflight.set(index, { promise, signal: outerSignal })
    return promise
  }

  const requestedStart =
    typeof options.startChunkIndex === 'number' && Number.isFinite(options.startChunkIndex)
      ? Math.floor(options.startChunkIndex)
      : 0
  const firstChunkIndex = Math.min(Math.max(0, requestedStart), segments.length - 1)
  const first = await synthesizeIndex(firstChunkIndex, options.signal ?? new AbortController().signal)
  return {
    providerId: id,
    segments,
    first,
    firstChunkIndex,
    chunkAt: (index, signal) => synthesizeIndex(index, signal)
  }
}

const abortError = (): DOMException => new DOMException('朗读已停止', 'AbortError')

function isPreparedSpeech(value: TtsPreparedAudio | TtsPreparedSpeech): value is TtsPreparedSpeech {
  return 'segments' in value && 'chunkAt' in value
}

function singlePreparedSpeech(audio: TtsPreparedAudio): TtsPreparedSpeech {
  return {
    providerId: audio.providerId,
    segments: [''],
    first: audio,
    chunkAt: () => Promise.reject(new Error('没有更多分段'))
  }
}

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

  /** 播放预先合成好的音频或分段朗读素材；播放结束或取消时释放 Blob URL。 */
  playPrepared(
    prepared: TtsPreparedAudio | TtsPreparedSpeech,
    options?: { signal?: AbortSignal; resume?: TtsPlaybackCheckpoint }
  ): Promise<void> {
    const speech = isPreparedSpeech(prepared) ? prepared : singlePreparedSpeech(prepared)
    return this.playSpeech(() => Promise.resolve(speech), options)
  }

  /**
   * 统一的逐段播放管线：先拿到首段已合成的素材，随后按段播放并预取下一段。
   *
   * 长文本不会等整段合成完才出声；暂停断点记录 `{ chunkIndex, seconds }`，
   * 恢复时从对应分段继续，已经合成过的分段命中缓存不再重复请求。
   */
  private playSpeech(
    load: (signal: AbortSignal) => Promise<TtsPreparedSpeech>,
    options?: { signal?: AbortSignal; resume?: TtsPlaybackCheckpoint }
  ): Promise<void> {
    this.stop()
    if (options?.signal?.aborted) return Promise.reject(abortError())
    this.publish('preparing')
    return new Promise<void>((resolve, reject) => {
      const internal = new AbortController()
      let finished = false
      let cleanupChunk = (): void => {}
      let pauseHandler: (() => TtsPlaybackCheckpoint) | undefined
      const finish = (error?: unknown): void => {
        if (finished) return
        finished = true
        options?.signal?.removeEventListener('abort', cancel)
        if (this.cancelCurrent === cancel) this.cancelCurrent = undefined
        if (pauseHandler && this.pauseHandler === pauseHandler) this.pauseHandler = undefined
        internal.abort()
        cleanupChunk()
        const cancelled = error instanceof Error && error.name === 'AbortError'
        this.publish(error && !cancelled ? 'error' : cancelled ? 'idle' : 'ended')
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => finish(abortError())
      this.cancelCurrent = cancel
      options?.signal?.addEventListener('abort', cancel, { once: true })

      const playChunk = (
        chunk: TtsPreparedAudio,
        index: number,
        seconds?: number
      ): Promise<void> =>
        new Promise<void>((resolveChunk, rejectChunk) => {
          let settled = false
          let audio: HTMLAudioElement | null = null
          let url = ''
          let timer: ReturnType<typeof setTimeout> | undefined
          const release = (): void => {
            if (timer !== undefined) {
              clearTimeout(timer)
              timer = undefined
            }
            if (audio) {
              audio.onended = audio.onerror = audio.onplaying = null
              audio.pause()
              audio.removeAttribute('src')
              audio.load()
              audio = null
            }
            if (url) {
              URL.revokeObjectURL(url)
              url = ''
            }
          }
          const settle = (error?: unknown): void => {
            if (settled) return
            settled = true
            release()
            if (error) rejectChunk(error)
            else resolveChunk()
          }
          cleanupChunk = () => settle(abortError())
          try {
            url = URL.createObjectURL(new Blob([chunk.bytes], { type: chunk.mime }))
            const el = new Audio(url)
            audio = el
            timer = setTimeout(() => settle(new Error('语音播放超时')), 600000)
            let started = false
            const begin = (): void => {
              if (started || settled) return
              started = true
              if (typeof seconds === 'number' && seconds > 0) {
                try { el.currentTime = seconds } catch { /* 内核暂不允许 seek 时从头播放 */ }
              }
              void el.play().catch((error: unknown) => settle(error))
            }
            pauseHandler = () => ({
              ...(index > 0 ? { chunkIndex: index } : {}),
              seconds: el.currentTime
            })
            this.pauseHandler = pauseHandler
            el.onplaying = () => {
              if (!finished) this.publish('speaking')
            }
            el.onended = () => settle()
            el.onerror = () => settle(new Error('音频播放失败'))
            if (el.readyState < 1) el.addEventListener('loadedmetadata', begin, { once: true })
            else begin()
          } catch (error) {
            settle(error)
          }
        })

      void (async () => {
        try {
          const speech = await load(internal.signal)
          if (finished) return
          const total = Math.max(1, speech.segments.length)
          const startIndex = Math.min(
            Math.max(0, Math.floor(options?.resume?.chunkIndex ?? 0)),
            total - 1
          )
          for (let index = startIndex; index < total; index++) {
            if (finished) return
            // 等下一段合成时若被暂停，断点落在下一段的开头
            pauseHandler = () => (index > 0 ? { chunkIndex: index } : {})
            this.pauseHandler = pauseHandler
            if (index + 1 < total) {
              // 预取下一段：成功会进缓存，失败留给真正需要时再重试
              void speech.chunkAt(index + 1, internal.signal).catch(() => {})
            }
            const chunk =
              index === (speech.firstChunkIndex ?? 0)
                ? speech.first
                : await speech.chunkAt(index, internal.signal)
            if (finished) return
            await playChunk(chunk, index, index === startIndex ? options?.resume?.seconds : undefined)
          }
          finish()
        } catch (error) {
          finish(error)
        }
      })()
    })
  }

  speak(options: TtsSpeakOptions): Promise<void> {
    this.stop()
    if (options.signal?.aborted) return Promise.reject(abortError())
    let text: string
    let id: string
    try {
      text = options.text.trim()
      if (!text) throw new Error('朗读文本不能为空')
      id = resolveTtsProvider(options.providerId, options.providers, browserTtsSupported())
    } catch (error) {
      this.publish('error')
      return Promise.reject(error)
    }
    // 插件 / 服务端合成走统一分段管线：逐段合成、预取下一段、顺序播放
    if (id !== TTS_BROWSER_PROVIDER_ID) {
      return this.playSpeech(
        (signal) => synthesizeTtsAudio({
          text,
          providerId: id,
          providers: options.providers,
          synthesize: options.synthesize,
          ...(options.pluginOptions ? { pluginOptions: options.pluginOptions } : {}),
          ...(typeof options.resume?.chunkIndex === 'number'
            ? { startChunkIndex: options.resume.chunkIndex }
            : {}),
          signal
        }),
        {
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.resume ? { resume: options.resume } : {})
        }
      )
    }
    // 浏览器语音本身已按句拆分（speechSynthesis 的长句在部分平台不稳定），保持逐句朗读
    this.publish('preparing')
    return new Promise<void>((resolve, reject) => {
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
        const cancelled = error instanceof Error && error.name === 'AbortError'
        this.publish(error && !cancelled ? 'error' : cancelled ? 'idle' : 'ended')
        if (error) reject(error); else resolve()
      }
      const cancel = (): void => finish(abortError())
      this.cancelCurrent = cancel
      options.signal?.addEventListener('abort', cancel, { once: true })
      try {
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
      } catch (error) { finish(error) }
    })
  }
}
/** 所有面板共用，避免同一页面多个对话叠音。 */
export const ttsPlayback = new TtsPlaybackController()
