/**
 * 所有来源共用的插件安装任务：由服务端推导目录，仅在用户确认同一 ID 后整体替换。
 * - `[step:N]` 步骤标记日志（1 校验准备 / 2 写入目录 / 3 安装 npm 依赖 / 4 校验清单），
 *   前端据此把对应步骤渲染成当前进行态 / 完成 / 失败；
 * - `signal` 取消：后台任务取消接口触发 `signal.aborted`，依赖安装子进程树被杀、临时目录
 *   或已写入的目标目录被撤回删除，不留半成品目录。
 */
import { cp, lstat, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { cloneRepo, gitOrThrow, maskRepoUrl } from '@fizz/workspace/git'
import { discardGitPluginPreview, leaseGitPluginPreview, pluginGitUrl } from './plugin-git-preview'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import {
  invalidatePluginModule,
  readPluginManifest
} from '@fizz/plugin/loader'
import type { PluginDescriptor } from '@fizz/plugin'
import { discoverServerPlugins, serverPluginRoots } from './plugin-roots'
import { getCatalogPluginCandidate, isNewerPluginVersion } from './plugin-catalog'
import { syncPluginRootDeps } from './plugin-deps'
import { refreshPluginModels  } from './plugin-models'
import { invalidatePluginRuntime } from './plugin-runtime'
import { validateClientChunks } from './plugin-client-chunks'


export const PLUGIN_INSTALL_STEP_COUNT = 4

const MAX_PACKAGE_BYTES = 20 * 1024 * 1024
const MAX_FILES = 400
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/

export type PluginInstallTaskInput =
  | { source: 'catalog'; pluginId: string; update?: boolean }
  | { source: 'git'; url: string; revision?: string; previewId?: string; update?: boolean }
  | { source: 'upload'; files: Array<{ path?: string; content?: string }>; update?: boolean }

// 同一进程内，校验冲突到回滚完成之间不能让另一个安装任务移走目标目录。
import { beginPluginEdit } from './plugin-lifecycle'

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error('安装已取消')
}

function normalizeRelPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim().replace(/\\/g, '/')
  if (!value || value.startsWith('/') || value.includes('\0')) return null
  const parts = value.split('/')
  if (parts.some((part) => !part || part === '.' || part === '..')) return null
  return parts.join('/')
}

/** 解码并写入临时目录 */
async function writeUploadToDir(
  files: Array<{ path?: string; content?: string }>,
  tempDir: string
): Promise<void> {
  if (!Array.isArray(files) || files.length === 0) throw new Error('没有收到插件文件')
  if (files.length > MAX_FILES) throw new Error(`插件文件过多（上限 ${MAX_FILES} 个）`)

  const decoded: Array<{ rel: string; bytes: Buffer }> = []
  let totalBytes = 0
  for (const item of files) {
    const rel = normalizeRelPath(item.path)
    if (!rel) throw new Error(`非法文件路径：${String(item.path)}`)
    const content = item.content ?? ''
    if (content.length % 4 !== 0 || !BASE64_RE.test(content)) {
      throw new Error(`文件编码不合法：${rel}`)
    }
    const bytes = Buffer.from(content, 'base64')
    totalBytes += bytes.byteLength
    if (totalBytes > MAX_PACKAGE_BYTES) throw new Error('插件包过大（上限 20MB）')
    decoded.push({ rel, bytes })
  }

  for (const { rel, bytes } of decoded) {
    const dest = resolve(tempDir, rel)
    if (dest !== tempDir && !dest.startsWith(tempDir + sep)) throw new Error(`非法文件路径：${rel}`)
    await mkdir(dirname(dest), { recursive: true })
    await writeFile(dest, bytes)
  }
}

async function copyPluginToDir(sourceDir: string, tempDir: string, signal: AbortSignal): Promise<void> {
  await cp(sourceDir, tempDir, {
    recursive: true,
    filter: async (src) => {
      throwIfAborted(signal)
      const rel = relative(sourceDir, src)
      if (!rel) return true
      if (basename(src) === 'node_modules' || basename(src).startsWith('.')) return false
      if ((await lstat(src)).isSymbolicLink()) throw new Error(`插件包不支持符号链接：${rel}`)
      return true
    }
  })
}

/** 装完清缓存并热生效 */
async function refreshAfterInstall(pluginId: string, strict = false): Promise<void> {
  await invalidatePluginRuntime(pluginId, { strict })
  await refreshPluginModels()
}

export async function runPluginInstall(
  input: PluginInstallTaskInput,
  options: { signal: AbortSignal; log: (line: string) => void; replaceId?: string; commit?: () => void }
): Promise<void> {
  const { signal, log } = options
  const rootDir = serverPluginRoots()[0]?.dir
  if (!rootDir) throw new Error('当前部署没有可写的插件目录')
  await mkdir(rootDir, { recursive: true })
  const tempDir = await mkdtemp(join(rootDir, '.install-'))
  let finalDir: string | null = null
  let committed = false
  const backup = `${tempDir}.previous`
  let restoreTo: string | undefined
  let stoppedId: string | undefined
  let edit: ReturnType<typeof beginPluginEdit> | undefined
  let previewLease: ReturnType<typeof leaseGitPluginPreview> | undefined

  const rollback = async (): Promise<void> => {
    edit?.blockMount()
    await rm(tempDir, { recursive: true, force: true }).catch(() => {})
    try {
      if (finalDir) {
        await invalidatePluginRuntime(basename(finalDir), { restart: false })
        await rm(finalDir, { recursive: true, force: true, maxRetries: 3 })
      }
      if (restoreTo) {
        await rename(backup, restoreTo)
        log(`已恢复原插件目录：${restoreTo}`)
      }
    } catch (err) {
      if (restoreTo) log(`自动恢复失败，原目录保留在 ${backup}`)
      throw err
    }
    edit?.allowMount()
    if (stoppedId) await refreshAfterInstall(stoppedId)
  }

  try {
    log('[step:1] 准备并校验插件包')
    throwIfAborted(signal)
    if (input.source === 'catalog') {
      const candidate = await getCatalogPluginCandidate(input.pluginId)
      if (!candidate) throw new Error('找不到这个插件')
      log(`从插件库复制：${candidate.dir}`)
      await copyPluginToDir(candidate.dir, tempDir, signal)
    } else if (input.source === 'git' && input.previewId) {
      previewLease = leaseGitPluginPreview(input.previewId, input.url, input.revision)
      log('使用检测时暂存的插件源码，无需再次克隆仓库')
      await copyPluginToDir(previewLease.dir, tempDir, signal)
    } else if (input.source === 'git') {
      const url = pluginGitUrl(input.url)
      const destDir = await mkdtemp(join(rootDir, '.clone-'))
      try {
        log(`git clone --progress -- ${maskRepoUrl(url)} ${destDir}`)
        const result = await cloneRepo({ url, destDir, signal, onLog: line => log(maskRepoUrl(line)) })
        if (result.code !== 0) throw new Error('Git 克隆失败，请检查仓库地址和安装日志')
        if (input.revision) {
          log('git rev-parse HEAD')
          const revision = (await gitOrThrow(['rev-parse', 'HEAD'], { cwd: destDir, signal })).trim()
          if (revision !== input.revision) throw new Error('仓库在检测后发生变化，请重新检测并确认安装')
        }
        await copyPluginToDir(destDir, tempDir, signal)
      } finally {
        await rm(destDir, { recursive: true, force: true })
      }
    } else {
      log(`收到 ${input.files.length} 个文件，正在写入临时目录…`)
      await writeUploadToDir(input.files, tempDir)
    }

    const { manifest, clientFile } = await readPluginManifest(tempDir)
    await validateClientChunks(clientFile)
    log(`清单校验通过：${manifest.id}@${manifest.version ?? '0.0.0'}`)
    throwIfAborted(signal)
    const id = manifest.id
    if (options.replaceId !== undefined && options.replaceId !== id) {
      throw new Error('插件 ID 与确认覆盖的目录不一致，请重新安装')
    }
    if (/^node_modules$/i.test(id) || id.endsWith('.')) throw new Error('插件目录名不可用')
    const target = join(rootDir, id)
    edit = beginPluginEdit(id)
    const plugins = await discoverServerPlugins({ refresh: true })
    const updating = input.update === true
    if (updating) {
      const current = plugins.find(p => p.id === id && p.dir === target)
      if (!current) throw new Error('插件未安装在可更新目录，请重新读取插件列表')
      if (!isNewerPluginVersion(manifest.version, current.manifest.version)) {
        throw new Error('没有可更新的版本，请刷新插件列表')
      }
      log(`更新插件 ${id}：${current.manifest.version} → ${manifest.version}；保留设置、密钥、存储数据和启停状态`)
    }
    if (plugins.some(p => p.id === id && p.dir !== target)) {
      throw new Error(`其他目录已有同 id 的插件「${id}」，请先卸载再安装`)
    }
    const entry = await lstat(target).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') throw err
      return undefined
    })
    if (updating && !entry) throw new Error('插件目录已变化，请刷新插件列表后重试')
    if (entry) {
      if (!entry.isDirectory() || plugins.some(p => p.dir === target && p.id !== id)) {
        throw new Error(`目标「${id}」不是可覆盖的插件目录`)
      }
      if (!options.replaceId && !updating) throw new Error(`[plugin-conflict:${id}] 插件目录已存在：${target}`)
      throwIfAborted(signal)
      stoppedId = id
      await invalidatePluginRuntime(id, { restart: false })
      throwIfAborted(signal)
      await rename(target, backup)
      restoreTo = target
      log(`已暂存原目录，准备${updating ? '更新' : '全新安装'}：${target}`)
    }

    log('[step:2] 写入插件目录')
    throwIfAborted(signal)
    await rename(tempDir, target)
    finalDir = target
    log(`已写入 ${target}`)

    log('[step:3] 安装 npm 依赖')
    throwIfAborted(signal)
    const deps = manifest.dependencies ?? {}
    const depCount = Object.keys(deps).length
    const depSync = await syncPluginRootDeps({
      rootDir,
      pluginId: manifest.id,
      signal,
      log: (line) => log(line)
    })
    throwIfAborted(signal)
    if (!depSync.ok) {
      if ((depSync as { cancelled?: boolean }).cancelled || signal.aborted) {
        throw new Error('依赖安装已取消')
      }
      throw new Error(`依赖安装失败，已撤回插件：\n${depSync.output}`)
    }
    log(depCount > 0 ? `npm 依赖安装完成（${depCount} 个包）` : '未声明 npm 依赖，无需安装')

    log('[step:4] 校验插件清单')
    throwIfAborted(signal)
    const installed: PluginDescriptor | undefined = (await discoverServerPlugins({ refresh: true })).find(
      (plugin) => plugin.dir === target
    )
    if (!installed) {
      throw new Error('这个插件加载不起来，已撤回：plugin.json 未通过校验')
    }
    await validateClientChunks(installed.clientFile)
    invalidatePluginModule(installed.file)
    throwIfAborted(signal)
    edit.allowMount()
    await refreshAfterInstall(manifest.id, true)
    throwIfAborted(signal)
    options.commit?.()
    committed = true
    if (restoreTo) {
      await rm(backup, { recursive: true, force: true, maxRetries: 3 })
        .catch(() => log(`旧目录清理失败，请手动清理：${backup}`))
    }
    log(updating ? '插件更新完成' : '插件安装完成')
  } catch (err) {
    const cancelled = signal.aborted
    if (!committed) await rollback()
    if (cancelled) log('已撤回安装目录与依赖残留')
    throw err
  } finally {
    edit?.release()
    try {
      if (previewLease) await previewLease.release(committed || signal.aborted)
      else if (input.source === 'git' && input.previewId && signal.aborted) await discardGitPluginPreview(input.previewId)
    } catch (err) {
      // 安装已经提交时不能把缓存删除失败误报成「安装失败，已撤回」。
      log(`暂存包清理失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }
}
