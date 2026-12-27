/** 防止未校验即解包、取消后遗留临时目录、安装失败覆盖旧版本指针。全部文件与命令操作均为 mock。 */
import { createHash } from 'node:crypto'
import { Writable } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const f = vi.hoisted(() => ({
  exec: vi.fn(), mkdir: vi.fn(), mkdtemp: vi.fn(), rm: vi.fn(), rename: vi.fn(), chmod: vi.fn(), lstat: vi.fn(), writeFile: vi.fn(), fetch: vi.fn()
}))
vi.mock('node:child_process', () => ({ execFile: f.exec }))
vi.mock('node:fs/promises', () => ({ mkdir: f.mkdir, mkdtemp: f.mkdtemp, rm: f.rm, rename: f.rename, chmod: f.chmod, lstat: f.lstat, writeFile: f.writeFile }))
vi.mock('node:fs', () => ({ createWriteStream: () => new Writable({ write(_chunk, _encoding, callback) { callback() } }) }))
import { installRelease } from './install'
const content = 'official archive bytes'
const release = {
  version: '0.73.0', asset: 'frp_0.73.0_linux_amd64.tar.gz', downloadUrl: 'https://github.com/fatedier/frp/releases/download/v0.73.0/frp_0.73.0_linux_amd64.tar.gz',
  digest: createHash('sha256').update(content).digest('hex')
}
const options = () => ({ release, storageDir: '/plugin', signal: new AbortController().signal, log: vi.fn(), report: vi.fn() })
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', f.fetch)
  f.fetch.mockResolvedValue(new Response(content))
  f.mkdtemp.mockResolvedValue('/plugin/bin/.install-test')
  f.lstat.mockResolvedValue({ isFile: () => true, size: 100 })
  f.exec.mockImplementation((_file, _args, _options, callback) => { callback(null, '', '') })
})
describe('verified installation', () => {
  it('verifies, extracts only the two binaries, then atomically commits the version pointer', async () => {
    const opts = options()
    await installRelease(opts)
    expect(opts.report.mock.calls.map(([p]) => p.phase)).toEqual(expect.arrayContaining(['downloading', 'verifying', 'installing']))
    expect(f.exec).toHaveBeenCalledWith('tar', expect.arrayContaining(['frp_0.73.0_linux_amd64/frpc', 'frp_0.73.0_linux_amd64/frps']), expect.anything(), expect.any(Function))
    expect(f.rename.mock.calls.at(-1)?.[1]).toBe('/plugin/bin/current.json')
    expect(f.rm).toHaveBeenCalledWith('/plugin/bin/.install-test', { recursive: true, force: true })
  })
  it('rejects a checksum mismatch without extracting or committing', async () => {
    await expect(installRelease({ ...options(), release: { ...release, digest: '0'.repeat(64) } })).rejects.toThrow('SHA-256')
    expect(f.exec).not.toHaveBeenCalled()
    expect(f.rename).not.toHaveBeenCalled()
    expect(f.rm).toHaveBeenCalledWith('/plugin/bin/.install-test', { recursive: true, force: true })
  })
  it('rejects absent official digests before any filesystem write or network request', async () => {
    await expect(installRelease({ ...options(), release: { ...release, digest: null } })).rejects.toThrow('SHA-256')
    expect(f.fetch).not.toHaveBeenCalled()
    expect(f.mkdir).not.toHaveBeenCalled()
  })
  it('waits for cleanup when canceled mid-download', async () => {
    const controller = new AbortController()
    let started: (() => void) | undefined
    const ready = new Promise<void>(resolve => { started = resolve })
    f.fetch.mockImplementation(async () => {
      started?.()
      return new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode(content)) } }))
    })
    const installing = installRelease({ ...options(), signal: controller.signal })
    await ready
    controller.abort()
    await expect(installing).rejects.toThrow()
    expect(f.rename).not.toHaveBeenCalled()
    expect(f.rm).toHaveBeenCalledWith('/plugin/bin/.install-test', { recursive: true, force: true })
  })
  it('leaves the old pointer untouched if extraction fails', async () => {
    f.exec.mockImplementation((_file, _args, _options, callback) => callback(new Error('archive corrupt')))
    await expect(installRelease(options())).rejects.toThrow('archive corrupt')
    expect(f.writeFile).not.toHaveBeenCalled()
    expect(f.rename).not.toHaveBeenCalled()
  })
})
