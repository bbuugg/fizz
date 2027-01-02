/**
 * 本地文件管理器的 `BrowserSource`：把 `/api/files/*` 适配成共享浏览器认的形状。
 *
 * 上传分片、文件夹结构、压缩/解压/远程下载这些**本地独有**的动作都在这里；共享层只负责
 * 「建任务、收尾刷新、弹通用弹窗」。
 */
import { toast } from 'sonner'
import type { AgentApi } from '@fizz/agent-client/api'
import { fileToBase64 } from '@fizz/agent-client/api'
import { directoryChanged, downloadJob, runTransfer, transferId } from '@fizz/agent-kit/shared/lib/file-transfer/jobs'
import { registerDownload } from '@fizz/agent-kit/shared/lib/file-transfer/url-downloads'
import { t } from '@fizz/i18n'
import { planUploadChunks } from '@fizz/agent-kit/shared/lib/file-transfer/plan'
import { FM_UPLOAD_CHUNK_BYTES, FM_UPLOAD_INLINE_MAX_BYTES } from '@fizz/workspace/upload'
import type { FmTaskOperation } from '@fizz/workspace'
import { joinFsPath } from '@fizz/agent-kit/features/file-browser/paths'
import type { BrowserSource } from '@fizz/agent-kit/features/file-browser/browser-types'

type FilesApi = AgentApi['files']

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/**
 * 把一个文件落到 `dir/name`：小文件一次性传，大文件切成分片串行传。
 *
 * 分片**必须串行**（服务端无状态：`index === 0` 截断创建、其余追加，并发会静默乱序）。
 * 中途失败就把已经写下的半份文件删掉，别留一个「大小看着像、打开是坏的」残骸。
 */
async function uploadOne(
  api: FilesApi,
  file: File,
  dir: string,
  name: string,
  signal: AbortSignal,
  onSent: (sentBytes: number) => void
): Promise<void> {
  if (file.size <= FM_UPLOAD_INLINE_MAX_BYTES) {
    const dataBase64 = await fileToBase64(file)
    signal.throwIfAborted()
    await api.upload({ dir, name, dataBase64, overwrite: false })
    onSent(file.size)
    return
  }
  const plan = planUploadChunks(file.size, FM_UPLOAD_CHUNK_BYTES)
  const target = joinFsPath(dir, name)
  /** 只在至少一片成功之后才清理：首片 409 时目标文件是用户原来的那个 */
  let written = false
  try {
    for (const part of plan) {
      signal.throwIfAborted()
      const dataBase64 = await fileToBase64(file.slice(part.start, part.end))
      signal.throwIfAborted()
      await api.uploadChunk({
        dir,
        name,
        index: part.index,
        dataBase64,
        totalBytes: file.size,
        last: part.index === plan.length - 1,
        overwrite: false
      })
      written = true
      onSent(part.end)
    }
  } catch (err) {
    if (written) await api.op({ op: 'delete', path: target }).catch(() => undefined)
    throw err
  }
}

export function createLocalBrowserSource(getApi: () => AgentApi | null): BrowserSource {
  /** 取文件管理接口（未连接服务端时抛一句人能读懂的话） */
  const files = (): FilesApi => {
    const api = getApi()
    if (!api) throw new Error(t('还没连上服务端，稍后再试'))
    return api.files
  }

  const enqueue = async (operations: FmTaskOperation[]): Promise<void> => {
    await files().startOperationTask({ taskId: transferId(), operations })
    toast.info(t('已加入后台任务'))
  }

  return {
    key: 'local',
    enqueueOperation: async (operation) => {
      if (operation.op === 'copy' || operation.op === 'move') {
        const { op, paths, to } = operation
        await enqueue(paths.map(path => ({ op, path, to })))
      } else if (operation.op === 'trash' || operation.op === 'delete') {
        const { op, paths } = operation
        await enqueue(paths.map(path => ({ op, path })))
      } else if (operation.op === 'batchRename') {
        await enqueue([operation])
      }
    },
    inspectLink: (path, kind) => getApi()?.fileLink(path, kind) ?? Promise.reject(new Error(t('未连接'))),
    canTrash: true,

    startPath: async () => (await files().roots()).home,

    list: async (dir) => {
      const result = await files().list(dir)
      return {
        path: result.path,
        entries: result.entries,
        truncated: result.truncated
      }
    },

    join: joinFsPath,

    roots: async () => {
      const result = await files().roots()
      return {
        home: result.home,
        drives: result.drives.map((place) => ({
          id: place.id,
          label: place.label,
          path: place.path
        })),
        places: result.places.map((place) => ({
          id: place.id,
          label: place.label,
          path: place.path
        }))
      }
    },

    mkdir: async (parent, name) => {
      await files().op({ op: 'mkdir', parent, name })
    },

    createFile: async (parent, name) => {
      await files().op({ op: 'create', parent, name })
    },

    rename: async (path, name) => {
      await files().op({ op: 'rename', path, name })
    },

    batchRename: async (paths, base) => {
      await enqueue([{ op: 'batchRename', paths, base }])
    },

    remove: async (path, mode) => {
      await files().op({ op: mode === 'trash' ? 'trash' : 'delete', path })
    },

    copy: async (path, destDir) => {
      await files().op({ op: 'copy', path, to: destDir })
    },

    move: async (path, destDir) => {
      await files().op({ op: 'move', path, to: destDir })
    },

    download: async (entries) => {
      const api = files()
      const batchId = transferId()
      await Promise.all(entries.map(async (item) => {
        const name = item.isDir ? `${item.name}.zip` : item.name
        try {
          await downloadJob({ name, source: 'file-manager', remotePath: item.path, batchId },
            (options) => api.download(item.path, name, options))
        } catch (err) {
          toast.error(t('下载「{name}」失败：{reason}', { name: item.name, reason: messageOf(err) }))
        }
      }))
    },

    downloadUrl: async (dir, url, name) => {
      const trimmed = name?.trim()
      try {
        const result = await files().downloadUrl({
          dir,
          url,
          ...(trimmed ? { name: trimmed } : {}),
          taskId: transferId(),
          background: true
        })
        if ('canceled' in result) {
          toast.info(t('已取消下载'))
          return false
        }
        if ('detached' in result) {
          registerDownload(result.taskId, joinFsPath(dir, trimmed || t('链接下载')))
          toast.info(t('已加入文件传输'))
          return false
        }
        toast.success(t('已下载到 {path}', { path: result.paths?.[0] ?? dir }))
        return true
      } catch (err) {
        toast.error(t('下载失败：{reason}', { reason: messageOf(err) }))
        return false
      }
    },

    compress: async (paths, to) => {
      await enqueue([{ op: 'compress', paths, to }])
      return true
    },

    extract: async (archive, to, options) => {
      await enqueue([{ op: 'extract', path: archive, to, ...options }])
      return true
    },

    mediaUrl: (path) => files().mediaUrl(path),

    /**
     * 上传一批本地文件到当前目录。
     *
     * 文件夹上传（`webkitRelativePath`）先把相对路径里的各级目录建出来（`mkdir` 撞名
     * 就当已存在），再逐文件传 —— 目录结构才保得住。进度按**字节**走。
     */
    upload: async (items, dir) => {
      const api = files()
      const batchId = transferId()
      const madeDirs = new Map<string, Promise<unknown>>()
      const results = await Promise.allSettled(items.map((file) => {
        const segments = (file.webkitRelativePath || file.name).split('/').filter(Boolean)
        const name = segments.pop() || file.name
        const targetDir = segments.reduce(joinFsPath, dir)
        return runTransfer({
          source: 'file-manager', kind: 'upload', name, batchId, size: file.size,
          remotePath: joinFsPath(targetDir, name),
          run: async (signal, report) => {
            let parent = dir
            for (const segment of segments) {
              signal.throwIfAborted()
              const next = joinFsPath(parent, segment)
              if (!madeDirs.has(next)) {
                madeDirs.set(next, api.op({ op: 'mkdir', parent, name: segment }).catch(() => {
                  // 目录可能已经存在；由写入接口确认。失败的 mkdir 不能阻止重试。
                  madeDirs.delete(next)
                }))
              }
              await madeDirs.get(next)
              parent = next
            }
            signal.throwIfAborted()
            await uploadOne(api, file, targetDir, name, signal, report)
            directoryChanged(targetDir)
            if (targetDir !== dir) directoryChanged(dir)
          }
        })
      }))
      const ok = results.filter((r) => r.status === 'fulfilled' && r.value === 'done').length
      const failed = results.find((r) => r.status === 'rejected')
      if (ok) toast.success(t('已上传 {count} 个文件', { count: ok }))
      if (failed) toast.error(messageOf(failed.reason))
    }
  }
}
