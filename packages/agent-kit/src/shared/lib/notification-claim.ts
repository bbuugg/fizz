/** 同源多个标签都订阅了状态 WS。前台优先认领事件，即使正在阅读而无需响铃，也要拦住后台页。 */
import { readPref, writePref } from './prefs-sync'
import type { SoundEvent } from './notification-sound'

const key = 'fizz.web.recentNotifications'
interface History {
  events: [string, number][]
  sounds: Partial<Record<SoundEvent, number>>
}
let local: History = { events: [], sounds: {} }

function claim(id: string, sound: SoundEvent | null): 'duplicate' | 'silent' | 'play' {
  const now = Date.now()
  let history = local
  try {
    const stored = JSON.parse(readPref(key) ?? 'null') as History | null
    if (stored && Array.isArray(stored.events) && stored.sounds) history = stored
    history.events = history.events.filter(([, time]) => now >= time && now - time < 30_000)
  } catch {
    history = { events: [], sounds: {} }
  }
  if (history.events.some(([event]) => id === event)) return 'duplicate'
  history.events = [...history.events.slice(-127), [id, now]]
  // 成批审批只响一次。不同类别各自计时，避免一声完成吞掉紧随其后的错误提醒。
  const last = sound && history.sounds[sound]
  const play = sound && (!last || last > now || now - last >= 1200)
  if (play && sound) history.sounds[sound] = now
  local = history
  writePref(key, JSON.stringify(history))
  return play ? 'play' : 'silent'
}

export async function claimNotification(id: string, sound: SoundEvent | null, background: boolean) {
  if (background) await new Promise((resolve) => setTimeout(resolve, 150))
  try {
    if (navigator.locks) return await navigator.locks.request(key, () => claim(id, sound))
  } catch { /* 非安全上下文或隐私模式下只靠本地记录尽力去重。 */ }
  return claim(id, sound)
}
