import * as React from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { care, restoreLife, type Life } from './life'
import { pats, replies, type Translate } from './messages'
import type { Action, Work } from './pose'
import { advance, initial, phase, play } from './behavior'
import { Character, localPack, packFiles, type Pack } from './character'
import { Toolbar } from './toolbar'
import { useWorkbenchVisible, setWorkbenchVisible } from './visibility'
import { useWalk, type MotionRef } from './walk'

const storageKey = 'fizz:snow-fox:life:v1'

function load(): Life {
  try { return restoreLife(JSON.parse(localStorage.getItem(storageKey) ?? 'null'), Date.now()) }
  catch { return restoreLife(null, Date.now()) }
}

/** 小麦的日常：生活数值、互动姿态、说话气泡，以及 3D 舞台与工具栏的装配。 */
export const Companion = React.memo(function Companion({ t, control, status, context }: {
  context: PluginClientRenderContext
  t: Translate
  control: MotionRef
  status: NonNullable<PluginClientRenderContext['agentStatus']>
}) {
  const [life, setLife] = React.useState(load)
  const workbenchVisible = useWorkbenchVisible()
  const [open, setOpen] = React.useState(false)
  const [state, setState] = React.useState(() => initial(performance.now()))
  const [clock, setClock] = React.useState(() => performance.now())
  const stage = phase(state.current, clock)
  const { turn } = state
  const pose = state.current?.pose ?? 'idle'
  const [pack, setPack] = React.useState<Pack | null>(null)
  const report = React.useRef(() => {})
  report.current = () => context.notify.error(t('角色包加载失败，已使用内置小麦'))
  const failed = React.useCallback(() => {
    setPack(null)
    void localPack(null).catch(() => {})
    report.current()
  }, [])
  React.useEffect(() => {
    let alive = true
    void localPack().then(value => { if (alive) setPack(value) }).catch(() => {})
    return () => { alive = false }
  }, [])
  async function choose(reset: boolean) {
    try {
      const files = reset ? [] : await context.pickFiles()
      if (!reset && !files.length) return
      const value = reset ? null : packFiles(files)
      await localPack(value)
      setPack(value)
    } catch { context.notify.error(t('无法导入角色包，请检查文件名、格式和总大小')) }
  }
  const sleeping = pose === 'sleep'
  const dancing = pose === 'dance'
  const previous = React.useRef(status)
  const [finished, setFinished] = React.useState(false)
  const walk = useWalk(control, open || pose !== 'idle' || status !== 'idle' || finished, life.wander, life.chase, life.power ?? 1)
  const look = React.useRef({ x: 0, y: 0, motion: walk.motion })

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

  const busy = status !== 'idle' ? status : finished ? 'finished' : 'idle'
  const blocked = open || walk.dragging || walk.flying || !!walk.direction
  React.useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    function tick() {
      const now = performance.now()
      const auto = life.auto !== false && !reduced.matches
      if (!state.current && busy === 'idle' && (blocked || document.hidden || walk.hovered.current)) return
      const next = advance(state, now, busy, auto, life, new Date().getHours(), Math.random())
      if (phase(next.current, now) !== stage || next !== state) setClock(now)
      if (state !== next) setState(old => old === state ? next : old)
    }
    tick()
    const timer = window.setInterval(tick, state.current ? 80 : 750)
    return () => window.clearInterval(timer)
  }, [state, stage, busy, blocked, life, walk.hovered])

  function interact(next: Action) {
    if (status === 'approval') return
    const now = performance.now()
    setClock(now)
    setState(old => play(old, next, now))
    setLife(old => care(restoreLife(old, Date.now()), next))
  }

  function toggleDance() {
    if (dancing) setState(old => play(old, 'idle', performance.now()))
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
      data-phase={stage} data-work={work} data-walk={walk.direction} data-drag={walk.dragging}
      onPointerEnter={() => { walk.hovered.current = true }} onPointerLeave={() => { walk.hovered.current = false }}>
      <span className="wc-speech" aria-live="polite">
        {message && <span key={message + turn} className={sleeping ? 'sr-only' : 'wc-bubble'}>{message}</span>}
      </span>
      <button ref={walk.button} type="button" className="wc-stage" aria-label={t(sleeping ? '叫醒小麦' : '摸摸小麦，拖动或用方向键移动')}
        {...walk.stage} onClick={() => interact(sleeping ? 'wake' : 'pet')}
        onPointerMove={event => {
          walk.stage.onPointerMove?.(event)
          if (sleeping || event.pointerType === 'touch' || event.buttons) return
          const rect = event.currentTarget.getBoundingClientRect()
          const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1))
          const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1))
          look.current = { x: nx, y: ny, motion: walk.motion }
          // 2D 兜底插画用的视线偏移
          event.currentTarget.style.setProperty('--wc-x', `${nx * 2}px`)
          event.currentTarget.style.setProperty('--wc-y', `${ny * 2}px`)
        }}
        onPointerLeave={event => {
          look.current = { x: 0, y: 0, motion: walk.motion }
          event.currentTarget.style.removeProperty('--wc-x')
          event.currentTarget.style.removeProperty('--wc-y')
        }}>
        <Character hunger={life.hunger} stage={stage} pack={pack} failed={failed} turn={turn} pose={pose} outfit={life.outfit} work={work} walking={walk.direction} seated={walk.seated} look={look} />
        {sleeping && <span className="wc-zzz" aria-hidden="true"><i>z</i><i>Z</i></span>}
      </button>
      <Toolbar t={t} sleeping={sleeping} dancing={dancing} open={open} onOpenChange={setOpen}
        onAction={interact} onToggleDance={toggleDance}
        life={life}
        onOutfit={outfit => setLife(old => ({ ...old, outfit }))}
        onToggle={(key, value) => setLife(old => ({ ...old, [key]: value }))}
        workbenchVisible={workbenchVisible}
        onToggleWorkbench={setWorkbenchVisible}
        options={{ choose, kind: pack?.kind,
          onPower: power => setLife(old => ({ ...old, power })) }}
        onRecenter={recenter} />
    </div>
  )
})
