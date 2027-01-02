import { useEffect, useRef, useState } from 'react'

// 每个媒体节点只能绑定一次 MediaElementSource。由用户手势启动，失败时保留原生播放路径。
export function useWaveform() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const context = useRef<AudioContext | null>(null)
  const connected = useRef(false)
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [playing, setPlaying] = useState(false)

  async function activate(audio: HTMLAudioElement) {
    try {
      const ctx = context.current ??= new AudioContext()
      await ctx.resume()
      if (context.current !== ctx || connected.current || ctx.state !== 'running') return
      const meter = ctx.createAnalyser()
      meter.fftSize = 2048
      const source = ctx.createMediaElementSource(audio)
      source.connect(ctx.destination)
      connected.current = true
      source.connect(meter)
      setUnavailable(false)
      setAnalyser(meter)
    } catch {
      setUnavailable(true)
    }
  }

  useEffect(() => () => {
    const ctx = context.current
    connected.current = false
    context.current = null
    if (ctx) void ctx.close().catch(() => {})
  }, [])

  useEffect(() => {
    if (!analyser || !playing) return
    return startWaveform(canvas, analyser)
  }, [analyser, playing])
  return { canvas, playing, setPlaying, unavailable, activate }
}

/** 绘制循环独立于 React，便于验证弹层挂载 / 卸载后的画布切换。 */
export function startWaveform(canvas: { readonly current: HTMLCanvasElement | null }, meter: AnalyserNode) {
  const data = new Float32Array(meter.fftSize)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  let last = -Infinity
  function draw(now: number) {
    frame = requestAnimationFrame(draw)
    if (now - last < (reduced.matches ? 500 : 32)) return
    // Popover 默认卸载内容；不能把第一块 canvas 捕获到整个播放周期。
    const node = canvas.current
    const pen = node?.getContext('2d')
    if (!node?.clientWidth || !pen) return
    last = now
    meter.getFloatTimeDomainData(data)
    const { width, height } = node
    pen.clearRect(0, 0, width, height)
    pen.fillStyle = getComputedStyle(node).color
    // 每列保留真实的正负峰值，避免抽样漏掉瞬态声音。
    const columns = Math.min(160, Math.ceil(node.clientWidth / 4))
    const step = width / columns
    for (let i = 0; i < columns; i++) {
      let lo = 0, hi = 0
      for (let j = Math.floor(i * data.length / columns); j < Math.floor((i + 1) * data.length / columns); j++) {
        lo = Math.min(lo, data[j])
        hi = Math.max(hi, data[j])
      }
      pen.fillRect(i * step, (1 - hi) * height / 2 - 1, step * 0.65, (hi - lo) * height / 2 + 2)
    }
  }
  frame = requestAnimationFrame(draw)
  return () => cancelAnimationFrame(frame)
}
