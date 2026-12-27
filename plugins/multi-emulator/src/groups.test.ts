/** 防止分组移动产生环、删除分组误删游戏归属，以及无效分组输入污染状态。 */
import { describe, expect, it } from 'vitest'
import { deleteRomGroup, saveRomGroup, moveRomToGroup, groupOptions, type RomOrganization } from './groups'

const organization = (): RomOrganization => ({
  groups: [{ id: 'a', name: '收藏' }, { id: 'b', name: '动作', parentId: 'a' }, { id: 'c', name: '其他' }],
  groupByRom: { game1: 'a', game2: 'b' }
})
describe('ROM library groups', () => {
  it('creates, renames and reparents groups without losing assignments', () => {
    const initial = organization()
    const created = saveRomGroup(initial, { name: '  街机  ', parentId: 'a' }, 'd')
    expect(created.groups.at(-1)).toEqual({ id: 'd', name: '街机', parentId: 'a' })
    const updated = saveRomGroup(created, { id: 'b', name: '动作游戏', parentId: 'c' }, 'unused')
    expect(updated.groups[1]).toEqual({ id: 'b', name: '动作游戏', parentId: 'c' })
    expect(updated.groupByRom).toEqual(initial.groupByRom)
    expect(initial.groups).toHaveLength(3)
  })
  it('rejects cycles, nonexistent parents, invalid names and stale group IDs', () => {
    expect(() => saveRomGroup(organization(), { id: 'a', name: '收藏', parentId: 'b' }, '')).toThrow()
    expect(() => saveRomGroup(organization(), { id: 'b', name: '动作', parentId: 'b' }, '')).toThrow()
    expect(() => saveRomGroup(organization(), { name: '新组', parentId: 'missing' }, 'd')).toThrow()
    expect(() => saveRomGroup(organization(), { name: '  ' }, 'd')).toThrow()
    expect(() => saveRomGroup(organization(), { id: 'missing', name: '改名' }, '')).toThrow()
  })
  it('deletes only a group, promoting its games and child groups to its parent', () => {
    const result = deleteRomGroup(organization(), 'a')
    expect(result.groups).toEqual([{ id: 'b', name: '动作', parentId: undefined }, { id: 'c', name: '其他' }])
    expect(result.groupByRom).toEqual({ game2: 'b' })
    const nested = deleteRomGroup(organization(), 'b')
    expect(nested.groupByRom).toEqual({ game1: 'a', game2: 'a' })
  })
  it('moves games into and out of groups and rejects stale targets', () => {
    const result = moveRomToGroup(organization(), 'game3', 'b')
    expect(result.groupByRom.game3).toBe('b')
    expect(moveRomToGroup(result, 'game3', null).groupByRom).not.toHaveProperty('game3')
    expect(() => moveRomToGroup(result, 'game3', 'missing')).toThrow()
    expect(organization().groupByRom).not.toHaveProperty('game3')
  })
  it('excludes a group and its descendants from possible parents', () => {
    expect(groupOptions(organization().groups, 'a')).toEqual([{ id: 'c', name: '其他', depth: 0 }])
    expect(groupOptions(organization().groups)).toEqual([
      { id: 'a', name: '收藏', depth: 0 }, { id: 'b', name: '动作', depth: 1 }, { id: 'c', name: '其他', depth: 0 }
    ])
  })
  it('caps group count and name length without altering existing groups', () => {
    const full = { groups: Array.from({ length: 128 }, (_, index) => ({ id: String(index), name: `组 ${index}` })), groupByRom: {} }
    expect(() => saveRomGroup(full, { name: '新增' }, 'new')).toThrow('128')
    expect(saveRomGroup(full, { id: '0', name: '重命名' }, '').groups).toHaveLength(128)
    expect(() => saveRomGroup(organization(), { name: 'a'.repeat(81) }, 'new')).toThrow('1–80')
  })
})
