/**
 * 本地文件管理器的 `BrowserSource`：把 `/api/files/*` 适配成共享浏览器认的形状。
 *
 * 上传分片、文件夹结构、压缩/解压/远程下载这些**本地独有**的动作都在这里；共享层只负责
 * 「建任务、收尾刷新、弹通用弹窗」。
 */
import { toast } from 'sonner'
import type { AgentApi } from '@fizz/agent-client/api'
import { fileToBase64 } from '@fizz/agent-client/api'
import { planUploadChunks } from '@fizz/agent-kit/shared/lib/file-transfer/plan'
import { FM_UPLOAD_CHUNK_BYTES, FM_UPLOAD_INLINE_MAX_BYTES } from '@fizz/contracts/agent-api'
import { joinFsPath } from '@fizz/agent-kit/features/file-browser/paths'
import type { BrowserSource } from '@fizz/agent-kit/features/file-browser/browser-types'

type FilesApi = AgentApi['files']

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 远程下载的后台任务 id（`crypto.randomUUID` 在 file:// 下可能没有） */
let taskSeq = 0
function newDownloadTaskId(): string {
  const uuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.()
  return `download-${uuid ?? `${Date.now()}-${++taskSeq}`}`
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
  onSent: (sentBytes: number) => void
): Promise<void> {
  if (file.size <= FM_UPLOAD_INLINE_MAX_BYTES) {
    await api.upload({ dir, name, dataBase64: await fileToBase64(file), overwrite: false })
    onSent(file.size)
    return
  }
  const plan = planUploadChunks(file.size, FM_UPLOAD_CHUNK_BYTES)
  const target = joinFsPath(dir, name)
  /** 只在至少一片成功之后才清理：首片 409 时目标文件是用户原来的那个 */
  let written = false
  try {
    for (const part of plan) {
      const dataBase64 = await fileToBase64(file.slice(part.start, part.end))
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
    if (!api) throw new Error('还没连上服务端，稍后再试')
    return api.files
  }

  return {
    key: 'local',
    canTrash: true,
    uploadProgress: true,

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
      await files().op({ op: 'batchRename', paths, base })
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
      for (const item of entries) {
        try {
          await files().download(item.path, item.isDir ? `${item.name}.zip` : item.name)
        } catch (err) {
          toast.error(`下载「${item.name}」失败：${messageOf(err)}`)
          return
        }
      }
    },

    downloadUrl: async (dir, url, name) => {
      const trimmed = name?.trim()
      try {
        const result = await files().downloadUrl({
          dir,
          url,
          ...(trimmed ? { name: trimmed } : {}),
          taskId: newDownloadTaskId()
        })
        if ('canceled' in result) {
          toast.info('已取消下载')
          return false
        }
        if ('detached' in result) {
          toast.info('已转到后台下载，进度见状态栏')
          return false
        }
        toast.success(`已下载到 ${result.paths?.[0] ?? dir}`)
        return true
      } catch (err) {
        toast.error(`下载失败：${messageOf(err)}`)
        return false
      }
    },

    compress: async (paths, to) => {
      const result = await files().op({ op: 'compress', paths, to })
      toast.success(
        result.skipped
          ? `已压缩 ${paths.length} 项（跳过 ${result.skipped} 项：太大或超数量上限）`
          : `已压缩 ${paths.length} 项`
      )
      return true
    },

    extract: async (archive, to) => {
      const result = await files().op({ op: 'extract', path: archive, to })
      toast.success(result.message ?? '已解压')
      return true
    },

    mediaUrl: (path) => files().mediaUrl(path),

    /**
     * 上传一批本地文件到当前目录。
     *
     * 文件夹上传（`webkitRelativePath`）先把相对路径里的各级目录建出来（`mkdir` 撞名
     * 就当已存在），再逐文件传 —— 目录结构才保得住。进度按**字节**走。
     */
    upload: async (items, dir, report) => {
      let sent = 0
      const failures: string[] = []
      let ok = 0
      /** 已经确认存在的目录（含服务端回「已存在」的） */
      const madeDirs = new Set<string>([dir])
      for (const file of items) {
        try {
          const relative =
            (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
          const segments = relative.split('/').filter(Boolean)
          const name = segments.pop() || file.name
          let targetDir = dir
          for (const segment of segments) {
            const next = joinFsPath(targetDir, segment)
            if (!madeDirs.has(next)) {
              try {
                await files().op({ op: 'mkdir', parent: targetDir, name: segment })
              } catch {
                /* 已存在：直接用它 */
              }
              madeDirs.add(next)
            }
            targetDir = next
          }
          await uploadOne(files(), file, targetDir, name, (bytes) => report?.(sent + bytes))
          sent += file.size
          report?.(sent)
          ok++
        } catch (err) {
          failures.push(`${file.name}：${messageOf(err)}`)
        }
      }
      if (ok) toast.success(`已上传 ${ok} 个文件`)
      if (failures.length) toast.error(failures[0])
    }
  }
}
