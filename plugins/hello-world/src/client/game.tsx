export { messages } from '../locales'
/**
 * 自定义页面示例：一个类似 Chrome 小恐龙的跳过障碍物小游戏。
 *
 * 插件面就是一个普通 React 页面 —— 这里用 Canvas + requestAnimationFrame 实现，
 * 不依赖任何第三方库，空格 / 上箭头 / 点击 / 触摸都能玩。
 */
import { useEffect, useRef, useState } from 'react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'

const GAME_W = 800
const GAME_H = 240
const GAME_GROUND = 196
const BEST_KEY = 'fizz.hello-world.runner-best'
/** 起跳初速度（向上为正，单位：像素/秒） */
const JUMP_VELOCITY = 520
/** 重力加速度（向下，单位：像素/秒²） */
const GRAVITY = 1500

export function RunnerGame({ notify, openView, i18n }: any) {
  const t = i18n.t
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stateRef = useRef<any>({
    phase: 'idle',
    score: 0,
    best: 0,
    speed: 260,
    playerY: 0,
    vy: 0,
    obstacles: [],
    spawnIn: 1.1,
    last: 0,
    shown: 0
  })
  const [phase, setPhase] = useState<'idle' | 'running' | 'over'>('idle')
  const [score, setScore] = useState(0)
  const [best, setBest] = useState(0)

  const jump = () => {
    const s = stateRef.current
    if (s.phase === 'running' && s.playerY === 0) s.vy = JUMP_VELOCITY
  }

  const start = () => {
    const s = stateRef.current
    s.phase = 'running'
    s.score = 0
    s.shown = 0
    s.speed = 260
    s.playerY = 0
    s.vy = 0
    s.obstacles = []
    s.spawnIn = 1.1
    s.last = 0
    setPhase('running')
    setScore(0)
  }

  const action = () => {
    const s = stateRef.current
    if (s.phase === 'idle' || s.phase === 'over') start()
    else jump()
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(BEST_KEY)
      const value = raw ? Number(raw) : 0
      if (Number.isFinite(value) && value > 0) {
        stateRef.current.best = value
        setBest(value)
      }
    } catch {
      // localStorage 不可用时最高分只保留在内存里
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }
      if (
        e.code === 'Space' ||
        e.key === ' ' ||
        e.key === 'ArrowUp' ||
        e.key === 'w' ||
        e.key === 'W'
      ) {
        e.preventDefault()
        if (e.repeat) return
        action()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    let raf = 0

    const draw = (ctx: CanvasRenderingContext2D, s: any) => {
      ctx.setTransform(2, 0, 0, 2, 0, 0)
      ctx.clearRect(0, 0, GAME_W, GAME_H)

      // 地面
      ctx.fillStyle = 'rgba(148, 163, 184, 0.35)'
      ctx.fillRect(0, GAME_GROUND, GAME_W, 2)
      for (let x = 0; x < GAME_W; x += 40) {
        ctx.fillRect(x, GAME_GROUND + 10, 18, 2)
      }

      // 障碍物（仙人掌）
      ctx.fillStyle = '#94a3b8'
      for (const o of s.obstacles) {
        const top = GAME_GROUND - o.h
        ctx.fillRect(o.x + o.w * 0.35, top, o.w * 0.3, o.h)
        if (o.h > 40) {
          ctx.fillRect(o.x, top + 12, o.w * 0.35, 4)
          ctx.fillRect(o.x, top + 12, 4, 12)
          ctx.fillRect(o.x + o.w * 0.65, top + 18, o.w * 0.35, 4)
          ctx.fillRect(o.x + o.w - 4, top + 18, 4, 10)
        }
      }

      // 主角
      const px = 64
      const pw = 30
      const ph = 36
      const py = GAME_GROUND - ph - s.playerY
      ctx.fillStyle = '#0ea5e9'
      ctx.fillRect(px, py, pw, ph)
      ctx.fillRect(px + pw - 6, py - 10, 16, 14)
      ctx.fillRect(px + pw + 4, py - 6, 8, 4)
      ctx.fillRect(px - 8, py + 8, 10, 5)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
      ctx.fillRect(px + pw + 2, py - 7, 3, 3)

      // 分数
      ctx.fillStyle = '#94a3b8'
      ctx.font = '600 16px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.textAlign = 'right'
      ctx.fillText(
        `SCORE ${Math.floor(s.score).toString().padStart(4, '0')}`,
        GAME_W - 20,
        32
      )
      ctx.textAlign = 'left'
    }

    const loop = (now: number) => {
      const s = stateRef.current
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!ctx) {
        raf = requestAnimationFrame(loop)
        return
      }
      const dt = s.last ? Math.min((now - s.last) / 1000, 0.05) : 0
      s.last = now

      if (s.phase === 'running') {
        s.speed = Math.min(520, 260 + s.score * 0.02)
        s.score += s.speed * dt * 0.06

        // playerY 是离地高度：向上为正，重力向下
        s.playerY += s.vy * dt
        s.vy -= GRAVITY * dt
        if (s.playerY <= 0) {
          s.playerY = 0
          s.vy = 0
        }

        for (const o of s.obstacles) o.x -= s.speed * dt
        s.obstacles = s.obstacles.filter((o: any) => o.x + o.w > -10)

        s.spawnIn -= dt
        if (s.spawnIn <= 0) {
          const h = 28 + Math.random() * 30
          const w = 16 + Math.random() * 14
          s.obstacles.push({ x: GAME_W + 20, w, h })
          s.spawnIn = (0.75 + Math.random() * 0.8) * (300 / s.speed)
        }

        const px = 64
        const pw = 30
        const ph = 36
        const py = GAME_GROUND - ph - s.playerY
        let hit = false
        for (const o of s.obstacles) {
          const oy = GAME_GROUND - o.h
          if (px < o.x + o.w && px + pw > o.x && py + ph > oy) {
            hit = true
            break
          }
        }
        if (hit) {
          s.phase = 'over'
          setPhase('over')
          const final = Math.floor(s.score)
          if (final > s.best) {
            s.best = final
            setBest(final)
            try {
              window.localStorage.setItem(BEST_KEY, String(final))
            } catch {
              // 存不了最高分不影响游戏
            }
            notify.success(t("新纪录：{final}", { final: final }))
          }
        }

        const shown = Math.floor(s.score)
        if (shown !== s.shown) {
          s.shown = shown
          setScore(shown)
        }
      }

      draw(ctx, s)
      raf = requestAnimationFrame(loop)
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [notify])

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-foreground">{t("跳过障碍物")}</h1>
        <p className="text-sm text-muted-foreground">{' '}{t("空格 / 上箭头 / 点击画布跳跃；撞到障碍物游戏结束。")}{' '}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{t("得分：{score}", { score: score })}</Badge>
        <Badge variant="outline">{t("最高：{best}", { best: best })}</Badge>
        <Button size="sm" onClick={action}>
          {phase === 'running' ? t("跳跃") : phase === 'over' ? t("重新开始") : t("开始游戏")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            openView({ surfaceId: 'main', label: 'Hello World', title: 'Hello World' })
          }
        >{' '}{t("回到 Hello World")}{' '}</Button>
      </div>

      <div className="relative w-full max-w-3xl overflow-hidden rounded-lg border bg-muted/20">
        <canvas
          ref={canvasRef}
          width={1600}
          height={480}
          onPointerDown={(e: any) => {
            e.preventDefault()
            action()
          }}
          className="block h-auto w-full cursor-pointer touch-none select-none"
        />
        {phase !== 'running' ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/70 text-center">
            <div className="text-base font-medium text-foreground">
              {phase === 'idle' ? t("点击画布或按空格开始") : t("游戏结束")}
            </div>
            <div className="text-xs text-muted-foreground">
              {phase === 'idle'
                ? t("跳过迎面而来的障碍物")
                : t("得分 {score} · 按空格或点击重新开始", { score: score })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
