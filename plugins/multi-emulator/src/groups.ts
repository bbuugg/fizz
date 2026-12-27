/** 游戏分组与 ROM 内容分开保存；删除分组只提升直接子项，绝不删除 ROM。 */
export type RomGroup = { id: string; name: string; parentId?: string }
export type RomOrganization = { groups: RomGroup[]; groupByRom: Record<string, string> }
export const emptyOrganization = (): RomOrganization => ({ groups: [], groupByRom: {} })

function parentIdOf(value: unknown, groups: RomGroup[]): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || !groups.some(group => group.id === value)) throw new Error('分组不存在，请刷新后重试')
  return value
}

export function saveRomGroup(state: RomOrganization, payload: unknown, newId: string): RomOrganization {
  const input = payload as { id?: unknown; name?: unknown; parentId?: unknown } | null
  if (typeof input?.name !== 'string' || !input.name.trim() || input.name.trim().length > 80) throw new Error('分组名称需为 1–80 个字符')
  const existing = input.id === undefined ? undefined : state.groups.find(group => group.id === input.id)
  if (input.id !== undefined && !existing) throw new Error('分组不存在，请刷新后重试')
  if (!existing && state.groups.length >= 128) throw new Error('最多创建 128 个分组')
  const parentId = parentIdOf(input.parentId, state.groups)
  const id = existing?.id ?? newId
  let cursor = parentId
  const visited = new Set<string>()
  while (cursor) {
    if (cursor === id || visited.has(cursor)) throw new Error('不能将分组移入自身或子分组')
    visited.add(cursor)
    cursor = state.groups.find(group => group.id === cursor)?.parentId
  }
  const group: RomGroup = { id, name: input.name.trim(), ...(parentId ? { parentId } : {}) }
  return { ...state, groups: existing ? state.groups.map(item => item.id === id ? group : item) : [...state.groups, group] }
}

export function deleteRomGroup(state: RomOrganization, id: unknown): RomOrganization {
  const group = state.groups.find(item => item.id === id)
  if (!group) throw new Error('分组不存在，请刷新后重试')
  const groupByRom = { ...state.groupByRom }
  for (const [romId, groupId] of Object.entries(groupByRom)) {
    if (groupId !== id) continue
    if (group.parentId) groupByRom[romId] = group.parentId
    else delete groupByRom[romId]
  }
  return {
    groups: state.groups.filter(item => item.id !== id).map(item => item.parentId === id ? { ...item, parentId: group.parentId } : item),
    groupByRom
  }
}

export function moveRomToGroup(state: RomOrganization, romId: string, target: unknown): RomOrganization {
  const parentId = parentIdOf(target, state.groups)
  const groupByRom = { ...state.groupByRom }
  if (parentId) groupByRom[romId] = parentId
  else delete groupByRom[romId]
  return { ...state, groupByRom }
}

/** 下拉框里的分组顺序与侧栏一致，移动分组时排除自身和整棵子树。 */
export function groupOptions(groups: RomGroup[], skipId?: string): { id: string; name: string; depth: number }[] {
  const result: { id: string; name: string; depth: number }[] = []
  const visited = new Set<string>()
  function walk(parentId: string | undefined, depth: number) {
    for (const group of groups) {
      if (group.parentId !== parentId || group.id === skipId || visited.has(group.id)) continue
      visited.add(group.id)
      result.push({ id: group.id, name: group.name, depth })
      walk(group.id, depth + 1)
    }
  }
  walk(undefined, 0)
  return result
}
