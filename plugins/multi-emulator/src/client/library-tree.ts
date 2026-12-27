/** 分组名命中显示整棵子树；游戏名命中保留祖先，失效的归属回落到未分组。 */
import type { RomGroup, RomOrganization } from '../groups'
import type { SavedRom } from '../library'

export type LibraryBranch = { groups: LibraryGroupNode[]; entries: SavedRom[] }
export type LibraryGroupNode = LibraryBranch & { group: RomGroup }

export function buildLibraryTree(
  entries: SavedRom[], organization: RomOrganization, query: string,
  searchText: (entry: SavedRom) => string = entry => entry.name
): LibraryBranch {
  const needle = query.trim().toLowerCase()
  const validIds = new Set(organization.groups.map(group => group.id))
  const visited = new Set<string>()
  function walk(parentId: string | undefined, includeAll: boolean): LibraryBranch {
    const groups: LibraryGroupNode[] = []
    for (const group of organization.groups) {
      if (group.parentId !== parentId || visited.has(group.id)) continue
      visited.add(group.id)
      const matched = includeAll || group.name.toLowerCase().includes(needle)
      const children = walk(group.id, matched)
      if (matched || children.groups.length || children.entries.length) groups.push({ group, ...children })
    }
    const items = entries.filter(entry => {
      const assigned = organization.groupByRom[entry.id]
      const actualParent = validIds.has(assigned) ? assigned : undefined
      return actualParent === parentId && (includeAll || searchText(entry).toLowerCase().includes(needle))
    })
    return { groups, entries: items }
  }
  return walk(undefined, !needle)
}
