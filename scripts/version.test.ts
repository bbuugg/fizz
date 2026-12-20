// 防止最后一个预检失败时已经写了一半版本号。读取真实仓库布局，截获全部写入和网络预检。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, writeFileSync } from 'node:fs'
import { refreshLauncherInputs } from './version-runtime.mjs'
import { refreshNodeImages } from './version-images.mjs'

vi.mock('node:fs', async (original) => ({ ...await original<typeof import('node:fs')>(), writeFileSync: vi.fn() }))
vi.mock('./version-runtime.mjs', () => ({ refreshLauncherInputs: vi.fn() }))
vi.mock('./version-images.mjs', () => ({ refreshNodeImages: vi.fn() }))

const argv = process.argv
beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  process.argv = [...argv.slice(0, 2), 'v91.52.33']
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exited') })
  vi.mocked(refreshLauncherInputs).mockResolvedValue({ text: 'launcher candidate', updates: [] })
  vi.mocked(refreshNodeImages).mockResolvedValue({ text: 'image candidate', nodeVersion: '24.5.0', images: [] })
})
afterEach(() => {
  process.argv = argv
  vi.restoreAllMocks()
})

describe('version:set writes', () => {
  it('does not start writing if the registry is unavailable after launcher verification', async () => {
    vi.mocked(refreshNodeImages).mockRejectedValueOnce(new Error('registry unavailable'))
    await expect(import('./version.mjs')).rejects.toThrow('exited')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('registry unavailable'))
    expect(writeFileSync).not.toHaveBeenCalled()
  })

  it('stages both candidates with the app and server versions without upgrading npm dependencies', async () => {
    await import('./version.mjs')
    const written = (suffix: string) => String(vi.mocked(writeFileSync).mock.calls.find(([file]) =>
      String(file).replaceAll('\\', '/').endsWith(suffix))?.[1])
    expect(written('prepare-launcher.mjs')).toBe('launcher candidate')
    expect(written('runtime/Dockerfile')).toBe('image candidate')
    expect(JSON.parse(written('apps/desktop/package.json')).version).toBe('91.52.33')
    for (const file of ['app.ts', 'api/health/route.ts', 'server/state-ws.ts']) {
      expect(written(`apps/server/src/${file}`)).toContain("'91.52.33'")
    }
    const lock = JSON.parse(written('/package-lock.json'))
    const original = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'))
    expect(lock.packages['apps/mobile'].version).toBe('91.52.33')
    expect(lock.packages['node_modules/electron']).toEqual(original.packages['node_modules/electron'])
  })
})
