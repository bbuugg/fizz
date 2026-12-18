/**
 * 工作区创建、目录浏览及工作树管理的服务层。
 *
 * worktree 的创建与项目删除也在这层(本文件下半部),三道闸 / 扫描逻辑只有一份。
 *
 * 错误统一抛 `ProjectServiceError(status, message)`,route 侧只做「catch → jsonError」;
 * 纯判定函数在 `./projects-pure`(scripts 可独立验证)。
 */
import { existsSync, promises as fs } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type {
  AgentWorkspace,
  FsDirEntry,
  FsDirsResult,
  WorktreeInput,
  WorktreeScanEntry
} from '@fizz/contracts/agent-api'
import { WORKTREE_IDENTIFIER_RE } from '@fizz/contracts/agent-api'
import { agentBrowserSessionId } from '@fizz/contracts'
import { isRemoteWorkspace } from '@fizz/contracts/types'
import { browserSessions } from '@fizz/tools'
import { addWorktree, cloneRepo, gitOrThrow, hasCommits, isCloneCanceled, listWorktrees, refExists, repoNameFromUrl, resolveRepoRoot, type GitLogLevel } from '@fizz/git'
import { resolveDataDir } from '@fizz/workspace'
import { domain, store } from './state'
import { stopSessionRunning } from './background-tasks'
import { projectDirOf } from './container-projects/root'
import { purgeProjectContainers } from './container-projects/purge'
import { describeError } from './lib/http'
import { invalidNameReason, matchesProjectTree, projectWorktreeDir, WORKTREE_DIR } from './projects-pure'

/** 服务层唯一异常类型:route 侧 catch 后按 status 回 JSON 错误 */
export class ProjectServiceError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 500 | 502,
    message: string
  ) {
    super(message)
  }
}

/** route 侧的统一错误映射:项目服务的异常 → jsonError 参数 */
export function projectError(err: unknown): { status: ProjectServiceError['status']; message: string } {
  if (err instanceof ProjectServiceError) return { status: err.status, message: err.message }
  const { status, message } = describeError(err)
  return { status, message }
}

/** Windows / POSIX 都不允许出现在目录名里的字符 */
const ILLEGAL_DIR_CHARS = /[\\/:*?"<>|]/

// ---------- 目录浏览（fs/dirs 路由） ----------

const MAX_ENTRIES = 2000

async function listRoots(): Promise<FsDirEntry[]> {
  if (process.platform !== 'win32') return [{ name: '/', path: '/' }]
  const roots: FsDirEntry[] = []
  for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    const root = `${letter}:\\`
    const isDir = await fs.stat(root).then((s) => s.isDirectory()).catch(() => false)
    if (isDir) roots.push({ name: `${letter}:`, path: root })
  }
  return roots
}

/** 列出服务端某目录下的子目录(空 path = 从用户主目录起),给文件夹选择器用 */
export async function listDirs(path?: string): Promise<FsDirsResult> {
  const raw = (path ?? '').trim()
  const target = raw ? resolve(raw) : homedir()

  const statTarget = await fs.stat(target).catch(() => null)
  if (!statTarget?.isDirectory()) throw new ProjectServiceError(404, `目录不存在:${target}`)
  const dirents = await fs.readdir(target, { withFileTypes: true }).catch(() => null)
  if (!dirents) throw new ProjectServiceError(403, `没有权限读取:${target}`)

  const entries: FsDirEntry[] = []
  for (const d of dirents) {
    if (!d.isDirectory()) continue
    entries.push({ name: d.name, path: join(target, d.name) })
    if (entries.length >= MAX_ENTRIES) break
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))

  const up = dirname(target)
  return {
    path: target,
    parent: up === target ? null : up,
    roots: await listRoots(),
    entries
  }
}

/** 在服务端某个目录下新建文件夹,返回新目录的绝对路径(名称校验与 fs/dirs 同一套) */
export async function mkdirIn(parent: string, name: string): Promise<string> {
  const trimmed = (name ?? '').trim()
  const reason = invalidNameReason(trimmed)
  if (reason) throw new ProjectServiceError(400, reason)

  const parentPath = resolve((parent ?? '').trim() || homedir())
  const parentStat = await fs.stat(parentPath).catch(() => null)
  if (!parentStat?.isDirectory()) throw new ProjectServiceError(404, `目录不存在:${parentPath}`)

  const target = join(parentPath, trimmed)
  const exists = await fs.stat(target).then(() => true).catch(() => false)
  if (exists) throw new ProjectServiceError(409, `已存在同名目录:${target}`)

  try {
    await fs.mkdir(target)
  } catch (err) {
    const { status, message } = describeError(err)
    throw new ProjectServiceError(status, `创建失败:${message}`)
  }
  return target
}

// ---------- 默认项目根 ----------

/**
 * 默认项目根:`FIZZ_PROJECTS_ROOT` 优先,缺省 `<数据目录>/projects`。
 *
 * 刻意**不做** mkdir:判定与展示都只要路径;真正要往里建目录时由
 * `createProject('new')` 兜底创建,避免一个 getter 带着磁盘副作用。
 */
export function getDefaultProjectsRoot(): string {
  return process.env.FIZZ_PROJECTS_ROOT?.trim() || join(resolveDataDir(), 'projects')
}

// ---------- 项目创建(三种模式收口) ----------

export type CreateProjectInput =
  | { mode: 'existing'; path: string; name?: string }
  | { mode: 'new'; parentPath: string; name: string }
  | {
      mode: 'git'
      gitUrl: string
      parentPath: string
      name?: string
      /**
       * 取消信号：abort 时杀掉 git 进程树、删掉克隆了一半的目录，并以
       * 「克隆已取消」收场（不是故障）。
       */
      signal?: AbortSignal
      /**
       * git 的逐行输出（进度 / 报错原文）。后台任务的日志就是靠它接住的。
       */
      onLog?: (line: string, level?: GitLogLevel) => void
    }

/** 校验过的克隆落点（`prepareGitClone` 的产物） */
export interface PreparedClone {
  url: string
  parentDir: string
  /** 目标目录名（Windows / POSIX 都不允许的字符已拦过） */
  dirName: string
  /** 完整目标路径 `parentDir/dirName` */
  destDir: string
  /** 用户显式给的目录名（同时也是项目展示名）；没给则 undefined */
  name?: string
}

/**
 * 克隆入参的校验 + 落点推导。
 *
 * **单独导出**是因为 HTTP 路由要在**建后台任务之前**先跑一遍：一眼就错的输入
 * （路径不是绝对路径、目标目录已存在、目录名非法）不该在状态栏的任务列表里留一条
 * 「失败的克隆」—— 那是表单错误，当场回 400 / 409 更直接。
 */
export function prepareGitClone(input: {
  gitUrl?: string
  parentPath?: string
  name?: string
}): PreparedClone {
  const url = input.gitUrl?.trim()
  const parentDir = input.parentPath?.trim()
  const name = input.name?.trim()
  if (!url || !parentDir) throw new ProjectServiceError(400, '缺少 git 地址或父目录')
  if (!isAbsolute(parentDir)) throw new ProjectServiceError(400, '克隆目标必须是绝对路径')

  // 目录名:用户没给就从 URL 推导(repoNameFromUrl 推不出会返回空串 → 拒绝)
  const dirName = name || repoNameFromUrl(url)
  if (!dirName) throw new ProjectServiceError(400, '无法从地址推导目录名,请手动填写')
  if (ILLEGAL_DIR_CHARS.test(dirName) || dirName === '.' || dirName === '..') {
    throw new ProjectServiceError(400, `目录名不合法:${dirName}`)
  }

  const destDir = resolve(parentDir, dirName)
  if (existsSync(destDir)) throw new ProjectServiceError(409, `目标目录已存在:${destDir}`)

  return { url, parentDir, dirName, destDir, ...(name ? { name } : {}) }
}

/**
 * 三种模式统一入口:登记既有目录 / 新建目录 / 从 Git 克隆。
 * 校验顺序与错误文案与原路由逐字对齐。
 */
export async function createProject(input: CreateProjectInput): Promise<AgentWorkspace> {
  if (input.mode === 'existing') {
    const path = input.path?.trim()
    if (!path) throw new ProjectServiceError(400, '缺少项目路径')
    if (!isAbsolute(path)) throw new ProjectServiceError(400, '项目路径必须是绝对路径')
    // addWorkspace 自带「绝对路径 + 目录真实存在」校验与去重,直接交给它
    return domain.addWorkspace({
      path,
      ...(input.name?.trim() ? { name: input.name.trim() } : {})
    })
  }

  if (input.mode === 'new') {
    const parent = input.parentPath?.trim()
    const name = input.name?.trim()
    if (!parent || !name) throw new ProjectServiceError(400, '缺少父目录或名称')
    if (!isAbsolute(parent)) throw new ProjectServiceError(400, '父目录必须是绝对路径')
    // 默认根是刚配的环境变量 / 首次使用时还不存在:这里是唯一一个替它兜底创建的地方
    if (resolve(parent) === resolve(getDefaultProjectsRoot())) {
      await fs.mkdir(parent, { recursive: true }).catch(() => undefined)
    }
    const target = await mkdirIn(parent, name)
    return domain.addWorkspace({ path: target })
  }

  // mode === 'git'
  const prep = prepareGitClone(input)

  let result
  try {
    // cloneRepo 内部先过 assertSafeRepoUrl(拒 `-` 开头与换行),失败走下面的 catch
    result = await cloneRepo({
      url: prep.url,
      destDir: prep.destDir,
      ...(input.signal ? { signal: input.signal } : {}),
      // git 的进度 / 报错原文一路转成任务日志(后台任务面板里能展开看)
      ...(input.onLog ? { onLog: input.onLog } : {})
    })
  } catch (err) {
    // 用户取消不是故障:git 已被杀、半份目录已清,回一句「已取消」就够(别再甩 exit code)
    if (isCloneCanceled(err)) throw new ProjectServiceError(400, '克隆已取消')
    throw new ProjectServiceError(400, err instanceof Error ? err.message : String(err))
  }
  if (result.code !== 0) {
    /*
     * stderr 的**最后一行**未必是最有用的一行：git 的报错常常是多行，
     * `fatal: repository '…' does not exist` 后面还跟着
     * `Please make sure you have the correct access rights / and the repository exists.`，
     * 掐最后一行会得到一句没有主语的碎片。所以优先取最后的 `fatal:` / `error:` 行。
     * （完整输出已经逐行进任务日志了，这里只是给一句快递错误。）
     */
    const lines = result.stderr
      .trim()
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    const fatal = [...lines].reverse().find((line) => /^(fatal|error)\s*:/i.test(line))
    const detail = fatal ?? lines[lines.length - 1] ?? `退出码 ${result.code}`
    throw new ProjectServiceError(502, `克隆失败:${detail}`)
  }

  return domain.addWorkspace({
    path: prep.destDir,
    ...(prep.name ? { name: prep.name } : {})
  })
}

// ---------- 项目删除(三道闸唯一化) ----------

export type RemoveProjectInput = { deleteWorktree?: boolean }

/**
 * 删除项目:**逐字搬自原 DELETE /api/workspaces/[id]** 的主体(三道闸语义不变)——
 * 1. 勾了删磁盘时,每个 worktree 项目过 dropWorktree 三道闸;
 * 2. 容器型项目先把容器停掉再删掉(见 `container-projects/purge.ts`);
 * 3. 最后摘记录:默认**软删**(会话留着,同一目录加回来就还在),只有勾了删磁盘的
 *    worktree / 容器项目才 `purgeWorkspace` 真删 —— 见 `domain.deleteWorkspace`。
 */
export async function removeProject(id: string, input?: RemoveProjectInput): Promise<AgentWorkspace[]> {
  const workspace = domain.getWorkspace(id)
  if (!workspace) throw new ProjectServiceError(404, '工作区不存在')

  const options = input ?? {}
  const subtree = domain.workspaceSubtree(id)

  // 1. 磁盘目录(只有勾了才动):子树里每个 worktree 项目各删一次
  if (options.deleteWorktree) {
    // 子工作树要借父目录调用 Git，必须先删后代。工作区列表可以手动排序。
    const remaining = new Map(subtree.filter(ws => ws.isWorktree).map(ws => [ws.id, ws]))
    while (remaining.size) {
      const parents = new Set([...remaining.values()].map(ws => ws.parentWorkspaceId))
      const ws = [...remaining.values()].find(item => !parents.has(item.id))
      if (!ws) throw new ProjectServiceError(400, '工作树父子关系存在循环')
      const failure = await dropWorktree(ws)
      if (failure) throw new ProjectServiceError(failure.status, failure.message)
      remaining.delete(ws.id)
    }
    // 容器型项目的目录由系统分配(slug),用户平时看不到它——勾了删磁盘就是**真删**它。
    // 目录就在我们的固定根下、路径形状由 projectDirOf 自算,不存在越界删除的可能。
    for (const ws of subtree) {
      const slug = ws.container?.slug
      if (!slug) continue
      await fs.rm(projectDirOf(slug), { recursive: true, force: true }).catch(() => undefined)
    }
  }

  // 2. 容器型项目:先把容器停掉再删掉,最后才摘记录。
  //    记录摘了之后容器就再也管不着了(界面上看不见它,快照是按工作区遍历的),
  //    留着它只会变孤儿、还占着宿主端口映射。收尸逻辑在 `container-projects/purge.ts`
  //    (按名字 + label 双路径找容器,失败写应用日志,不挡这次删除 —— 记录不摘的话
  //    用户会卡在一个「删不掉的项目」上,docker 没启动时尤其常见;孤儿由启动清扫兜住)。
  for (const ws of subtree) {
    if (!ws.container?.slug) continue
    await purgeProjectContainers(ws.container.slug)
  }

  // 项目从列表里消失了（软删也算），它的会话就再没有入口了，先发停止信号把它们停掉。
  // 与删会话同一条口径：只发信号、不等收场，杀不掉的进程由任务体自己收尾。
  const doomedWorkspaces = new Set(subtree.map((ws) => ws.id))
  const doomedConversations = domain
    .listConversations()
    .filter((conversation) => doomedWorkspaces.has(conversation.workspaceId))
  for (const conversation of doomedConversations) stopSessionRunning(conversation.id)

  /*
   * 勾了「同时删除磁盘目录」的项目走**真删**：目录都没了，会话留着也打不开。
   * 其余走 `deleteWorkspace` 的软删 —— 会话文件就写在项目目录里，磁盘还在就不该丢
   * 聊天记录（理由见 `domain.deleteWorkspace` 的注释）。
   *
   * 先真删再软删：`purgeWorkspace` 会连子树一起摘掉，之后 `deleteWorkspace` 只处理
   * 剩下那部分（根被真删时它算出的子树是空的，直接返回）。
   */
  const purgedIds = new Set(
    options.deleteWorktree
      ? subtree.filter((ws) => ws.isWorktree || ws.container?.slug).map((ws) => ws.id)
      : []
  )
  for (const workspaceId of purgedIds) domain.purgeWorkspace(workspaceId)
  domain.deleteWorkspace(id)

  /*
   * 只有**真删掉**的会话才清浏览器 profile（口径同 `api/conversations/[id]/route.ts` 的
   * DELETE）。软删的项目会话还在，重新加回来还要接着用那些 Cookie / 登录态。
   *
   * 删项目是唯一能一次带走很多会话的入口，漏在这里就一次攒下一整棵子树的孤儿
   * profile。`purge` 自己吞异常，这里再 `allSettled` 一层：单个 profile 删不掉
   * （Windows 文件占用）不该让项目删除失败。并行是安全的：每个会话一份独立目录。
   */
  await Promise.allSettled(
    doomedConversations
      .filter((conversation) => purgedIds.has(conversation.workspaceId))
      .map((conversation) =>
        browserSessions.purge(agentBrowserSessionId(conversation.id), '会话已删除')
      )
  )
  return domain.listWorkspaces()
}

function pathKey(path: string): string {
  return process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
}

/** 以 Git 登记表找回之前根目录中的工作树，兼顾旧版 .worktree 下的手工目录。 */
export async function scanProjectWorktrees(parent: AgentWorkspace): Promise<WorktreeScanEntry[]> {
  const repo = await resolveRepoRoot(parent.path).catch(() => null)
  const linked = new Map<string, string | null>()
  const candidates = new Map<string, string>()
  if (repo) {
    // Git 首条是主工作树，不能当作可移除的子工作区。
    for (const tree of (await listWorktrees(repo)).slice(1)) {
      if (!matchesProjectTree(tree.path, parent) || pathKey(tree.path) === pathKey(repo)) continue
      linked.set(pathKey(tree.path), tree.branch)
      candidates.set(pathKey(tree.path), tree.path)
    }
  }
  const legacy = join(parent.path, WORKTREE_DIR)
  for (const entry of await fs.readdir(legacy, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const path = join(legacy, entry.name)
    candidates.set(pathKey(path), path)
  }
  const registered = new Map(domain.listWorkspaces().map(w => [pathKey(w.path), w.id]))
  const results: WorktreeScanEntry[] = []
  for (const [key, path] of candidates) {
    if (!(await fs.lstat(path).catch(() => null))?.isDirectory()) continue
    const pointer = await fs.lstat(join(path, '.git')).catch(() => null)
    results.push({ identifier: basename(path), path, branch: linked.get(key) ?? null,
      isWorktree: linked.has(key) && !!pointer?.isFile(), workspaceId: registered.get(key) })
  }
  return results.sort((a, b) => a.identifier.localeCompare(b.identifier))
}

/**
 * 删掉一个 worktree 项目的磁盘目录。返回非 null 表示拒绝执行,值就是要回给用户的话。
 *
 * 三道闸门缺一不可 —— 这一旦被当成任意 `rm -rf` 入口就完了:
 *  1. 目标必须是 worktree 项目,且父项目还在(父没了就无从判断该在哪个仓库里 remove);
 *  2. 目标必须属于父仓库的 linked worktree 清单，且路径符合新旧目录约定；
 *  3. 目录必须在磁盘上确实存在,否则告诉用户「已经没了」而不是假装成功。
 */
async function dropWorktree(
  workspace: AgentWorkspace
): Promise<{ status: 400 | 404 | 500; message: string } | null> {
  if (!workspace.isWorktree) {
    return { status: 400, message: '只有 worktree 项目才能删除磁盘目录' }
  }

  const parent = workspace.parentWorkspaceId
    ? domain.getWorkspace(workspace.parentWorkspaceId)
    : inferParent(workspace.path)
  if (!parent) {
    return { status: 400, message: '找不到这个 worktree 的源项目,无法安全删除目录' }
  }

  if (isRemoteWorkspace(parent) || !matchesProjectTree(workspace.path, parent)) {
    return { status: 400, message: '工作树路径与源项目不匹配' }
  }

  const exists = await stat(workspace.path).then(() => true).catch(() => false)
  if (!exists) return { status: 404, message: `目录已不存在:${workspace.path}` }

  try {
    const tree = (await scanProjectWorktrees(parent)).find(entry => entry.isWorktree && pathKey(entry.path) === pathKey(workspace.path))
    if (!tree) return { status: 400, message: '源仓库未登记此工作树，无法安全删除目录' }
    // 用户配置的外部路径只交给 Git 删除，禁止失败时递归清理目录。
    const repoPath = await resolveRepoRoot(parent.path)
    await gitOrThrow(['worktree', 'remove', '--force', tree.path], { cwd: repoPath })
  } catch (err) {
    const { message } = describeError(err)
    return { status: 500, message: `删除 worktree 目录失败:${message}` }
  }

  const stillThere = await stat(workspace.path).then(() => true).catch(() => false)
  if (stillThere) {
    return { status: 500, message: `删除 worktree 目录失败:${workspace.path} 仍然存在` }
  }
  return null
}

/** worktree 项目在列表里少了 `parentWorkspaceId` 时的回退:按 `<父目录>/.worktree/<标识>` 约定推断 */
function inferParent(worktreePath: string) {
  const parentPath = resolve(worktreePath, '..', '..')
  return domain.listWorkspaces().find((ws) => resolve(ws.path) === parentPath)
}

// ---------- worktree 创建(与 worktree 路由同一套校验) ----------

/**
 * 在某个项目下新建 git worktree(建目录 + 建分支)并登记成新项目。
 */
export async function createWorktree(workspaceId: string, input: WorktreeInput): Promise<AgentWorkspace> {
  const workspace = domain.getWorkspace(workspaceId)
  if (!workspace) throw new ProjectServiceError(404, '工作区不存在')
  if (isRemoteWorkspace(workspace)) {
    throw new ProjectServiceError(400, '远端工作区不支持 worktree（目录在远端主机上）')
  }

  const identifier = input.identifier?.trim() ?? ''
  if (!WORKTREE_IDENTIFIER_RE.test(identifier)) {
    throw new ProjectServiceError(400, 'worktree 标识只能包含字母、数字、-、_、.,且要以字母或数字开头')
  }

  try {
    const repoPath = await resolveRepoRoot(workspace.path).catch(() => null)
    if (!repoPath) {
      throw new ProjectServiceError(400, `${workspace.name} 不是一个 git 仓库(worktree 需要 git 托管)`)
    }
    if (!(await hasCommits(repoPath))) {
      throw new ProjectServiceError(400, `${workspace.name} 的仓库还没有任何提交,建不了 worktree。先在项目里提交一次再试。`)
    }

    const baseDir = projectWorktreeDir(store.dataDir, domain.getPrefs()['fizz.agent.worktreeRoot'], workspace.id)
    const worktreePath = join(baseDir, identifier)
    if (await stat(worktreePath).then(() => true).catch(() => false)) {
      throw new ProjectServiceError(400, `目标目录已存在:${worktreePath}`)
    }

    const baseBranch = input.baseBranch?.trim() ?? ''
    if (baseBranch && !(await refExists(repoPath, baseBranch))) {
      throw new ProjectServiceError(400, `基线分支不存在:${baseBranch}`)
    }

    const branch = `worktree/${identifier}`
    if (await refExists(repoPath, branch)) {
      throw new ProjectServiceError(400, `分支 ${branch} 已存在,换一个 worktree 标识再试`)
    }

    await fs.mkdir(baseDir, { recursive: true })
    await addWorktree({ repoPath, worktreePath, branch, baseRef: baseBranch })

    // 登记成新项目;名字默认取标识(用户可选填项目名)
    return await domain.addWorkspace({
      path: worktreePath,
      name: input.name?.trim() || identifier,
      isWorktree: true,
      parentWorkspaceId: workspace.id
    })
  } catch (err) {
    if (err instanceof ProjectServiceError) throw err
    const { status, message } = describeError(err)
    throw new ProjectServiceError(status, message)
  }
}
