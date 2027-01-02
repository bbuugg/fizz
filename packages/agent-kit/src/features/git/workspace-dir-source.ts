/**
 * Git 目录映射的目录选择器数据源：只浏览**当前工作区内**的目录，
 * 路径一律是相对工作区根的 POSIX 路径（根为 `''`）。
 *
 * 为什么不复用 `useDirectoryPicker`：
 * - 那套走 `GET /api/fs/dirs` + 桌面端系统框，返回的是**本机绝对路径**；
 *   目录映射只认工作区内相对路径，且远端工作区的目录根本不在本机磁盘上；
 * - `listWorkspaceFiles` 是 `WorkspaceBackend` 的统一入口（本地 fs / 远端 SFTP 同一口径），
 *   服务端 `resolve` 自带越界校验，浏览器拿到的条目路径天然就是相对路径。
 *
 * 不提供 `mkdir`：映射登记的是**已存在的 git 仓库根**，新建空目录没有意义，
 * 而且 `workspace.json` 保存后服务端还会用 `rev-parse --show-toplevel` 现校验。
 */
import type { AgentApi } from '@fizz/agent-client/api'
import type { DirPickerSource } from '@fizz/agent-kit/shared/components/ServerDirPicker'

/** 工作区相对路径的上级；根（`''` / `'.'`）没有上级。 */
export function workspaceDirParent(path: string): string | null {
  const normalized = normalizeWorkspaceDirPath(path)
  if (!normalized) return null
  const slash = normalized.lastIndexOf('/')
  return slash < 0 ? '' : normalized.slice(0, slash)
}

/** 归一化目录选择器给出的路径：统一 '/'、去前导 './' 与尾随 '/'；根统一为 `''`。 */
export function normalizeWorkspaceDirPath(path: string): string {
  const normalized = path
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '')
  return normalized === '.' ? '' : normalized
}

export function workspaceDirSource(api: AgentApi, workspaceId: string): DirPickerSource {
  return {
    list: async (dir) => {
      const path = normalizeWorkspaceDirPath(dir)
      const result = await api.listWorkspaceFiles(workspaceId, path)
      return {
        path,
        parent: workspaceDirParent(path),
        entries: result.entries
          .filter((entry) => entry.type === 'dir')
          .map((entry) => ({
            name: entry.name,
            path: normalizeWorkspaceDirPath(entry.path)
          }))
      }
    }
  }
}
