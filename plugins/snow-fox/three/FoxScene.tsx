import * as React from 'react'
import type { Outfit } from '../life'
import type { Pose, WalkDirection, Work } from '../pose'
import { Fox } from '../fox'
import { FoxEngine } from './engine'

export interface FoxSceneProps {
  turn?: number
  pose: Pose
  outfit: Outfit
  work: Work
  walking: WalkDirection
  seated: boolean
  /** 鼠标在小麦身上的归一化位置（-1..1），用 ref 传避免每次移动都重渲染 */
  look: React.RefObject<{ x: number; y: number }>
}

/** 3D 小麦的 React 壳：挂载 canvas、跟随尺寸变化、把状态同步给引擎；WebGL 不可用时回落到 2D 插画。 */
export function FoxScene({ pose, turn, outfit, work, walking, seated, look }: FoxSceneProps) {
  const hostRef = React.useRef<HTMLDivElement>(null)
  const engineRef = React.useRef<FoxEngine | null>(null)
  const lookRef = React.useRef(look)
  lookRef.current = look
  const [fallback, setFallback] = React.useState(false)
  const [reduced, setReduced] = React.useState(false)

  React.useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  React.useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let engine: FoxEngine
    try {
      engine = new FoxEngine(host, {
        get current() {
          return lookRef.current.current ?? { x: 0, y: 0 }
        }
      })
    } catch {
      setFallback(true)
      return
    }
    engineRef.current = engine
    engine.setPose(pose)
    engine.setOutfit(outfit)
    engine.setWork(work)
    engine.setWalking(walking, seated)
    engine.setReducedMotion(reduced)

    const syncSize = () => {
      const rect = host.getBoundingClientRect()
      engine.resize(rect.width || 134, rect.height || 140)
    }
    syncSize()
    const observer = new ResizeObserver(syncSize)
    observer.observe(host)
    return () => {
      observer.disconnect()
      engine.dispose()
      engineRef.current = null
    }
    // 引擎只创建一次；后续状态由下面几组 effect 增量同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => { engineRef.current?.setPose(pose) }, [pose, turn])
  React.useEffect(() => { engineRef.current?.setOutfit(outfit) }, [outfit])
  React.useEffect(() => { engineRef.current?.setWork(work) }, [work])
  React.useEffect(() => { engineRef.current?.setWalking(walking, seated) }, [walking, seated])
  React.useEffect(() => { engineRef.current?.setReducedMotion(reduced) }, [reduced])

  if (fallback) return <Fox pose={pose} outfit={outfit} />
  return <div ref={hostRef} className="wc-canvas" aria-hidden="true" />
}
