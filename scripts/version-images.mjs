/** 只读取 Docker Hub OCI 元数据，不拉取镜像层、不运行 Docker。 */
import { createHash } from 'node:crypto'
import { fetchBytes } from './version-runtime.mjs'

const ACCEPT = 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json'
const DIGEST = /^sha256:[a-f0-9]{64}$/

export async function refreshNodeImages(text, { fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const stages = [...text.matchAll(/^FROM (?:(--platform=\$BUILDPLATFORM) )?(node:([^\s@]+)(?:@(sha256:[a-f0-9]{64}))?) AS (engine-build|system|launcher)\r?$/gm)]
  if (stages.length !== 3 || new Set(stages.map((stage) => stage[5])).size !== 3) throw new Error('未识别 Node 基础镜像阶段，请人工核对')
  const tags = [...new Set(stages.map((stage) => stage[3]))]
  const major = tags[0].match(/^(\d+)-bookworm(?:-slim)?$/)?.[1]
  if (!major || tags.some((tag) => !new RegExp(`^${major}-bookworm(?:-slim)?$`).test(tag))) throw new Error('Node 构建 / 系统 / 启动器镜像必须使用同一 Node 主版本和 Debian 代际')
  log('读取 Docker Hub 官方 Node 镜像元数据')
  const { bytes: auth } = await fetchBytes('https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull', { fetchImpl, maxBytes: 64 * 1024 })
  const token = JSON.parse(auth).token
  if (typeof token !== 'string' || !token) throw new Error('Docker Hub 未返回拉取凭据')
  const headers = { Accept: ACCEPT, Authorization: `Bearer ${token}` }
  async function get(kind, reference, expectedDigest) {
    const { bytes, response } = await fetchBytes(`https://registry-1.docker.io/v2/library/node/${kind}/${reference}`, { fetchImpl, headers, maxBytes: 4 * 1024 * 1024 })
    const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    if (expectedDigest && (!DIGEST.test(expectedDigest) || digest !== expectedDigest)) throw new Error(`Node OCI digest 不匹配：${reference}`)
    const reported = response.headers.get('docker-content-digest')
    if (reported && reported !== digest) throw new Error(`Node registry digest 不匹配：${reference}`)
    return { data: JSON.parse(bytes), digest }
  }
  const images = []
  let nodeVersion
  for (const tag of tags) {
    log(`核对 Node 镜像 ${tag} 的 ARM64 / amd64 及实际 Node 版本`)
    const { data: index, digest } = await get('manifests', tag)
    for (const arch of ['arm64', 'amd64']) {
      const platforms = index.manifests?.filter((entry) => entry.platform?.os === 'linux' && entry.platform?.architecture === arch &&
        (!entry.platform.variant || (arch === 'arm64' && entry.platform.variant === 'v8')))
      if (platforms?.length !== 1 || !DIGEST.test(platforms[0].digest)) throw new Error(`${tag}: 缺少唯一的 linux/${arch} 镜像`)
      const { data: manifest } = await get('manifests', platforms[0].digest, platforms[0].digest)
      if (!DIGEST.test(manifest.config?.digest ?? '')) throw new Error(`${tag}: OCI 配置缺失`)
      const { data: config } = await get('blobs', manifest.config.digest, manifest.config.digest)
      if (config.os !== 'linux' || config.architecture !== arch) throw new Error(`${tag}: OCI 配置架构不匹配`)
      const values = config.config?.Env?.filter((value) => value.startsWith('NODE_VERSION='))
      const version = values?.[0]?.slice('NODE_VERSION='.length)
      if (values?.length !== 1 || !new RegExp(`^${major}\\.\\d+\\.\\d+$`).test(version ?? '')) throw new Error(`${tag}: 无法核对实际 Node 版本`)
      if (nodeVersion && nodeVersion !== version) throw new Error(`Node 双架构 / 构建和系统镜像版本不一致：${nodeVersion} / ${version}`)
      nodeVersion = version
    }
    images.push({ tag, digest })
  }
  for (const stage of stages) {
    const image = images.find((entry) => entry.tag === stage[3])
    text = text.replace(stage[0], stage[0].replace(stage[2], `node:${image.tag}@${image.digest}`))
  }
  // 供提交时直接核对精确版本；构建使用上面写入的不可变多架构 digest。
  const versionLine = `# version:set Node.js ${nodeVersion}`
  text = text.replace(/^(?:# version:set Node\.js [^\r\n]*\r?\n)?(?=FROM node:[^\r\n]+ AS engine-build\r?$)/m,
    () => versionLine + (text.includes('\r\n') ? '\r\n' : '\n'))
  return { text, images, nodeVersion }
}
