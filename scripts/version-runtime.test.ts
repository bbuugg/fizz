// 防止滚动仓库更新时仅验证 proot、漏掉另两个包的 ABI / 许可证，或误把 revision 当成上游 tag。
// 假 fetch + 假 tar 返回内存里的 ELF，不执行任何二进制，不访问网络或用户目录。
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { refreshLauncherInputs } from './version-runtime.mjs'

const specs = [
  ['proot', 'p', '5.1.107.105', '5.1.107.106'],
  ['libtalloc', 'libt', '2.5.0', '2.6.0-1'],
  ['libandroid-shmem', 'liba', '0.7', '0.8']
] as const
const original = specs.map(([name, prefix, version]) =>
  `['${name}', '${version}', '${prefix}', { aarch64: '${'a'.repeat(64)}', x86_64: '${'b'.repeat(64)}' }]`
).join('\n') + `
PRoot 5.1.107.105, GPL-2.0: https://github.com/termux/proot/tree/v5.1.107.105
libtalloc 2.5.0, LGPL-3.0-or-later: https://download.samba.org/pub/talloc/talloc-2.5.0.tar.gz
libandroid-shmem 0.7, BSD-3-Clause: https://github.com/termux/libandroid-shmem/tree/v0.7
`

function elf(arch: string, needed: string[], soname?: string) {
  const bytes = Buffer.alloc(640)
  bytes.set([0x7f, 69, 76, 70, 2, 1, 1])
  bytes.writeUInt16LE(3, 16)
  bytes.writeUInt16LE(arch === 'aarch64' ? 183 : 62, 18)
  bytes.writeUInt32LE(64, 32)
  bytes.writeUInt16LE(56, 54)
  bytes.writeUInt16LE(2, 56)
  bytes.writeUInt32LE(1, 64) // PT_LOAD
  bytes.writeUInt32LE(640, 96)
  bytes.writeUInt32LE(2, 120) // PT_DYNAMIC
  bytes.writeUInt32LE(176, 128)
  bytes.writeUInt32LE(192, 152)
  let cursor = 176
  const entry = (tag: number, value: number) => {
    bytes.writeUInt32LE(tag, cursor)
    bytes.writeUInt32LE(value, cursor + 8)
    cursor += 16
  }
  entry(5, 384)
  entry(10, 256)
  let pos = 1
  for (const dependency of needed) {
    entry(1, pos)
    pos += bytes.write(dependency, 384 + pos) + 1
  }
  if (soname) {
    entry(14, pos)
    bytes.write(soname, 384 + pos)
  }
  return bytes
}

function fixture({ changeIndex = (s: string, _arch: string) => s, corrupt = '', missingSource = '',
  talloc = 'libtalloc.so.2', dependency = 'libc.so', wrongArch = false, notice = true, duplicate = false } = {}) {
  const files = new Map<string, Buffer>()
  const hashes: string[] = []
  for (const arch of ['aarch64', 'x86_64']) {
    const index = specs.map(([name, prefix, , version]) => {
      const path = `pool/main/${prefix}/${name}/${name}_${version}_${arch}.deb`
      const payload = `${name}:${arch}`
      const deb = Buffer.from(`!<arch>\ndata.tar.xz/`.padEnd(56) + String(payload.length).padEnd(10) + '`\n' + payload + (payload.length % 2 ? '\n' : ''))
      const hash = createHash('sha256').update(deb).digest('hex')
      hashes.push(hash)
      files.set(path, name === corrupt ? Buffer.from('bad') : deb)
      return `Package: ${name}\nArchitecture: ${arch}\nVersion: ${version}\nFilename: ${path}\nSHA256: ${hash}` +
        (name === 'proot' ? '\nDepends: libandroid-shmem,\n libtalloc (>= 2.5.0)' : '')
    }).join('\n\n')
    files.set(`dists/stable/main/binary-${arch}/Packages.gz`, gzipSync(changeIndex(index, arch)))
  }
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === 'HEAD') {
      expect(url).not.toContain('api.github.com')
      return new Response(null, { status: missingSource && url.includes(missingSource) ? 404 : 200 })
    }
    const file = files.get(url.split('/termux-main/')[1]!)
    if (!file) throw new Error(`Unexpected request: ${url}`)
    return new Response(new Uint8Array(file))
  })
  const exec = vi.fn((command: string, args: string[], { input }: { input: Buffer }) => {
    expect(command).toBe('tar')
    expect(args[0]).toBe('-J')
    const [name, arch] = input.toString().split(':')
    const paths = name === 'proot' ? ['bin/proot', 'libexec/proot/loader'] : name === 'libtalloc'
      ? ['lib/libtalloc.so.2.6.0', 'include/talloc.h', ...(duplicate ? ['lib/libtalloc.so.2.5.0'] : [])]
      : ['lib/libandroid-shmem.so', 'share/doc/libandroid-shmem/copyright']
    if (args.includes('-tf')) return Buffer.from(paths.map((p) => `./data/data/com.termux/files/usr/${p}`).join('\n'))
    const path = args.at(-1)!
    if (path.endsWith('talloc.h')) return Buffer.from('#ifndef TALLOC\n/* Copyright GNU Lesser General Public License */')
    if (path.endsWith('copyright')) return Buffer.from(notice ? 'Copyright 2017' : '')
    if (path.endsWith('/proot')) return elf(arch!, ['libtalloc.so.2', 'libandroid-shmem.so', 'libc.so'])
    if (path.endsWith('/loader')) return elf(arch!, [])
    if (name === 'libtalloc') return elf(arch!, ['libc.so'], talloc)
    // shmem 0.7 依靠文件名解析，没有 SONAME。
    return elf(wrongArch ? 'x86_64' : arch!, ['liblog.so', dependency])
  })
  return { fetchImpl, exec, hashes }
}

describe('version:set launcher preflight', () => {
  it('updates six hashes and three upstream notices, preserving the package revision only for downloads', async () => {
    const f = fixture()
    const { text } = await refreshLauncherInputs(original, f)
    for (const hash of f.hashes) expect(text).toContain(hash)
    expect(text).toContain("['libtalloc', '2.6.0-1'")
    expect(text).toContain('https://download.samba.org/pub/talloc/talloc-2.6.0.tar.gz')
    expect(text).toContain('https://github.com/termux/proot/tree/v5.1.107.106')
    expect(text).toContain('https://github.com/termux/libandroid-shmem/tree/v0.8')
    expect(f.fetchImpl.mock.calls.filter(([_, init]) => init.method === 'HEAD')).toHaveLength(3)
    f.fetchImpl.mockClear()
    expect((await refreshLauncherInputs(text, f)).text).toBe(text)
    expect(f.fetchImpl.mock.calls.filter(([url]) => url.endsWith('.deb'))).toHaveLength(6)
  })

  it.each([
    ['Architecture: aarch64', 'Architecture: arm', '元数据'],
    ['Filename: pool/main/p/', 'Filename: https://untrusted.example/', '元数据'],
    ['SHA256: ', 'SHA256: invalid-', '元数据'],
    ['libtalloc (>= 2.5.0)', 'libtalloc (>= 2.7.0)', '不满足'],
    ['libtalloc (>= 2.5.0)', 'libother', '不支持的包依赖']
  ])('rejects unexpected metadata before downloading: %s → %s', async (from, to, reason) => {
    const f = fixture({ changeIndex: (index) => index.replace(from, to) })
    await expect(refreshLauncherInputs(original, f)).rejects.toThrow(reason)
    expect(f.exec).not.toHaveBeenCalled()
  })

  it('rejects skew and downgrades in a secondary library, even with valid proot', async () => {
    const f = fixture({ changeIndex: (index, arch) => arch === 'aarch64' ? index : index.replaceAll('2.6.0-1', '2.6.0-2') })
    await expect(refreshLauncherInputs(original, f)).rejects.toThrow('libtalloc 双架构版本不一致')
    expect(f.fetchImpl.mock.calls.some(([url]) => url.endsWith('.deb'))).toBe(false)
    await expect(refreshLauncherInputs(original, fixture({ changeIndex: (s) => s.replaceAll('0.8', '0.6') }))).rejects.toThrow('降级')
  })

  it.each([
    [{ corrupt: 'libandroid-shmem' }, 'SHA-256'], [{ missingSource: 'samba.org' }, 'HTTP 404'],
    [{ talloc: 'libtalloc.so.3' }, 'SONAME'], [{ wrongArch: true }, '架构不兼容'],
    [{ dependency: 'libnew.so' }, '动态依赖变化'], [{ notice: false }, '版权声明'], [{ duplicate: true }, '不唯一']
  ] as const)('blocks incompatible launcher inputs: %o', async (options, reason) => {
    await expect(refreshLauncherInputs(original, fixture(options))).rejects.toThrow(reason)
  })

  it('rejects malformed pins, missing notices, network and index failures', async () => {
    await expect(refreshLauncherInputs('invalid', fixture())).rejects.toThrow('锁定配置')
    await expect(refreshLauncherInputs(original.replace('GPL-2.0', 'unknown'), fixture())).rejects.toThrow('来源声明')
    await expect(refreshLauncherInputs(original, { fetchImpl: async () => new Response('', { status: 503 }) })).rejects.toThrow('HTTP 503')
    await expect(refreshLauncherInputs(original, { fetchImpl: async () => new Response(gzipSync('Package: other\n')) })).rejects.toThrow('proot 元数据')
  })
})
