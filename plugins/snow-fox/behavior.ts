import type { Life } from './life'
import { poseTimes, type Action, type Pose, type Work } from './pose'

export type Activity = { pose: Action; source: 'manual' | 'auto'; start: number; duration: number }
export type Behavior = {
  current?: Activity
  nap?: number
  previous?: Pose
  cooldown: Partial<Record<Pose, number>>
  next: number
  turn: number
}
export function initial(now: number): Behavior {
  return { cooldown: {}, next: now + 18000, turn: 0 }
}

// 睡眠可恢复；投球、进食等有道具的动作被打断时不能从半途接续。
export function play(state: Behavior, pose: Pose, now: number, source: Activity['source'] = 'manual'): Behavior {
  const duration = pose === 'sleep' ? (source === 'manual' ? Infinity : 28000) : pose === 'idle' ? 0 : poseTimes[pose]
  return { ...state, turn: state.turn + 1, nap: undefined, next: now + duration + 16000,
    current: pose === 'idle' ? undefined : { pose, source, start: now, duration } }
}

export function phase(action: Activity | undefined, now: number) {
  if (!action) return 'idle'
  if (now - action.start < 320) return 'start'
  return action.start + action.duration - now <= 380 ? 'end' : 'loop'
}

export function advance(state: Behavior, now: number, work: Work, auto: boolean, life: Life, hour: number, random: number): Behavior {
  const active = state.current
  if (active) {
    const left = active.start + active.duration - now
    if (left <= 0) return play(state, active.pose === 'sleep' ? 'wake' : 'idle', now, active.source)
    // 审批最高；普通工作只中断自主动作，不抢用户的互动。
    if (work === 'approval' || (active.source === 'auto' && (!auto || work !== 'idle'))) {
      return { ...play(state, 'idle', now), nap: active.pose === 'sleep' && (auto || active.source === 'manual') ? left : undefined }
    }
    return state
  }
  if (state.nap && !auto && state.nap !== Infinity) return { ...state, nap: undefined }
  if (work !== 'idle') return state
  if (state.nap && (auto || state.nap === Infinity)) {
    const resumed = play(state, 'sleep', now, state.nap === Infinity ? 'manual' : 'auto')
    return { ...resumed, current: { ...resumed.current!, duration: state.nap } }
  }
  if (!auto || now < state.next) return state
  const hungry = life.hunger >= 70
  const pool: [Pose, number, number][] = [
    ['idle', 36, 0], ['paw', 8 + life.affection / 5, 55000], ['ball', hungry ? 0 : 16, 90000],
    ['wake', 14, 65000], ['dance', hungry ? 0 : 4, 240000], ['sleep', hour >= 22 || hour < 7 ? 30 : 6, 180000]
  ]
  const available = pool.filter(([pose, weight]) => weight && (pose === 'idle' || (pose !== state.previous && (state.cooldown[pose] ?? 0) <= now)))
  let draw = random * available.reduce((sum, [, w]) => sum + w, 0)
  const [pose, , cooldown] = available.find(([, w]) => (draw -= w) < 0) ?? pool[0]
  return { ...play(state, pose, now, 'auto'), previous: pose === 'idle' ? state.previous : pose,
    cooldown: { ...state.cooldown, [pose]: now + cooldown } }
}
