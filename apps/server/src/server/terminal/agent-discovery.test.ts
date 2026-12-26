/** 防止 CLI 探测忽略非 PATH 安装、误把目录当程序，或手动指定失效后启动另一个版本。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { join, resolve } from 'node:path'
import { clearDiscovery, findExecutable } from './agent-discovery'

const mock = vi.hoisted(() => ({ files: new Set<string>(), dirs: new Set<string>() }))
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  readdirSync: () => ['v20.1.0', 'v22.1.0'],
  statSync: (path: string) => ({ isFile: () => mock.files.has(path) && !mock.dirs.has(path) }),
  accessSync: (path: string) => {
    if (path.includes('not-executable')) throw new Error('EACCES')
  }
}))
vi.mock('node:os', () => ({ homedir: () => resolve('user') }))

const command = process.platform === 'win32' ? 'claude.cmd' : 'claude'
beforeEach(() => {
  clearDiscovery()
  mock.files.clear()
  mock.dirs.clear()
  vi.stubEnv('PATH', resolve('system'))
})
afterEach(() => {
  vi.unstubAllEnvs()
})

describe('CLI discovery', () => {
  it('系统路径优先，手动配置只能命中原文件，支持空格', () => {
    const explicit = resolve('My tools', command)
    const automatic = resolve('system', command)
    mock.files.add(automatic)
    expect(findExecutable(explicit)).toBeUndefined()
    mock.files.add(explicit)
    expect(findExecutable(explicit)).toBe(explicit)
    expect(findExecutable('claude', [resolve('My tools')])).toBe(automatic)
  })
  it('缓存未命中可手动刷新，跳过同名目录与不可执行文件', () => {
    const dirs = ['folder', 'not-executable', 'extra'].map((dir) => resolve(dir))
    expect(findExecutable('claude', dirs)).toBeUndefined()
    for (const dir of dirs) mock.files.add(join(dir, command))
    mock.dirs.add(join(dirs[0]!, command))
    clearDiscovery()
    expect(findExecutable('claude', dirs)).toBe(resolve('extra', command))
  })
  it('支持用户目录和 NVM 安装，版本优先选较新者', () => {
    vi.stubEnv('NVM_DIR', resolve('nvm'))
    vi.stubEnv('NVM_HOME', resolve('nvm'))
    const version = (v: string) =>
      process.platform === 'win32' ? resolve('nvm', v, command) : resolve('nvm/versions/node', v, 'bin', command)
    mock.files.add(version('v20.1.0'))
    mock.files.add(version('v22.1.0'))
    expect(findExecutable('claude')).toBe(version('v22.1.0'))
    mock.files.add(resolve('user/.local/bin', command))
    expect(findExecutable(`~/.local/bin/${command}`)).toBe(resolve('user/.local/bin', command))
  })
})
