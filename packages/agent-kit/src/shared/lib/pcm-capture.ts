/**
 * 麦克风采集：把「话筒里的声音」变成 **16kHz 单声道 Float32** 的连续小块。
 *
 * 为什么不复用 `useVoiceInput`（Web Speech API）：那条路在 Electron 里没有可用的识别
 * 服务，`start()` 不报错但永远收不到音频。本机转写必须自己采音频，再把 PCM 发给自己这端
 * 的服务端（见 `@fizz/contracts` 的 `speech.ts`）。
 *
 * ## 三件必须做对的事
 *
 * 1. **采样率**：模型原生 16kHz。`new AudioContext({ sampleRate: 16000 })` 在 Chromium 上
 *    通常生效，但不能指望 —— 拿到的 `ctx.sampleRate` 是什么就按什么采，再由
 *    {@link createBoxResampler} 用**滑动平均**降到 16k（直接抽点会混叠，语音会发闷发糊）。
 * 2. **成块**：AudioWorklet 每次只给 128 帧，逐帧 `postMessage` 一秒要几十次、还全是小对象。
 *    所以在 worklet 内部先攒到 1024 帧再发（约 21ms 一块）。
 * 3. **兜底**：`audioWorklet` 不可用（老内核 / 某些 WebView）时退回 `ScriptProcessorNode`。
 *    它已废弃但对语音够用，而且比「麦克风按钮点了没反应」好得多。
 */
import { SPEECH_SAMPLE_RATE } from '@fizz/contracts'

/**
 * AudioWorklet 处理器源码（以 Blob URL 注册）。
 *
 * 为什么是内联字符串而不是单独 `.ts` + `new URL(...)`：这段代码要同时被 web / desktop
 * 渲染端 / 手机壳三套 vite 构建打进去，各自对 `?worker&url` 的产物形式要求不同；
 * Blob 方式零构建配置，且这三端的 CSP 都没有禁止 `blob:` 脚本。
 */
const WORKLET_SOURCE = `
class FizzPcmTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(1024)
    this.filled = 0
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    let offset = 0
    while (offset < channel.length) {
      const take = Math.min(this.buffer.length - this.filled, channel.length - offset)
      this.buffer.set(channel.subarray(offset, offset + take), this.filled)
      this.filled += take
      offset += take
      if (this.filled === this.buffer.length) {
        this.port.postMessage(this.buffer.slice(0))
        this.filled = 0
      }
    }
    return true
  }
}
registerProcessor('fizz-pcm-tap', FizzPcmTap)
`

/**
 * 滑动平均降采样器（流式）：输入任意长度，输出 16k 的单声道 Float32。
 *
 * 维护一个「小数读指针 + 未消费尾巴」：每次把新数据接到尾巴上，按
 * `[position, position + ratio)` 取均值前进。有状态是必须的 —— 分成两块发来的音频
 * 各自独立重采样，接缝处的采样点会重复或缺失，听感上是「咔」的爆音，模型则会漏字。
 */
export function createBoxResampler(
  inputRate: number,
  outputRate: number = SPEECH_SAMPLE_RATE
): (input: Float32Array) => Float32Array {
  if (inputRate === outputRate) return (input) => input
  const ratio = inputRate / outputRate
  let tail = new Float32Array(0)
  let position = 0

  return (input) => {
    if (input.length === 0) return new Float32Array(0)
    const merged = new Float32Array(tail.length + input.length)
    merged.set(tail)
    merged.set(input, tail.length)

    const out: number[] = []
    while (position + ratio <= merged.length) {
      const start = Math.floor(position)
      const end = Math.min(merged.length, Math.max(start + 1, Math.round(position + ratio)))
      let sum = 0
      for (let i = start; i < end; i++) sum += merged[i]!
      out.push(sum / (end - start))
      position += ratio
    }
    const consumed = Math.floor(position)
    tail = merged.slice(consumed)
    position -= consumed
    return Float32Array.from(out)
  }
}

/** 一段音频的响度（0..1 的 RMS）：UI 的电平条与「静音多久算停」都用它 */
export function pcmLevel(pcm: Float32Array): number {
  if (pcm.length === 0) return 0
  let sum = 0
  for (let i = 0; i < pcm.length; i++) sum += pcm[i]! * pcm[i]!
  return Math.min(1, Math.sqrt(sum / pcm.length))
}

export interface PcmCaptureOptions {
  /**
   * 指定输入设备（`deviceId`）；空 / 不传 = 系统默认输入。
   *
   * 用户选过的设备**可能已经拔掉了**（蓝牙耳机断开、USB 麦拔线）：`deviceId` 走
   * `exact` 约束时会直接抛 `OverconstrainedError`。这里回落到系统默认再试一次 ——
   * 「用默认麦能录」永远好过「弹一个设备不存在」。选中的 id 本身不清理：
   * 用户把设备插回来就自动恢复，比悄悄改掉他的选择更符合预期。
   */
  deviceId?: string
  /** 每块 16k PCM（约 20ms 一块） */
  onChunk: (pcm: Float32Array) => void
  /** 质量 0..1 的即时响度（画电平 / 判静音） */
  onLevel?: (level: number) => void
  /** 采集通道自己结束了（麦克风被拔出 / 设备被切走） */
  onEnded?: () => void
}

export interface PcmCapture {
  /** 停止采集并释放麦克风（幂等） */
  stop(): void
}

/**
 * 开始采集。**必须由用户手势触发**（浏览器要求），失败要区分「没权限」与「没设备」。
 */
export async function startPcmCapture(options: PcmCaptureOptions): Promise<PcmCapture> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前环境不支持麦克风采集')
  }
  /**
   * 采集约束：降噪 / 回声消除对「说话」都是净收益（模型要的是干净人声）。
   * `channelCount: 1` 是硬要求 —— 立体声会让采样数翻倍、模型听到的是两个声道交错的音频。
   */
  const constraints = (deviceId?: string): MediaStreamConstraints => ({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {})
    }
  })
  const open = async (deviceId?: string): Promise<MediaStream> => {
    try {
      return await navigator.mediaDevices.getUserMedia(constraints(deviceId))
    } catch (error) {
      const name = error instanceof Error ? error.name : ''
      // 选中的设备已经不在（拔了 / 蓝牙断开）：回落系统默认，别让用户卡在「选了就用不了」
      if (deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) {
        return await navigator.mediaDevices.getUserMedia(constraints(undefined))
      }
      throw error
    }
  }

  let stream: MediaStream
  try {
    stream = await open(options.deviceId)
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('麦克风权限被拒绝：请在系统 / 浏览器的站点设置里允许后重试')
    }
    if (name === 'NotFoundError' || name === 'NotReadableError') {
      throw new Error('没有可用的麦克风（设备被占用或未接入）')
    }
    throw error instanceof Error ? error : new Error(String(error))
  }

  const context = new AudioContext({ sampleRate: SPEECH_SAMPLE_RATE })
  const resample = createBoxResampler(context.sampleRate, SPEECH_SAMPLE_RATE)
  const source = context.createMediaStreamSource(stream)
  let stopped = false
  /** 采集节点的替身：worklet 与 scriptProcessor 两种实现都提供 disconnect */
  let node: AudioNode | null = null
  const emit = (chunk: Float32Array): void => {
    if (stopped) return
    const pcm = resample(chunk)
    if (pcm.length === 0) return
    options.onLevel?.(pcmLevel(pcm))
    options.onChunk(pcm)
  }

  const stop = (): void => {
    if (stopped) return
    stopped = true
    try {
      node?.disconnect()
    } catch {
      // 已经断开
    }
    try {
      void context.close()
    } catch {
      // 已经关了
    }
    for (const track of stream.getTracks()) {
      try {
        track.stop()
      } catch {
        // 已经被系统收走
      }
    }
  }

  try {
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }))
    try {
      await context.audioWorklet.addModule(url)
    } finally {
      URL.revokeObjectURL(url)
    }
    const worklet = new AudioWorkletNode(context, 'fizz-pcm-tap')
    worklet.port.onmessage = (event: MessageEvent<Float32Array>) => emit(event.data)
    node = worklet
  } catch {
    // 老内核 / 被 CSP 挡掉：退回主线程的 ScriptProcessorNode
    const script = context.createScriptProcessor(4096, 1, 1)
    script.onaudioprocess = (event: AudioProcessingEvent) => {
      emit(new Float32Array(event.inputBuffer.getChannelData(0)))
    }
    node = script
  }

  source.connect(node)
  // ScriptProcessor 必须接到 destination 才会被驱动；接一个静音增益，别把声音放出来
  const silent = context.createGain()
  silent.gain.value = 0
  node.connect(silent)
  silent.connect(context.destination)

  for (const track of stream.getTracks()) {
    track.addEventListener('ended', () => {
      if (stopped) return
      stop()
      options.onEnded?.()
    })
  }

  // 某些环境里 AudioContext 初始是 suspended（要求手势后 resume）
  if (context.state === 'suspended') await context.resume().catch(() => undefined)

  return { stop }
}
