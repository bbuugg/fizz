/** 当前平台资产名、二进制定位与 GitHub Release 版本检查。二进制不随插件打包。 */
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const RELEASES_API = 'https://api.github.com/repos/yetone/magpie-releases/releases/latest'
const RELEASES_PAGE = 'https://github.com/yetone/magpie-releases/releases/latest'
const DOWNLOAD_BASE = 'https://github.com/yetone/magpie-releases/releases/download'

export interface BinaryLocation {
  path: string
  source: 'setting' | 'data' | 'path'
}

/** 与 magpie-releases 的 magpie-cli-<os>-<arch> 命名一致（CLI 版无需 GTK/WebKitGTK）。 */
export function platformKey(): string | null {
  const os = process.platform
  const arch = process.arch
  if (os === 'darwin' && (arch === 'arm64' || arch === 'x64')) return `darwin-${arch}`
  if (os === 'linux' && (arch === 'x64' || arch === 'arm64')) return `linux-${arch === 'x64' ? 'amd64' : 'arm64'}`
  if (os === 'win32' && (arch === 'x64' || arch === 'arm64')) return `windows-${arch === 'x64' ? 'amd64' : 'arm64'}`
  if (os === 'android' && arch === 'arm64') return 'android-arm64'
  return null
}

export function assetName(): string | null {
  const key = platformKey()
  if (!key) return null
  return `magpie-cli-${key}${process.platform === 'win32' ? '.exe' : ''}`
}

export function dataBinaryDir(storageDir: string): string {
  return join(storageDir, 'bin')
}

function expectedDataBinary(storageDir: string): string | null {
  const name = assetName()
  return name ? join(dataBinaryDir(storageDir), name) : null
}

async function isExecutable(path: string): Promise<boolean> {
  try {
    const info = await stat(path)
    if (!info.isFile()) return false
    if (process.platform === 'win32') return true
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

async function findInPath(): Promise<string | null> {
  const names = process.platform === 'win32' ? ['magpie.exe', 'magpie'] : ['magpie']
  const dirs = (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean)
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (await isExecutable(candidate)) return candidate
    }
  }
  return null
}

/** 优先级：设置里的自定义路径 → 插件数据目录 bin/ → 系统 PATH。 */
export async function resolveBinary(storageDir: string, customPath?: string): Promise<BinaryLocation | null> {
  if (customPath?.trim()) {
    const candidate = customPath.trim()
    if (await isExecutable(candidate)) return { path: candidate, source: 'setting' }
    throw new Error(`自定义 Magpie 二进制路径不存在或不可执行：${candidate}`)
  }
  const data = expectedDataBinary(storageDir)
  if (data && await isExecutable(data)) return { path: data, source: 'data' }
  const pathBinary = await findInPath()
  return pathBinary ? { path: pathBinary, source: 'path' } : null
}

/** 解析 `magpie 0.1.4596` 里的版本号；失败返回 null。 */
export async function binaryVersion(path: string, signal?: AbortSignal): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(path, ['--version'], {
      timeout: 8_000,
      windowsHide: true,
      maxBuffer: 65_536,
      ...(signal ? { signal } : {})
    })
    const match = `${stdout}\n${stderr}`.match(/\b(\d+\.\d+\.\d+)\b/)
    return match?.[1] ?? null
  } catch {
    return null
  }
}

export function compareVersions(a: string | null, b: string): number {
  const parts = (value: string) => value.replace(/^v/, '').split('.').map(part => Number.parseInt(part, 10) || 0)
  const left = parts(a ?? '')
  const right = parts(b)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export interface ReleaseInfo {
  tag: string
  latestVersion: string
  asset: string | null
  downloadUrl: string | null
  releaseUrl: string
}

/** 查询 magpie-releases 最新发行版，取当前平台 CLI 资产。 */
export async function latestRelease(signal?: AbortSignal): Promise<ReleaseInfo> {
  const response = await fetch(RELEASES_API, {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'fizz-magpie-plugin' }
  })
  if (!response.ok) throw new Error(`GitHub API ${response.status} ${response.statusText}`)
  const data = await response.json() as {
    tag_name?: string
    html_url?: string
    assets?: Array<{ name?: string }>
  }
  const tag = data.tag_name?.trim()
  if (!tag) throw new Error('发行版缺少 tag_name')
  const latestVersion = tag.replace(/^v/, '')
  const name = assetName()
  const asset = data.assets?.find(item => item.name === name)?.name ?? null
  return {
    tag,
    latestVersion,
    asset,
    downloadUrl: asset ? `${DOWNLOAD_BASE}/${encodeURIComponent(tag)}/${encodeURIComponent(asset)}` : null,
    releaseUrl: data.html_url?.trim() || RELEASES_PAGE
  }
}
