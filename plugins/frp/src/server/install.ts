/** 流式下载并校验官方压缩包；只提取两个指定文件，完成后原子切换版本指针。 */
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { chmod, lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import type { InstallProgress } from '../shared/types'
import { executableName, type ReleaseInfo } from './binary'

const exec = promisify(execFile)
const MAX_ARCHIVE = 160 * 1024 * 1024
export async function installRelease(options: {
  release: ReleaseInfo
  storageDir: string
  signal: AbortSignal
  log: (text: string) => void
  report: (progress: InstallProgress) => void
}): Promise<void> {
  const { release, storageDir, log, report } = options
  if (!release.asset || !release.downloadUrl) throw new Error('未找到当前平台的发布资产')
  if (!release.digest) throw new Error('官方资产缺少 SHA-256，已拒绝安装')
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(10 * 60_000)])
  const bin = join(storageDir, 'bin')
  await mkdir(bin, { recursive: true })
  const staging = await mkdtemp(join(bin, '.install-'))
  const archive = join(staging, release.asset)
  const dir = `${release.version}-${randomUUID()}`
  const destination = join(bin, dir)
  const marker = join(bin, `.current-${randomUUID()}.json`)
  let committed = false
  let bytes = 0
  let total = 0
  const progress = (phase: InstallProgress['phase']) => report({ phase, bytes, total })
  try {
    signal.throwIfAborted()
    log(`GET ${release.downloadUrl}`)
    progress('downloading')
    const response = await fetch(release.downloadUrl, { signal })
    if (!response.ok || !response.body) throw new Error(`下载失败：HTTP ${response.status}`)
    total = Number(response.headers.get('content-length')) || 0
    const sha = createHash('sha256')
    let lastReport = 0
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), async function* (source) {
      for await (const chunk of source) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
        bytes += buffer.length
        if (bytes > MAX_ARCHIVE) throw new Error('下载文件超过大小限制')
        sha.update(buffer)
        if (Date.now() - lastReport > 200) { progress('downloading'); lastReport = Date.now() }
        yield buffer
      }
    }, createWriteStream(archive, { mode: 0o600 }), { signal })
    signal.throwIfAborted()
    progress('verifying')
    log('SHA-256')
    if (sha.digest('hex') !== release.digest) throw new Error('SHA-256 校验不通过，已放弃安装')
    progress('installing')
    const root = release.asset.replace(/\.(?:tar\.gz|zip)$/, '')
    const args = ['-xf', archive, '-C', staging, `${root}/${executableName('frpc')}`, `${root}/${executableName('frps')}`]
    log(`tar ${args.map(arg => JSON.stringify(arg)).join(' ')}`)
    // Windows 自带的 bsdtar 同时支持 zip；缺失 tar 时给出错误，不执行 shell 拼接命令。
    try { await exec('tar', args, { signal, timeout: 60_000, maxBuffer: 64 * 1024, windowsHide: true }) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('请安装 tar 并加入系统 PATH，或在设置页指定已有二进制')
      throw error
    }
    await mkdir(destination)
    for (const role of ['frpc', 'frps'] as const) {
      signal.throwIfAborted()
      const source = join(staging, root, executableName(role))
      const info = await lstat(source)
      if (!info.isFile() || info.size < 1 || info.size > MAX_ARCHIVE) throw new Error('压缩包中的二进制文件无效')
      const target = join(destination, executableName(role))
      await rename(source, target)
      if (process.platform !== 'win32') await chmod(target, 0o755)
    }
    signal.throwIfAborted()
    await writeFile(marker, JSON.stringify({ dir }), { mode: 0o600 })
    signal.throwIfAborted()
    await rename(marker, join(bin, 'current.json'))
    committed = true
    log(`FRP ${release.version} · ${destination}`)
    // 不替换正在运行的文件，也不自动重启：新版本在用户下次启动时生效。
  } finally {
    await rm(staging, { recursive: true, force: true })
    await rm(marker, { force: true })
    if (!committed) await rm(destination, { recursive: true, force: true })
  }
}
