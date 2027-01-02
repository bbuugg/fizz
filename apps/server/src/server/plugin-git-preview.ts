/** Git 安装前只读体检：成功后限时暂存同一份源码，确认安装不再重复克隆。 */
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { cloneRepo, gitOrThrow, maskRepoUrl } from '@fizz/workspace/git'
import { readPluginManifest } from '@fizz/plugin/loader'
import type { PluginGitPreview } from '@fizz/plugin'
import { serverPluginRoots } from './plugin-roots'

const PREVIEW_TTL_MS = 15 * 60_000
interface PreparedPlugin {
  dir: string
  url: string
  revision: string
  leased: boolean
  expiresAt: number
  timer?: ReturnType<typeof setTimeout>
}
const prepared = new Map<string, PreparedPlugin>()

function expirePreview(id: string, entry: PreparedPlugin, delay = Math.max(0, entry.expiresAt - Date.now())): void {
  entry.timer = setTimeout(() => {
    void discardGitPluginPreview(id).catch(err => console.error('清理插件预检目录失败', err))
  }, delay)
  entry.timer.unref()
}

export async function discardGitPluginPreview(id: string): Promise<void> {
  const entry = prepared.get(id)
  if (!entry || entry.leased) return
  prepared.delete(id)
  clearTimeout(entry.timer)
  try {
    await rm(entry.dir, { recursive: true, force: true, maxRetries: 3 })
  } catch (err) {
    // Windows 句柄释放较慢或暂时 I/O 失败时继续重试，但不再允许租用半删的源码。
    entry.expiresAt = 0
    prepared.set(id, entry)
    expirePreview(id, entry, 60_000)
    throw err
  }
}

/** 进程重启会丢失预检凭据；下一次检测时顺手回收超期的旧暂存目录。 */
async function discardOrphanPreviews(root: string, signal: AbortSignal): Promise<void> {
  const active = new Set([...prepared.values()].map(entry => entry.dir))
  for (const entry of await readdir(root, { withFileTypes: true })) {
    signal.throwIfAborted()
    if (!entry.isDirectory() || !/^\.preview-[A-Za-z0-9]{6}$/.test(entry.name)) continue
    const dir = join(root, entry.name)
    if (active.has(dir)) continue
    const info = await stat(dir).catch(() => undefined)
    if (info && info.mtimeMs < Date.now() - PREVIEW_TTL_MS) {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

/** 租用而非立刻消费：安装冲突后「确认覆盖」仍可复用；租用中不会被超时清理。 */
export function leaseGitPluginPreview(id: string, url: string, revision?: string) {
  const entry = prepared.get(id)
  if (!entry || entry.expiresAt <= Date.now()) throw new Error('插件检测结果已过期，请重新检测')
  if (entry.leased) throw new Error('这个检测结果正在安装中')
  if (entry.url !== pluginGitUrl(url) || (revision && entry.revision !== revision)) {
    throw new Error('安装来源与检测结果不一致，请重新检测')
  }
  entry.leased = true
  clearTimeout(entry.timer)
  let released = false
  return {
    dir: entry.dir,
    async release(discard: boolean) {
      if (released) return
      released = true
      entry.leased = false
      if (discard || entry.expiresAt <= Date.now()) await discardGitPluginPreview(id)
      else expirePreview(id, entry)
    }
  }
}

export function pluginGitUrl(raw: string): string {
  const url = new URL(raw)
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname === '/') {
    throw new Error('请填写不含凭据、查询参数或片段的 HTTPS 仓库地址')
  }
  return url.href
}

/** 读取清单之前拒绝仓库中的符号链接，防止图标 / package.json 指向宿主文件。 */
async function rejectSymlinks(dir: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git') continue
    if (entry.isSymbolicLink()) throw new Error(`插件包不支持符号链接：${entry.name}`)
    if (entry.isDirectory()) await rejectSymlinks(join(dir, entry.name), signal)
  }
}

export async function previewGitPlugin(raw: string, signal: AbortSignal, log: (line: string) => void): Promise<PluginGitPreview> {
  const url = pluginGitUrl(raw)
  signal.throwIfAborted()
  const root = serverPluginRoots()[0]?.dir
  if (!root) throw new Error('当前部署没有可写的插件目录')
  await mkdir(root, { recursive: true })
  await discardOrphanPreviews(root, signal)
  const dir = await mkdtemp(join(root, '.preview-'))
  let previewId: string | undefined
  try {
    log(`git clone --progress -- ${maskRepoUrl(url)} ${dir}`)
    const result = await cloneRepo({ url, destDir: dir, signal, onLog: line => log(maskRepoUrl(line)) })
    signal.throwIfAborted()
    if (result.code !== 0) throw new Error('Git 克隆失败，请检查仓库地址和检测日志')
    await rejectSymlinks(dir, signal)
    log('正在读取 plugin.json 与插件图标…')
    const { manifest } = await readPluginManifest(dir)
    log('git rev-parse HEAD')
    const revision = (await gitOrThrow(['rev-parse', 'HEAD'], { cwd: dir, signal })).trim()
    signal.throwIfAborted()
    log(`清单校验通过：${manifest.id}@${manifest.version ?? '0.0.0'}（未安装或执行插件）`)
    // clone 的 .git 不参与安装，检测完即删掉，避免重复保留完整仓库历史。
    await rm(join(dir, '.git'), { recursive: true, force: true })
    signal.throwIfAborted()
    previewId = randomUUID()
    const entry: PreparedPlugin = { dir, url, revision, leased: false, expiresAt: Date.now() + PREVIEW_TTL_MS }
    prepared.set(previewId, entry)
    expirePreview(previewId, entry)
    log('已暂存检测通过的插件，确认安装时直接使用，有效期 15 分钟')
    return {
      id: manifest.id, name: manifest.name, version: manifest.version,
      description: manifest.description, ...(manifest.tags ? { tags: manifest.tags } : {}), icon: manifest.icon, i18n: manifest.i18n, revision, previewId
    }
  } finally {
    if (!previewId) await rm(dir, { recursive: true, force: true })
  }
}
