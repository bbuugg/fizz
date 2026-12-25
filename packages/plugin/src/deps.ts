/**
 * 插件依赖安装（Node-only 子路径 `@fizz/plugin/deps`）。
 *
 * ## 非扁平：每个插件目录一份自己的 `node_modules`
 *
 * ```
 * <插件根>/
 *   speech-tencent/
 *     package.json          # 作者自带，或由本模块按合并后的 dependencies 生成
 *     package-lock.json     # 该插件自己的 lockfile（失败 / 取消时回滚）
 *     node_modules/         # 只装这个插件的 dependencies，跟别的插件互不顶版本
 *     plugin.json
 * ```
 *
 * 依赖来源在 `readPluginManifest` 里合并：`plugin.json` 的 `dependencies` +
 * 插件目录 `package.json` 的 `dependencies`（同名以 `package.json` 为准）。
 *
 * 为什么这样能防多版本冲突：服务端插件经 jiti 加载，按 Node 标准解析顺序先找
 * `<本插件目录>/node_modules`，找不到再向上找。两个插件要同一个 SDK 的不同版本，
 * 各自装在自己目录下就各自命中自己的那份。卸载插件时整个目录删掉，依赖跟着一起消失。
 *
 * 为什么三条参数不能少：
 * - `--legacy-peer-deps`：不自动拉 peer、不报 ERESOLVE 冲突。宿主共享包（`@fizz/*`、
 *   `zod` / `ai` 等）由 `loader.ts` 的 alias 表兜底，绝不让 npm 塞进插件自己的目录；
 * - `--omit=dev`：只装运行时 `dependencies`，不把插件作者的构建工具装进服务端运行目录；
 * - `--workspaces=false`：防止被上层目录的 npm workspace 吞掉、装到插件目录之外。
 *
 * 代价：每个带依赖的插件各跑一次 `npm install`，磁盘上各存一份依赖；换来的好处是版本隔离。
 */
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join, resolve as resolveFsPath, sep } from 'node:path'

/** 一个插件（及其所在目录）的运行时依赖声明（`manifest.dependencies` 已完成 `plugin.json` + `package.json` 合并） */
export interface DependencyOwner {
  id: string
  /** 插件目录的绝对路径（依赖装进 `<dir>/node_modules`） */
  dir: string
  dependencies?: Record<string, string>
}

export interface SyncResult {
  ok: boolean
  /** npm 的输出（已裁剪，最多 60 行；失败时原话回给用户） */
  output: string
  /** 保留字段：非扁平后插件间不再因共享表产生版本冲突告警 */
  warnings: string[]
  /** 本次是否真的动了依赖（装了依赖或清理了旧的根级安装残留）；false 表示完全无事发生 */
  changed: boolean
  /** 用户主动取消依赖安装时为 true */
  cancelled?: boolean
}

const NPM_INSTALL_CMD =
  'npm install --legacy-peer-deps --omit=dev --workspaces=false --no-audit --no-fund'

/** 旧版扁平方案写过的 `.npmrc` 原文（一字不差才删，用户自己的 `.npmrc` 不动） */
const LEGACY_NPMRC = `# 由 Fizz 生成
node-linker=hoisted
auto-install-peers=false
strict-peer-dependencies=false
`

/**
 * 清理旧 pnpm 方案的文本残留（随时安全，不影响正在运行的模块解析）。
 * 返回是否删到了东西（用于判断 `changed`）。
 */
async function cleanupLegacyPnpmTextFiles(rootDir: string): Promise<boolean> {
  let changed = false
  for (const name of ['pnpm-workspace.yaml', 'pnpm-lock.yaml']) {
    const p = join(rootDir, name)
    const existed = await fs.stat(p).then((s) => s.isFile(), () => false)
    if (existed) {
      await fs.rm(p, { force: true }).catch(() => {})
      changed = true
    }
  }
  const npmrcPath = join(rootDir, '.npmrc')
  const npmrc = await fs.readFile(npmrcPath, 'utf8').catch(() => null)
  if (npmrc !== null && npmrc.trim() === LEGACY_NPMRC.trim()) {
    await fs.rm(npmrcPath, { force: true }).catch(() => {})
    changed = true
  }
  return changed
}

/**
 * 清理旧版「整个插件根合成一份 package.json + 根级共享 node_modules」的残留。
 *
 * 只在所有目标插件都装完各自依赖（或当前根已没有任何依赖声明）后调用：
 * 否则中途失败会把老插件还在依赖的根级 `node_modules` 先删掉，旧插件直接起不来。
 */
async function removeLegacyRootProject(rootDir: string): Promise<boolean> {
  const pkgPath = join(rootDir, 'package.json')
  const pkgText = await fs.readFile(pkgPath, 'utf8').catch(() => null)
  let isFizzRootPkg = false
  if (pkgText !== null) {
    try {
      isFizzRootPkg = (JSON.parse(pkgText) as { name?: unknown }).name === 'fizz-plugin-root'
    } catch {
      isFizzRootPkg = false
    }
  }
  if (!isFizzRootPkg) return false
  await fs.rm(pkgPath, { force: true }).catch(() => {})
  await fs.rm(join(rootDir, 'package-lock.json'), { force: true }).catch(() => {})
  await fs.rm(join(rootDir, 'node_modules'), { recursive: true, force: true }).catch(() => {})
  return true
}

/** 杀整个进程树：Windows 下 `child.kill()` 只杀 `cmd.exe`，真正的 `npm` / `node` 子进程会变成孤儿继续跑 */
function killProcessTree(child: ChildProcess): void {
  if (process.platform === 'win32') {
    const fallback = (): void => {
      try {
        child.kill('SIGKILL')
      } catch {
        // 已退出
      }
    }
    if (!child.pid || child.pid <= 0) {
      fallback()
      return
    }
    try {
      const tk = spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      })
      // 不能紧接着同步 child.kill()：先杀根会让 taskkill 找不到根而漏掉孙进程
      tk.on('error', fallback)
      tk.on('close', (code) => {
        if (code !== 0) fallback()
      })
    } catch {
      fallback()
    }
    return
  }
  if (child.pid && child.pid > 0) {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      // 进程组杀不到就用普通信号
    }
  }
  try {
    child.kill('SIGKILL')
  } catch {
    // 已退出
  }
}

interface RunCommandResult {
  code: number
  output: string
  timedOut?: boolean
  cancelled?: boolean
}

/**
 * 跑一条命令，返回退出码与合并后的输出。
 * 超时 / 取消走 `killProcessTree` 杀整棵树；`exit` 后管道若被残留句柄握着，宽限 2s 主动收尾。
 */
function runCommand(
  command: string,
  cwd: string,
  timeoutMs = 180_000,
  signal?: AbortSignal,
  onProgress?: (line: string) => void
): Promise<RunCommandResult> {
  return new Promise((resolvePromise) => {
    if (signal?.aborted) {
      resolvePromise({ code: -2, output: '', cancelled: true })
      return
    }
    const isWindows = process.platform === 'win32'
    const child = isWindows
      ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], {
          cwd,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        })
      : spawn('/bin/sh', ['-c', command], {
          cwd,
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe']
        })
    const chunks: string[] = []
    let size = 0
    let lineBuf = ''
    let settled = false
    let timedOut = false
    let cancelled = false

    const clearAll = (): void => {
      clearTimeout(timer)
      if (exitGraceTimer) clearTimeout(exitGraceTimer)
      if (killBackstopTimer) clearTimeout(killBackstopTimer)
      signal?.removeEventListener('abort', onAbort)
    }

    const finish = (code: number): void => {
      if (settled) return
      settled = true
      clearAll()
      child.stdout?.destroy()
      child.stderr?.destroy()
      let out = tail(chunks.join(''))
      let finalCode = code
      if (cancelled) {
        finalCode = -2
        out = `${out}\n已取消插件依赖安装`.trim()
      } else if (timedOut) {
        finalCode = -1
        out = `${out}\nnpm install 超时（超过 ${Math.round(timeoutMs / 1000)}s 未退出），已终止安装进程`.trim()
      } else if (code !== 0) {
        out = `${out}\n（npm 退出码 ${code}）`.trim()
      }
      resolvePromise({
        code: finalCode,
        output: out,
        ...(cancelled ? { cancelled: true } : {}),
        ...(timedOut ? { timedOut: true } : {})
      })
    }

    const killWithBackstop = (): void => {
      killProcessTree(child)
      if (!killBackstopTimer) {
        killBackstopTimer = setTimeout(() => finish(-1), 5_000)
      }
    }

    const onAbort = (): void => {
      if (settled) return
      cancelled = true
      killWithBackstop()
    }

    const timer = setTimeout(() => {
      if (settled) return
      timedOut = true
      killWithBackstop()
    }, timeoutMs)

    let exitGraceTimer: ReturnType<typeof setTimeout> | undefined
    let killBackstopTimer: ReturnType<typeof setTimeout> | undefined

    const feedLine = (text: string): void => {
      lineBuf = (lineBuf + text).slice(-4000)
      const lines = lineBuf.split(/\r?\n/)
      lineBuf = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed) onProgress?.(trimmed)
      }
    }

    const collect = (buf: Buffer): void => {
      const text = buf.toString('utf8')
      if (size < 64_000) {
        size += text.length
        chunks.push(text)
      }
      feedLine(text)
    }
    child.stdout?.on('data', collect)
    child.stderr?.on('data', collect)

    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', () => finish(-1))
    child.on('exit', (code) => {
      exitGraceTimer = setTimeout(() => finish(code ?? -1), 2_000)
    })
    child.on('close', (code) => finish(code ?? -1))
  })
}

/** 只留最后 60 行 / 6000 字符 */
function tail(text: string): string {
  const lines = text.trim().split(/\r?\n/)
  const kept = lines.slice(-60).join('\n')
  return kept.length > 6000 ? `…${kept.slice(-6000)}` : kept
}

/**
 * npm 是否存在（Node 自带 npm）。
 * **只缓存成功结果**：刚装好 Node 再点安装依赖时，缓存失败会让它必须重启进程才生效。
 */
let npmVersion: string | null = null
export async function detectNpm(cwd: string, signal?: AbortSignal): Promise<string | null> {
  if (npmVersion) return npmVersion
  const res = await runCommand('npm --version', cwd, 15_000, signal)
  if (res.code !== 0) return null
  npmVersion = res.output.trim().split(/\r?\n/)[0]?.trim() || null
  return npmVersion
}

/** 同一插件根的依赖同步串行执行；根与根之间互不阻塞 */
const rootQueues = new Map<string, Promise<unknown>>()
const activeRuns = new Map<
  string,
  { controller: AbortController; startedAt: number; count: number }
>()

export interface RootDependencySyncStatus {
  running: boolean
  startedAt?: number
  dependencies?: number
}

/** 查询某个插件根当前是否正在跑 npm install */
export function rootDependencySyncStatus(rootDir: string): RootDependencySyncStatus {
  const entry = activeRuns.get(resolveFsPath(rootDir))
  if (!entry) return { running: false }
  return { running: true, startedAt: entry.startedAt, dependencies: entry.count }
}

/** 取消某个插件根正在进行的依赖安装（杀当前 npm 进程树并停止后续插件） */
export function cancelRootDependencySync(rootDir: string): boolean {
  const entry = activeRuns.get(resolveFsPath(rootDir))
  if (!entry) return false
  entry.controller.abort()
  return true
}

/** 同步一个插件根下各插件的依赖：每个插件装进自己的目录（非扁平） */
interface SyncOptions {
  rootDir: string
  owners: DependencyOwner[]
  /** 只同步部分插件时，其他插件可能仍在使用旧的根级依赖。 */
  partial?: boolean
  log?: (line: string) => void
  signal?: AbortSignal
}
export function syncRootDependencies(opts: SyncOptions): Promise<SyncResult> {
  const key = resolveFsPath(opts.rootDir)
  const prev = rootQueues.get(key) ?? Promise.resolve()
  const next = prev
    .catch(() => undefined)
    .then(() => syncRootDependenciesInner(opts, key))
    .finally(() => {
      if (rootQueues.get(key) === next) rootQueues.delete(key)
    })
  rootQueues.set(key, next)
  return next
}

/** 给单个插件准备安装用的 `package.json`：作者自带就保留其它字段，没有就生成最小一份 */
function renderOwnerPackageJson(
  owner: DependencyOwner,
  rawText: string | null
): { text: string; error?: string } {
  let base: Record<string, unknown> = {}
  if (rawText !== null) {
    try {
      const parsed: unknown = JSON.parse(rawText)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { text: '', error: 'package.json 必须是一个对象' }
      }
      base = parsed as Record<string, unknown>
    } catch {
      return { text: '', error: 'package.json 不是合法 JSON' }
    }
  }
  const next = {
    ...base,
    name: typeof base.name === 'string' && base.name ? base.name : `fizz-plugin-${owner.id}`,
    private: true,
    dependencies: owner.dependencies ?? {}
  }
  return { text: `${JSON.stringify(next, null, 2)}\n` }
}

async function installOnePlugin(
  rootDir: string,
  owner: DependencyOwner,
  signal: AbortSignal,
  log: (line: string) => void
): Promise<SyncResult> {
  const dir = resolveFsPath(owner.dir)
  if (dir === rootDir || !dir.startsWith(rootDir + sep)) {
    return { ok: false, output: `插件 ${owner.id} 的目录不在插件根内，拒绝安装：${dir}`, warnings: [], changed: false }
  }
  await fs.mkdir(dir, { recursive: true })
  const pkgPath = join(dir, 'package.json')
  const lockPath = join(dir, 'package-lock.json')
  const [prevPkg, prevLock] = await Promise.all([
    fs.readFile(pkgPath, 'utf8').catch(() => null),
    fs.readFile(lockPath, 'utf8').catch(() => null)
  ])
  const rendered = renderOwnerPackageJson(owner, prevPkg)
  if (rendered.error) {
    return { ok: false, output: `[插件 ${owner.id}] ${rendered.error}`, warnings: [], changed: false }
  }
  // 作者自带 package.json 且 dependencies 已与目标一致时不改写文件：保留原格式，
  // 避免仓库源码目录（如内置插件 plugins/<id>/package.json）被反复格式化弄脏 git 状态。
  const existingDeps = prevPkg !== null ? (JSON.parse(prevPkg) as { dependencies?: Record<string, string> }).dependencies : undefined
  const depsAlreadyMatch =
    prevPkg !== null &&
    JSON.stringify(Object.fromEntries(Object.entries(existingDeps ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)))) ===
      JSON.stringify(Object.fromEntries(Object.entries(owner.dependencies ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))))
  if (depsAlreadyMatch) {
    // 仍需让 npm 按当前 package.json 补装缺失的 node_modules（下方照跑 npm install）
  } else if (rendered.text !== prevPkg) {
    await fs.writeFile(pkgPath, rendered.text, 'utf8')
  }

  log(`[plugin:${owner.id}] 安装 ${Object.keys(owner.dependencies ?? {}).length} 个依赖 → ${dir}`)
  const res = await runCommand(
    NPM_INSTALL_CMD,
    dir,
    180_000,
    signal,
    (line) => log(`[plugin:${owner.id}] ${line}`)
  )

  if (res.code === 0 && !res.cancelled) {
    for (const line of (res.output || 'npm install 完成').split(/\r?\n/).slice(-5)) {
      if (line.trim()) log(`[plugin:${owner.id}] ${line}`)
    }
    return { ok: true, output: res.output, warnings: [], changed: true }
  }

  // 失败 / 取消：回滚这个插件的 package.json 与 lockfile（依赖装在自己目录，不影响别的插件）
  if (prevPkg === null) await fs.rm(pkgPath, { force: true }).catch(() => {})
  else await fs.writeFile(pkgPath, prevPkg, 'utf8').catch(() => {})
  if (prevLock !== null) await fs.writeFile(lockPath, prevLock, 'utf8').catch(() => {})
  else await fs.rm(lockPath, { force: true }).catch(() => {})
  return {
    ok: false,
    output: `[插件 ${owner.id}] ${res.output || `npm install 失败（退出码 ${res.code}）`}`,
    warnings: [],
    changed: false,
    ...(res.cancelled ? { cancelled: true } : {})
  }
}

async function syncRootDependenciesInner(opts: SyncOptions, key: string): Promise<SyncResult> {
  const log = opts.log ?? (() => {})
  const rootDir = resolveFsPath(opts.rootDir)
  let changed = false
  const cancelled = (): SyncResult => ({ ok: false, cancelled: true, changed, warnings: [], output: '已取消插件依赖安装' })
  if (opts.signal?.aborted) return cancelled()

  const targets = opts.owners
    .filter((owner) => Object.keys(owner.dependencies ?? {}).length > 0)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const controller = new AbortController()
  const signal = opts.signal ? AbortSignal.any([controller.signal, opts.signal]) : controller.signal
  activeRuns.set(key, {
    controller,
    startedAt: Date.now(),
    count: targets.reduce((sum, owner) => sum + Object.keys(owner.dependencies ?? {}).length, 0)
  })

  try {
    await fs.mkdir(rootDir, { recursive: true })
    const version = targets.length ? await detectNpm(rootDir, signal) : null
    if (signal.aborted) return cancelled()
    if (targets.length && !version) {
      return {
        ok: false,
        output: '没有找到 npm：插件依赖由 Node 自带的 npm 安装。请确认已安装 Node.js，且 npm 在当前 PATH 中可用。',
        warnings: [],
        changed: false
      }
    }
    let lastOutput = ''
    for (const owner of targets) {
      if (signal.aborted) return cancelled()
      const res = await installOnePlugin(rootDir, owner, signal, log)
      changed = changed || res.changed
      lastOutput = res.output || lastOutput
      if (!res.ok) {
        return { ...res, changed }
      }
    }
    // 全部装完再清理旧的根级共享 node_modules，保证此刻每个插件都有自己的依赖兜底
    if (signal.aborted) return cancelled()
    if (!opts.partial) {
      changed = (await cleanupLegacyPnpmTextFiles(rootDir)) || changed
      changed = (await removeLegacyRootProject(rootDir)) || changed
    }
    return { ok: true, output: lastOutput, warnings: [], changed }
  } finally {
    activeRuns.delete(key)
  }
}
