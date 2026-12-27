// 防止目录里展示游戏却没有原生入口，以及重构后遗漏某一款模块导致进入时才报错。
import { describe, expect, it } from 'vitest'
import { games } from '../catalog'
import { loadGame, nativeGameIds } from './registry'

describe('native game registry', () => {
  it('原生入口与游戏目录一一对应', () => {
    const ids = games.map(game => game.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect([...nativeGameIds].sort()).toEqual([...ids].sort())
    expect(ids).toHaveLength(20)
  })
  it('所有模块均能导入，提供可挂载函数且导入时不触碰 DOM', async () => {
    const modules = await Promise.all(games.map(game => loadGame(game.id)))
    expect(modules.every(module => typeof module.default === 'function')).toBe(true)
  })
  it('不存在的游戏拒绝加载', async () => {
    await expect(loadGame('../missing')).rejects.toThrow('Unknown game')
  })
})
