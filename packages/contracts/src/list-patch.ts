/** 状态 WS 的清单增量：重连仍用 init 全量，之后只传有变化的条目与删除 id。 */
export interface ListPatch<T> { upsert: T[]; remove: string[] }

export function diffList<T extends { id: string }>(before: T[], after: T[]): ListPatch<T> {
  const old = new Map(before.map(item => [item.id, item]))
  const upsert: T[] = []
  for (const item of after) {
    if (old.get(item.id) !== item) upsert.push(item)
    old.delete(item.id)
  }
  return { upsert, remove: [...old.keys()] }
}

export function applyListPatch<T extends { id: string; updatedAt: number }>(before: T[], patch: ListPatch<T>): T[] {
  if (!patch.upsert.length && !patch.remove.length) return before
  const items = new Map(before.map(item => [item.id, item]))
  for (const id of patch.remove) items.delete(id)
  for (const item of patch.upsert) items.set(item.id, item)
  return [...items.values()].sort((a, b) => b.updatedAt - a.updatedAt)
}
