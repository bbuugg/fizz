/** 发版前刷新 Android proot 锁定输入。只返回候选文本，全部核对成功前不写盘。 */
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const REPOSITORY = 'https://packages.termux.dev/apt/termux-main'
const ARCHITECTURES = ['aarch64', 'x86_64']
const VERSION = /^\d+(?:\.\d+)+$/
const PIN = /\['proot', '([^']+)', 'p', \{\s*aarch64: '([a-f0-9]{64})',\s*x86_64: '([a-f0-9]{64})'\s*\}\]/

/** 不执行 dpkg / Android 程序；下载校验由 Node 自身完成，各平台都可执行。 */
export async function refreshProotInputs(text, { fetchImpl = globalThis.fetch } = {}) {
  const pin = text.match(PIN)
  if (!pin || !VERSION.test(pin[1])) throw new Error('未识别 proot 锁定配置，请手工确认')
  const previous = pin[1]
  const notice = `PRoot ${previous}, GPL-2.0: https://github.com/termux/proot/tree/v${previous}`
  if (!text.includes(notice)) throw new Error('proot 来源声明与锁定配置不一致')

  async function download(url) {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  }

  async function probe(url) {
    const response = await fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  }

  const inputs = await Promise.all(ARCHITECTURES.map(async (arch) => {
    const bytes = await download(`${REPOSITORY}/dists/stable/main/binary-${arch}/Packages.gz`)
    const index = gunzipSync(bytes).toString('utf8').replaceAll('\r\n', '\n')
    const entries = index.split(/\n\s*\n/).filter((entry) => /^Package: proot$/m.test(entry))
    const field = (name) => entries[0]?.match(new RegExp(`^${name}: (.+)$`, 'm'))?.[1]
    const version = field('Version')
    const filename = field('Filename')
    const sha256 = field('SHA256')
    // 只接受已知布局和正式数字版本；仓库若换包名 / revision 规则，停下来供人工核对。
    if (entries.length !== 1 || !version || !VERSION.test(version) ||
        field('Architecture') !== arch || !/^[a-f0-9]{64}$/.test(sha256 ?? '') ||
        filename !== `pool/main/p/proot/proot_${version}_${arch}.deb`) {
      throw new Error(`${arch}: proot 元数据缺失或格式变化，请手工确认`)
    }
    return { arch, version, filename, sha256 }
  }))

  const version = inputs[0].version
  if (inputs.some((input) => input.version !== version)) throw new Error('proot 双架构版本不一致，请稍后重试')
  const oldParts = previous.split('.').map(Number)
  const newParts = version.split('.').map(Number)
  for (let i = 0; i < Math.max(oldParts.length, newParts.length); i++) {
    const difference = (newParts[i] ?? 0) - (oldParts[i] ?? 0)
    if (difference < 0) throw new Error(`拒绝 proot 降级：${previous} -> ${version}`)
    if (difference > 0) break
  }

  // 双架构包与上游源代码 tag 全部可用才接受；索引里有新版本不代表包已同步完成。
  await Promise.all([
    ...inputs.map(async (input) => {
      const bytes = await download(`${REPOSITORY}/${input.filename}`)
      if (createHash('sha256').update(bytes).digest('hex') !== input.sha256) {
        throw new Error(`${input.filename}: SHA-256 不符，未更新锁定输入`)
      }
    }),
    (async () => {
      // 走归档地址而不是 GitHub API：未认证 API 只有 60 次/小时配额，发版时常见 403。
      await probe(`https://github.com/termux/proot/archive/refs/tags/v${version}.tar.gz`)
    })()
  ])

  const block = pin[0]
    .replace(`'${previous}'`, `'${version}'`)
    .replace(`aarch64: '${pin[2]}'`, `aarch64: '${inputs[0].sha256}'`)
    .replace(`x86_64: '${pin[3]}'`, `x86_64: '${inputs[1].sha256}'`)
  return {
    previous,
    version,
    text: text.replace(pin[0], block).replace(notice,
      `PRoot ${version}, GPL-2.0: https://github.com/termux/proot/tree/v${version}`)
  }
}
