/** 防止宿主快照读写、旧格式兼容或未自定义游戏跟随全局默认的优先级出错。 */
import { describe, expect, it } from 'vitest'
import { cloneDefaultControls, toEmulatorControllers } from '../controls'
import {
  isFrameStorageCustomized,
  prepareBootEntries,
  readFrameStorage,
  writeFrameStorage
} from './frame-storage'

function memoryStorage(initial?: string) {
  let value: string | null = initial ?? null
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => { value = next },
    value: () => value
  }
}

const key = 'ejs-1-nes-game.nes-settings'
const savedGame = (controls: unknown) => JSON.stringify({
  [key]: JSON.stringify({ controlSettings: controls, settings: { volume: 0.7 }, cheats: [] })
})

describe('EmulatorJS 快照持久化', () => {
  it('新格式记录保留 customized 标记，旧版裸 entries 保守视为已自定义', () => {
    const storage = memoryStorage()
    const controllers = toEmulatorControllers(cloneDefaultControls())
    const entries = JSON.parse(savedGame(controllers)) as Record<string, string>
    writeFrameStorage(storage, 'game-1', entries, false)
    expect(readFrameStorage(storage, 'game-1')).toEqual({ entries, customized: false })
    const legacy = memoryStorage(savedGame(controllers))
    expect(readFrameStorage(legacy, 'game-2').customized).toBe(true)
  })

  it('未自定义游戏启动时用新的插件默认值替换旧 controlSettings，已自定义游戏保留原配置', () => {
    const oldControllers = toEmulatorControllers(cloneDefaultControls())
    const entries = JSON.parse(savedGame(oldControllers)) as Record<string, string>
    const next = cloneDefaultControls()
    next['8'] = { key: 75, pad: 'BUTTON_1' }
    const nextControllers = toEmulatorControllers(next)
    const replaced = prepareBootEntries({ entries, customized: false }, nextControllers)
    expect(JSON.parse(replaced[key]!).controlSettings['0']).toEqual(nextControllers['0'])
    const kept = prepareBootEntries({ entries, customized: true }, nextControllers)
    expect(kept).toEqual(entries)
  })

  it('收到新快照时能判断用户是否改过控制映射', () => {
    const controllers = toEmulatorControllers(cloneDefaultControls())
    const entries = JSON.parse(savedGame(controllers)) as Record<string, string>
    expect(isFrameStorageCustomized(entries, controllers)).toBe(false)
    const changed = JSON.parse(savedGame({
      ...controllers,
      '0': { ...controllers['0'], '8': { value: 75, value2: 'BUTTON_1' } }
    })) as Record<string, string>
    expect(isFrameStorageCustomized(changed, controllers)).toBe(true)
  })
})
