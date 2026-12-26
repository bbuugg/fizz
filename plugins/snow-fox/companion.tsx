import * as React from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { care, restoreLife, type Life } from './life'
import { pats, replies, type Translate } from './messages'
import { poseTimes, type Action, type Pose, type Work } from './pose'
import { FoxScene } from './three/FoxScene'
import { Toolbar } from './toolbar'
import { useWalk, type MotionRef } from './walk'

const storageKey = 'fizz:snow-fox:life:v1'

function load(): Life {
  try { return restoreLife(JSON.parse(localStorage.getItem(storageKey) ?? 'null'), Date.now()) }
  catch { return restoreLife(null, Date.now()) }
}

/** 小麦的日常：生活数值、互动姿态、说话气泡，以及 3D 舞台与工具栏的装配。 */
export const Companion = React.memo(function Companion({ t, control, status }: {
  t: Translate
  control: MotionRef
  status: NonNullable<PluginClientRenderContext['agentStatus']>
}) {
  const [life, setLife] = React.useState(load)
  const [open, setOpen] = React.useState(false)
  const [state, setState] = React.useState<{ pose: Pose; turn: number }>({ pose: 'idle', turn: 0 })
  const { pose, turn } = state
  const sleeping = pose === 'sleep'
  const dancing = pose === 'dance'
  const previous = React.useRef(status)
  const [finished, setFinished] = React.useState(false)
  const look = React.useRef({ x: 0, y: 0 })
  const walk = useWalk(control, open || pose !== 'idle' || status !== 'idle' || finished, life.wander, life.chase)

  // 离线饥饿结算 + 多窗口同步
  React.useEffect(() => {
    const tick = () => setLife(old => {
      const next = restoreLife(old, Date.now())
      return next.updated === old.updated ? old : next
    })
    const sync = (event: StorageEvent) => { if (event.key === storageKey) setLife(load()) }
    const timer = window.setInterval(tick, 60000)
    window.addEventListener('storage', sync)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('storage', sync)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  React.useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(life)) } catch { /* 无存储权限时保留本次陪伴 */ }
  }, [life])

  // AI 刚忙完：短暂跳一下报喜
  React.useEffect(() => {
    const done = previous.current !== 'idle' && status === 'idle'
    previous.current = status
    setFinished(done)
    if (!done) return
    const timer = window.setTimeout(() => setFinished(false), 2600)
    return () => window.clearTimeout(timer)
  }, [status])

  // 互动姿态自动收尾
  React.useEffect(() => {
    if (pose === 'idle' || pose === 'sleep') return
    const timer = window.setTimeout(
      () => setState(old => (old.turn === turn ? { pose: 'idle', turn } : old)),
      poseTimes[pose]
    )
    return () => window.clearTimeout(timer)
  }, [pose, turn])

  function interact(next: Action) {
    setState(old => ({ pose: next, turn: old.turn + 1 }))
    setLife(old => care(restoreLife(old, Date.now()), next))
  }

  function toggleDance() {
    if (dancing) setState(old => ({ pose: 'idle', turn: old.turn + 1 }))
    else interact('dance')
  }

  function speech() {
    if (pose === 'pet') return t(life.affection >= 80 ? '好想你呀' : pats[(turn - 1) % pats.length])
    if (pose === 'eat' && !life.hunger) return t('吃饱啦！')
    if (pose !== 'idle') return t(replies[pose])
    if (status === 'approval') return t('等你审批！')
    if (status === 'working') return t('陪你工作…')
    if (finished) return t('忙完啦！')
    return life.hunger >= 70 ? t('肚子咕咕叫…') : ''
  }

  function recenter() {
    walk.leave()
    const pos = control.current?.bounds()
    if (pos) control.current?.moveTo(pos.maxX - 20, pos.maxY - 60, true)
    setOpen(false)
  }

  const message = speech()
  const work: Work = pose === 'idle' ? (finished ? 'finished' : status) : 'idle'

  return (
    <div className="wheat-fox" data-pose={pose} data-outfit={life.outfit} data-open={open}
      data-work={work} data-walk={walk.direction} data-drag={walk.dragging}
      onPointerEnter={() => { walk.hovered.current = true }} onPointerLeave={() => { walk.hovered.current = false }}>
      <span className="wc-speech" aria-live="polite">
        {message && <span key={message + turn} className={sleeping ? 'sr-only' : 'wc-bubble'}>{message}</span>}
      </span>
      <button type="button" className="wc-stage" aria-label={t(sleeping ? '叫醒小麦' : '摸摸小麦，拖动或用方向键移动')}
        {...walk.stage} onClick={() => interact(sleeping ? 'wake' : 'pet')}
        onPointerMove={event => {
          walk.stage.onPointerMove?.(event)
          if (sleeping || event.pointerType === 'touch' || event.buttons) return
          const rect = event.currentTarget.getBoundingClientRect()
          const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1))
          const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1))
          look.current = { x: nx, y: ny }
          // 2D 兜底插画用的视线偏移
          event.currentTarget.style.setProperty('--wc-x', `${nx * 2}px`)
          event.currentTarget.style.setProperty('--wc-y', `${ny * 2}px`)
        }}
        onPointerLeave={event => {
          look.current = { x: 0, y: 0 }
          event.currentTarget.style.removeProperty('--wc-x')
          event.currentTarget.style.removeProperty('--wc-y')
        }}>
        <FoxScene pose={pose} outfit={life.outfit} work={work} walking={walk.direction} seated={walk.seated} look={look} />
        {sleeping && <span className="wc-zzz" aria-hidden="true"><i>z</i><i>Z</i></span>}
      </button>
      <Toolbar t={t} sleeping={sleeping} dancing={dancing} open={open} onOpenChange={setOpen}
        onAction={interact} onToggleDance={toggleDance}
        life={life}
        onOutfit={outfit => setLife(old => ({ ...old, outfit }))}
        onToggle={(key, value) => setLife(old => ({ ...old, [key]: value }))}
        onRecenter={recenter} />
    </div>
  )
})
