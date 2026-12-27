import type { createGameEnvironment } from '../runtime'
import { BALL_RADIUS, TABLE_HEIGHT, TABLE_WIDTH, hitBumper, integrate, reflectSegment, type Point } from './physics'
import styles from './style.css?inline'

export default function mountGame(env: ReturnType<typeof createGameEnvironment>) {
  env.installStyles(styles)
  env.render([
    ['main', { class: 'pinball' }, [
      ['div', { class: 'stats', role: 'status', 'aria-live': 'polite', id: 'stats' }, []],
      ['canvas', { id: 'table', width: '360', height: '560', tabindex: '0', 'aria-label': '弹球球台：Z / 左方向键控制左挡板，/ / 右方向键控制右挡板，空格发射，P 暂停' }, []],
      ['div', { class: 'controls' }, [
        ['button', { type: 'button', id: 'left' }, ['◀ 左挡板']],
        ['button', { type: 'button', id: 'launch' }, ['发射 / 新局']],
        ['button', { type: 'button', id: 'right' }, ['右挡板 ▶']],
        ['button', { type: 'button', id: 'pause' }, ['暂停']]
      ]],
      ['p', {}, ['Z / ← 左挡板 · / / → 右挡板 · 空格发射 · P 暂停。三球用尽后按发射开始新局。']]
    ]]
  ])
  const { document, window, requestAnimationFrame } = env
  const canvas = document.getElementById('table') as HTMLCanvasElement
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2D is unavailable')
  const ctx = context
  const stats = document.getElementById('stats') as HTMLElement
  const pauseButton = document.getElementById('pause') as HTMLButtonElement
  let left = false, right = false, paused = false, launched = false
  let score = 0, lives = 3, high = 0, previous = 0
  const ball = { x: 333, y: 490, vx: 0, vy: 0 }
  try { high = Math.max(0, Number(localStorage.getItem('fizz_pinball_high_score')) || 0) } catch { /* 存储不可用仍可游玩。 */ }
  const bumpers = [{ x: 110, y: 150, radius: 23 }, { x: 235, y: 145, radius: 23 }, { x: 175, y: 240, radius: 28 }]
  const walls: [Point, Point][] = [
    [{ x: 16, y: 535 }, { x: 16, y: 50 }],
    [{ x: 16, y: 50 }, { x: 55, y: 20 }],
    [{ x: 55, y: 20 }, { x: 303, y: 20 }],
    [{ x: 303, y: 20 }, { x: 344, y: 50 }],
    [{ x: 344, y: 50 }, { x: 344, y: 535 }],
    [{ x: 16, y: 410 }, { x: 103, y: 478 }],
    [{ x: 310, y: 410 }, { x: 257, y: 478 }],
    [{ x: 310, y: 110 }, { x: 310, y: 535 }]
  ]
  function updateStats() {
    high = Math.max(high, score)
    stats.textContent = `得分 ${score}　最高 ${high}　剩余 ${lives} 球`
    try { localStorage.setItem('fizz_pinball_high_score', String(high)) } catch { /* 可选持久化。 */ }
  }
  function resetBall() { Object.assign(ball, { x: 333, y: 490, vx: 0, vy: 0 }); launched = false; updateStats() }
  function launch() {
    if (lives === 0) { score = 0; lives = 3; resetBall() }
    if (paused) togglePause()
    if (!launched) { launched = true; ball.vy = -650; ball.vx = -12 }
    canvas.focus({ preventScroll: true })
  }
  function togglePause() { paused = !paused; left = right = false; pauseButton.textContent = paused ? '继续' : '暂停' }
  function flipper(isLeft: boolean): [Point, Point] {
    const active = isLeft ? left : right
    return isLeft
      ? [{ x: 105, y: 480 }, { x: 166, y: active ? 460 : 509 }]
      : [{ x: 255, y: 480 }, { x: 194, y: active ? 460 : 509 }]
  }
  function step(dt: number) {
    integrate(ball, dt)
    for (const [start, end] of walls) reflectSegment(ball, start, end)
    if (ball.y < 90 && ball.x > 300) ball.vx = -180
    for (const bumper of bumpers) if (hitBumper(ball, bumper)) { score += 100; updateStats() }
    const [a, b] = flipper(true), [c, d] = flipper(false)
    reflectSegment(ball, a, b, left ? 430 : 0)
    reflectSegment(ball, c, d, right ? 430 : 0)
    if (ball.y > TABLE_HEIGHT + BALL_RADIUS) { lives--; resetBall() }
  }
  function line(start: Point, end: Point, color: string, width: number) {
    ctx.beginPath(); ctx.moveTo(start.x, start.y); ctx.lineTo(end.x, end.y)
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.stroke()
  }
  function draw() {
    ctx.fillStyle = '#0b1220'; ctx.fillRect(0, 0, TABLE_WIDTH, TABLE_HEIGHT)
    ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1
    for (let y = 40; y < 500; y += 35) line({ x: 25, y }, { x: 300, y }, '#142238', 1)
    for (const [start, end] of walls) line(start, end, '#64748b', 6)
    for (const bumper of bumpers) {
      ctx.beginPath(); ctx.arc(bumper.x, bumper.y, bumper.radius, 0, Math.PI * 2)
      ctx.fillStyle = '#7c3aed'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#c4b5fd'; ctx.stroke()
      ctx.fillStyle = '#faf5ff'; ctx.font = 'bold 13px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('+100', bumper.x, bumper.y + 4)
    }
    const [a, b] = flipper(true), [c, d] = flipper(false)
    line(a, b, left ? '#fef08a' : '#f59e0b', 12)
    line(c, d, right ? '#fef08a' : '#f59e0b', 12)
    ctx.beginPath(); ctx.arc(ball.x, ball.y, BALL_RADIUS, 0, Math.PI * 2); ctx.fillStyle = '#e2e8f0'; ctx.fill()
    if (paused || !launched) {
      ctx.fillStyle = 'rgba(11,18,32,0.8)'; ctx.fillRect(35, 310, 265, 64)
      ctx.textAlign = 'center'; ctx.font = 'bold 18px sans-serif'; ctx.fillStyle = '#f8fafc'
      ctx.fillText(paused ? '已暂停' : lives ? '按空格或点击发射' : '本局结束 · 点击发射再来一局', 167, 347)
    }
  }
  function frame(time: number) {
    const dt = previous ? Math.min(0.032, Math.max(0, (time - previous) / 1000)) : 0
    previous = time
    if (!document.hidden && !paused && launched) {
      const count = Math.max(1, Math.ceil(dt / (1 / 240)))
      for (let i = 0; i < count && launched; i++) step(dt / count)
    }
    if (!document.hidden) draw()
    requestAnimationFrame(frame)
  }
  for (const [id, set] of [['left', (value: boolean) => { left = value }], ['right', (value: boolean) => { right = value }]] as const) {
    const button = document.getElementById(id) as HTMLButtonElement
    button.addEventListener('pointerdown', event => { event.preventDefault(); button.setPointerCapture(event.pointerId); set(true) })
    button.addEventListener('pointerup', () => set(false))
    button.addEventListener('lostpointercapture', () => set(false))
    button.addEventListener('pointercancel', () => set(false))
  }
  document.getElementById('launch')!.addEventListener('click', launch)
  pauseButton.addEventListener('click', togglePause)
  window.addEventListener('keydown', event => {
    const key = event as KeyboardEvent
    if (['ArrowLeft', 'KeyZ'].includes(key.code)) { key.preventDefault(); left = true }
    if (['ArrowRight', 'Slash'].includes(key.code)) { key.preventDefault(); right = true }
    if (key.code === 'Space') { key.preventDefault(); if (!key.repeat) launch() }
    if (key.code === 'KeyP' && !key.repeat) togglePause()
  })
  window.addEventListener('keyup', event => {
    const key = event as KeyboardEvent
    if (['ArrowLeft', 'KeyZ'].includes(key.code)) left = false
    if (['ArrowRight', 'Slash'].includes(key.code)) right = false
  })
  window.addEventListener('blur', () => { left = right = false })
  document.addEventListener('visibilitychange', () => { if (document.hidden) left = right = false })
  env.installKeyboardBoundary()
  resetBall(); requestAnimationFrame(frame)
}
