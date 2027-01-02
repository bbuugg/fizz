/**
 * 源代码管理列表的行数：暂存 / 更改各跑一条 numstat，不为每个已跟踪文件拉整份 diff。
 * 命令仍经 GitExec，未跟踪原文经 WorkspaceBackend，本地与 SSH 使用同一条数据链路。
 */
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import { git, type GitExec } from './git-panel'
import type { GitChange, GitLineStat } from './types'

/** 新仓库可能有成千上万未跟踪文件；列表统计不能无界读盘 / SFTP。超限留空而非伪造零行。 */
const MAX_UNTRACKED_FILES = 100
const MAX_FILE_BYTES = 1024 * 1024
const MAX_TOTAL_BYTES = 8 * MAX_FILE_BYTES

/**
 * `--numstat -z`：普通记录为 ins TAB del TAB path NUL；重命名为 ins TAB del TAB NUL old NUL new NUL。
 * 不按换行、箭头或花括号拆路径，避免把真实文件名误当成 Git 的显示缩写。
 */
export function parseNumstatZ(stdout: string): Map<string, GitLineStat> {
  const records = stdout.split('\0')
  const stats = new Map<string, GitLineStat>()
  for (let index = 0; index < records.length; index += 1) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[index] ?? '')
    if (!match) continue
    const [, ins, del] = match
    let path = match[3]
    if (!path) {
      // 空路径列只标记重命名 / 复制；紧随其后的两段分别是旧路径和新路径。
      path = records[index + 2]
      index += 2
    }
    if (!path) continue
    const binary = ins === '-' || del === '-'
    stats.set(path, {
      insertions: binary ? 0 : Number(ins),
      deletions: binary ? 0 : Number(del),
      binary
    })
  }
  return stats
}

export async function addChangeStats(
  root: string,
  changes: readonly GitChange[],
  { exec, prefix = '', backend }: { exec?: GitExec; prefix?: string; backend?: WorkspaceBackend } = {}
): Promise<GitChange[]> {
  if (changes.length === 0) return []
  const load = async (staged: boolean): Promise<Map<string, GitLineStat>> => {
    const needed = changes.some((change) => staged
      ? change.index !== '.' && change.index !== '?'
      : change.index !== '?' && change.worktree !== '.')
    if (!needed) return new Map()
    try {
      const result = await git(root, [
        'diff', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', '--ignore-cr-at-eol',
        ...(staged ? ['--cached'] : []), '--', ...(prefix ? [`:(literal)${prefix}`] : [])
      ], exec)
      return result.ok ? parseNumstatZ(result.stdout) : new Map()
    } catch {
      // 统计是补充信息；文件消失 / 命令失败不能让整个状态面板不可用。
      return new Map()
    }
  }
  const [indexStats, worktreeStats] = await Promise.all([load(true), load(false)])
  const result = changes.map((change) => ({
    ...change,
    ...(indexStats.has(change.path) ? { indexStat: indexStats.get(change.path)! } : {}),
    ...(worktreeStats.has(change.path) ? { worktreeStat: worktreeStats.get(change.path)! } : {})
  }))
  if (!backend) return result

  const untracked = result.filter((change) => change.index === '?').slice(0, MAX_UNTRACKED_FILES)
  let next = 0
  let reservedBytes = 0
  // 最多四条文件读取链路，避免对远端 SFTP 一次发出几千个请求。
  await Promise.all(Array.from({ length: Math.min(4, untracked.length) }, async () => {
    while (next < untracked.length) {
      const change = untracked[next++]!
      try {
        const path = backend.join(root, change.path)
        const stat = await backend.stat(path)
        if (!stat || stat.type !== 'file' || stat.size > MAX_FILE_BYTES || reservedBytes + stat.size > MAX_TOTAL_BYTES) continue
        reservedBytes += stat.size
        const bytes = await backend.readFile(path, { maxBytes: MAX_FILE_BYTES })
        if (bytes.includes(0)) {
          change.worktreeStat = { insertions: 0, deletions: 0, binary: true }
        } else {
          // Git 按 LF 计行，非空且最后没有 LF 的尾行也算一行；空文件是零行。
          let insertions = 0
          for (const byte of bytes) if (byte === 10) insertions += 1
          if (bytes.length > 0 && bytes[bytes.length - 1] !== 10) insertions += 1
          change.worktreeStat = { insertions, deletions: 0, binary: false }
        }
      } catch {
        // 文件可能在 status 与读取之间被删除 / 改名；保留文件行，不伪造统计。
      }
    }
  }))
  return result
}
