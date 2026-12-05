/**
 * 这条测试防的是「远程下载的文件名与日志」这两处回归：
 *
 * - 文件名从链接推断时必须只取最后一段、解码百分号，并挡掉 Windows 非法字符 ——
 *   以前这类推导直接拿 pathname 拼路径，`%E4%B8%AD` 会变成一段乱码，
 *   而带 `:` 的 URL 在 Windows 上会让整次下载失败。
 * - 日志里不能出现 query / userinfo：下载链接常常自带 token，日志是会给用户看的。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// `download-url` 只为 409 用一下 ConflictError；ops.ts 又牵进 server 的 `@/…` 别名
// （vitest 没配别名），这里用同一形状的替身，测试只验文件名 / 日志这两个纯函数。
vi.mock('./ops', () => ({
  ConflictError: class ConflictError extends Error {}
}))

const { downloadUrlToFile, fileNameFromUrl, safeUrlForLog } = await import('./download-url')

describe('fileNameFromUrl', () => {
  it('取链接最后一段', () => {
    expect(fileNameFromUrl('https://cdn.example.com/a/b/file.zip?x=1')).toBe('file.zip')
  })

  it('解码百分号编码', () => {
    expect(fileNameFromUrl('https://example.com/%E4%B8%AD%E6%96%87%20file.zip')).toBe('中文 file.zip')
  })

  it('空路径回落到 download', () => {
    expect(fileNameFromUrl('https://example.com/')).toBe('download')
  })

  it('替换 Windows 非法字符', () => {
    expect(fileNameFromUrl('https://example.com/a%3Ab%3Fc.txt')).toBe('a_b_c.txt')
  })
})

describe('safeUrlForLog', () => {
  it('去掉 query 与 userinfo', () => {
    expect(safeUrlForLog('https://user:pass@example.com/a/file.zip?token=secret')).toBe(
      'https://example.com/a/file.zip'
    )
  })
})

describe('downloadUrlToFile', () => {
  let dir = ''

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fizz-fm-download-'))
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await rm(dir, { recursive: true, force: true })
  })

  it('下载完成后才出现目标文件（过程中只有临时文件）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-length': '3' }
        })
      )
    )
    const target = await downloadUrlToFile({
      url: 'https://example.com/a.bin',
      dir,
      name: 'a.bin',
      signal: new AbortController().signal,
      log: () => undefined
    })
    expect(target).toBe(join(dir, 'a.bin'))
    expect(await readFile(target)).toEqual(Buffer.from([1, 2, 3]))
    // 临时文件已被改名，目录里只剩目标
    expect(await readdir(dir)).toEqual(['a.bin'])
  })

  it('同名文件默认拒绝覆盖', async () => {
    await writeFile(join(dir, 'a.bin'), 'old')
    await expect(
      downloadUrlToFile({
        url: 'https://example.com/a.bin',
        dir,
        name: 'a.bin',
        signal: new AbortController().signal,
        log: () => undefined
      })
    ).rejects.toThrow('已存在')
    expect(await readFile(join(dir, 'a.bin'), 'utf8')).toBe('old')
  })

  it('失败时清掉临时文件，不留半成品', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('boom')
      })
    )
    await expect(
      downloadUrlToFile({
        url: 'https://example.com/a.bin',
        dir,
        name: 'a.bin',
        signal: new AbortController().signal,
        log: () => undefined
      })
    ).rejects.toThrow('boom')
    expect(await readdir(dir)).toEqual([])
  })
})
