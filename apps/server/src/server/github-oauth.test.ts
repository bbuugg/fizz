/** 防回归：GitHub CLI 发现必须异步、合并并发并短时缓存；任何凭据都不能进状态响应。全程假 CLI / 假网络。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type GhCallback = (error: Error | null, stdout: string, stderr: string) => void
const mocks = vi.hoisted(() => ({
  execFile: vi.fn<(_file: string, _args: string[], _options: unknown, callback: GhCallback) => unknown>(),
  spawnSync: vi.fn(),
  saved: ''
}))
vi.mock('node:child_process', () => ({ execFile: mocks.execFile, spawnSync: mocks.spawnSync }))
vi.mock('./state', () => ({ store: {
  snapshot: () => ({ githubOAuth: { token: mocks.saved } }),
  decryptSecret: (value: string) => value,
  mutate: vi.fn()
} }))
vi.mock('./plugin-registry', () => ({ clearOnlinePluginCatalogCache: vi.fn() }))

beforeEach(() => {
  vi.resetModules()
  mocks.saved = ''
  mocks.execFile.mockReset()
  mocks.execFile.mockImplementation((_file, _args, _options, callback) => {
    queueMicrotask(() => callback(null, 'cli-fixture-token\n', ''))
  })
  mocks.spawnSync.mockReset().mockReturnValue({ status: 0, stdout: 'cli-fixture-token\n' })
  vi.stubEnv('GH_TOKEN', '')
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('GitHub CLI credential discovery', () => {
  it('合并并发 CLI 查询，等待期间不阻塞或同步启动子进程，并在缓存过期后重查', async () => {
    let complete: GhCallback | undefined
    mocks.execFile.mockImplementation((_file, _args, _options, callback) => { complete = callback })
    const { getGithubAccessToken } = await import('./github-oauth')
    const first = getGithubAccessToken()
    const second = getGithubAccessToken()
    expect(mocks.spawnSync).not.toHaveBeenCalled()
    expect(mocks.execFile).toHaveBeenCalledTimes(1)
    complete!(null, 'cli-fixture-token\n', '')
    expect(await first).toBe('cli-fixture-token')
    expect(await second).toBe('cli-fixture-token')
    expect(await getGithubAccessToken()).toBe('cli-fixture-token')
    expect(mocks.execFile).toHaveBeenCalledTimes(1)
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000)
    const refreshed = getGithubAccessToken()
    expect(mocks.execFile).toHaveBeenCalledTimes(2)
    complete!(null, 'new-cli-fixture-token\n', '')
    expect(await refreshed).toBe('new-cli-fixture-token')
  })

  it('优先使用设置和环境凭据，不启动 CLI', async () => {
    const { getGithubAccessToken } = await import('./github-oauth')
    mocks.saved = 'saved-fixture-token'
    vi.stubEnv('GH_TOKEN', 'env-fixture-token')
    expect(await getGithubAccessToken()).toBe('saved-fixture-token')
    mocks.saved = ''
    expect(await getGithubAccessToken()).toBe('env-fixture-token')
    expect(mocks.execFile).not.toHaveBeenCalled()
    expect(mocks.spawnSync).not.toHaveBeenCalled()
  })

  it('CLI 失败时回落未连接，且短时缓存失败避免反复探测', async () => {
    mocks.execFile.mockImplementation((_file, _args, _options, callback) => { callback(new Error('timeout'), '', '') })
    const { getGithubAccessToken } = await import('./github-oauth')
    expect(await getGithubAccessToken()).toBeUndefined()
    expect(await getGithubAccessToken()).toBeUndefined()
    expect(mocks.execFile).toHaveBeenCalledTimes(1)
    expect(mocks.spawnSync).not.toHaveBeenCalled()
  })

  it('状态只返回来源与账号，token 不进入响应，并复用 CLI 查询', async () => {
    mocks.execFile.mockImplementation((_file, args, _options, callback) => {
      callback(null, args[1] === 'token' ? 'cli-fixture-token' : JSON.stringify({ hosts: { 'github.com': [{ active: true, login: 'fixture-user', scopes: 'repo, read:org' }] } }), '')
    })
    const { getGithubAuthStatus } = await import('./github-oauth')
    const first = await getGithubAuthStatus()
    expect(first).toMatchObject({ connected: true, source: 'gh', login: 'fixture-user', scope: 'repo read:org' })
    expect(JSON.stringify(first)).not.toContain('cli-fixture-token')
    expect(await getGithubAuthStatus()).toEqual(first)
    expect(mocks.execFile).toHaveBeenCalledTimes(2)
  })
})
