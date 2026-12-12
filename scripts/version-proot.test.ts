// 防止发版继续锁定已下架的 proot，以及单架构、下载损坏或来源缺失时写入半套配置。
// 全部网络请求用假 fetch；不连 Termux / GitHub，不改工作区、不执行构建。
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { refreshProotInputs } from './version-proot.mjs'

const original = `const packages = [
  ['proot', '5.1.107.105', 'p', {
    aarch64: '${'a'.repeat(64)}',
    x86_64: '${'b'.repeat(64)}'
  }],
  ['libtalloc', '2.5.0', 'libt', {}]
]
PRoot 5.1.107.105, GPL-2.0: https://github.com/termux/proot/tree/v5.1.107.105
`

function fixture({ armVersion = '5.1.107.106', x86Version = armVersion, corrupt = false, missingSource = false } = {}) {
  const binaries = { aarch64: Buffer.from('arm package'), x86_64: Buffer.from('x86 package') }
  const hashes = Object.fromEntries(Object.entries(binaries).map(([arch, bytes]) =>
    [arch, createHash('sha256').update(bytes).digest('hex')]))
  const fetchImpl = vi.fn(async (url: string, init?: { method?: string }) => {
    // 未认证的 GitHub API 有 60 次/小时配额，发版时会被 403 挡住。
    if (url.includes('api.github.com')) throw new Error(`不应调用 GitHub API: ${url}`)
    if (url.includes('/archive/refs/tags/')) {
      expect(init?.method).toBe('HEAD')
      return new Response(null, { status: missingSource ? 404 : 200 })
    }
    for (const [arch, version] of [['aarch64', armVersion], ['x86_64', x86Version]]) {
      if (url.endsWith(`/binary-${arch}/Packages.gz`)) {
        const text = `Package: unrelated\nVersion: 1\n\nPackage: proot\nVersion: ${version}\nArchitecture: ${arch}\nFilename: pool/main/p/proot/proot_${version}_${arch}.deb\nSHA256: ${hashes[arch!]}\n\n`
        return new Response(gzipSync(text))
      }
      if (url.endsWith(`proot_${version}_${arch}.deb`)) {
        return new Response(corrupt ? 'corrupt' : binaries[arch as keyof typeof binaries])
      }
    }
    throw new Error(`Unexpected URL: ${url}`)
  })
  return { fetchImpl, hashes }
}

describe('version:set proot preflight', () => {
  it('updates both hashes and the exact source notice together, without changing other inputs', async () => {
    const { fetchImpl, hashes } = fixture()
    const result = await refreshProotInputs(original, { fetchImpl })
    expect(result.version).toBe('5.1.107.106')
    expect(result.text).toContain("['proot', '5.1.107.106', 'p', {")
    expect(result.text).toContain(`aarch64: '${hashes.aarch64}'`)
    expect(result.text).toContain(`x86_64: '${hashes.x86_64}'`)
    expect(result.text).toContain('PRoot 5.1.107.106, GPL-2.0: https://github.com/termux/proot/tree/v5.1.107.106')
    expect(result.text).toContain("['libtalloc', '2.5.0', 'libt', {}]")
    expect(result.text).not.toContain('5.1.107.105')
  })

  it('is idempotent but still verifies the current downloadable inputs', async () => {
    const f = fixture()
    const first = await refreshProotInputs(original, f)
    f.fetchImpl.mockClear()
    expect((await refreshProotInputs(first.text, f)).text).toBe(first.text)
    expect(f.fetchImpl.mock.calls.filter(([url]) => url.endsWith('.deb'))).toHaveLength(2)
  })

  it('rejects architecture skew before downloading packages', async () => {
    const f = fixture({ x86Version: '5.1.107.105' })
    await expect(refreshProotInputs(original, f)).rejects.toThrow('双架构版本不一致')
    expect(f.fetchImpl.mock.calls.some(([url]) => url.endsWith('.deb'))).toBe(false)
  })

  it('rejects corrupted downloads, missing sources, HTTP failures and malformed indices', async () => {
    await expect(refreshProotInputs(original, fixture({ corrupt: true }))).rejects.toThrow('SHA-256')
    await expect(refreshProotInputs(original, fixture({ missingSource: true }))).rejects.toThrow('HTTP 404')
    await expect(refreshProotInputs(original, { fetchImpl: async () => new Response('', { status: 503 }) }))
      .rejects.toThrow('HTTP 503')
    await expect(refreshProotInputs(original, { fetchImpl: async () => new Response(gzipSync('Package: other\n')) }))
      .rejects.toThrow('proot 元数据')
  })

  it('refuses downgrades and an unrecognized local configuration', async () => {
    await expect(refreshProotInputs(original, fixture({ armVersion: '5.1.107.99' }))).rejects.toThrow('降级')
    await expect(refreshProotInputs('invalid', fixture())).rejects.toThrow('锁定配置')
    await expect(refreshProotInputs(original.replace('GPL-2.0', 'unknown'), fixture())).rejects.toThrow('来源声明')
  })

  it.each([
    ['Filename: pool/main/p/proot/', 'Filename: https://untrusted.example/'],
    ['Architecture: aarch64', 'Architecture: arm'],
    ['SHA256: ', 'SHA256: invalid-'],
    ['Version: 5.1.107.106', 'Version: 5.1.107.106-1']
  ])('rejects unexpected repository metadata: %s', async (before, after) => {
    const f = fixture()
    const fetchImpl = async (url: string, init?: { method?: string }) => {
      const response = await f.fetchImpl(url, init)
      if (!url.endsWith('Packages.gz')) return response
      const index = gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8')
      return new Response(gzipSync(index.replace(before, after)))
    }
    await expect(refreshProotInputs(original, { fetchImpl })).rejects.toThrow('proot 元数据')
  })

  it('checks remote inputs before version:set can write any local version files', () => {
    const script = readFileSync(new URL('./version.mjs', import.meta.url), 'utf8')
    expect(script.indexOf('await refreshProotInputs(')).toBeGreaterThan(-1)
    expect(script.indexOf('await refreshProotInputs(')).toBeLessThan(script.indexOf('writeJson(rootPkgFile'))
    expect(script).toContain('writeFileSync(prootFile, proot.text)')
  })
})
