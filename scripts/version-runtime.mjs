/** 发版前刷新 Android 启动器的全部 Termux 输入；只返回候选文本，不写盘。 */
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { inspectLauncherPackage, validateLauncherLibraries } from '../apps/mobile/runtime/launcher-validation.mjs'

const REPOSITORY = 'https://packages.termux.dev/apt/termux-main'
const ARCHITECTURES = ['aarch64', 'x86_64']
const VERSION = /^(\d+(?:\.\d+)+)(?:-(\d+))?$/
const PACKAGES = [
  { name: 'proot', prefix: 'p', notice: (v) => `PRoot ${v}, GPL-2.0: https://github.com/termux/proot/tree/v${v}`, source: (v) => `https://github.com/termux/proot/archive/refs/tags/v${v}.tar.gz` },
  { name: 'libtalloc', prefix: 'libt', notice: (v) => `libtalloc ${v}, LGPL-3.0-or-later: https://download.samba.org/pub/talloc/talloc-${v}.tar.gz`, source: (v) => `https://download.samba.org/pub/talloc/talloc-${v}.tar.gz` },
  { name: 'libandroid-shmem', prefix: 'liba', notice: (v) => `libandroid-shmem ${v}, BSD-3-Clause: https://github.com/termux/libandroid-shmem/tree/v${v}`, source: (v) => `https://github.com/termux/libandroid-shmem/archive/refs/tags/v${v}.tar.gz` }
]

export function comparePackageVersions(a, b) {
  const parse = (value) => {
    const match = value.match(VERSION)
    if (!match) throw new Error(`不支持的 Termux 版本格式：${value}`)
    return [match[1].split('.').map(BigInt), BigInt(match[2] ?? 0)]
  }
  const [left, lr] = parse(a)
  const [right, rr] = parse(b)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0n) - (right[i] ?? 0n)
    if (diff !== 0n) return diff < 0n ? -1 : 1
  }
  return lr === rr ? 0 : lr < rr ? -1 : 1
}

function validateDependencies(inputs) {
  const versions = new Map(inputs.map((input) => [input.name, input.version]))
  for (const input of inputs) {
    for (const dependency of input.depends?.split(',').filter(Boolean) ?? []) {
      const match = dependency.trim().match(/^([a-z0-9][a-z0-9+.-]*)(?:\s*\((>=|<=|=|>>|<<)\s*([^()\s]+)\))?$/)
      if (!match || !versions.has(match[1])) throw new Error(`${input.name}: 新增或不支持的包依赖 ${dependency}，请人工核对`)
      if (match[2]) {
        const comparison = comparePackageVersions(versions.get(match[1]), match[3])
        const valid = { '>=': comparison >= 0, '<=': comparison <= 0, '=': comparison === 0, '>>': comparison > 0, '<<': comparison < 0 }
        if (!valid[match[2]]) throw new Error(`${input.name}: 包依赖版本不满足 ${dependency}`)
      }
    }
  }
}

/** 联网和镜像预检共用，有超时、有体积上限；低配机器上不缓存全部二进制包。 */
export async function fetchBytes(url, { fetchImpl = globalThis.fetch, headers, method, maxBytes = 32 * 1024 * 1024 } = {}) {
  let response
  try {
    response = await fetchImpl(url, { method, headers, signal: AbortSignal.timeout(30_000) })
  } catch (error) {
    throw new Error(`${url}: ${error.cause?.code ?? error.message}`, { cause: error })
  }
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  if (method === 'HEAD') return { bytes: Buffer.alloc(0), response }
  const reader = response.body?.getReader()
  if (!reader) throw new Error(`${url}: 响应内容为空`)
  const chunks = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBytes) throw new Error(`${url}: 响应超过体积上限`)
      chunks.push(value)
    }
  } finally {
    try { await reader.cancel() } finally { reader.releaseLock() }
  }
  return { bytes: Buffer.concat(chunks), response }
}

export async function refreshLauncherInputs(text, { fetchImpl = globalThis.fetch, exec, log = () => {} } = {}) {
  const pins = PACKAGES.map((spec) => {
    const pattern = new RegExp(`\\['${spec.name}', '([^']+)', '${spec.prefix}', \\{\\s*aarch64: '([a-f0-9]{64})',\\s*x86_64: '([a-f0-9]{64})'\\s*\\}\\]`, 'g')
    const matches = [...text.matchAll(pattern)]
    const pin = matches[0]
    if (matches.length !== 1 || !VERSION.test(pin[1])) throw new Error(`未识别 ${spec.name} 锁定配置，请手工确认`)
    const upstream = pin[1].match(VERSION)[1]
    if (!text.includes(spec.notice(upstream))) throw new Error(`${spec.name} 来源声明与锁定配置不一致`)
    return { spec, pin, upstream }
  })
  const byArch = []
  for (const arch of ARCHITECTURES) {
    log(`读取 Termux ${arch} 索引`)
    const { bytes } = await fetchBytes(`${REPOSITORY}/dists/stable/main/binary-${arch}/Packages.gz`, { fetchImpl })
    const paragraphs = gunzipSync(bytes, { maxOutputLength: 64 * 1024 * 1024 }).toString('utf8').replaceAll('\r\n', '\n').split(/\n\s*\n/)
    const inputs = PACKAGES.map((spec) => {
      const packageLine = new RegExp(`^Package: ${spec.name}$`, 'm')
      const entries = paragraphs.filter((entry) => packageLine.test(entry))
      // Debian control 字段允许折行，不能漏掉后续 Depends。
      const entry = entries[0]?.replace(/\n[ \t]+/g, ' ')
      const field = (name) => {
        const values = [...(entry ?? '').matchAll(new RegExp(`^${name}:[ \\t]*([^\\n]*)$`, 'gm'))]
        if (values.length > 1) throw new Error(`${arch}: ${spec.name} 元数据字段重复：${name}`)
        return values[0]?.[1]
      }
      const version = field('Version')
      const filename = field('Filename')
      const sha256 = field('SHA256')
      if (entries.length !== 1 || !version || !VERSION.test(version) || field('Architecture') !== arch ||
          !/^[a-f0-9]{64}$/.test(sha256 ?? '') || filename !== `pool/main/${spec.prefix}/${spec.name}/${spec.name}_${version}_${arch}.deb`) {
        throw new Error(`${arch}: ${spec.name} 元数据缺失或格式变化，请手工确认`)
      }
      if (field('Pre-Depends')) throw new Error(`${spec.name}: 新增 Pre-Depends，请人工核对`)
      return { name: spec.name, arch, version, filename, sha256, depends: field('Depends') }
    })
    validateDependencies(inputs)
    byArch.push(inputs)
  }

  for (const [i, { spec, pin }] of pins.entries()) {
    if (byArch[0][i].version !== byArch[1][i].version) throw new Error(`${spec.name} 双架构版本不一致，请稍后重试`)
    if (comparePackageVersions(byArch[0][i].version, pin[1]) < 0) throw new Error(`拒绝 ${spec.name} 降级：${pin[1]} -> ${byArch[0][i].version}`)
  }
  for (const inputs of byArch) {
    const inspected = []
    for (const input of inputs) {
      log(`校验 ${input.name} ${input.version} / ${input.arch}`)
      const { bytes } = await fetchBytes(`${REPOSITORY}/${input.filename}`, { fetchImpl })
      if (createHash('sha256').update(bytes).digest('hex') !== input.sha256) {
        throw new Error(`${input.filename}: SHA-256 不符，未更新锁定输入`)
      }
      inspected.push(inspectLauncherPackage(bytes, input.name, input.arch, { exec }))
    }
    validateLauncherLibraries(inspected)
  }
  const updates = []
  for (const [i, { spec, pin, upstream }] of pins.entries()) {
    const version = byArch[0][i].version
    const nextUpstream = version.match(VERSION)[1]
    log(`核对 ${spec.name} 源码归档`)
    await fetchBytes(spec.source(nextUpstream), { fetchImpl, method: 'HEAD' })
    const block = pin[0].replace(`'${pin[1]}'`, `'${version}'`)
      .replace(`aarch64: '${pin[2]}'`, `aarch64: '${byArch[0][i].sha256}'`)
      .replace(`x86_64: '${pin[3]}'`, `x86_64: '${byArch[1][i].sha256}'`)
    text = text.replace(pin[0], block).replace(spec.notice(upstream), spec.notice(nextUpstream))
    updates.push({ name: spec.name, previous: pin[1], version })
  }
  return { text, updates }
}
