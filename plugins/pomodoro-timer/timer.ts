export const durations = { focus: 25 * 60000, short: 5 * 60000, long: 15 * 60000 }
export type Phase = keyof typeof durations
export interface Timer {
  phase: Phase
  completed: number
  remaining: number
  deadline: number | null
  finished: boolean
  sound: boolean
  motion: boolean
}
export const initial: Timer = {
  phase: 'focus', completed: 0, remaining: durations.focus, deadline: null,
  finished: false, sound: true, motion: true
}

export function restore(raw: string | null, now: number): Timer {
  if (!raw) return initial
  try {
    const t: Timer = JSON.parse(raw)
    if (!Object.hasOwn(durations, t.phase) || typeof t.phase !== 'string' ||
        !Number.isSafeInteger(t.completed) || t.completed < 0 ||
        !Number.isSafeInteger(t.remaining) || t.remaining <= 0 || t.remaining > durations[t.phase] ||
        ![t.finished, t.sound, t.motion].every(v => typeof v === 'boolean') ||
        (t.deadline !== null && (!Number.isSafeInteger(t.deadline) || t.finished))) return initial
    return advance(t, now, 'tick')
  } catch { return initial }
}

export function left(t: Timer, now: number) {
  return t.deadline === null ? t.remaining : Math.max(0, Math.min(t.remaining, t.deadline - now))
}

export type Action = 'toggle' | 'reset' | 'skip' | 'tick' | 'sound' | 'motion'
export function advance(t: Timer, now: number, action: Action): Timer {
  // 以截止时刻为准，不按 tick 次数倒扣。到点只切一次，等用户开始下一段。
  const expired = t.deadline !== null && t.deadline <= now
  if (expired || action === 'skip') {
    const focus = t.phase === 'focus'
    const completed = t.completed + Number(expired && focus)
    const phase: Phase = !focus ? 'focus' : expired && completed % 4 === 0 ? 'long' : 'short'
    return { ...t, phase, completed, finished: expired, deadline: null, remaining: durations[phase] }
  }
  switch (action) {
    case 'tick': return t
    case 'toggle': return t.deadline === null
      ? { ...t, deadline: now + t.remaining, finished: false }
      : { ...t, remaining: left(t, now), deadline: null }
    case 'reset': return { ...t, remaining: durations[t.phase], deadline: null, finished: false }
    case 'motion': return { ...t, motion: !t.motion }
    case 'sound': return { ...t, sound: !t.sound }
  }
}
