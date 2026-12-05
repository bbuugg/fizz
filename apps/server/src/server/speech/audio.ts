/**
 * 语音缓冲：把采集到的 PCM 变成「喂给模型的一段段音频」。
 *
 * 三件事，各自对应一种模型能力：
 *
 * 1. **流式模型**（Nemotron / Parakeet）：音频边到边喂，`take()` 只返回**还没发过**的部分
 *    （`feed` 的入参是增量，重复喂会重复出字）；
 * 2. **长音频模型**（Whisper + `long_form`）：整段一次喂，`take(true)` 在收尾时一把交出去；
 * 3. **两者都不支持的模型**：按 25 秒切块，切点挑**最近 1.5 秒里能量最低**的 100ms 处
 *    （切在字中间会丢半个字，切在停顿处几乎无损）。
 *
 * 静音过滤（Silero VAD）是**可选**的一层：概率连到 `score()` 之后，只保留「说话中 +
 * 前后各留一点余量」的帧。跳过的帧里没有字，滤掉能显著减少模型把静音幻觉成文字，
 * 也能让长录音快不少。VAD 数据不完整（`score` 的帧序号对不上）直接抛错 ——
 * 帧错位会让后面的所有判断都错一位，宁可让调用方关掉过滤也别悄悄错下去。
 *
 * 单位统一是**采样点**（16kHz 下的点数），不是毫秒也不是字节。
 */

/** Silero 的帧长（采样点）：固定 512 = 32ms */
export const SPEECH_FRAME_SAMPLES = 512

/** 采样率（与契约里的 `SPEECH_SAMPLE_RATE` 一致；这里独立一份避免 worker 依赖 contracts 的运行时） */
const RATE = 16_000

export interface SpeechAudioOptions {
  /** 是否按 VAD 概率滤掉静音帧（关掉时 `score` 不参与任何判断） */
  filterSilence: boolean
  /** 模型支持流式：`take` 返回增量 */
  streaming: boolean
  /** 模型支持长音频（一次喂完整段） */
  longForm: boolean
  /** 模型单次推理的音频上限（毫秒，0 = 未知，按 40 秒算） */
  maxAudioMs: number
}

export interface SpeechAudio {
  /** 追加一段 PCM（调用方不必对齐帧长，内部按采样点拼） */
  append(pcm: Float32Array): void
  /** 喂 VAD 概率：`firstFrame` 必须正好接上已收到的帧数 */
  score(firstFrame: number, probs: readonly number[]): void
  /** 已收到的采样点总数 */
  samples(): number
  /** 原始音频（VAD 出错时回放用） */
  raw(): Float32Array
  /**
   * 取出**这轮**可以送进模型的音频：
   * - 流式：只给新增部分（可能空数组）；
   * - 非流式：没到切块线就返回空数组，到线给一块，`final` 时给剩下的全部。
   */
  take(final?: boolean): Float32Array[]
  /**
   * 关掉静音过滤（VAD 中途出问题时用）。
   *
   * 已经跳过的帧回不来（流式模型那边已经发走了），但**后面的音频不再被丢** ——
   * 比整段失败重录一次的代价小得多。
   */
  disableFilter(): void
}

/** 拼出 [from, to) 的原始音频（跨多个 block） */
function concatRange(
  blocks: readonly { start: number; pcm: Float32Array }[],
  from: number,
  to: number
): Float32Array {
  const out = new Float32Array(Math.max(0, to - from))
  for (const block of blocks) {
    const left = Math.max(from, block.start)
    const right = Math.min(to, block.start + block.pcm.length)
    if (left < right) {
      out.set(block.pcm.subarray(left - block.start, right - block.start), left - from)
    }
  }
  return out
}

/**
 * 在 [from, to) 里挑一个「能量最低」的切点。
 *
 * 只在最后 1.5 秒里找：更靠前的低能量点会把这一块切得太短（模型对 5 秒以下的碎片
 * 识别质量明显下降）。找不到就落在 `to` 上。
 */
function quietCut(blocks: readonly { start: number; pcm: Float32Array }[], from: number, to: number): number {
  const window = Math.floor(RATE * 0.1)
  const searchFrom = Math.max(from + window, to - Math.floor(RATE * 1.5))
  if (searchFrom >= to) return to
  const pcm = concatRange(blocks, from, to)
  let best = to
  let bestEnergy = Number.POSITIVE_INFINITY
  for (let at = searchFrom - from; at + window <= pcm.length; at += window) {
    let energy = 0
    for (let i = at; i < at + window; i += 8) energy += pcm[i]! * pcm[i]!
    if (energy < bestEnergy) {
      bestEnergy = energy
      best = from + at
    }
  }
  return best
}

export function createSpeechAudio(options: SpeechAudioOptions): SpeechAudio {
  const blocks: { start: number; pcm: Float32Array }[] = []
  /** 每帧（512 采样）的 VAD 概率与「留不留」 */
  const probs: number[] = []
  const keep: boolean[] = []
  let length = 0
  /** 已经交给模型 / 已经返回给调用方的采样点 */
  let cursor = 0
  /** 流式：已经发出去的帧数（过滤关闭时用 cursor 即可，这里只在过滤时用） */
  let framesSent = 0
  let inSpeech = false
  let onsetFrames = 0
  let hangover = 0
  /** VAD 中途失效后置 false：后续音频原样送进模型 */
  let filterEnabled = options.filterSilence

  // 450ms 预卷（起始那几个字不能因为「还没判定成说话」被丢掉）
  const prefill = Math.ceil((450 * RATE) / 1000 / SPEECH_FRAME_SAMPLES)
  // 连续 60ms 有声才算「开始说话」（挡掉键盘 / 咳嗽这类单帧噪声）
  const onset = Math.ceil((60 * RATE) / 1000 / SPEECH_FRAME_SAMPLES)
  // 说完之后再多留 650ms（句尾的轻声收尾也常被 VAD 判成静音）
  const tail = Math.ceil((650 * RATE) / 1000 / SPEECH_FRAME_SAMPLES)
  // 非流式一次推理的上限：取模型上限与 30 秒的较小值（再长准确率会掉）
  const chunkSamples = Math.min(
    30 * RATE,
    options.maxAudioMs > 0 ? Math.max(RATE, Math.floor((options.maxAudioMs * RATE) / 1000)) : 30 * RATE
  )
  /** 允许切块的最小长度（避免切出一堆碎片） */
  const minChunkSamples = Math.min(5 * RATE, Math.floor(chunkSamples / 4))

  const filtering = (): boolean => filterEnabled && probs.length > 0

  /** 读原始区间，按帧保留情况过滤（尾部不满一帧的部分整段照抄） */
  const read = (from: number, to: number): Float32Array => {
    const pcm = concatRange(blocks, from, to)
    if (!filtering()) return pcm
    let count = 0
    for (let at = from; at < to; ) {
      const frameIndex = Math.floor(at / SPEECH_FRAME_SAMPLES)
      const end = Math.min(to, (frameIndex + 1) * SPEECH_FRAME_SAMPLES)
      if (frameIndex >= probs.length || keep[frameIndex]) {
        pcm.copyWithin(count, at - from, end - from)
        count += end - at
      }
      at = end
    }
    return pcm.subarray(0, count)
  }

  return {
    append(pcm) {
      if (pcm.length === 0) return
      blocks.push({ start: length, pcm })
      length += pcm.length
    },
    score(firstFrame, scores) {
      if (firstFrame !== probs.length) {
        throw new Error(
          `VAD 帧序号错位：期望第 ${probs.length} 帧，收到第 ${firstFrame} 帧`
        )
      }
      for (const probability of scores) {
        if (!Number.isFinite(probability) || probability < 0 || probability > 1) {
          throw new Error('VAD 概率越界（不是 0..1 的有限数）')
        }
        const index = probs.length
        probs.push(probability)
        keep.push(false)
        const voiced = probability > 0.3
        if (!inSpeech && voiced) {
          onsetFrames += 1
          if (onsetFrames >= onset) {
            inSpeech = true
            hangover = tail
            onsetFrames = 0
            for (let i = Math.max(0, index - prefill); i <= index; i++) keep[i] = true
          }
        } else if (inSpeech && voiced) {
          hangover = tail
          keep[index] = true
        } else if (inSpeech && hangover > 0) {
          hangover -= 1
          keep[index] = true
        } else {
          inSpeech = false
          onsetFrames = 0
        }
      }
    },
    samples: () => length,
    raw: () => concatRange(blocks, 0, length),
    disableFilter() {
      filterEnabled = false
    },
    take(final = false) {
      // 流式：只发「已经有 VAD 结论」的新增音频
      if (options.streaming) {
        if (!filtering()) {
          const from = cursor
          if (length <= from) return []
          cursor = length
          return [read(from, length)]
        }
        /*
         * 过滤开启时**必须把这一批保留的帧拼成一块**再交出去。
         * 一帧只有 512 个采样点（32ms），逐帧 `feed` 就是每 32ms 一次原生调用 ——
         * 一分钟 1800 多次，光调用开销就够把实时性吃掉；而且这里丢掉的小块没有上下文，
         * 模型的重叠解码也接不上。`read` 本身就是「拼接 + 按帧过滤」，一次搞定。
         */
        const frames = probs.length
        const from = framesSent * SPEECH_FRAME_SAMPLES
        const to = frames * SPEECH_FRAME_SAMPLES
        framesSent = frames
        cursor = Math.max(cursor, to)
        const kept = to > from ? read(from, to) : new Float32Array(0)
        const parts = kept.length > 0 ? [kept] : []
        if (final && length > cursor) {
          const rest = read(cursor, length)
          cursor = length
          if (rest.length > 0) parts.push(rest)
        }
        return parts
      }

      // 非流式 + 长音频：收尾一把交出去（中间不切，模型自己带上下文）
      if (options.longForm) {
        if (!final) return []
        const from = cursor
        cursor = length
        if (length <= from) return []
        const pcm = read(from, length)
        return pcm.length > 0 ? [pcm] : []
      }

      const parts: Float32Array[] = []
      while (length - cursor > chunkSamples) {
        const before = cursor
        const cut = quietCut(blocks, before + minChunkSamples, before + chunkSamples)
        if (cut <= before) break // 切点没往前走（理论上不会）：硬停，别死循环
        const pcm = read(before, cut)
        cursor = cut
        if (pcm.length > 0) parts.push(pcm)
      }
      if (final && length > cursor) {
        const pcm = read(cursor, length)
        cursor = length
        if (pcm.length > 0) parts.push(pcm)
      }
      return parts
    }
  }
}
