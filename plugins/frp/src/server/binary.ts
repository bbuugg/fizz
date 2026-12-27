/** 官方 Release 元数据与二进制定位。查询不下载、不启动进程。 */
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readFile, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { Role, StatusInfo } from '../shared/types'

export const RELEASES_URL = 'https://github.com/fatedier/frp/releases/latest'
const exec = promisify(execFile)
export interface BinaryLocation { path: string; source: NonNullable<StatusInfo['binarySource']> }
export interface ReleaseInfo {
  version: string
  asset: string | null
  downloadUrl: string | null
  /** GitHub 为官方 Release 资产提供的 SHA-256；缺失时拒绝安装。 */
  digest: string | null
}
export function platformKey(os: string = process.platform, arch: string = process.arch): string | null {
  const name = ({ win32: 'windows', linux: 'linux', darwin: 'darwin', freebsd: 'freebsd', openbsd: 'openbsd', android: 'android' } as Record<string, string>)[os]
  const cpu = ({ x64: 'amd64', arm64: 'arm64', arm: 'arm', riscv64: 'riscv64', loong64: 'loong64' } as Record<string, string>)[arch]
  return name && cpu ? `${name}_${cpu}` : null
}
export function assetName(version: string, os: string = process.platform, arch: string = process.arch): string | null {
  const key = platformKey(os, arch)
  return key ? `frp_${version}_${key}.${os === 'win32' ? 'zip' : 'tar.gz'}` : null
}
export function executableName(role: Role): string { return `${role}${process.platform === 'win32' ? '.exe' : ''}` }
async function executable(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false
    await access(path, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch { return false }
}
export async function resolveBinary(storageDir: string, role: Role, custom?: string): Promise<BinaryLocation | null> {
  if (custom) return isAbsolute(custom) && await executable(custom) ? { path: custom, source: 'setting' } : null
  const bin = join(storageDir, 'bin')
  try {
    const current = JSON.parse(await readFile(join(bin, 'current.json'), 'utf8')) as { dir?: unknown }
    if (typeof current.dir === 'string' && /^[\d.]+-[a-f0-9-]{36}$/.test(current.dir)) {
      const path = join(bin, current.dir, executableName(role))
      if (await executable(path)) return { path, source: 'data' }
    }
  } catch { /* 首次使用还没有二进制。 */ }
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, executableName(role))
    if (await executable(path)) return { path, source: 'path' }
  }
  return null
}
export async function binaryVersion(path: string): Promise<string | null> {
  try {
    const { stdout } = await exec(path, ['--version'], { timeout: 5_000, maxBuffer: 16 * 1024, windowsHide: true })
    return stdout.match(/\b\d+\.\d+\.\d+\b/)?.[0] ?? null
  } catch { return null }
}
export function compareVersions(a: string | null, b: string): number {
  const left = (a ?? '0.0.0').replace(/^v/, '').split('.').map(Number)
  const right = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference) return difference
  }
  return 0
}
export function parseRelease(data: unknown, os: string = process.platform, arch: string = process.arch): ReleaseInfo {
  const release = data as { tag_name?: unknown; assets?: Array<{ name?: string; digest?: string }> } | null
  if (typeof release?.tag_name !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(release.tag_name)) throw new Error('发行版元数据无效')
  const version = release.tag_name.replace(/^v/, '')
  const name = assetName(version, os, arch)
  const item = Array.isArray(release.assets) ? release.assets.find(a => a.name === name) : undefined
  return {
    version, asset: item?.name ?? null,
    downloadUrl: item ? `https://github.com/fatedier/frp/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(item.name!)}` : null,
    digest: typeof item?.digest === 'string' && /^sha256:[a-f\d]{64}$/i.test(item.digest) ? item.digest.slice(7).toLowerCase() : null
  }
}
export async function latestRelease(signal?: AbortSignal): Promise<ReleaseInfo> {
  const response = await fetch('https://api.github.com/repos/fatedier/frp/releases/latest', {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'fizz-frp-plugin' }
  })
  if (!response.ok) throw new Error(`GitHub API HTTP ${response.status}`)
  return parseRelease(await response.json())
}
