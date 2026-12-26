export const outfits = ['mint', 'berry', 'sailor', 'crown'] as const
export type Outfit = typeof outfits[number]
export type Life = { affection: number; hunger: number; updated: number; outfit: Outfit; wander: boolean; chase: boolean; auto?: boolean; power?: number }
const interval = 12 * 60_000
const clamp = (value: number) => Math.max(0, Math.min(100, Math.round(value)))

/** 离线也计时，但不惩罚好感度；保留未满一个时间片的部分。 */
export function restoreLife(raw: Partial<Life> | null, now: number): Life {
  const updated = typeof raw?.updated === 'number' && Number.isFinite(raw.updated) && raw.updated > 0 && raw.updated <= now ? raw.updated : now
  const ticks = Math.floor((now - updated) / interval)
  return {
    affection: Number.isFinite(raw?.affection) ? clamp(raw!.affection!) : 20,
    hunger: clamp((Number.isFinite(raw?.hunger) ? raw!.hunger! : 25) + ticks),
    updated: updated + ticks * interval,
    outfit: raw?.outfit && outfits.includes(raw.outfit) ? raw.outfit : 'mint',
    wander: raw?.wander !== false,
    chase: raw?.chase !== false,
    ...(raw?.auto === false ? { auto: false } : {}),
    ...(raw?.power === 0 || raw?.power === .55 ? { power: raw.power } : {})
  }
}

export function care(life: Life, action: string): Life {
  const delta = action === 'eat' ? (life.hunger ? 4 : 0) : action === 'ball' ? 3 : action === 'dance' ? 2 : action === 'paw' ? 2 : action === 'pet' ? 1 : 0
  return { ...life, affection: clamp(life.affection + delta), hunger: clamp(life.hunger + (action === 'eat' ? -25 : action === 'ball' ? 4 : action === 'dance' ? 2 : 0)) }
}

export type Point = { x: number; y: number }
export function stepToward(from: Point, target: Point, distance: number, stop: number): Point | null {
  const dx = target.x - from.x
  const dy = target.y - from.y
  const length = Math.hypot(dx, dy)
  if (length <= stop + 0.5) return null
  const ratio = Math.min(length - stop, distance) / length
  return { x: from.x + dx * ratio, y: from.y + dy * ratio }
}
