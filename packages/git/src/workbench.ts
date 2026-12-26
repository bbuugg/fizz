/** Git 工作台：只读比较、真实父链、冲突阶段与服务端生成的块级 patch。所有执行器均可注入。 */
import { createHash } from 'node:crypto'
import { parseNumstatZ } from './change-stats'
import { isSafeRev, parseLogOutput, type GitExec, type GitRun } from './git-panel'
import type { GitWorkbenchAction, GitWorkbenchQuery, GitWorkbenchResult, GitOperationState } from './workbench-types'
import type { GitCommitFileStat, GitLineStat } from './types'
import { gitImageMime, readGitImageDiff } from './image-diff'

const LIMIT = 400_000
const MAX_UNTRACKED_BYTES = 1024 * 1024
const SEP = '\x1f'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export function assertGitPath(path: string): void {
  if (!path || path.startsWith('-') || path.startsWith('/') || /^[A-Za-z]:/.test(path) || /[\0\r\n]/.test(path) || path.split(/[\\/]/).some((part) => part === '..' || part.toLowerCase() === '.git')) {
    throw new Error('只能操作仓库内的普通相对路径')
  }
}
export interface GitFileBackend {
  join(...parts: string[]): string
  readFile(path: string, opts?: { maxBytes?: number }): Promise<Buffer>
  writeFile(path: string, content: string, opts?: { atomic?: boolean }): Promise<void>
  remove(path: string, opts?: { force?: boolean }): Promise<void>
  stat?(path: string): Promise<{ type: string; size: number } | null>
  readDir?(path: string): Promise<{ name: string; type: string }[]>
}
function checked(result: GitRun): string {
  if (!result.ok) throw new Error(result.stderr || result.stdout || 'Git operation failed')
  return result.stdout
}
export async function gitOperationState(root: string, exec: GitExec): Promise<GitOperationState> {
  const conflicts = checked(await exec(root, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean)
  // rev-parse --git-path 正确认识 linked worktree 的专属状态；用 git 的 refs 判断，不读本机远端路径。
  for (const [operation, ref] of [['merge', 'MERGE_HEAD'], ['cherry-pick', 'CHERRY_PICK_HEAD'], ['revert', 'REVERT_HEAD']] as const) {
    if ((await exec(root, ['rev-parse', '--verify', '--quiet', ref])).ok) return { operation, conflicts }
  }
  const rebase = await exec(root, ['status', '--porcelain=v2', '--branch'])
  // rebase 时 HEAD 分离；REBASE_HEAD 在冲突和 edit 暂停时存在。
  // 注意 git 在 rebase 成功结束后仍会留下 REBASE_HEAD（指向最后一个被应用的提交），
  // 只看 REBASE_HEAD 会把陈旧的残留误判成「rebase 进行中」，必须同时确认 HEAD 确实处于分离状态。
  const detached = /^# branch\.head \(detached\)$/m.test(rebase.stdout)
  if (detached && (await exec(root, ['rev-parse', '--verify', '--quiet', 'REBASE_HEAD'])).ok) return { operation: 'rebase', conflicts }
  return { operation: null, conflicts }
}
async function commitId(root: string, ref: string, exec: GitExec): Promise<string> {
  if (!isSafeRev(ref)) throw new Error('提交引用不合法')
  const value = checked(await exec(root, ['rev-parse', '--verify', `${ref}^{commit}`])).trim()
  if (!/^[a-f0-9]{40,64}$/.test(value)) throw new Error('提交引用不合法')
  return value
}
export function parseWorkbenchLog(output: string) {
  return output.split('\n').filter(Boolean).map((line) => {
    const fields = line.split(SEP)
    const commit = parseLogOutput(fields.slice(0, 7).join(SEP))[0]
    const committer = fields[9] ?? ''
    const committerEmail = fields[10] ?? ''
    return {
      ...commit,
      ...(committer ? { committer } : {}),
      ...(committerEmail ? { committerEmail } : {}),
      parents: (fields[7] ?? '').split(' ').filter(Boolean),
      refs: (fields[8] ?? '').split(', ').filter(Boolean)
    }
  }).filter((commit) => commit.hash)
}
/**
 * `--name-status -z` 给状态与路径，`--numstat -z` 给增删行；按路径（重命名取新路径）合并。
 *
 * `stats` 缺省时仍是 0/0（纯解析调用方不取行数）；numstat 命令失败时传空 map，
 * 文件清单照常返回 —— 行数是补充信息，不能让整个工作台文件列表挂掉。
 */
export function parseWorkbenchFiles(output: string, stats?: Map<string, GitLineStat>): GitCommitFileStat[] {
  const values = output.split('\0')
  const files: GitCommitFileStat[] = []
  for (let i = 0; i < values.length && values[i];) {
    const status = values[i++]
    const first = values[i++]
    const renamed = /^[RC]/.test(status)
    const path = renamed ? values[i++] : first
    if (!path) continue
    const stat = stats?.get(path)
    files.push({
      status: status[0],
      path,
      ...(renamed ? { oldPath: first } : {}),
      insertions: stat?.insertions ?? 0,
      deletions: stat?.deletions ?? 0,
      binary: stat?.binary ?? false
    })
  }
  return files
}
export function selectGitHunk(diff: string, index: number): string {
  if (!Number.isInteger(index) || index < 0 || (diff.match(/^diff --git /gm)?.length ?? 0) !== 1 || /^(?:rename |copy |new file mode|deleted file mode|GIT binary patch)/m.test(diff)) throw new Error('此差异不支持块级暂存')
  const at = [...diff.matchAll(/^@@ .*@@.*$/gm)]
  if (!at[index]) throw new Error('差异块不存在')
  const header = diff.slice(0, at[0].index)
  const body = diff.slice(at[index].index, at[index + 1]?.index ?? diff.length)
  return header + body.replace(/\n*$/, '\n')
}
async function conflictContent(root: string, path: string, exec: GitExec, backend: GitFileBackend) {
  assertGitPath(path)
  const entries = checked(await exec(root, ['ls-files', '-u', '-z', '--', path]))
  if (!entries) throw new Error('此文件已不再冲突，请刷新')
  const read = async (stage: number) => {
    if (!new RegExp(` ${stage}\\t`).test(entries)) return null
    return checked(await exec(root, ['show', `:${stage}:${path}`]))
  }
  const [base, ours, theirs] = await Promise.all([read(1), read(2), read(3)])
  let result = ''
  try { result = (await backend.readFile(backend.join(root, path), { maxBytes: LIMIT + 1 })).toString('utf8') } catch { /* modify/delete 的一边可能不存在。 */ }
  const values = [base ?? '', ours ?? '', theirs ?? '', result]
  const binary = values.some((text) => text.includes('\0') || text.includes('\ufffd') || text.length > LIMIT) || /^120000 /m.test(entries)
  return { path, base: base ?? '', ours: ours ?? '', theirs: theirs ?? '', result, fingerprint: digest(entries + '\0' + result), binary, oursDeleted: ours === null, theirsDeleted: theirs === null }
}
export async function readGitWorkbench(root: string, query: GitWorkbenchQuery, exec: GitExec, backend: GitFileBackend): Promise<GitWorkbenchResult> {
  if (query.path) assertGitPath(query.path)
  if (query.view === 'image') return { imageDiff: await readGitImageDiff(root, query, exec, backend) }
  if (query.view === 'state') return { state: await gitOperationState(root, exec) }
  if (query.view === 'conflict') return { conflict: await conflictContent(root, query.path ?? '', exec, backend) }
  if (query.view === 'reflog') {
    const raw = checked(await exec(root, ['reflog', '-n', '100', `--format=%H${SEP}%gD${SEP}%gs`]))
    return { reflog: raw.split('\n').filter(Boolean).map((line) => { const [hash, selector, subject] = line.split(SEP); return { hash, selector, subject } }) }
  }
  if (query.view === 'log') {
    const skip = Math.max(0, Math.min(1_000_000, Number(query.skip) || 0))
    const args = ['log', '--topo-order', '-n', '51', `--skip=${Math.trunc(skip)}`, `--format=%H${SEP}%h${SEP}%an${SEP}%aI${SEP}%s${SEP}%ae${SEP}%cI${SEP}%P${SEP}%D${SEP}%cn${SEP}%ce`]
    if (query.search) args.push('--fixed-strings', `--grep=${query.search.slice(0, 300)}`)
    if (query.author) args.push(`--author=${query.author.slice(0, 200)}`)
    if (query.since) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(query.since)) throw new Error('日期格式不合法')
      args.push(`--since=${query.since}`)
    }
    if (query.from) args.push(await commitId(root, query.from, exec))
    else args.push('--all')
    args.push('--', ...(query.path ? [query.path] : []))
    const result = await exec(root, args)
    if (!result.ok) {
      if (!(await exec(root, ['rev-parse', '--verify', 'HEAD'])).ok) return { commits: [], hasMore: false }
      throw new Error(result.stderr)
    }
    const commits = parseWorkbenchLog(result.stdout)
    return { commits: commits.slice(0, 50), hasMore: commits.length > 50 }
  }
  // --ignore-cr-at-eol：CRLF 文件只加一行（或工作区 LF / 库内 CRLF）时不把整文件报成替换；numstat 同步生效
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-cr-at-eol', '-U20', '-M']
  let comparedTo = ''
  if (query.view === 'compare') {
    const from = query.from === 'EMPTY_TREE' ? checked(await exec(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })).trim() : await commitId(root, query.from || 'HEAD', exec)
    comparedTo = await commitId(root, query.to || 'HEAD', exec)
    args.push(from, comparedTo)
  } else if (query.staged) args.push('--cached')
  if (query.ignoreWhitespace) args.push('--ignore-all-space')
  if (!query.path) {
    // `-U20` 只服务于 patch；带进 --numstat 会让它把整段 diff 也吐出来，大提交白白多读一遍。
    // 两条只读命令并行；numstat 失败按空 map 处理，文件清单照常返回（行数只是补充信息）。
    const statArgs = args.filter((arg) => arg !== '-U20')
    const [nameStatus, numstat] = await Promise.all([
      exec(root, [...statArgs, '--name-status', '-z', '--']),
      exec(root, [...statArgs, '--numstat', '-z', '--']).catch(() => ({ ok: false, stdout: '', stderr: '' }))
    ])
    const files = parseWorkbenchFiles(checked(nameStatus), numstat.ok ? parseNumstatZ(numstat.stdout) : undefined)
    if (query.view === 'compare' && /^(?:stash@\{\d+\}|refs\/stash)$/.test(query.to ?? '')) {
      // stash -u 的新图片在第三父提交；主树 diff 看不见它们，但图片比较同样需要入口。
      const parents = checked(await exec(root, ['show', '-s', '--format=%P', comparedTo])).trim().split(' ')
      const untracked = parents[2]
      if (untracked && /^[a-f0-9]{40,64}$/.test(untracked)) {
        const paths = checked(await exec(root, ['ls-tree', '-r', '--name-only', '-z', untracked])).split('\0')
        for (const path of paths) if (gitImageMime(path) && !files.some(file => file.path === path)) {
          files.push({ path, status: 'A', insertions: 0, deletions: 0, binary: true })
        }
      }
    }
    return { files: files.slice(0, 2000), truncated: files.length > 2000 }
  }
  let diff = checked(await exec(root, [...args, '--', query.path]))
  if (!diff && !query.staged && !(await exec(root, ['ls-files', '--error-unmatch', '--', query.path])).ok) {
    diff = await untrackedDiff(root, query.path, backend)
  }
  return { diff: diff.length > LIMIT ? '' : diff, truncated: diff.length > LIMIT, fingerprint: digest(diff) }
}
async function untrackedDiff(root: string, path: string, backend: GitFileBackend): Promise<string> {
  const buf = await backend.readFile(backend.join(root, path), { maxBytes: MAX_UNTRACKED_BYTES }).catch(() => null)
  if (!buf || buf.includes(0)) return ''
  const lines = buf.toString('utf8').split(/\r?\n/)
  if (lines.length && lines[lines.length - 1] === '') lines.pop()
  const head = [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`].join('\n')
  return `${head}\n${lines.map((line) => `+${line}`).join('\n')}\n`
}
export async function writeGitWorkbench(root: string, action: GitWorkbenchAction, exec: GitExec, backend: GitFileBackend): Promise<string> {
  const command = async (args: string[], input?: string) => checked(await exec(root, args, { input }))
  switch (action.action) {
    case 'fetch': {
      if (action.remote || action.branch) {
        const remote = (action.remote ?? '').trim()
        const branch = (action.branch ?? '').trim()
        if (!remote || !branch) throw new Error('缺少远端或分支名')
        if (remote.startsWith('-') || /\s/.test(remote) || branch.startsWith('-') || /\s/.test(branch)) {
          throw new Error('远端名或分支名不合法')
        }
        // 只抓取这一条远端分支：显式 refspec 与远端跟踪分支一一对应，+ 允许远端强推后的更新
        return command(['fetch', '--progress', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`])
      }
      return command(['fetch', '--all', '--prune', '--progress'])
    }
    case 'amend': {
      if (!action.message?.trim()) throw new Error('提交信息不能为空')
      return command(['commit', '--amend', '-m', action.message])
    }
    case 'merge': case 'rebase': case 'cherry-pick': case 'revert': {
      const ref = await commitId(root, action.ref, exec)
      const parents = checked(await exec(root, ['show', '-s', '--format=%P', ref])).trim().split(' ').filter(Boolean)
      if ((action.action === 'revert' || action.action === 'cherry-pick') && parents.length > 1 && (!action.mainline || action.mainline > parents.length || !Number.isInteger(action.mainline))) throw new Error('合并提交必须选择主线父提交')
      const args = action.action === 'merge' ? ['merge', '--no-edit', ref] : action.action === 'rebase' ? ['rebase', ref] : [action.action, ...(action.action === 'revert' ? ['--no-edit'] : []), ...(parents.length > 1 ? ['-m', String(action.mainline)] : []), ref]
      return command(['-c', 'core.editor=true', '-c', 'sequence.editor=true', ...args])
    }
    case 'operation': {
      const state = await gitOperationState(root, exec)
      if (state.operation !== action.operation || !['continue', 'abort'].includes(action.command)) throw new Error('仓库操作状态已经变化，请刷新')
      if (state.conflicts.length && action.command === 'continue') throw new Error('请先解决全部冲突')
      return command(['-c', 'core.editor=true', '-c', 'sequence.editor=true', action.operation, `--${action.command}`])
    }
    case 'apply-hunk': {
      assertGitPath(action.path)
      const result = await readGitWorkbench(root, { view: 'diff', path: action.path, staged: action.staged }, exec, backend)
      if (result.truncated || result.fingerprint !== action.fingerprint) throw new Error('差异已经变化，请刷新后重试')
      const patch = selectGitHunk(result.diff ?? '', action.hunk)
      // --ignore-cr-at-eol 产出的上下文行不带 \r，匹配时忽略行尾空白；上下文行本体仍按索引原样保留
      const args = ['apply', '--cached', ...(action.staged ? ['--reverse'] : []), '--whitespace=nowarn', '--ignore-whitespace', '-']
      await command(['apply', '--check', '--cached', ...(action.staged ? ['--reverse'] : []), '--whitespace=nowarn', '--ignore-whitespace', '-'], patch)
      return command(args, patch)
    }
    case 'resolve-conflict': {
      const conflict = await conflictContent(root, action.path, exec, backend)
      if (conflict.binary) throw new Error('二进制、符号链接或过大文件不能在文本合并器中保存')
      if (conflict.fingerprint !== action.fingerprint) throw new Error('冲突文件已经变化，请重新打开')
      if (action.content.length > LIMIT || /^(<{7}|={7}|>{7}|\|{7})(?: |$)/m.test(action.content)) throw new Error('结果过大或仍含冲突标记')
      const abs = backend.join(root, action.path)
      if (action.delete) await backend.remove(abs, { force: true })
      else await backend.writeFile(abs, action.content, { atomic: true })
      return command(['add', '-A', '--', action.path])
    }
  }
}
