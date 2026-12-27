/** 防回归：仓库外插件必须拿到宿主工具声明与仅提供 import 导出的 Pi 包；不启动插件进程。 */
import { describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { createJiti } from 'jiti'
import { loadPluginModule } from './loader'

vi.mock('jiti', () => ({ createJiti: vi.fn(() => ({ import: vi.fn(async () => () => {}) })) }))

describe('宿主共享模块', () => {
  it('为 Pi 的 import-only 包和工具声明提供可加载的绝对路径', async () => {
    await loadPluginModule('/not-a-real-plugin/native-entry.ts')
    const options = vi.mocked(createJiti).mock.calls[0]?.[1]
    const aliases = options?.alias as Record<string, string>
    expect(aliases['@earendil-works/pi-ai']).toBeTruthy()
    expect(existsSync(aliases['@earendil-works/pi-ai']!)).toBe(true)
    expect(aliases['@fizz/plugin/tool-definition']).toBeTruthy()
    expect(existsSync(aliases['@fizz/plugin/tool-definition']!)).toBe(true)
    expect(aliases).not.toHaveProperty('ai')
  })
})
