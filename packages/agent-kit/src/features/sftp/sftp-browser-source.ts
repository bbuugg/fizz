/**
 * SFTP 面板的 `BrowserSource`：把 `/api/sftp/*` 适配成共享浏览器认的形状。
 *
 * ## 与本地不同的三处（都是服务端能力决定的，不是偷懒）
 *
 * - **预览走有界分片读取**；仍不提供编辑 / 压缩 / 解压 / 新建空文件 / 回收站 /
 *   批量重命名。共享层按「方法不存在」自动隐藏这些入口。
 * - **删除即永久**：SFTP 没有回收站，`canTrash` 不设。
 * - **上传进度归传输徽标**：`runUpload` 的进度在状态栏，不往面板底部再画一条。
 */
import { t } from '@fizz/i18n'
import { toast } from 'sonner'
import type { AgentApi } from '@fizz/agent-client/api'
import { runDownload, runUpload } from '@fizz/agent-kit/shared/lib/file-transfer/engine'
import { createBlobSink } from '@fizz/agent-kit/shared/lib/file-transfer/sink'
import { joinSftpPath, normalizeSftpPath } from '@fizz/agent-kit/shared/lib/sftp-path'
import { dirOf, nameOf } from '@fizz/agent-kit/features/file-browser/paths'
import { createSftpPreviewSource } from './sftp-preview'
import type { SftpEntry } from '@fizz/workspace'
import type { SshHostConfig } from '@fizz/workspace/host-types'
import type {
  BrowserEntry,
  BrowserSource
} from '@fizz/agent-kit/features/file-browser/browser-types'

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 远端目录项 → 共享条目（`isSymlink` 映射成 `isLink`，隐藏按点开头推断） */
function toEntry(entry: SftpEntry): BrowserEntry {
  return {
    name: entry.name,
    path: entry.path,
    isDir: entry.isDir,
    size: entry.size,
    mtime: entry.mtime,
    isLink: entry.isSymlink === true,
    linkInfo: entry.linkInfo,
    hidden: entry.name.startsWith('.'),
    mode: entry.mode,
    uid: entry.uid,
    gid: entry.gid
  }
}

/** ssh2 的 readdir 会把 `.` / `..` 一起返回，界面上不能出现这两行 */
function isDotEntry(name: string): boolean {
  return name === '.' || name === '..'
}

export function createSftpBrowserSource(
  host: SshHostConfig,
  getApi: () => AgentApi | null
): BrowserSource {
  const api = (): AgentApi => {
    const client = getApi()
    if (!client) throw new Error(t('还没连上服务端，稍后再试'))
    return client
  }

  const realpath = async (): Promise<string> => {
    try {
      return normalizeSftpPath(await api().sftpRealpath(host.id))
    } catch {
      return '/'
    }
  }

  /** 递归下载整个远端文件夹（逐文件走 `runDownload` + blob sink，浏览器不能一次存目录） */
  const downloadDir = async (entry: BrowserEntry): Promise<void> => {
    const count = { ok: 0, fail: 0, skipped: 0 }
    const walk = async (remotePath: string, relPrefix: string): Promise<void> => {
      let list: SftpEntry[]
      try {
        list = (await api().sftpList(host.id, remotePath)).entries
      } catch (err) {
        count.fail += 1
        toast.error(t('读取 {path} 失败：{reason}', { path: relPrefix || remotePath, reason: messageOf(err) }))
        return
      }
      for (const child of list) {
        if (isDotEntry(child.name)) continue
        if (child.isSymlink) {
          count.skipped++
          continue
        }
        const rel = relPrefix ? `${relPrefix}/${child.name}` : child.name
        if (child.isDir) {
          await walk(child.path, rel)
          continue
        }
        const flatName = `${entry.name}-${rel.replace(/\//g, '_')}`
        const outcome = await runDownload({
          hostId: host.id,
          hostLabel: host.name,
          path: child.path,
          name: flatName,
          size: child.size,
          sink: async () => createBlobSink(flatName)
        })
        if (outcome === 'done') count.ok += 1
        else count.fail += 1
      }
    }
    toast.info(t('开始下载文件夹「{name}」…', { name: entry.name }))
    await walk(entry.path, '')
    if (count.skipped) toast.info(`${t('目录下载已跳过符号链接')}：${count.skipped}`)
    if (count.ok) toast.success(t('文件夹「{name}」已下载 {count} 个文件', { name: entry.name, count: count.ok }))
    else if (!count.fail && !count.skipped) toast.info(t('文件夹「{name}」是空的', { name: entry.name }))
  }

  const source: BrowserSource = {
    key: `sftp:${host.id}`,
    inspectLink: (path, kind) => api().fileLink(path, kind, { hostId: host.id }),

    startPath: realpath,

    list: async (dir) => {
      const result = await api().sftpList(host.id, dir)
      return {
        path: result.path,
        entries: result.entries.filter((entry) => !isDotEntry(entry.name)).map(toEntry)
      }
    },

    join: joinSftpPath,

    home: realpath,

    mkdir: async (parent, name) => {
      await api().sftpMkdir(host.id, joinSftpPath(parent, name))
    },

    rename: async (path, name) => {
      await api().sftpRename(host.id, path, joinSftpPath(dirOf(path), name))
    },

    remove: async (path) => {
      await api().sftpRemove(host.id, path)
    },

    copy: async (path, destDir) => {
      await api().sftpCopy(host.id, path, joinSftpPath(destDir, nameOf(path)))
    },

    move: async (path, destDir) => {
      await api().sftpMove(host.id, path, joinSftpPath(destDir, nameOf(path)))
    },

    download: async (entries) => {
      for (const entry of entries) {
        if (entry.isLink && entry.linkInfo?.isDir) {
          toast.info(t('请打开链接目标后再下载目录'))
          continue
        }
        if (entry.isDir) {
          await downloadDir(entry)
          continue
        }
        await runDownload({
          hostId: host.id,
          hostLabel: host.name,
          path: entry.path,
          name: entry.name,
          size: entry.size
        })
      }
    },

    /**
     * 上传本地文件（逐文件串行）。
     *
     * ⚠️ `runUpload` 只认 `file.name`，会把文件夹拍平；这里先按 `webkitRelativePath`
     * 逐级 `sftpMkdir`，再把文件传进对应目录 —— 与本地文件管理器保持同一套目录结构。
     */
    upload: async (items, dir) => {
      const madeDirs = new Set<string>([normalizeSftpPath(dir)])
      for (const file of items) {
        try {
          const relative =
            (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
          const segments = relative.split('/').filter(Boolean)
          segments.pop()
          let targetDir = normalizeSftpPath(dir)
          for (const segment of segments) {
            const next = joinSftpPath(targetDir, segment)
            if (!madeDirs.has(next)) {
              try {
                await api().sftpMkdir(host.id, next)
              } catch {
                /* 已存在：直接用它 */
              }
              madeDirs.add(next)
            }
            targetDir = next
          }
          await runUpload({ file, hostId: host.id, hostLabel: host.name, dir: targetDir })
        } catch (err) {
          toast.error(t('上传「{name}」失败：{reason}', { name: file.name, reason: messageOf(err) }))
        }
      }
    }
  }
  source.preview = createSftpPreviewSource(host.id, getApi, (entries) => source.download!(entries))
  return source
}
