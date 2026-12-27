/** 防止分组搜索丢失祖先、空分组或未归类游戏。 */
import { describe, expect, it } from 'vitest'
import type { RomOrganization } from '../groups'
import type { SavedRom } from '../library'
import { buildLibraryTree } from './library-tree'

const organization = (): RomOrganization => ({
  groups: [{ id: 'a', name: '收藏' }, { id: 'b', name: '动作', parentId: 'a' }, { id: 'c', name: '其他' }],
  groupByRom: { game1: 'a', game2: 'b' }
})
const games: SavedRom[] = [
  { id: 'game1', name: 'Spacegulls.nes', size: 1, savedAt: '', system: 'nes' },
  { id: 'game2', name: 'Action.gba', size: 2, savedAt: '', system: 'gba' },
  { id: 'game3', name: 'Puzzle.nes', size: 3, savedAt: '', system: 'nes' }
]
describe('library sidebar tree', () => {
  it('keeps empty groups and every game exactly once, including stale assignments', () => {
    const tree = buildLibraryTree(games, { ...organization(), groupByRom: { ...organization().groupByRom, game3: 'deleted' } }, '')
    expect(tree.groups.map(node => node.group.id)).toEqual(['a', 'c'])
    expect(tree.groups[0].entries.map(game => game.id)).toEqual(['game1'])
    expect(tree.groups[0].groups[0].entries.map(game => game.id)).toEqual(['game2'])
    expect(tree.groups[1].entries).toEqual([])
    expect(tree.entries.map(game => game.id)).toEqual(['game3'])
  })
  it('keeps matching game ancestors and includes an entire matching group subtree', () => {
    const byGame = buildLibraryTree(games, organization(), 'action')
    expect(byGame.groups).toHaveLength(1)
    expect(byGame.groups[0].entries).toEqual([])
    expect(byGame.groups[0].groups[0].entries.map(game => game.id)).toEqual(['game2'])
    const byGroup = buildLibraryTree(games, organization(), '收藏')
    expect(byGroup.groups[0].entries.map(game => game.id)).toEqual(['game1'])
    expect(byGroup.groups[0].groups[0].entries.map(game => game.id)).toEqual(['game2'])
    expect(buildLibraryTree(games, organization(), 'no match')).toEqual({ groups: [], entries: [] })
  })
  it('retains platform search through the provided search text', () => {
    const tree = buildLibraryTree(games, organization(), 'GBA', entry => `${entry.name} ${entry.system}`)
    expect(tree.groups[0].groups[0].entries.map(entry => entry.id)).toEqual(['game2'])
    expect(tree.entries).toEqual([])
  })
})
