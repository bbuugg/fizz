/**
 * 工作区文件索引：输入区 `@` 点名的**搜索数据源**（不是文件树的数据源）。
 *
 * 为什么要有它：早先每敲一个字都从根目录重走一遍树（`readDir` 逐目录串行 + 每个文件一次
 * `stat`），大仓库上每次按键都是几秒。现在按工作区缓存一份「相对路径清单」，按键只在
 * 内存里做匹配（见 `workspace-file-search.ts`）。
 *
 * 清单怎么来（按代价从低到高，前一步失败才走下一步）：
 * 1. 本地：`rg --files`（随包 ripgrep，一次进程、多线程、各层 `.gitignore` 全吃）；
 * 2. 远端：`backend.find`（SSH 上一次 `find … -prune`，不用为每个目录付一次往返）；
 * 3. 兜底：并发广度优先走 `readDir`。
 *
 * 失效策略：TTL 内直接用；过了 TTL 但还在 `FILE_INDEX_MAX_AGE_MS` 内**先回旧值、
 * 后台重建**（按键不能被重建卡住）；文件面板增删改后由路由调 `invalidate` 立即作废。
 * 没有任何 watcher —— 索引过期最多影响一次搜索的「新文件不在里面」。
 */
import type { WorkspaceBackend } from '@fizz/contracts/workspace'
import type { FsSearchHit } from '@fizz/contracts/agent-api'
import { ripgrepListFiles } from '@fizz/tools'

/** 索引最多收多少条：再多的仓库也只是「挑个文件」，超出部分标 `truncated` */
export const FILE_INDEX_MAX_ENTRIES = 50_000
/** 新鲜期：这段时间内不重建，连打字期间的所有按键共用一份 */
export const FILE_INDEX_TTL_MS = 15_000
/** 过期但还认的时限：超过就同步等重建（否则结果太旧） */
export const FILE_INDEX_MAX_AGE_MS = 5 * 60_000
/**
 * 同时缓存几个工作区（超出按最久未重建淘汰）。
 * 刻意压小：一份 5 万条的清单约 10MB，缓存是拿内存换按键延迟，不是拿来存整个宇宙的。
 */
const FILE_INDEX_MAX_WORKSPACES = 4
/** 兜底遍历的并发目录数：串行在机械盘 / 远端上慢一个量级 */
const WALK_CONCURRENCY = 8

export interface WorkspaceFileIndex {
  entries: FsSearchHit[]
  /** 清单本身不全（到上限 / 还有目录没走）—— 搜索结果的「只显示前 N 个」也要算上它 */
  truncated: boolean
  builtAt: number
}

type BuiltIndex = Omit<WorkspaceFileIndex, 'builtAt'>

const cache = new Map<string, WorkspaceFileIndex>()
const inflight = new Map<string, Promise<WorkspaceFileIndex>>()
/** 作废代号：作废时 +1，进行中的那次回来发现代号变了就不许写回缓存 */
const generations = new Map<string, number>()

/** 路径最后一段（相对路径一律 '/' 分隔，与远端同一套语义） */
function nameOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut < 0 ? path : path.slice(cut + 1)
}

/** 作废某个工作区的清单（文件面板增删改之后调） */
export function invalidateWorkspaceFileIndex(key: string): void {
  cache.delete(key)
  // 正在飞的那次是在增删改**之前**发的，别让下一次搜索复用它
  inflight.delete(key)
  generations.set(key, (generations.get(key) ?? 0) + 1)
}

/** 测试用：清空所有缓存与进行中的任务 */
export function resetWorkspaceFileIndexes(): void {
  cache.clear()
  inflight.clear()
  generations.clear()
}

/** 同步拿旧值（测试与「后台重建」路径用） */
export function peekWorkspaceFileIndex(key: string): WorkspaceFileIndex | undefined {
  return cache.get(key)
}

function trimCache(): void {
  while (cache.size > FILE_INDEX_MAX_WORKSPACES) {
    const oldest = cache.keys().next()
    if (oldest.done) return
    cache.delete(oldest.value)
  }
}

/**
 * 文件路径 → 条目清单：文件本身 + 由路径**推导出来的所有祖先目录**。
 *
 * 为什么要推目录：`rg --files` / 远端的 `find` 都只列文件，而 `@` 点名要能点到文件夹。
 * 从文件路径反推父目录不需要额外的磁盘往返，还天然遵守了同一套忽略规则 —— 整棵被忽略
 * 的目录（`node_modules` / `dist`）里不会有文件，也就不可能冒出对应的目录条目。
 * 代价是**空目录**不会出现（没有任何文件能反推出它）；在 `@` 里点名一个空目录也没有
 * 可做的事，这个取舍可以接受。
 */
function entriesOfPaths(paths: readonly string[]): FsSearchHit[] {
  const dirs = new Set<string>()
  const files: FsSearchHit[] = []
  for (const path of paths) {
    files.push({ path, name: nameOf(path), kind: 'file' })
    let cut = path.indexOf('/')
    while (cut > 0) {
      dirs.add(path.slice(0, cut))
      cut = path.indexOf('/', cut + 1)
    }
  }
  const entries: FsSearchHit[] = files
  for (const dir of dirs) entries.push({ path: dir, name: nameOf(dir), kind: 'dir' })
  return entries
}

function toEntries(paths: readonly string[], limit: number): BuiltIndex {
  const kept = paths.slice(0, limit)
  return {
    entries: entriesOfPaths(kept),
    truncated: paths.length >= limit
  }
}

/** 本地：rg 一次列全量；没有 rg（`null`）或跑挂了都交给兜底 */
async function listLocal(backend: WorkspaceBackend): Promise<BuiltIndex | null> {
  const paths = await ripgrepListFiles({
    root: backend.root,
    maxResults: FILE_INDEX_MAX_ENTRIES
  })
  return paths === null ? null : toEntries(paths, FILE_INDEX_MAX_ENTRIES)
}

/** 远端：一次 `find`（命令里已经剪掉默认忽略目录），比逐目录 SFTP 快一个量级 */
async function listRemote(
  backend: WorkspaceBackend,
  ignore: (rel: string, isDir: boolean) => boolean
): Promise<BuiltIndex | null> {
  const paths = await backend.find({
    pattern: '**/*',
    subPath: '',
    maxResults: FILE_INDEX_MAX_ENTRIES,
    ignore
  })
  return paths.length === 0 ? null : toEntries(paths, FILE_INDEX_MAX_ENTRIES)
}

/**
 * 兜底：并发广度优先走目录（忽略规则与文件树同一套）。
 *
 * 广度优先不是随便选的：到上限截断时，浅层的文件比深层的重要。
 */
async function walkEntries(backend: WorkspaceBackend): Promise<BuiltIndex> {
  const ignore = await backend.ignoreChecker()
  const files: string[] = []
  const frontier: string[] = ['']
  let incomplete = false
  let visited = 0
  let truncated = false
  while (frontier.length > 0 && !truncated) {
    const batch = frontier.splice(0, WALK_CONCURRENCY)
    const listings = await Promise.all(
      batch.map((relDir) =>
        backend.readDir(backend.resolve(relDir), { withSize: false }).catch((error) => {
          // 根目录失败时没有可用清单，交给浮层重试。子目录失败仅标记索引不完整。
          if (!relDir) throw error
          return null
        })
      )
    )
    for (let i = 0; i < batch.length && !truncated; i++) {
      const relDir = batch[i]!
      const listing = listings[i]
      if (!listing) {
        incomplete = true
        continue
      }
      const dirs: string[] = []
      for (const entry of listing) {
        visited += 1
        if (visited > FILE_INDEX_MAX_ENTRIES) {
          truncated = true
          break
        }
        const rel = relDir ? `${relDir}/${entry.name}` : entry.name
        const isDir = entry.type === 'dir'
        if (ignore(rel, isDir)) continue
        if (isDir) {
          dirs.push(rel)
          continue
        }
        files.push(rel)
        if (files.length >= FILE_INDEX_MAX_ENTRIES) {
          truncated = true
          break
        }
      }
      dirs.sort((a, b) => a.localeCompare(b))
      frontier.push(...dirs)
    }
  }
  return { entries: entriesOfPaths(files), truncated: incomplete || truncated || frontier.length > 0 }
}

/**
 * 现列一次（**不进缓存**）：单测与「没有工作区 id」的一次性调用用。
 * 生产路径一律走 `getWorkspaceFileIndex`，别在这里绕过缓存。
 */
export async function buildWorkspaceFileIndex(backend: WorkspaceBackend): Promise<BuiltIndex> {
  if (backend.kind === 'local') {
    const listed = await listLocal(backend).catch(() => null)
    if (listed) return listed
    return walkEntries(backend)
  }
  const ignore = await backend.ignoreChecker()
  const listed = await listRemote(backend, ignore).catch(() => null)
  if (listed) return listed
  return walkEntries(backend)
}

/** 重建（同一工作区同时只跑一次；后台刷新与前台请求共用这一份） */
function rebuild(key: string, backend: WorkspaceBackend): Promise<WorkspaceFileIndex> {
  const running = inflight.get(key)
  if (running) return running
  const generation = generations.get(key) ?? 0
  const task = buildWorkspaceFileIndex(backend)
    .then((built) => {
      const index: WorkspaceFileIndex = { ...built, builtAt: Date.now() }
      // 建的过程中被作废了（用户删了 / 改了文件）就别把陈货写回去
      if ((generations.get(key) ?? 0) === generation) {
        cache.delete(key)
        cache.set(key, index)
        trimCache()
        return index
      }
      return index
    })
    .finally(() => {
      if (inflight.get(key) === task) inflight.delete(key)
    })
  inflight.set(key, task)
  return task
}

/** 未命中时允许提前刷新；同一份清单最多每 3 秒尝试一次，复用正在进行的重建。 */
const lastRefresh = new WeakMap<WorkspaceFileIndex, number>()
export async function refreshOnMiss(backend: WorkspaceBackend, key: string, index: WorkspaceFileIndex) {
  const current = cache.get(key)
  if (current !== index) return current ?? getWorkspaceFileIndex(backend, key)
  const running = inflight.get(key)
  if (running) return running
  const now = Date.now()
  if (now - (lastRefresh.get(index) ?? index.builtAt) < 3000) return index
  lastRefresh.set(index, now)
  return rebuild(key, backend)
}

/**
 * 取某个工作区的文件清单。
 *
 * `key` 由调用方给（工作区 id）：远端两个主机的根路径可能**一模一样**，
 * 拿 `kind + root` 当键会互相串味。
 */
export async function getWorkspaceFileIndex(
  backend: WorkspaceBackend,
  key: string
): Promise<WorkspaceFileIndex> {
  const cached = cache.get(key)
  const age = cached ? Date.now() - cached.builtAt : Number.POSITIVE_INFINITY
  if (cached && age < FILE_INDEX_TTL_MS) return cached
  if (cached && age < FILE_INDEX_MAX_AGE_MS) {
    // 先回旧值、后台重建：过期不等于不可用，按键不该等一次全量列举
    void rebuild(key, backend).catch(() => undefined)
    return cached
  }
  return rebuild(key, backend)
}
