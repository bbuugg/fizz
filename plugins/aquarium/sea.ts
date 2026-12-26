import { createFishLayer } from './fish-layer'
import { drawFish, drawInk, octopus, oval } from './art'
import { kelp, lighting, paintReef, water } from './reef'
import { clamp, swim, syncSchool, unit, type Fish, type Pellet, type Point, type Status } from './school'
import type { Change, Tank } from './tank'

export function createSea(node: HTMLCanvasElement, initial: Tank, status: () => Status, compact: boolean) {
  const c = node.getContext('2d')!
  const backdrop = document.createElement('canvas')
  const bg = backdrop.getContext('2d')!
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let state = initial, w = 0, h = 0, ratio = 1, cache = '', t = 0, inkAt = -10
  let school: Fish[] = [], pointer: Point | null = null
  const food: Pellet[] = [], rings: Array<Point & { age: number; color: string }> = []
  let frame = 0, last = 0, skipped = false, visible = true, disposed = false
  let audio: AudioContext | undefined
  // undefined：尚未初始化，null：本次启用期间使用 2D 回退，避免逐帧重试。
  let layer: ReturnType<typeof createFishLayer> | undefined
  function drawModels(size: number, time: number, theme: number, approval: boolean) {
    if (!state.threeD) return false
    try {
      if (layer === undefined) layer = createFishLayer()
      return layer?.draw(c, school, w, h, size, time, theme, food, t - inkAt, approval) ?? false
    } catch (error) {
      console.warn('Pocket Reef: falling back to 2D', error)
      layer?.dispose()
      layer = null
      return false
    }
  }
  function unlock() {
    if (!state.sound || typeof AudioContext === 'undefined') return
    try {
      audio ??= new AudioContext()
      if (audio.state === 'suspended') void audio.resume().catch(() => {})
    } catch { /* 音频不可用也能正常投喂 */ }
  }
  function bubble() {
    if (!state.sound || !audio || audio.state !== 'running') return
    const osc = audio.createOscillator(), gain = audio.createGain(), at = audio.currentTime
    osc.frequency.setValueAtTime(380 + Math.random() * 150, at)
    osc.frequency.exponentialRampToValueAtTime(1100, at + .09)
    gain.gain.setValueAtTime(.045, at); gain.gain.exponentialRampToValueAtTime(.0001, at + .13)
    osc.connect(gain).connect(audio.destination); osc.start(at); osc.stop(at + .14)
  }
  function resize() {
    const rect = node.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const oldW = w || rect.width, oldH = h || rect.height
    w = rect.width; h = rect.height
    for (const p of [...school, ...food, ...rings]) { p.x *= w / oldW; p.y *= h / oldH }
    for (const f of school) f.until = 0
    ratio = Math.min(window.devicePixelRatio || 1, 2, 2400 / Math.max(w, h))
    node.width = backdrop.width = Math.round(w * ratio)
    node.height = backdrop.height = Math.round(h * ratio)
    school = syncSchool(school, state.residents, w, h)
    cache = ''; schedule()
  }
  function update(next: Tank) {
    if (!next.threeD) { layer?.dispose(); layer = undefined }
    state = next
    if (w) school = syncSchool(school, state.residents, w, h)
    if (!next.sound && audio) { void audio.close().catch(() => {}); audio = undefined }
    schedule()
  }
  function react(event: Change | 'ink') {
    if (disposed || skipped || !visible || document.hidden || !w) return
    if (!state.motion || reduce.matches) {
      if (event !== 'ink' && (event.effect === 'food' || event.effect === 'task')) bubble()
      return
    }
    if (event === 'ink') inkAt = t
    else if (event.effect === 'food' || event.effect === 'task') {
      const x = clamp(event.x ?? .5, .08, .92) * w, y = clamp(event.y ?? .1, .08, .78) * h
      rings.push({ x, y, age: 0, color: '#efffff' })
      for (let i = -1; i <= 1; i++) food.push({ x: x + i * 13 * unit(w, h), y, age: 0 })
      if (food.length > 30) food.splice(0, food.length - 30)
      bubble()
    } else if (event.effect) {
      for (let i = 0; i < 10; i++) rings.push({ x: Math.random() * w, y: Math.random() * h, age: 0, color: '#ffe492' })
    }
    schedule()
  }
  function schedule() {
    if (!disposed && !frame && visible && !skipped && !document.hidden && w) frame = requestAnimationFrame(draw)
  }
  function draw(now: number) {
    frame = 0
    if (document.hidden || skipped || !visible || disposed) return
    const motion = state.motion && !reduce.matches
    if (!motion) { rings.length = 0; inkAt = -10 }
    if (last && motion && now - last < 32) { schedule(); return }
    const dt = clamp((now - last) / 1000, .001, .075)
    last = now; t += dt
    const time = motion ? t : 0, mode = status(), size = unit(w, h)
    const theme = lighting(state.theme, new Date().getHours())
    const key = `${theme}-${state.visible.join()}`
    if (key !== cache) {
      bg.setTransform(ratio, 0, 0, ratio, 0, 0); paintReef(bg, w, h, theme, state.visible); cache = key
    }
    c.setTransform(1, 0, 0, 1, 0, 0)
    if (compact && state.glass) {
      c.clearRect(0, 0, node.width, node.height)
      c.globalAlpha = .68
    }
    c.drawImage(backdrop, 0, 0); c.globalAlpha = 1
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
    water(c, w, h, time, state, theme === 2)
    swim(school, food, pointer, mode, theme === 2, w, h, dt, t, motion, p => {
      rings.push({ x: p.x, y: p.y, age: .2, color: '#ffe0a3' }); bubble()
    })
    const rendered = drawModels(size, time, theme, mode === 'approval')
    if (!rendered) for (const p of food) {
      oval(c, p.x, p.y, 4.3 * size, 4.3 * size, '#a74b28'); oval(c, p.x, p.y - size, 3.6 * size, 3 * size, '#ffcf68')
    }
    for (const f of school) {
      if (!rendered) drawFish(c, f, size, mode === 'approval')
      if (f.sleep && motion) {
        c.fillStyle = '#dafffd'; c.font = `${Math.max(9, 12 * size)}px sans-serif`; c.fillText('z', f.x, f.y - 22 * size)
      }
    }
    if (mode === 'approval' && school.length) {
      const f = school[0], y = f.y - 31 * size
      oval(c, f.x, y, 10 * size, 10 * size, '#ffe484'); c.fillStyle = '#543424'
      c.font = `bold ${16 * size}px sans-serif`; c.fillText('!', f.x - 2 * size, y + 6 * size)
    }
    if (rendered) drawInk(c, w * .78, h * .87, size * 1.18, t - inkAt)
    else octopus(c, w * .78, h * .87, size * 1.18, time, t - inkAt)
    kelp(c, w, h, time)
    for (let i = 0; i < 22; i++) {
      const r = size * (2 + i % 5), p = (time * (.088 + i % 3 * .034) + .657 * i) % 1
      const x = (i % 2 ? .16 : .87) * w + Math.sin(time * 2 + i) * 14 * size + size * (i - 12), y = h * (.91 - p * .95)
      c.strokeStyle = '#d9ffff88'; c.lineWidth = size; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke()
      oval(c, x - r / 3, y - r / 3, r * .23, r * .23, 'white')
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]; r.age += dt
      if (r.age >= 1) { rings.splice(i, 1); continue }
      if (!motion) continue
      c.globalAlpha = 1 - r.age; c.strokeStyle = r.color; c.lineWidth = 2 * size
      c.beginPath(); c.arc(r.x, r.y, 52 * size * r.age, 0, Math.PI * 2); c.stroke(); c.globalAlpha = 1
    }
    if (motion) schedule()
  }
  const observer = new ResizeObserver(resize); observer.observe(node)
  function visibilityChanged() {
    if (document.hidden || skipped || !visible) {
      cancelAnimationFrame(frame)
      frame = 0
      pointer = null
    } else schedule()
  }
  const intersection = new IntersectionObserver(entries => {
    visible = entries[entries.length - 1].isIntersecting
    visibilityChanged()
  })
  intersection.observe(node)
  const onSkip = (event: Event) => { skipped = (event as Event & { skipped: boolean }).skipped; visibilityChanged() }
  node.addEventListener('contentvisibilityautostatechange', onSkip)
  document.addEventListener('visibilitychange', visibilityChanged); reduce.addEventListener('change', schedule)
  resize()
  return {
    update, react, schedule, unlock,
    point(p: Point | null) { pointer = p },
    dispose() {
      disposed = true; cancelAnimationFrame(frame); observer.disconnect(); intersection.disconnect()
      document.removeEventListener('visibilitychange', visibilityChanged); reduce.removeEventListener('change', schedule)
      node.removeEventListener('contentvisibilityautostatechange', onSkip)
      layer?.dispose()
      void audio?.close().catch(() => {})
    }
  }
}
