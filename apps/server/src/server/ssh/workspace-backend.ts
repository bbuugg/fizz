/**
 * 工作区后端的**远端实现**：Agent 的读写 / 搜索 / 查找 / 命令全部发到 SSH 主机上。
 *
 * 组成：
 * - 文件元信息与读写走 `SftpService`（分片池很成熟，不改它）；
 * - 搜索 / 查找 / 命令走 `RemoteExecService`（一条命令一个 channel），
 *   命令构造与输出解析在 `remote-search-parse.ts` / `remote-command.ts`；
 * - 忽略规则从远端 `<root>/.gitignore` 经 SFTP 读取，按 `mtime:size` 缓存，
 *   与本地 `createIgnoreChecker` 共用 `parseGitignore` + `createIgnoreMatcher`。
 *
 * 与本地后端的语义对齐点（模型看不到「本地 / 远端」的差异）：
 * - 路径一律相对工作区根，越界抛错（`resolveInsidePosix`）；
 * - 搜索的 `hits` / `context` 形状、单行 200 字符截断、`maxResults` 逐行计数；
 * - 查找返回相对 POSIX 路径，glob 用同一份 `globToRegExp`；
 * - `exec` 的 `stdout / stderr / exitCode / reason / truncated` 与 `localExec` 同形。
 *
 * - 文件操作同时检查词法路径与真实路径；允许根目录自身为链接和指向工作区内部的链接。
 * - 删除/重命名只解析父目录，允许处理外部链接本身，但绝不沿它访问目标。
 * - SFTP 没有 openat/O_NOFOLLOW：这里防静态链接越界，不作为恶意远端并发改链的强沙箱。
 */
import { posix } from 'node:path'
import { createIgnoreMatcher, globToRegExp, parseGitignore, remoteRelPathOf, resolveInsidePosix, type IgnoreRule, type WorkspaceBackend, type WorkspaceDirEntry, type WorkspaceExecOptions, type WorkspaceExecResult, type WorkspaceFindOptions, type WorkspaceSearchFile, type WorkspaceSearchOptions, type WorkspaceStat } from '@fizz/workspace/workspace'
import {
  BWRAP_DENIAL_SIGNATURES,
  BWRAP_RUNNER_FAILURE_RULES,
  MAX_LINE_CHARS,
  buildSearchContext,
  classifyConfinedRun
} from '@fizz/tools'
import { sftpService } from './sftp'
import { normalizeSftpPath } from './sftp-path'
import { remoteExecService } from './exec'
import { buildConfinedScript } from './remote-command'
import { remoteSandboxAvailability } from './sandbox'
import {
  buildFindCommand,
  buildGrepCommand,
  buildRgCommand,
  isMissingRipgrep,
  parseFindNull,
  parseGrepZ,
  parseRgJson,
  type ParsedSearchLine,
  type SearchCommandOptions
} from './remote-search-parse'

/** `.gitignore` 的读取上限：正常项目远小于它，超出直接按「没有规则」处理 */
const MAX_GITIGNORE_BYTES = 1_048_576

interface CachedIgnore {
  stamp: string
  matcher: (rel: string, isDir: boolean) => boolean
}

/** `${hostId}:${root}` → 上次成功解析的忽略规则（按远端文件的 mtime:size 失效） */
const ignoreCache = new Map<string, CachedIgnore>()

function isMissingRemotePath(error: unknown): boolean {
  const cause = error instanceof Error && error.cause ? error.cause : error
  const code = (cause as { code?: unknown } | undefined)?.code
  return code === 2 || code === 'ENOENT'
}

function inside(root: string, path: string): boolean {
  const rel = posix.relative(root, path)
  return rel !== '..' && !rel.startsWith('../') && !posix.isAbsolute(rel)
}

/** 校验实际送给 SFTP 的路径，不能让归一化把已校验的 POSIX 名字偷偷改成另一个路径。 */
function unambiguousPath(path: string): string {
  if (path.includes('\0') || normalizeSftpPath(path) !== path) throw new Error(`路径含不支持的歧义字符：${path}`)
  return path
}

async function remotePathScope(hostId: string, rawRoot: string, rawPath: string) {
  const base = unambiguousPath(posix.resolve(rawRoot))
  const root = unambiguousPath(await sftpService.realpath(hostId, base))
  const path = unambiguousPath(posix.resolve(base, rawPath))
  // realpath(root) 可能不同于用户选择的逻辑根；文件树检查链接时会传回真实路径。
  if (!inside(base, path) && !inside(root, path)) throw new Error(`路径越界：${rawPath}`)
  return { root, path }
}

/**
 * 文件工具、分片上传共同使用的真实路径边界。返回真实路径，让后续 I/O 不再走原链接。
 * 新建文件逐层查找最近存在的父目录；lstat 区分「不存在」与「悬空链接」，不能把后者当新文件。
 * 每次操作重新解析根，避免长会话在主机配置更新后复用旧机器的真实根缓存。
 */
export async function resolveRemoteWorkspacePath(
  hostId: string,
  rawRoot: string,
  rawPath: string,
  opts: { followLeaf?: boolean } = {}
): Promise<string> {
  const { root, path } = await remotePathScope(hostId, rawRoot, rawPath)
  const suffix: string[] = opts.followLeaf === false ? [posix.basename(path)] : []
  let current = opts.followLeaf === false ? posix.dirname(path) : path
  for (;;) {
    try {
      const real = unambiguousPath(await sftpService.realpath(hostId, current))
      const resolved = posix.join(real, ...suffix)
      if (!inside(root, real) || !inside(root, resolved)) throw new Error(`路径越界（符号链接指向工作区之外）：${rawPath}`)
      return resolved
    } catch (error) {
      if (!isMissingRemotePath(error)) throw error
      if (await sftpService.lstat(hostId, current)) throw new Error(`路径越界或存在无法解析的符号链接：${rawPath}`)
      const parent = posix.dirname(current)
      if (parent === current) throw error
      suffix.unshift(posix.basename(current))
      current = parent
    }
  }
}


/** 远端不存在 / 不是文件时抛一句人能读的话（与本地 readTextFile 的文案同一口径） */
function missingPath(subPath: string): Error {
  return new Error(`路径不存在：${subPath || '.'}（相对于工作区根）`)
}

function trimmedLine(text: string): string {
  return text.trimEnd().slice(0, MAX_LINE_CHARS)
}

/** 把搜索输出按文件分组，同时施加忽略 / 文件名正则 / 命中上限 */
function collectSearch(
  lines: ParsedSearchLine[],
  opts: WorkspaceSearchOptions,
  fileRe: RegExp | null,
  explicitFile: boolean
): WorkspaceSearchFile[] {
  const byFile = new Map<string, WorkspaceSearchFile>()
  let hits = 0
  for (const line of lines) {
    if (hits >= opts.maxResults) break
    const name = line.file.split('/').pop() ?? line.file
    if (fileRe && !fileRe.test(name)) continue
    if (!explicitFile && opts.ignore(line.file, false)) continue
    let entry = byFile.get(line.file)
    if (!entry) {
      entry = { file: line.file, hits: [] }
      byFile.set(line.file, entry)
    }
    if (line.hit) {
      entry.hits.push({ line: line.line, text: trimmedLine(line.text) })
      hits++
    }
  }
  return [...byFile.values()].filter((f) => f.hits.length > 0).sort((a, b) => a.file.localeCompare(b.file))
}

/**
 * rg 的上下文行已经带行号与正文，这里按**已选中的命中**重建区间 —— 与本地
 * `buildSearchContext` 同一套合并规则，区间之间插 `line: 0` 分隔。
 *
 * 不用 rg 输出里所有行：命中数已到 `maxResults` 时，后面还有未选中的命中，
 * 直接铺开会让上下文里混进超额的 hit 行。
 */
function attachRgContext(
  files: WorkspaceSearchFile[],
  lines: ParsedSearchLine[],
  context: number
): void {
  const byFile = new Map<string, Map<number, ParsedSearchLine>>()
  for (const line of lines) {
    let rows = byFile.get(line.file)
    if (!rows) {
      rows = new Map()
      byFile.set(line.file, rows)
    }
    // 同一行不会重复出现；真重复了以第一条为准即可
    if (!rows.has(line.line)) rows.set(line.line, line)
  }
  for (const file of files) {
    const rows = byFile.get(file.file)
    if (!rows) continue
    const selected = new Set(file.hits.map((h) => h.line))
    const ranges: Array<[number, number]> = []
    for (const h of file.hits) {
      const s = Math.max(1, h.line - context)
      const e = h.line + context
      const last = ranges[ranges.length - 1]
      if (last && s <= last[1] + 1) last[1] = Math.max(last[1], e)
      else ranges.push([s, e])
    }
    const out: NonNullable<WorkspaceSearchFile['context']> = []
    ranges.forEach(([s, e], idx) => {
      if (idx > 0) out.push({ line: 0, text: '--', hit: false })
      for (let n = s; n <= e; n++) {
        const row = rows.get(n)
        if (!row) continue
        out.push({ line: n, text: trimmedLine(row.text), hit: selected.has(n) })
      }
    })
    if (out.length > 0) file.context = out
  }
}

function requireExecOk(result: WorkspaceExecResult, what: string): void {
  if (result.reason === 'error') throw new Error(result.error ?? `${what}失败`)
  if (result.reason === 'timeout') throw new Error(`${what}超时（远端命令执行超过 120 秒）`)
  if (result.reason === 'aborted') throw new Error(`${what}已中止`)
  if (result.exitCode === 2) {
    throw new Error(`${what}失败：${result.stderr.trim() || '远端命令报错'}`)
  }
}

/**
 * 建一个绑定 `hostId` + 远端目录的 backend。每次 `runAgent` 现建一个，
 * 连接由两个 service 池化复用，backend 本身不持有 socket。
 */
export function createRemoteBackend(hostId: string, rawRoot: string): WorkspaceBackend {
  const base = posix.resolve(rawRoot)
  const cacheKey = `${hostId}:${base}`
  const checked = (path: string, opts?: { followLeaf?: boolean }) => resolveRemoteWorkspacePath(hostId, base, path, opts)

  const relOf = (abs: string): string => remoteRelPathOf(base, abs)
  const startRel = (abs: string): string => {
    const rel = relOf(abs)
    return rel === '' ? '.' : rel
  }

  const exec = async (
    command: string,
    opts: WorkspaceExecOptions = {}
  ): Promise<WorkspaceExecResult> => {
    // 执行目录也必须落在工作区内：`resolveInsidePosix` 对绝对路径同样做越界检查
    const cwd = await checked(opts.cwd || base)
    const { sandbox: policy, ...rest } = opts
    // shell 只对本地命令执行有意义：远端永远是远端主机的 POSIX shell
    delete rest.shell
    if (!policy) return remoteExecService.exec(hostId, command, { ...rest, cwd })

    /**
     * 沙箱：包装在**远端主机**上做（本地怎么包都没有意义 —— 命令根本不在这里跑）。
     * 拿不到 bwrap 时按 fail closed 返回「没启动」，与本地 backend 同一条口径。
     */
    const availability = await remoteSandboxAvailability(hostId)
    if (!availability.available) {
      return {
        stdout: '',
        stderr: '',
        exitCode: null,
        reason: 'error',
        error:
          `远端主机没有可用的 bwrap（${availability.reason}）。` +
          '请在远端安装 bubblewrap（并确保 user namespace 可用），或在设置里关闭「命令沙箱」。',
        truncated: false
      }
    }
    const confinedPolicy = { ...policy, workspaceRoot: await checked(base) }
    const result = await remoteExecService.exec(hostId, buildConfinedScript(confinedPolicy, command), {
      ...rest,
      cwd
    })
    if (result.reason !== 'exit') return result
    const outcome = classifyConfinedRun(
      result.exitCode,
      result.stderr,
      BWRAP_DENIAL_SIGNATURES,
      BWRAP_RUNNER_FAILURE_RULES
    )
    return {
      ...result,
      sandbox: {
        mode: policy.mode,
        denied: outcome.denied,
        ...(outcome.runnerFailed ? { runnerFailed: outcome.runnerFailed } : {})
      }
    }
  }

  const readGitignore = async (): Promise<(rel: string, isDir: boolean) => boolean> => {
    const file = await checked(posix.join(base, '.gitignore'))
    const st = await sftpService.stat(hostId, file).catch(() => null)
    const stamp = st ? `${st.mtimeMs ?? 0}:${st.size}` : 'missing'
    const cached = ignoreCache.get(cacheKey)
    if (cached && cached.stamp === stamp) return cached.matcher
    let rules: IgnoreRule[] = []
    if (st) {
      try {
        const buf = await sftpService.readFile(hostId, file, { maxBytes: MAX_GITIGNORE_BYTES })
        rules = parseGitignore(buf.toString('utf8'))
      } catch {
        // 读不出来（权限 / 竞态删除）：退回默认规则，且不缓存这次结果
        return createIgnoreMatcher([])
      }
    }
    const matcher = createIgnoreMatcher(rules)
    ignoreCache.set(cacheKey, { stamp, matcher })
    return matcher
  }

  const searchRemote = async (opts: WorkspaceSearchOptions): Promise<WorkspaceSearchFile[]> => {
    const start = resolveInsidePosix(base, opts.subPath)
    const realStart = await checked(start)
    const st = await sftpService.stat(hostId, realStart)
    if (!st) throw missingPath(opts.subPath)
    const explicitFile = st.type !== 'dir'
    const target = startRel(start)
    const commandOpts: SearchCommandOptions = {
      pattern: opts.pattern,
      caseInsensitive: opts.caseInsensitive,
      subPath: target,
      context: opts.context,
      maxFileBytes: opts.maxFileBytes,
      ...(opts.includeGlob ? { includeGlob: opts.includeGlob } : {})
    }
    const fileRe = opts.filePattern
      ? new RegExp(opts.filePattern, opts.caseInsensitive ? 'i' : '')
      : null

    // ① 首选 rg --json：结构化输出，路径含空格 / 冒号也安全，自带上下文
    const rg = await exec(buildRgCommand(commandOpts))
    if (!isMissingRipgrep(rg.exitCode, rg.stderr)) {
      requireExecOk(rg, '搜索')
      const parsed = parseRgJson(rg.stdout)
      const files = collectSearch(parsed, opts, fileRe, explicitFile)
      if (opts.context > 0) attachRgContext(files, parsed, opts.context)
      return files
    }

    // ② 没有 rg：grep -rIZnE 兜底（只给命中行，上下文由 SFTP 读文件补齐）
    const grep = await exec(buildGrepCommand(commandOpts))
    requireExecOk(grep, '搜索')
    const parsed = parseGrepZ(grep.stdout)
    const files = collectSearch(parsed, opts, fileRe, explicitFile)
    if (opts.context === 0) return files

    for (const file of files) {
      const abs = await checked(resolveInsidePosix(base, file.file))
      const info = await sftpService.stat(hostId, abs).catch(() => null)
      // 与本地 scan 一致：超大文件整份跳过（它本来就不该出现在搜索结果里）
      if (!info || info.type === 'dir' || info.size > opts.maxFileBytes) continue
      const buf = await sftpService.readFile(hostId, abs, { maxBytes: opts.maxFileBytes })
      if (buf.includes(0)) continue
      const source = buf.toString('utf8').split('\n')
      file.context = buildSearchContext(file.hits, source, opts.context)
    }
    return files
  }

  const findRemote = async (opts: WorkspaceFindOptions): Promise<string[]> => {
    const start = resolveInsidePosix(base, opts.subPath)
    const realStart = await checked(start)
    const st = await sftpService.stat(hostId, realStart)
    if (!st) throw missingPath(opts.subPath)
    const re = globToRegExp(opts.pattern)
    if (st.type !== 'dir') {
      // 显式点名文件 = 明确意图：不走忽略规则（与本地一致）
      const rel = relOf(start)
      return re.test(rel) ? [rel] : []
    }
    const includeIgnored = opts.includeIgnored === true
    const run = await exec(buildFindCommand(startRel(start), includeIgnored), { timeoutMs: 120_000 })
    requireExecOk(run, '查找')
    const out: string[] = []
    for (const rel of parseFindNull(run.stdout)) {
      if (out.length >= opts.maxResults) break
      if (!re.test(rel)) continue
      // includeIgnored（dsh 的 glob）时不走忽略回调，只保留版本库元数据排除
      if (!includeIgnored && opts.ignore(rel, false)) continue
      out.push(rel)
    }
    return out.sort((a, b) => a.localeCompare(b))
  }

  return {
    kind: 'remote',
    root: base,
    resolve: (p) => resolveInsidePosix(base, p),
    realpath: async (p) => {
      const { path } = await remotePathScope(hostId, base, p)
      // 仅解析元信息，文件树需要看到外部目标才能展示 outside；所有内容 I/O 另经 checked。
      return sftpService.realpath(hostId, path)
    },
    readlink: async (p) => sftpService.readlink(hostId, await checked(p, { followLeaf: false })),
    rel: relOf,
    join: (...parts) => posix.join(...parts),
    dirname: (p) => posix.dirname(p),
    basename: (p) => posix.basename(p),

    async stat(p) {
      let real: string
      try {
        real = await checked(p)
      } catch (error) {
        if (isMissingRemotePath(error)) return null
        throw error
      }
      const st = await sftpService.stat(hostId, real)
      if (!st) return null
      const type: WorkspaceStat['type'] = st.type
      return {
        type,
        size: st.size,
        ...(st.mtimeMs !== undefined ? { mtimeMs: st.mtimeMs } : {})
      }
    },

    async readDir(p) {
      const entries = await sftpService.list(hostId, await checked(p))
      return entries.map((ent): WorkspaceDirEntry => {
        if (ent.isDir) return { name: ent.name, type: 'dir' }
        // 链接按 lstat 报 symlink（文件树据此再 stat 一次跟随链接），其余当普通文件
        if (ent.isSymlink) return { name: ent.name, type: 'symlink' }
        const out: WorkspaceDirEntry = { name: ent.name, type: 'file' }
        out.size = ent.size
        return out
      })
    },

    readFile: async (p, opts) => sftpService.readFile(hostId, await checked(p), opts),

    writeFile: async (p, data, opts) => sftpService.writeBuffer(hostId, await checked(p), data, opts),

    mkdirp: async (p) => sftpService.mkdirs(hostId, await checked(p)),

    remove: async (p, opts) => sftpService.removePath(hostId, await checked(p, { followLeaf: false }), opts),

    rename: async (from, to) => sftpService.rename(hostId,
      await checked(from, { followLeaf: false }), await checked(to, { followLeaf: false })),

    ignoreChecker: readGitignore,

    search: searchRemote,

    find: findRemote,

    exec
  }
}