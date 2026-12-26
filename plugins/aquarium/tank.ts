export const species = [
  // name, English, color, shade, speed, preferred depth, scale, shell cost, required focus minutes
  ['小丑鱼', 'Clownfish', '#ff9d36', '#e34d23', 1, .55, 1, 0, 0],
  ['蓝倒吊', 'Blue tang', '#55cbff', '#2d4ee4', 1.18, .42, 1.06, 0, 0],
  ['红绿灯', 'Neon tetra', '#55fff6', '#117398', 1.45, .32, .66, 0, 0],
  ['神仙鱼', 'Angelfish', '#fff5c9', '#db923a', .7, .53, 1.1, 6, 0],
  ['锦鲤', 'Koi', '#fffef3', '#e9b8a6', .8, .69, 1.32, 10, 0],
  ['月光斗鱼', 'Moon betta', '#ffbce2', '#ab4adc', .68, .38, 1, 12, 25],
  ['黄金蝶', 'Sun butterfly', '#fff58b', '#ff962b', 1.1, .46, 1.02, 16, 75],
  ['星海鳐', 'Star ray', '#84e6ff', '#4550b2', .57, .72, 1.54, 22, 150]
] as const
export const decor = [
  ['珍珠贝', 'Pearl shell', 0], ['沉船', 'Shipwreck', 8], ['海底遗迹', 'Ruins', 14], ['夜光水母', 'Moon jellies', 18]
] as const
export const themes = [['珊瑚海', 'Lagoon'], ['落日湾', 'Sunset'], ['极光夜', 'Aurora'], ['跟随时间', 'Local time']] as const
export const capacity = 18
export const refillMs = 10 * 60_000
export const goals = [3, 1, 1]
export function initial() {
  return {
    revision: 0, shells: 8, food: 12, fed: 0, tasks: 0, minutes: 0, refill: 0,
    day: 0, streak: 0, daily: [0, 0, 0], claimed: [false, false, false],
    residents: [2, 1, 3, 0, 0, 0, 0, 0], owned: [true, true, true, false, false, false, false, false],
    furniture: [true, false, false, false], visible: [true, false, false, false],
    theme: 3, rain: false, motion: true, mini: false, sound: false, glass: true, threeD: true
  }
}
export type Tank = ReturnType<typeof initial>
export type Command =
  | { type: 'visit' }
  | { type: 'feed'; x: number; y: number }
  | { type: 'fish' | 'remove' | 'decor' | 'theme' | 'claim'; index: number }
  | { type: 'toggle'; key: 'rain' | 'motion' | 'mini' | 'sound' | 'glass' | 'threeD' }
  | { type: 'focus'; id: string }
export type Reward = { type: 'task'; id: string }
export type Result = 'ok' | 'food' | 'full' | 'last' | 'locked' | 'funds' | 'invalid'
export interface Change { state: Tank; result: Result; effect?: 'food' | 'task' | 'reward' | 'focus'; x?: number; y?: number }

/** 天数以存档所在服务器的自然日为准，避免多端时区不同导致重复领取。 */
export function dayNumber(time: number) {
  const d = new Date(time)
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000
}
export const population = (s: Tank) => s.residents.reduce((a, b) => a + b, 0)
export function applyAction(previous: Tank, action: Command | Reward, now: number): Change {
  const state = structuredClone(previous)
  const day = dayNumber(now)
  if (day > state.day) {
    state.streak = day === state.day + 1 ? state.streak + 1 : 1
    state.day = day
    state.daily.fill(0)
    state.claimed.fill(false)
    state.shells += 2
    if (state.streak >= 3) state.owned[5] = true
    if (state.streak >= 7) state.owned[7] = true
  }
  if (!state.refill) state.refill = now
  const ticks = Math.floor((now - state.refill) / refillMs)
  if (ticks > 0) {
    state.food = Math.min(30, state.food + ticks)
    state.refill += ticks * refillMs
  }
  const fail = (result: Result): Change => ({ state, result })
  const ok: Change = { state, result: 'ok' }
  if ('index' in action && (!Number.isInteger(action.index) || action.index < 0)) return fail('invalid')
  switch (action.type) {
    case 'visit': return ok
    case 'task':
      state.tasks++
      state.daily[1]++
      state.food = Math.min(30, state.food + 1)
      return { ...ok, effect: 'task', x: .2 + (state.tasks * .37) % .6, y: .07 }
    case 'focus':
      state.minutes += 25
      state.shells += 6
      state.daily[2]++
      return { ...ok, effect: 'focus' }
    case 'feed': {
      if (![action.x, action.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return fail('invalid')
      if (!state.food) return fail('food')
      state.food--
      state.fed++
      state.daily[0]++
      return { ...ok, effect: 'food', x: action.x, y: action.y }
    }
    case 'claim': {
      const i = action.index
      if (!goals[i] || state.daily[i] < goals[i] || state.claimed[i]) return fail('invalid')
      state.claimed[i] = true
      state.shells += 4
      if (state.claimed.every(Boolean)) state.furniture[1] = true
      return { ...ok, effect: 'reward' }
    }
    case 'fish': {
      const i = action.index, fish = species[i]
      if (!fish) return fail('invalid')
      if (population(state) >= capacity) return fail('full')
      if (!state.owned[i]) {
        if (state.minutes < fish[8]) return fail('locked')
        if (state.shells < fish[7]) return fail('funds')
        state.shells -= fish[7]
        state.owned[i] = true
      }
      state.residents[i]++
      return ok
    }
    case 'remove': {
      if (!state.residents[action.index]) return fail('invalid')
      if (population(state) <= 1) return fail('last')
      state.residents[action.index]--
      return ok
    }
    case 'decor': {
      const i = action.index, item = decor[i]
      if (!item) return fail('invalid')
      if (!state.furniture[i]) {
        if (state.shells < item[2]) return fail('funds')
        state.shells -= item[2]
        state.furniture[i] = true
      }
      state.visible[i] = !state.visible[i]
      return ok
    }
    case 'theme':
      if (!themes[action.index]) return fail('invalid')
      state.theme = action.index
      return ok
    case 'toggle':
      if (!['rain', 'motion', 'mini', 'sound', 'glass', 'threeD'].includes(action.key)) return fail('invalid')
      state[action.key] = !state[action.key]
      return ok
    default: return fail('invalid')
  }
}
