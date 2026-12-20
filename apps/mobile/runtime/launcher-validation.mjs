/** 发版预检和实际构建共用：只读取归档 / ELF，不执行下载的 Android 程序。
 * 使用支持 xz 的系统 tar（GNU tar 从 stdin 读时必须显式指定压缩格式）；不向磁盘解包。
 */
import { execFileSync } from 'node:child_process'

const PREFIX = 'data/data/com.termux/files/usr/'
const MAX_BYTES = 32 * 1024 * 1024
// 两种 ABI 已核对的 DT_NEEDED。即使新增的是系统库，也要先核对 Android 兼容性。
const EXPECTED_DEPENDENCIES = {
  'libproot.so': ['libtalloc.so.2', 'libandroid-shmem.so', 'libc.so'],
  'libproot-loader.so': [],
  'libtalloc.so': ['libc.so'],
  'libandroid-shmem.so': ['liblog.so', 'libc.so']
}
const FILES = {
  proot: [
    ['libproot.so', /^bin\/proot$/],
    ['libproot-loader.so', /^libexec\/proot\/loader$/]
  ],
  libtalloc: [['libtalloc.so', /^lib\/libtalloc\.so\.2\.\d+(?:\.\d+)*$/]],
  'libandroid-shmem': [['libandroid-shmem.so', /^lib\/libandroid-shmem\.so$/]]
}

/** Debian ar 容器：只接受一个 data.tar.*，防止选中不一致的归档成员。 */
function dataArchive(bytes) {
  if (bytes.subarray(0, 8).toString() !== '!<arch>\n') throw new Error('不是 Debian ar 包')
  const matches = []
  for (let at = 8; at < bytes.length;) {
    if (at + 60 > bytes.length || bytes.subarray(at + 58, at + 60).toString() !== '`\n') throw new Error('ar 包头损坏')
    const name = bytes.subarray(at, at + 16).toString().trim().replace(/\/$/, '')
    const rawSize = bytes.subarray(at + 48, at + 58).toString().trim()
    if (!/^\d+$/.test(rawSize)) throw new Error('ar 包长度非法')
    const size = Number(rawSize)
    const end = at + 60 + size
    if (!Number.isSafeInteger(size) || end > bytes.length) throw new Error('ar 包不完整')
    if (name.startsWith('data.tar')) {
      const flags = { 'data.tar': [], 'data.tar.xz': ['-J'], 'data.tar.gz': ['-z'], 'data.tar.bz2': ['-j'] }[name]
      if (!flags) throw new Error(`不支持的 Debian 包压缩格式：${name}`)
      matches.push({ flags, archive: bytes.subarray(at + 60, end) })
    }
    at = end + size % 2
  }
  if (matches.length !== 1) throw new Error('Debian 包缺少唯一的 data.tar 归档')
  return matches[0]
}

export function inspectLauncherPackage(bytes, name, arch, { exec = execFileSync } = {}) {
  if (!FILES[name]) throw new Error(`未知启动器包：${name}`)
  const { flags, archive } = dataArchive(bytes)
  const run = (args) => {
    try {
      return exec('tar', [...flags, ...args], { input: archive, maxBuffer: MAX_BYTES, timeout: 30_000, windowsHide: true })
    } catch (error) {
      throw new Error(`${name}: 无法读取归档，请确认系统 tar 支持该压缩格式：${error.message}`)
    }
  }
  const paths = run(['-tf', '-']).toString('utf8').trim().split(/\r?\n/)
  const normalized = paths.map((path) => ({ path, relative: path.replace(/^\.\//, '') }))
  if (normalized.some(({ relative }) => relative.startsWith('/') || relative.includes('\\') || relative.split('/').includes('..'))) {
    throw new Error(`${name}: 归档路径不合法`)
  }
  function extract(pattern) {
    const found = normalized.filter(({ relative }) => relative.startsWith(PREFIX) && pattern.test(relative.slice(PREFIX.length)))
    if (found.length !== 1) throw new Error(`${name}: 库文件 / 许可证路径缺失或不唯一：${pattern}`)
    return run(['-xOf', '-', found[0].path])
  }
  const libraries = FILES[name].map(([output, pattern]) => {
    const content = extract(pattern)
    return { output, bytes: content, ...inspectElf(content, arch) }
  })
  const notices = {}
  if (name === 'libtalloc') {
    const header = extract(/^include\/talloc\.h$/).toString('utf8')
    const notice = header.match(/\/\*[\s\S]*?\*\//)?.[0]
    if (!notice || !/copyright/i.test(notice) || !/GNU Lesser General Public\s+License/i.test(notice)) throw new Error('libtalloc 版权声明缺失')
    notices['libtalloc-notice.txt'] = notice + '\n'
  }
  if (name === 'libandroid-shmem') {
    const copyright = extract(/^share\/doc\/libandroid-shmem\/copyright$/).toString('utf8')
    if (!/copyright/i.test(copyright)) throw new Error('libandroid-shmem 版权声明缺失')
    notices['libandroid-shmem-copyright.txt'] = copyright
  }
  return { libraries, notices }
}

/** 仅读取 ELF64 的程序头和动态表；不依赖宿主 readelf，也不 dlopen 二进制。 */
export function inspectElf(bytes, arch) {
  const machine = { aarch64: 183, x86_64: 62 }[arch]
  const invalid = () => { throw new Error(`ELF 格式或架构不兼容：${arch}`) }
  const range = (at, size) => {
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(size) || at < 0 || size < 0 || at + size > bytes.length) invalid()
  }
  if (!machine || bytes.length < 64 || bytes.subarray(0, 4).toString('hex') !== '7f454c46' || bytes[4] !== 2 || bytes[5] !== 1 || bytes[6] !== 1) invalid()
  if (bytes.readUInt16LE(18) !== machine || ![2, 3].includes(bytes.readUInt16LE(16))) invalid()
  const u64 = (at) => { range(at, 8); const n = Number(bytes.readBigUInt64LE(at)); if (!Number.isSafeInteger(n)) invalid(); return n }
  const start = u64(32)
  const size = bytes.readUInt16LE(54)
  const count = bytes.readUInt16LE(56)
  if (size < 56 || count === 0 || count > 1024) invalid()
  range(start, size * count)
  const headers = []
  for (let i = 0; i < count; i++) {
    const at = start + i * size
    const header = { type: bytes.readUInt32LE(at), offset: u64(at + 8), address: u64(at + 16), size: u64(at + 32) }
    range(header.offset, header.size)
    headers.push(header)
  }
  const string = (at, end) => {
    range(at, end - at)
    const zero = bytes.indexOf(0, at)
    if (zero < at || zero >= end) invalid()
    return bytes.toString('utf8', at, zero)
  }
  const interpreters = headers.filter((h) => h.type === 3)
  if (interpreters.length > 1) invalid()
  for (const h of interpreters) {
    if (string(h.offset, h.offset + h.size) !== '/system/bin/linker64') throw new Error('ELF 使用了非 Android linker64 解释器')
  }
  const dynamics = headers.filter((h) => h.type === 2)
  if (dynamics.length > 1) invalid()
  if (!dynamics.length) return { needed: [], soname: null }
  const entries = []
  const dynamic = dynamics[0]
  let terminated = false
  for (let at = dynamic.offset; at + 16 <= dynamic.offset + dynamic.size; at += 16) {
    const tag = u64(at)
    if (tag === 0) { terminated = true; break }
    entries.push([tag, u64(at + 8)])
  }
  if (!terminated) invalid()
  const address = entries.find(([tag]) => tag === 5)?.[1]
  const length = entries.find(([tag]) => tag === 10)?.[1]
  if (address === undefined || length === undefined) invalid()
  const load = headers.find((h) => h.type === 1 && address >= h.address && address + length <= h.address + h.size)
  if (!load) invalid()
  const table = load.offset + address - load.address
  const readString = (offset) => { if (offset >= length) invalid(); return string(table + offset, table + length) }
  const sonames = entries.filter(([tag]) => tag === 14)
  if (sonames.length > 1) invalid()
  // Android 启动器只应依赖系统库或本次打包的库，不允许偷偷依赖 Termux 的搜索路径。
  for (const [tag, offset] of entries) {
    if ((tag === 15 || tag === 29) && readString(offset) !== '/data/data/com.termux/files/usr/lib') {
      throw new Error('ELF 新增了未知 RPATH / RUNPATH，请人工核对 Android 库搜索路径')
    }
  }
  return {
    needed: entries.filter(([tag]) => tag === 1).map(([, offset]) => readString(offset)),
    soname: sonames.length ? readString(sonames[0][1]) : null
  }
}

export function validateLauncherLibraries(packages) {
  const libraries = packages.flatMap((pkg) => pkg.libraries)
  const talloc = libraries.find((lib) => lib.output === 'libtalloc.so')
  const shmem = libraries.find((lib) => lib.output === 'libandroid-shmem.so')
  // Termux 的 libandroid-shmem 0.7 没有 DT_SONAME，Android 按原文件名解析。
  if (libraries.length !== 4 || !Object.keys(EXPECTED_DEPENDENCIES).every((output) => libraries.some((lib) => lib.output === output)) ||
      talloc?.soname !== 'libtalloc.so.2' || ![null, 'libandroid-shmem.so'].includes(shmem?.soname)) {
    throw new Error('启动器库集合或 SONAME 不兼容，请人工核对（libtalloc 必须保持 ABI 2）')
  }
  for (const library of libraries) {
    const expected = EXPECTED_DEPENDENCIES[library.output]
    if (library.needed.length !== expected.length || !expected.every((name) => library.needed.includes(name))) {
      throw new Error(`${library.output}: 动态依赖变化，期望 [${expected.join(', ')}]，实际 [${library.needed.join(', ')}]，请人工核对`)
    }
  }
}
