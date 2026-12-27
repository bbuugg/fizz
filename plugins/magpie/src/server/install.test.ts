/** 防回归：替换二进制失败必须保留旧文件；下载取消 / 校验失败不得安装未经校验的文件。 */
import { Writable } from 'node:stream'
import { createHash } from 'node:crypto'
import { rename, rm, stat } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installRelease } from './install'
vi.mock('node:fs', () => ({ createWriteStream: vi.fn(() => new Writable({ write(_chunk, _encoding, done) { done() } })) }))
vi.mock('node:fs/promises', () => ({ chmod: vi.fn(), mkdir: vi.fn(), rename: vi.fn(), rm: vi.fn(), stat: vi.fn() }))
const bytes = 'new-binary'
const sha = createHash('sha256').update(bytes).digest('hex')
const release = { tag: 'v2.0.0', latestVersion: '2.0.0', asset: 'magpie-cli-linux-amd64', downloadUrl: 'https://example.test/magpie', releaseUrl: 'https://example.test/release' }
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(stat).mockResolvedValue({ isFile: () => true } as never)
  vi.mocked(rename).mockResolvedValue(undefined)
  vi.mocked(rm).mockResolvedValue(undefined)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('SHA256SUMS')
    ? new Response(`${sha}  ${release.asset}\n`)
    : new Response(bytes, { headers: { 'content-length': String(bytes.length) } })))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
describe('installRelease', () => {
  it('POSIX 原子替换不能先删除旧二进制', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    await installRelease({ release, targetDir: '/fake/bin', onProgress: vi.fn() })
    expect(rm).not.toHaveBeenCalledWith(`/fake/bin/${release.asset}`, expect.anything())
    expect(rename).toHaveBeenCalledWith(expect.stringContaining('.tmp'), `/fake/bin/${release.asset}`)
  })
  it('Windows 替换失败后恢复备份，不丢失可运行的旧版本', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (String(from).endsWith('.tmp') && to === `/fake/bin/${release.asset}`) throw new Error('replace failed')
    })
    await expect(installRelease({ release, targetDir: '/fake/bin', onProgress: vi.fn() })).rejects.toThrow('replace failed')
    expect(rename).toHaveBeenCalledWith(expect.stringContaining('.bak'), `/fake/bin/${release.asset}`)
    expect(rm).not.toHaveBeenCalledWith(`/fake/bin/${release.asset}`, expect.anything())
  })
  it('校验失败不触碰目标文件', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.includes('SHA256SUMS') ? new Response(`${'0'.repeat(64)}  ${release.asset}\n`) : new Response(bytes)))
    await expect(installRelease({ release, targetDir: '/fake/bin', onProgress: vi.fn() })).rejects.toThrow('SHA-256')
    expect(rename).not.toHaveBeenCalled()
  })
})
