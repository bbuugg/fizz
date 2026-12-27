/**
 * 工作区 Agent 工具集：读 / 写 / 编辑 / 查文件（glob）/ 查内容（grep）/ 执行命令（run_command）。
 *
 * 工具名、参数名、默认值、返回值信封与错误文案保持固定形状：同一段提示词、
 * 同一套模型习惯可以直接沿用。
 *
 * 几条刻意的约定：
 * - 路径用**相对工作区**的写法：Fizz 的模型一直按「路径相对工作区根」工作，
 *   改绝对路径会让它把服务器路径写进文件内容里；
 * - 子目录 `AGENTS.md` 规则不在这里追加：内置插件 `context-injection` 挂 `tool:result`
 *   钩子按需补（工具只负责返回文件内容）；
 * - 每个工具多一个 `intent` 字段（内置插件 `plugins/tool-intent` 注入，用于审批文案）。
 *
 * 所有工具都绑定一个工作区根目录（root），文件路径经 `resolveInside` 越界校验后落盘。
 *
 * 权限：**会改动东西的工具**（write / edit / run_command）统一走 `guardWrite` 一道闸 ——
 * - `readonly`：直接回绝（不落盘、不执行），并告诉模型让用户去切换模式；
 * - `confirm`：经 requestConfirm 弹卡片等用户点「允许」，被拒绝就当次调用放弃；
 *   没有可用的 requestConfirm 通道时**按拒绝处理**（fail-closed）；
 * - `full`：放行。
 *
 * 只读类工具（read / glob / grep / skill）在任何模式下都不拦。
 */
import { spawn } from 'node:child_process'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { gitBashPath } from '@fizz/shells'
import { buildReadSkillTool, type AgentSkill } from '@fizz/skills'
import type {
  WorkspaceBackend,
  WorkspaceExecResult,
  WorkspaceSearchFile
} from '@fizz/contracts/workspace'
import type { CommandSandboxMode } from '@fizz/contracts/types'
import { stripAnsi } from './ansi'
import { createOutputDecoder } from './output-decoder'
import {
  createLocalBackend,
  killChild,
  MAX_SEARCH_FILE_SIZE,
  resolveShellSpawn
} from './backend'
import {
  classifyRunnerFailure,
  matchesSignature,
  resolveCommandSandbox,
  resolveSandboxEscalation,
  sandbox,
  sandboxPolicyForMode
} from './sandbox'
import type { ConfinedArgv } from './sandbox'
import type { SandboxMode, SandboxPolicy } from '@fizz/contracts/workspace'
import { summarizeLongOutput } from './output-log'
import { startManagedCommand, type ManagedCommandHandle } from './managed-command'

export type AgentPermissionMode = 'full' | 'confirm' | 'readonly'

/** 前台命中转后台时交给宿主的进程接管请求（见 `AgentToolOptions.onAdoptCommand`） */
export interface AdoptCommandRequest {
  toolCallId: string
  command: string
  cwd: string
  title: string
  sandboxMode?: SandboxMode
  /** 进程最初的启动时刻：硬上限按它算总时长 */
  startedAt: number
  /** 到此刻已经捕获的输出（未剥 ANSI 的原始解码文本） */
  output: { stdout: string; stderr: string; truncated: boolean }
  /** 进程收场（自然退出 / 被杀），reason 与前台 backend.exec 结果同形 */
  wait: Promise<WorkspaceExecResult>
  /** 杀整棵进程树（任务取消 / 硬上限） */
  kill: () => void
  /** 接管之后的实时输出（替换工具卡的转发目标） */
  subscribe: (listener: (stream: 'stdout' | 'stderr', chunk: string) => void) => void
}

/** 转后台后 tool result 的尾巴输出上限（避免把长日志又塞回模型上下文） */
const DETACHED_OUTPUT_TAIL = 4_000

function formatDetachedOutput(
  reason: 'timeout' | 'detach',
  taskId: string,
  timeoutMs: number,
  output: { stdout: string; stderr: string; truncated: boolean }
): string {
  const out = stripAnsi(output.stdout).trimEnd()
  const err = stripAnsi(output.stderr).trimEnd()
  let captured = out
  if (err) {
    if (captured && !captured.endsWith('\n')) captured += '\n'
    captured += `[stderr]\n${err}`
  }
  if (captured.length > DETACHED_OUTPUT_TAIL) {
    captured = `…(earlier output omitted)\n${captured.slice(-DETACHED_OUTPUT_TAIL)}`
  }
  const head =
    reason === 'timeout'
      ? `Timed out after ${timeoutMs}ms — the command was NOT killed; it was moved to the background.`
      : 'The command was moved to the background by the user and is still running.'
  return [
    head,
    `Task ID: ${taskId}`,
    'It is no longer affected by this turn’s timeout or stop. Output continues in the task panel above the input.',
    `Use task_wait with taskId "${taskId}" to collect its result later, or task_cancel to stop it.`,
    '--- captured output so far ---',
    captured.trim().length > 0 ? captured : '(no output yet)'
  ].join('\n')
}

/**
 * 单个文件整体读入的上限（字节）：超过就不当文本处理。
 *
 * 超限只有「读不动」这一个理由（模型自己也读不动这么大一段），按行分段用
 * read 的 offset/limit 即可，不走 output-log（那里只留给 run_command）。
 */
const MAX_FILE_BYTES = 8_000_000

/** 一次 read 的**默认且最大**行数（传更大的值是错误，不是夹取） */
const READ_LIMIT = 2000
/** 单行最长返回多少字符（超出截断并标注） */
const READ_MAX_LINE_LENGTH = 2000
/** 一次 read 最多返回多少字节（UTF-8，含行间的换行） */
const READ_MAX_BYTES = 50 * 1024

/** 后台命令收场归因只看 stderr 的最后这么多字符（只为挡异常输出，不是日志缓冲） */
const STDERR_TAIL_CHARS = 8_000

/** grep 一次最多保留多少条命中 */
const GREP_MAX_MATCHES = 250
/** grep 单行预览最多多少字符 */
const GREP_MAX_LINE_BYTES = 2000

/** glob 一次最多返回多少条路径 */
const GLOB_MAX_RESULTS = 100

/** 后端 stat 拼出的「版本」：文件变了这两个值一定有一个会动 */
function versionOf(stat: { size: number; mtimeMs?: number }): string {
  return `${stat.size}:${stat.mtimeMs ?? 0}`
}

export interface AgentToolOptions {
  /** 确认模式下 run_command 执行前需用户批准（整轮固定的静态档） */
  permissionMode: AgentPermissionMode
  /**
   * **运行中实时读取权限档**（优先于上面的静态 `permissionMode`）。
   *
   * 工具集是**一轮建一次**的，静态值会把权限档快照死在整轮里 —— 用户在一轮中途把权限
   * 从「确认」切成「完全访问」（或反过来）时，下一轮才生效。传本 getter，闸门就会
   * **每次工具调用现取**，中途切换立刻生效。不传 = 退回静态快照（行为与从前一致）。
   */
  getPermissionMode?: () => AgentPermissionMode
  /**
   * 命令沙箱开关（设置 → AI → 偏好，默认 `off`）。开启后 `run_command` 经平台沙箱执行，
   * 只允许写工作区与临时目录；**只作用于本地工作区**（远端首期不隔离）。
   *
   * 与权限档正交：权限档决定「要不要问」，它决定「批准之后能写哪」。
   */
  sandboxMode?: CommandSandboxMode
  requestConfirm?: (req: {
    toolCallId: string
    toolName: string
    command: string
    /**
     * 这一步的**步骤标题**（审批卡的标题位）：由外层（引擎的 `tool:annotate` 包装 /
     * 助手的 SSH 前缀）补上，工具本身不填。
     */
    label?: string
    /**
     * 沙箱提权申请（模型带了 `sandbox_permissions` + `justification`）：审批卡要把
     * **理由与目标档**显示出来，否则用户不知道这张卡和普通「允许执行」差在哪。
     */
    sandboxJustification?: string
    sandboxRequestedMode?: SandboxMode
  }) => Promise<boolean>
  /**
   * `run_command` 每次**启动命令前**调用：`stop` 由调用方持有，调用即杀
   * 这条命令的进程树（工具结果收尾成「已中止」）。整轮 abort 仍走
   * `options.abortSignal`（tools 内部把它联动到同一个 per-command controller）。
   * 第三个参数 `detach` 仅在本地工作区且注入了 `onAdoptCommand` 时提供：
   * 调用即把还在跑的命令转后台并返回任务 id（失败 / 不允许时为 null）。
   * 不传 = 没有单条停止能力（行为与加这些回调之前逐字节一致）。
   */
  onCommandStart?: (
    toolCallId: string,
    stop: () => void,
    detach?: () => Promise<{ id: string } | null>
  ) => void
  /** 命令收场（exit / 超时 / 中止 / 启动失败 / 转后台）时调用，只来一次 */
  onCommandEnd?: (toolCallId: string) => void
  /** 命令执行期间的 stdout / stderr 实时增量（纯转发，不缓存） */
  onCommandOutput?: (toolCallId: string, stream: 'stdout' | 'stderr', chunk: string) => void
  /**
   * 本地工作区前台命令**转为后台**的登记通道：超时或用户点了「转后台」时调用。
   * 请求里带着仍在跑的进程句柄（输出 / 等待 / 杀树）与已捕获输出；调用方把它登记成
   * 一条后台任务并立刻返回任务 id。不传 = 本地也走旧行为（超时即杀，无转后台）。
   */
  onAdoptCommand?: (req: AdoptCommandRequest) => Promise<{ id: string }>
  /**
   * `run_command` 带 `run_in_background: true` 时调用：把它登记成一条**后台任务**。
   * 不传 = 没有后台执行能力（工具会如实回绝）。
   */
  onBackgroundCommand?: (req: {
    command: string
    cwd: string
    title: string
    /** 发起这条命令的工具调用 id；宿主持久化后台任务时拿它当任务 id（与子智能体统一） */
    toolCallId?: string
    /**
     * 这条后台命令该跑的沙箱档（含本次提权结果）。不传 = 调用方按自己的偏好解析
     * （服务端读设置里的 `fizz.web.sandboxMode`）。
     */
    sandboxMode?: SandboxMode
  }) => Promise<{
    id: string
  }>
  /** 可用技能：给了才挂 `skill`（否则模型拿着一份空清单乱试） */
  skills?: AgentSkill[]
  /**
   * 只暴露这些工具（按 key 白名单）；缺省 = 全给。
   *
   * 给 subagent 用：它只需要只读子集（explorer / reviewer），写操作留在父 agent。
   * ⚠️ 用**显式白名单**而不是「砍掉写工具」的黑名单 —— tools 每加一个，黑名单
   * 会自动漏放（静默多给能力），白名单则是显式失败（少一个 key 直接抛错）。
   */
  includeTools?: string[]
  /**
   * 工作区后端（本地 / 远端）。不传 = 用 `root` 现建本地后端（行为与从前一致）。
   *
   * 所有文件 / 搜索 / 命令工具都经它读写，`root` 在远端工作区里是该主机上的 POSIX
   * 绝对路径 —— 工具定义本身不再直接碰 `node:fs` / `spawn`。
   */
  backend?: WorkspaceBackend
}

/**
 * 按 `includeTools` 过滤工具集。缺省返回原对象。
 *
 * 白名单写错就抛错（调用方拼错 key / 工具改名了要立刻知道），**不静默过滤成空集** ——
 * 空集会让 subagent 感觉自己「没有工具可用」，模型侧表现为反复尝试调用一个不存在的工具。
 */
export function filterToolSet(tools: ToolSet, include?: string[]): ToolSet {
  if (!include) return tools
  const missing = include.filter((k) => !(k in tools))
  if (missing.length > 0) {
    throw new Error(`includeTools contains unknown tools: ${missing.join(', ')} (available: ${Object.keys(tools).join(', ')}).`)
  }
  const out: ToolSet = {}
  for (const k of include) out[k] = tools[k]
  return out
}

function clampInt(v: number | undefined, min: number, max: number, fallback: number): number {
  if (v === undefined) return fallback
  return Math.max(min, Math.min(max, Math.trunc(v)))
}

/**
 * 读取文本文件：二进制（含 NUL）与超大文件直接报错。
 *
 * 超大文件报错的理由只剩「读不动」这一个（`MAX_FILE_BYTES`），不再是因为「太大不适合
 * 一次返回」—— 后者由 read 的 offset/limit 分段读解决。
 */
async function readTextFile(
  backend: WorkspaceBackend,
  abs: string,
  display: string
): Promise<string> {
  const stat = await backend.stat(abs)
  if (!stat) throw new Error(`cannot read "${display}": not found`)
  if (stat.type !== 'file') throw new Error(`cannot read "${display}": not a regular file`)
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error(`cannot read "${display}": ${stat.size} bytes exceeds the ${MAX_FILE_BYTES}-byte limit`)
  }
  const buf = await backend.readFile(abs, { maxBytes: MAX_FILE_BYTES })
  if (buf.includes(0)) throw new Error(`cannot read "${display}": binary file`)
  return buf.toString('utf8')
}

// ---------- 结果信封（格式固定） ----------

/** read 的模型可见文本：`<path>/<type>/<content>` 信封 + `N: 行内容` + 分页脚注 */
function formatReadOutput(
  display: string,
  lines: Array<{ number: number; text: string }>,
  offset: number,
  totalLines: number,
  truncatedByBytes: boolean
): string {
  const endLine = lines.at(-1)?.number ?? Math.max(0, offset - 1)
  let footer: string
  if (truncatedByBytes) {
    footer = `(Output capped. Showing lines ${offset}-${endLine}. Use offset=${endLine + 1} to continue.)`
  } else if (endLine < totalLines) {
    footer = `(Showing lines ${offset}-${endLine} of ${totalLines}. Use offset=${endLine + 1} to continue.)`
  } else {
    footer = `(End of file - total ${totalLines} lines)`
  }
  const body =
    lines.length > 0
      ? `${lines.map((line) => `${line.number}: ${line.text}`).join('\n')}\n\n${footer}`
      : footer
  return `<path>${display}</path>
<type>file</type>
<content>
${body}
</content>`
}

/** write 的模型可见文本 */
function formatWriteOutput(display: string, created: boolean): string {
  return `<path>${display}</path>
<type>file</type>
<content>
${created ? 'Created file' : 'Updated file'}
</content>`
}

/** edit 的模型可见文本 */
function formatEditOutput(display: string, replaceAll: boolean, editCount = 1): string {
  if (editCount > 1) {
    return `The file ${display} has been updated successfully. (${editCount} edits applied.)`
  }
  return replaceAll
    ? `The file ${display} has been updated. All occurrences were successfully replaced.`
    : `The file ${display} has been updated successfully.`
}

// ---------- 编辑 ----------

/**
 * 字面量替换（精确匹配）。
 *
 * - 在 **LF 归一化**的文本上匹配，最后按原文的主流行尾还原（CRLF 文件改完还是 CRLF）；
 * - 默认**必须唯一命中**：0 处报「没找到」，多处要求 `replace_all`（模型自己决定）；
 * - 不存在「近似匹配」：行尾 / 缩进 / 行号前缀的差异都要模型自己抄对。
 */
export function applyLiteralEdit(
  text: string,
  oldString: string,
  newString: string,
  replaceAll: boolean,
  display: string
): { text: string; count: number } {
  const crlf = (text.match(/\r\n/g)?.length ?? 0) > 0 && (text.match(/\r\n/g)?.length ?? 0) * 2 >= (text.match(/\n/g)?.length ?? 0)
  const lf = text.replace(/\r\n/g, '\n')
  const needle = oldString.replace(/\r\n/g, '\n')
  const replacement = newString.replace(/\r\n/g, '\n')
  if (needle.length === 0) throw new Error('old_string must be a non-empty string')

  const count = lf.split(needle).length - 1
  if (count === 0) throw new Error(`old_string was not found in "${display}"`)
  if (count > 1 && !replaceAll) {
    throw new Error(
      `old_string matched ${count} times in "${display}"; provide a more specific old_string or set replace_all to true`
    )
  }

  const next = replaceAll ? lf.split(needle).join(replacement) : lf.replace(needle, replacement)
  return { text: crlf ? next.replace(/\n/g, '\r\n') : next, count }
}

/** 一次 edit 调用里的一条替换（与模型入参 `edits[]` 同形） */
export interface LiteralEditSpec {
  old_string: string
  new_string: string
  replace_all?: boolean
}

/**
 * 按顺序应用多条字面量替换，**要么全成、要么不改**。
 *
 * 后一条在前一条的结果上匹配，所以多条改动可以互相依赖（例如先替换整段、再改其中
 * 一行）。任意一条失败直接抛错，调用方还没写盘，文件保持原样。
 */
export function applyLiteralEdits(
  text: string,
  edits: readonly LiteralEditSpec[],
  display: string
): { text: string; count: number } {
  if (edits.length === 0) throw new Error('edits must contain at least one edit')
  let current = text
  let total = 0
  for (let i = 0; i < edits.length; i += 1) {
    const edit = edits[i]
    if (edit.old_string.length === 0) {
      throw new Error(`edits[${i}]: old_string must be a non-empty string`)
    }
    if (edit.old_string === edit.new_string) {
      throw new Error(`edits[${i}]: old_string and new_string must differ`)
    }
    try {
      const out = applyLiteralEdit(current, edit.old_string, edit.new_string, edit.replace_all ?? false, display)
      current = out.text
      total += out.count
    } catch (e) {
      throw new Error(`edits[${i}]: ${(e as Error).message}`)
    }
  }
  return { text: current, count: total }
}

// ---------- 命令执行 ----------

/** 后台命令的收场结果 */
export interface BackgroundShellExit {
  /** 退出码；`null` = 没拿到（被信号杀掉 / 启动就失败，看 `error`） */
  code: number | null
  /** 启动失败的原因（`spawn` 的 error 事件）；正常收场不带 */
  error?: string
  /** 是不是被 `kill()` / `signal` 停掉的（任务登记表据此判「已取消」而不是「失败」） */
  killed: boolean
  /** 被命令沙箱挡了（写越界 / 只读） */
  denied?: boolean
  /** 沙箱 runner 自己失败：命令根本没跑 */
  runnerFailed?: string
}

export interface BackgroundShellHandle {
  /** 杀掉整棵进程树（幂等；已经退出的进程会被忽略） */
  kill: () => void
  /** 等它自己收场。**不会 reject** —— 启动失败也走 resolve，`error` 里带原因 */
  done: Promise<BackgroundShellExit>
}

/**
 * 起一条**脱离当前回合**的命令：不设超时、不挂 per-tool-call 取消，
 * 生命周期由调用方（后台任务登记表）持有。
 *
 * 与 `runCommand` 的差别只有三点：不缓存输出（调用方自己按环形缓冲留）、不设超时、
 * 不返回拼好的字符串。**命令执行判定共用 `resolveShellSpawn`**，所以「直接跑」与
 * 「丢后台跑」对同一条命令的解释完全一致。
 *
 * 为什么这个函数在 tools 里而不是在服务端：shell 探测（Git Bash / pwsh / bash）是这一层
 * 的知识，服务端不该再抄一份 —— 抄出来的第二份迟早在 Windows 上和这一份对不上。
 */
export async function spawnBackgroundShell(
  command: string,
  cwd: string,
  opts: {
    /** 逐块增量（不缓存、不截断 —— 缓存与上限归调用方） */
    onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void
    /** 外部停止信号（任务被取消 / 应用退出） */
    signal?: AbortSignal
    /** 命令沙箱策略（同 `AgentToolOptions.sandboxMode`）；不传 = 不隔离 */
    sandbox?: SandboxPolicy
  } = {}
): Promise<BackgroundShellHandle> {
  const { shellCmd, shellArgs, env, isWin } = resolveShellSpawn(command, {
    sandboxed: opts.sandbox !== undefined
  })
  /**
   * 沙箱与前台同一条口径：包完整 argv，拿不到后端就抛（调用方把任务标失败，
   * 而不是让它在「以为隔离了」的情况下继续跑）。
   */
  let argv = [shellCmd, ...shellArgs]
  let facts: ConfinedArgv | undefined
  if (opts.sandbox) {
    facts = await sandbox.confine(argv, opts.sandbox, opts.signal ? { signal: opts.signal } : {})
    argv = facts.argv
  }
  let killed = false
  const child = spawn(argv[0], argv.slice(1), {
    cwd,
    // runner 需要的额外环境（Electron 打包态要 ELECTRON_RUN_AS_NODE）
    env: facts?.env ? { ...env, ...facts.env } : env,
    windowsHide: true,
    // POSIX 自成进程组：kill(-pid) 才能一次带走 `npm run` 派生出来的整棵树
    ...(isWin ? {} : { detached: true })
  })

  /**
   * 收树两次：立刻一记整树 kill，600ms 后再补一记。
   *
   * 补刀的理由与 `runCommand` 完全相同（Git Bash 的 `-lc`、`npm run` 的包装进程会在第一刀
   * 之后才 fork 出真正的命令），dev server 就是典型的孙子辈 —— 只打一记会漏掉它，
   * 用户看到「停不下来、端口还占着」。
   */
  const kill = (): void => {
    killed = true
    killChild(child, isWin)
    const straggler = setTimeout(() => killChild(child, isWin), 600)
    straggler.unref?.()
  }

  const onAbort = (): void => kill()
  if (opts.signal) {
    if (opts.signal.aborted) onAbort()
    else opts.signal.addEventListener('abort', onAbort, { once: true })
  }

  // 解码与 runCommand 同一套（UTF-8 优先、整行回退 GBK）：后台任务的日志同样会被
  // 命令里 powershell 的 GBK 输出污染，而它还要进面板日志、落盘给模型读
  const decodeStdout = createOutputDecoder()
  const decodeStderr = createOutputDecoder()
  /**
   * 只留 stderr 的尾巴用于收场归因：后台日志本身由调用方持有（不在这层缓存），
   * 但「被拒绝 / runner 失败」必须能从最后几行看出来。上限只为挡异常输出。
   */
  let stderrTail = ''
  child.stdout?.on('data', (d: Buffer) => {
    const chunk = decodeStdout.decode(d)
    if (chunk) opts.onOutput?.('stdout', chunk)
  })
  child.stderr?.on('data', (d: Buffer) => {
    const chunk = decodeStderr.decode(d)
    if (!chunk) return
    stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_CHARS)
    opts.onOutput?.('stderr', chunk)
  })

  const done = new Promise<BackgroundShellExit>((resolve) => {
    let settled = false
    const settle = (result: BackgroundShellExit): void => {
      if (settled) return
      settled = true
      opts.signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    child.on('error', (err) => settle({ code: null, error: err.message, killed }))
    child.on('exit', (code) => {
      // 最后一行没有换行结尾时还压在解码器里，收口前吐出来（否则日志会缺最后一句报错）
      const tailOut = decodeStdout.flush()
      if (tailOut) opts.onOutput?.('stdout', tailOut)
      const tailErr = decodeStderr.flush()
      if (tailErr) {
        stderrTail = (stderrTail + tailErr).slice(-STDERR_TAIL_CHARS)
        opts.onOutput?.('stderr', tailErr)
      }
      // 与前台同一套归因：runner 失败优先于「被拒绝」
      const runnerFailure =
        facts && !killed ? classifyRunnerFailure(code ?? null, stderrTail, facts.runnerFailureRules) : undefined
      const denied =
        facts !== undefined &&
        !killed &&
        runnerFailure === undefined &&
        matchesSignature(code ?? null, stderrTail, facts.denialSignatures)
      settle({
        code: code ?? null,
        killed,
        ...(denied ? { denied: true } : {}),
        ...(runnerFailure ? { runnerFailed: runnerFailure.detail } : {})
      })
    })
  })

  return { kill, done }
}

// ---------- 工具集 ----------

/**
 * 把后端执行结果拼成 `run_command` 的模型可见文本：
 * stdout、`[stderr]` 段、`[exit code: N]` 标记；全空写 `(no output)`。
 *
 * 非 0 退出码**不是**工具错误（模型自己决定怎么办）；只有启动失败这种基础设施问题才抛错。
 */
async function formatShellOutput(
  backend: WorkspaceBackend,
  command: string,
  result: WorkspaceExecResult,
  timeoutMs: number
): Promise<string> {
  // 先剥 ANSI：`npm run` 会给脚本注入 FORCE_COLOR，vite / tsc / jest 照样吐颜色
  const out = stripAnsi(result.stdout)
  const err = stripAnsi(result.stderr)
  // 沙箱 runner 没起来 = 命令根本没执行，重试同一条命令没有意义
  if (result.sandbox?.runnerFailed) {
    throw new Error(`sandbox runner failed: ${result.sandbox.runnerFailed}`)
  }
  if (result.reason === 'error') {
    throw new Error(`command failed to start: ${result.error ?? 'unknown error'}`)
  }

  let body = out
  if (err.length > 0) {
    // stdout 通常自带结尾换行；没有的话补一个，别把两段粘成一行
    if (body.length > 0 && !body.endsWith('\n')) body += '\n'
    body += `[stderr]\n${err}`
  }
  if (body.trim().length === 0) body = '(no output)'

  const markers: string[] = []
  if (result.reason === 'timeout') markers.push(`[timed out after ${timeoutMs}ms]`)
  if (result.reason === 'aborted') markers.push('[stopped: cancelled]')
  if (result.reason === 'exit' && result.exitCode !== 0) {
    markers.push(`[exit code: ${result.exitCode}]`)
  }
  if (result.sandbox?.denied) {
    // 模型看不到内核语义，必须直说「是沙箱挡的」以及能做什么，否则只会反复重试
    markers.push(
      '[sandbox: file access denied under workspace-write] Only the workspace and temp dirs are writable; ask the user to turn off the command sandbox or move the work inside the workspace.'
    )
  }
  const full = markers.length ? `${body.trimEnd()}\n${markers.join('\n')}` : body.trimEnd()
  return summarizeLongOutput(full, {
    backend,
    tool: 'run_command',
    detail: command.slice(0, 200)
  })
}

/** 构建工作区 Agent 工具集（绑定 root 目录；改动类工具按权限模式拦一道） */
export function buildAgentTools(root: string, opts: AgentToolOptions): ToolSet {
  // 权限档**每次调用现取**：传了 getter 就以它为准（运行中切档立刻生效），否则退回静态快照
  const currentMode = (): AgentPermissionMode => opts.getPermissionMode?.() ?? opts.permissionMode
  // 文件 / 搜索 / 命令一律经后端：不传 = 本地（行为与从前一致），远端由服务端注入
  const backend = opts.backend ?? createLocalBackend(root)
  // 命令沙箱策略：开关关着 / 远端工作区就是 undefined（走原来的直跑路径）
  const sandboxPolicy = resolveCommandSandbox(opts.sandboxMode, backend)
  // 工具描述必须如实描述执行环境，模型才会放心用对应风格的命令
  const isWin = process.platform === 'win32'
  /**
   * 沙箱开着的 Windows 用不了 Git Bash（MSYS2 在限制性令牌下起不来，后端已换成 PowerShell）。
   * 提示词必须跟着换，否则模型照旧写 `ls | grep` 然后一条条失败。
   */
  const winSandboxShell = isWin && backend.kind === 'local' && sandboxPolicy !== undefined
  const bashPath = isWin && !winSandboxShell ? gitBashPath() : null
  const shellNote =
    backend.kind === 'remote'
      ? 'Commands run in a POSIX shell (bash/sh) on the remote Linux host: ls / grep / sed / find / cat, pipes, and Unix syntax are available; paths are absolute paths on that host.'
      : isWin
        ? bashPath
          ? 'Commands run in Git Bash (POSIX): you can use ls / grep / sed / find / cat, pipes, and Unix syntax. For Windows paths prefer C:/xxx or /c/xxx.'
          : winSandboxShell
            ? 'Commands run in PowerShell (Git Bash cannot start inside the file sandbox, so PowerShell is the only option): use Get-ChildItem / Get-Content / Select-String / Copy-Item and pipes; do not use ls / grep / sed / awk / cat, `&&`, or `2>/dev/null`; chain steps with `;` and write paths as C:/xxx.'
            : 'Commands run in PowerShell (Git Bash not detected).'
        : 'Commands run in bash.'

  /**
   * 沙箱提示：模型不会自己意识到「批准了也不等于能写系统目录」。不说清的话，
   * 它会把内核的 permission denied 当成命令写错，换个写法反复重试。
   */
  const sandboxNote = sandboxPolicy
    ? '\nCommands run in a file sandbox: only the workspace and temp dirs are writable; writes elsewhere are denied. If a write outside is genuinely required, ask once via sandbox_permissions + justification (the user gets a confirmation card).'
    : ''

  /**
   * 观察表：本次工具集生命周期内「模型读过哪些文件、读到的版本是什么」。
   *
   * 读后写保护：write / edit 只能改「读过且没被别人改过」的文件。
   * 工具集一轮建一次，所以这张表只活在**一轮**里（跨轮要重读）；
   * 校验是写前再 stat 一次，不是后端层的原子 CAS —— 中间被外部改掉的极小窗口仍存在。
   */
  const observed = new Map<string, string>()

  /**
   * 改动类工具的统一闸门。
   *
   * 返回 `null` = 放行；返回字符串 = 这个字符串就是**工具结果**（回绝说明），
   * 直接 return 回去即可 —— 不用抛错：回绝是「预期内的结果」，让模型看到原因后
   * 能向用户解释，而不是变成一个工具报错把整轮打断。
   */
  const guardWrite = async (
    denied: string,
    req: { toolCallId: string; toolName: string; command: string }
  ): Promise<string | null> => {
    // 每次调用现取：用户在一轮中途切了权限档时这里立刻按新档裁决
    const mode = currentMode()
    if (mode === 'readonly') {
      return `The current permission mode is read-only: ${denied}. Tell the user they can switch to Confirm or Full Access in Settings → General. Do not repeatedly retry similar operations.`
    }
    if (mode !== 'confirm') return null
    // 没有审批通道时**失败关闭**：与 ACP 同一条口径。
    // 曾经这里直接放行 —— 那等于「没人能点允许」的环境反而裸跑改动类工具，方向是反的。
    if (!opts.requestConfirm) {
      return `"${req.toolName}" requires user confirmation, but no confirmation channel is available in this environment (no UI or approval integration). The call was cancelled. Tell the user it was not executed; do not retry.`
    }
    const approved = await opts.requestConfirm(req)
    return approved
      ? null
      : `The user denied this call: ${denied}. Ask the user what they would like to do next; do not retry the same step on your own.`
  }

  /**
   * 读后写校验：没读过 → 明确让模型先读；读之后被外部改过 → 让它重读。
   * 返回 `null` = 放行。
   */
  const checkObserved = async (abs: string, display: string): Promise<string | null> => {
    const prior = observed.get(abs)
    const stat = await backend.stat(abs)
    if (!prior) {
      // 文件本来就不存在 = 新建，不需要「先读」
      if (!stat) return null
      return `cannot modify "${display}": file has not been read — read the file, then retry`
    }
    if (!stat) return `cannot write "${display}": file no longer exists — re-read the file, then retry`
    if (versionOf(stat) !== prior) {
      return `cannot write "${display}": file changed since it was read — re-read the file, then retry`
    }
    return null
  }

  const all = {
    read: tool({
      description:
        'Read a UTF-8 text file and return line-numbered content.',
      inputSchema: z.object({
        file_path: z.string().describe('Path to read.'),
        offset: z.number().optional().describe('1-based first line to return. Defaults to 1.'),
        limit: z
          .number()
          .optional()
          .describe(`Maximum number of lines to return. Defaults to ${READ_LIMIT}.`)
      }),
      execute: async ({ file_path, offset, limit }) => {
        if (file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
        const startLine = offset === undefined ? 1 : Math.trunc(offset)
        if (!Number.isFinite(startLine) || startLine < 1) {
          throw new Error('offset must be a positive integer')
        }
        const maxLines = limit === undefined ? READ_LIMIT : Math.trunc(limit)
        if (!Number.isFinite(maxLines) || maxLines < 1) {
          throw new Error('limit must be a positive integer')
        }
        if (maxLines > READ_LIMIT) throw new Error(`limit must be less than or equal to ${READ_LIMIT}`)

        const abs = backend.resolve(file_path)
        const display = backend.rel(abs)
        const text = await readTextFile(backend, abs, display)
        const stat = await backend.stat(abs)
        // 读成功就记下版本：之后 write / edit 的依据
        if (stat) observed.set(abs, versionOf(stat))

        const all = text.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
        const totalLines = all.length
        if (startLine > totalLines && !(totalLines === 1 && all[0] === '')) {
          throw new Error(`offset ${startLine} is out of range for "${display}" (${totalLines} lines)`)
        }

        const rows: Array<{ number: number; text: string }> = []
        let bytes = 0
        let truncatedByBytes = false
        for (let i = startLine - 1; i < totalLines && rows.length < maxLines; i += 1) {
          const raw = all[i]
          const line =
            raw.length > READ_MAX_LINE_LENGTH
              ? `${raw.slice(0, READ_MAX_LINE_LENGTH)}... (line truncated to ${READ_MAX_LINE_LENGTH} chars)`
              : raw
          const cost = Buffer.byteLength(line, 'utf8') + 1
          if (bytes + cost > READ_MAX_BYTES && rows.length > 0) {
            truncatedByBytes = true
            break
          }
          bytes += cost
          rows.push({ number: i + 1, text: line })
        }
        const out = formatReadOutput(display, rows, startLine, totalLines, truncatedByBytes)
        // 子目录规则不在这里追加：内置插件 `context-injection` 挂 `tool:result` 钩子按需补
        // （见 `plugins/context-injection`），工具本身只管读文件。
        return out
      }
    }),

    write: tool({
      description:
        'Create or fully replace a UTF-8 text file.',
      inputSchema: z.object({
        file_path: z
          .string()
          .describe(
            'Path to write. Provide `file_path` before `content` in the arguments.'
          ),
        content: z.string().describe('Full UTF-8 text content to write.')
      }),
      execute: async (input, options) => {
        const { file_path, content } = input
        if (file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
        const abs = backend.resolve(file_path)
        const display = backend.rel(abs)
        const refuse = await checkObserved(abs, display)
        if (refuse) throw new Error(refuse)

        const refused = await guardWrite('The file was not written', {
          toolCallId: options.toolCallId,
          toolName: 'write',
          command: `Write file ${display} (${content.length} characters)`
        })
        if (refused) return refused

        const existed = (await backend.stat(abs)) !== null
        await backend.writeFile(abs, content, { createParents: true })
        const after = await backend.stat(abs)
        if (after) observed.set(abs, versionOf(after))
        return formatWriteOutput(display, !existed)
      }
    }),

    edit: tool({
      description:
        'Edit an existing UTF-8 text file by replacing literal text. Pass `edits` to apply multiple replacements in one call; they run in order and are all-or-nothing.',
      inputSchema: z.object({
        file_path: z
          .string()
          .describe(
            'Path to edit. Provide `file_path` before `edits` (or `old_string` / `new_string`) in the arguments.'
          ),
        old_string: z
          .string()
          .optional()
          .describe(
            'Literal text to replace. Single-edit shorthand: provide either old_string + new_string, or edits.'
          ),
        new_string: z
          .string()
          .optional()
          .describe('Literal replacement text. Use an empty string to delete the match.'),
        replace_all: z
          .boolean()
          .optional()
          .describe(
            'Replace all matches. Defaults to false; when false, old_string must appear exactly once.'
          ),
        edits: z
          .array(
            z.object({
              old_string: z.string().describe('Literal text to replace.'),
              new_string: z
                .string()
                .describe('Literal replacement text. Use an empty string to delete the match.'),
              replace_all: z
                .boolean()
                .optional()
                .describe(
                  'Replace all matches of this old_string. Defaults to false; when false, it must appear exactly once.'
                )
            })
          )
          .optional()
          .describe(
            'Multiple edits to the same file, applied in order. Each old_string must match exactly once unless its replace_all is true. Prefer this over separate edit calls when changing several places in one file. Do not combine with top-level old_string / new_string / replace_all.'
          )
      }),
      execute: async (input, options) => {
        const { file_path, old_string, new_string, edits } = input
        if (file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
        const hasSingle =
          old_string !== undefined || new_string !== undefined || input.replace_all !== undefined
        if (edits !== undefined && hasSingle) {
          throw new Error('provide either edits or old_string/new_string, not both')
        }
        if (edits !== undefined) {
          if (edits.length === 0) throw new Error('edits must contain at least one edit')
        } else {
          if (old_string === undefined || new_string === undefined) {
            throw new Error('old_string and new_string are required when edits is not provided')
          }
          if (old_string.length === 0) throw new Error('old_string must be a non-empty string')
          if (old_string === new_string) throw new Error('old_string and new_string must differ')
        }

        const abs = backend.resolve(file_path)
        const display = backend.rel(abs)
        const refuse = await checkObserved(abs, display)
        if (refuse) throw new Error(refuse)

        // 先在内存里算完再走审批：匹配失败是注定失败的调用，不该先打扰用户
        const before = await readTextFile(backend, abs, display)
        let text: string
        let count: number
        let replaceAll: boolean
        if (edits !== undefined) {
          const out = applyLiteralEdits(before, edits, display)
          text = out.text
          count = out.count
          replaceAll = edits.length === 1 ? (edits[0]?.replace_all ?? false) : false
        } else {
          const out = applyLiteralEdit(
            before,
            old_string!,
            new_string!,
            input.replace_all ?? false,
            display
          )
          text = out.text
          count = out.count
          replaceAll = input.replace_all ?? false
        }
        const editCount = edits === undefined ? 1 : edits.length

        const refused = await guardWrite('The file was not edited', {
          toolCallId: options.toolCallId,
          toolName: 'edit',
          command:
            editCount > 1
              ? `Edit file ${display} (${count} replacement(s) across ${editCount} edits)`
              : `Edit file ${display} (${count} replacement(s))`
        })
        if (refused) return refused

        await backend.writeFile(abs, text, { createParents: true })
        const after = await backend.stat(abs)
        if (after) observed.set(abs, versionOf(after))
        return formatEditOutput(display, replaceAll, editCount)
      }
    }),

    glob: tool({
      description:
        `Find files, not directories, whose paths match a glob pattern, including hidden and ignored files. Returns up to ${GLOB_MAX_RESULTS} paths.`,
      inputSchema: z.object({
        pattern: z
          .string()
          .describe(
            'Glob pattern to match file paths against (e.g. "**/*.ts", "src/**/*.test.js"). A pattern with no "/" matches the basename at any depth, so "*" and "*.ts" both search the whole tree; include a separator to anchor the depth.'
          ),
        path: z
          .string()
          .optional()
          .describe(
            'Directory to search in. Defaults to the session workspace; a relative path resolves against it.'
          )
      }),
      execute: async ({ pattern, path = '' }) => {
        if (pattern.trim().length === 0) throw new Error('pattern must be a non-empty string')
        if (path.length > 0 && path.trim().length === 0) {
          throw new Error('path must be a non-empty string when given')
        }
        const absPath = backend.resolve(path)
        if (!(await backend.stat(absPath))) {
          throw new Error(`cannot list "${path || '.'}": not found`)
        }
        /**
         * **包含**隐藏文件与被 .gitignore 忽略的文件，只排除版本库元数据目录。
         * 这条与 grep 相反（grep 遵守 .gitignore）。
         */
        const out = await backend.find({
          pattern,
          subPath: path,
          maxResults: GLOB_MAX_RESULTS,
          includeIgnored: true,
          ignore: (_rel, isDir) => {
            if (!isDir) return false
            const name = _rel.split('/').pop() ?? _rel
            return name === '.git' || name === '.svn' || name === '.hg' || name === '.bzr'
          }
        })
        if (!out.length) return 'No files found'
        const head = out.slice(0, GLOB_MAX_RESULTS)
        const more =
          out.length >= GLOB_MAX_RESULTS
            ? `\n\n(Showing ${head.length} paths. Narrow pattern or path to see more.)`
            : ''
        return `${head.join('\n')}${more}`
      }
    }),

    grep: tool({
      description:
        `Search file contents with a regular expression. Returns matching lines with line numbers, grouped by file. Returns up to ${GREP_MAX_MATCHES} matches.`,
      inputSchema: z.object({
        pattern: z.string().describe('Regular expression to search for.'),
        path: z
          .string()
          .optional()
          .describe(
            'File or directory to search. Defaults to the session workspace; a relative path resolves against it.'
          ),
        include: z
          .string()
          .optional()
          .describe(
            'One glob filter for which files to search (e.g. "*.ts", "*.{js,jsx}"). Not a list; negation is not supported.'
          )
      }),
      execute: async ({ pattern, path = '', include }) => {
        if (pattern.length === 0) throw new Error('pattern must be a non-empty string')
        if (path.length > 0 && path.trim().length === 0) {
          throw new Error('path must be a non-empty string when given')
        }
        if (include !== undefined) {
          if (include.trim().length === 0) throw new Error('include must be a non-empty glob when given')
          if (include.startsWith('!')) {
            throw new Error('include must be a positive glob filter; negated patterns ("!…") are not supported')
          }
        }
        // ripgrep 的内联不区分大小写写法在 JS RegExp 里不存在：拆出来当下面的 flag 用
        const insensitive = pattern.startsWith('(?i)')
        const source = insensitive ? pattern.slice(4) : pattern
        try {
          new RegExp(source, insensitive ? 'i' : '')
        } catch (e) {
          throw new Error(`invalid pattern: ${(e as Error).message}`)
        }
        const filePattern = include === undefined ? undefined : globToRegExpSource(include)
        if (filePattern) {
          try {
            new RegExp(filePattern, insensitive ? 'i' : '')
          } catch (e) {
            throw new Error(`invalid include glob: ${(e as Error).message}`)
          }
        }

        const absPath = backend.resolve(path)
        if (!(await backend.stat(absPath))) {
          throw new Error(`cannot search "${path || '.'}": not found`)
        }
        const files = await backend.search({
          pattern: source,
          caseInsensitive: insensitive,
          subPath: path,
          ...(filePattern ? { filePattern } : {}),
          ...(include !== undefined ? { includeGlob: include } : {}),
          context: 0,
          maxResults: GREP_MAX_MATCHES,
          maxFileBytes: MAX_SEARCH_FILE_SIZE,
          ignore: await backend.ignoreChecker()
        })
        const matches = files.flatMap((f) => f.hits.map((h) => ({ path: f.file, ...h })))
        if (!matches.length) return 'No matches found'
        return formatGrepOutput(files, matches.length)
      }
    }),

    run_command: tool({
      description:
        'Run a shell command in the workspace and return stdout + stderr. Use it for builds, tests, git, installing dependencies, starting services, etc. Default timeout is 120 seconds; if a local foreground command runs longer, it is NOT killed — it is moved to the background and returns a task id for task_wait. ' +
        'If output exceeds one tool result, the full text is saved under .fizz/tool-output/ and the result includes the relative path, total lines, and which lines were returned; ' +
        'read the rest with read offset/limit on that path, or search it with grep (common for full build/test logs). ' +
        'This is a real execution environment: explain the impact before deleting, overwriting, or running dangerous commands (rm -rf, git push --force, etc.). ' +
        'Set run_in_background: true for processes that must keep running after this turn (dev servers, watchers, long builds): the call returns a background task id immediately, ' +
        'it is not affected by this turn\'s timeout or stop, and its output shows in the task panel above the input box; do NOT set it when the current turn needs the output.' +
        shellNote +
        sandboxNote,
      inputSchema: z.object({
        // 不设 description：「这一步做什么」统一由引擎注入的 `intent` 表达，
        // 两个字段并存时模型只会填一个，另一个必填就会把整次调用卡在校验阶段。
        command: z.string().describe('The command to execute.'),
        timeoutMs: z
          .number()
          .optional()
          .describe(
            'Foreground wait timeout in milliseconds; default 120000, max 300000. On a local workspace, timeout moves the running command to the background (it is not killed) and returns a task id.'
          ),
        workdir: z
          .string()
          .optional()
          .describe(
            'Working directory for this command. Defaults to the session workspace; a relative path is resolved against it.'
          ),
        run_in_background: z
          .boolean()
          .optional()
          .describe(
            'Run in the background and return a job id immediately. No timeout applies. Do not set it when this turn needs the output.'
          ),
        // 沙箱关着时连提权字段都不暴露：模型看到可选参数就会预先填上，结果每次都撞
        // 「sandbox is off」报错白烧一步（与 web_fetch 没装浏览器时不暴露 engine 同一条口径）。
        ...(sandboxPolicy ? {
          sandbox_permissions: z
            .enum(['workspace-write', 'danger-full-access'])
            .optional()
            .describe(
              'Only together with `justification`: ask the user to widen the command sandbox for THIS call, after a write was denied. Omit it when the work can stay inside the workspace.'
            ),
          justification: z
            .string()
            .optional()
            .describe(
              'Required with `sandbox_permissions`: one short sentence for the user explaining why this exact command must write outside the workspace.'
            )
        } : {})
      }),
      execute: async (input, options) => {
        const { command } = input
        if (command.trim().length === 0) throw new Error('invalid command: expected a non-empty string')
        const runInBackground = input.run_in_background ?? false
        const cwd = input.workdir ?? ''

        const guardRequest = {
          toolCallId: options.toolCallId,
          toolName: 'run_command',
          command
        }

        /**
         * 沙箱提权：参数配对 / 阶梯校验必须在**弹任何卡之前** —— 参数写错不该让用户
         * 先看一张莫名其妙的审批卡；沙箱没开时也直接纠正模型，而不是问「要不要放宽」。
         */
        const effectiveSandboxMode: SandboxMode = sandboxPolicy?.mode ?? 'danger-full-access'
        const escalation = resolveSandboxEscalation(
          input.sandbox_permissions,
          input.justification,
          effectiveSandboxMode
        )
        let callSandbox = sandboxPolicy
        if (escalation) {
          // 只读档没有「放宽」可谈：照旧走 guardWrite 回绝（那里不弹卡，只回一句说明）
          if (currentMode() === 'readonly') {
            const refused = await guardWrite('The command was not run', guardRequest)
            if (refused) return refused
          }
          /*
           * 提权卡**同时就是这一次的执行审批**：用户点「允许一次」=「允许这条命令，且这一次
           * 放宽沙箱」。不再先过 guardWrite 那张卡 —— 否则一次提权要连点两张同义卡。
           */
          // 提权必须有确认通道：没有就按拒绝（与 guardWrite 同一条 fail-closed 口径）
          if (opts.requestConfirm === undefined) {
            return '"run_command" requires user confirmation, but no confirmation channel is available in this environment (no UI or approval integration). The call was cancelled. Tell the user it was not executed; do not retry.'
          }
          const approved = await opts.requestConfirm({
            ...guardRequest,
            sandboxJustification: escalation.justification,
            sandboxRequestedMode: escalation.mode
          })
          if (!approved) {
            return (
              'The user denied the sandbox access request; the command was **not** executed. Tell the user and, if possible, complete this step within the sandbox ' +
              '(write only to the workspace and temporary directories). Do not repeatedly request broader access.'
            )
          }
          // 只在**这一次调用**内放宽：不写设置、不记「始终允许」
          callSandbox = sandboxPolicyForMode(escalation.mode, backend.root)
        } else {
          const refused = await guardWrite('The command was not run', guardRequest)
          if (refused) return refused
        }
        const callSandboxMode: SandboxMode = callSandbox?.mode ?? 'danger-full-access'

        const execDir = backend.resolve(cwd)
        const stat = await backend.stat(execDir)
        if (!stat) throw new Error(`cannot run "${command}": working directory not found: ${cwd || '.'}`)
        if (stat.type !== 'dir') {
          throw new Error(`cannot run "${command}": workdir is not a directory: ${cwd || '.'}`)
        }

        /**
         * 后台执行：**先过权限闸、再登记**，与前台同一条口径（后台不等于免审批）。
         *
         * 这里刻意不建 per-command controller、不设超时 —— 这条命令的生命周期归任务登记表，
         * 本轮的 abort / 超时都打不到它（那正是「dev server 活过这一轮」的实现方式）。
         */
        if (runInBackground) {
          // 远端只有显式接入任务登记通道才支持后台执行，绝不回落到本机 spawn。
          if (backend.kind === 'remote' && !opts.onBackgroundCommand) {
            return 'Background execution (run_in_background) is not supported for remote workspaces yet; the command was **not** started. Run it in the foreground (subject to this turn’s timeout), or ask the user to start it in a terminal on the remote host.'
          }
          if (!opts.onBackgroundCommand) {
            return 'Background execution is not supported in this environment (no background-task registration channel); the command was **not** started. Run it in the foreground or ask the user to start it in a terminal.'
          }
          const started = await opts.onBackgroundCommand({
            command,
            cwd: execDir,
            title: command,
            ...(options.toolCallId ? { toolCallId: options.toolCallId } : {}),
            // 后台与前台同一条沙箱口径（含本次提权结果）
            sandboxMode: callSandboxMode
          })
          return [
            `Started in the background: ${command}`,
            `Task ID: ${started.id}`,
            'It is not limited by this turn’s timeout or cancellation. Output appears in the task panel above the input, where the user can stop it.',
            'Do not wait for its output in this turn. Run a foreground command when you need an immediate result, or continue other work and check the task panel later.'
          ].join('\n')
        }

        const t = clampInt(input.timeoutMs, 1000, 300_000, 120_000)
        /**
         * per-command 停止器：单条停止（调用方持有的 `stop()`）与整轮停止
         * （`options.abortSignal`）都只 abort 这一个 controller —— 互不影响。
         */
        const ctrl = new AbortController()
        const stop = () => ctrl.abort()
        if (options.abortSignal) {
          if (options.abortSignal.aborted) ctrl.abort()
          else options.abortSignal.addEventListener('abort', stop, { once: true })
        }
        const toolCallId = options.toolCallId
        const managedLocal = backend.kind === 'local' && opts.onAdoptCommand !== undefined
        if (managedLocal) {
          /**
           * 本地受管前台：超时 / 手动转后台都把这枚仍在跑的进程移交给任务登记表，
           * 工具立刻拿着任务 id 返回，Agent 不陪它耗到硬上限。
           */
          let managed: ManagedCommandHandle | undefined
          let adopted = false
          let outcomeSettled = false
          let adopting: Promise<{ id: string } | null> | undefined
          let softTimer: ReturnType<typeof setTimeout> | undefined
          let resolveOutcome!: (
            outcome:
              | { type: 'done'; result: WorkspaceExecResult }
              | { type: 'adopted'; id: string; reason: 'timeout' | 'detach' }
          ) => void
          const outcomePromise = new Promise<
            | { type: 'done'; result: WorkspaceExecResult }
            | { type: 'adopted'; id: string; reason: 'timeout' | 'detach' }
          >((resolve) => {
            resolveOutcome = resolve
          })
          const settleOutcome = (
            outcome:
              | { type: 'done'; result: WorkspaceExecResult }
              | { type: 'adopted'; id: string; reason: 'timeout' | 'detach' }
          ): void => {
            if (outcomeSettled) return
            outcomeSettled = true
            if (softTimer) clearTimeout(softTimer)
            resolveOutcome(outcome)
          }
          const adoptNow = async (
            reason: 'timeout' | 'detach'
          ): Promise<{ id: string } | null> => {
            if (adopted) return null
            if (!managed || outcomeSettled) return null
            if (!opts.onAdoptCommand) return null
            if (adopting) return adopting
            const current = managed
            adopting = (async () => {
              try {
                const res = await opts.onAdoptCommand!({
                  toolCallId,
                  command,
                  cwd: execDir,
                  title: command,
                  sandboxMode: callSandboxMode,
                  startedAt: current.startedAt,
                  output: current.getOutput(),
                  wait: current.done,
                  kill: () => current.kill('aborted'),
                  subscribe: (listener) => current.setOutputListener(listener)
                })
                // 命令可能在登记过程中刚好自然结束：已经收场就别再报转后台
                if (outcomeSettled) return null
                adopted = true
                current.detachAbort()
                options.abortSignal?.removeEventListener('abort', stop)
                settleOutcome({ type: 'adopted', id: res.id, reason })
                return res
              } catch {
                return null
              } finally {
                adopting = undefined
              }
            })()
            return adopting
          }
          const detach = (): Promise<{ id: string } | null> => adoptNow('detach')

          opts.onCommandStart?.(toolCallId, stop, detach)
          try {
            managed = await startManagedCommand(command, execDir, {
              signal: ctrl.signal,
              ...(callSandbox ? { sandbox: callSandbox } : {}),
              onOutput: (stream, chunk) => opts.onCommandOutput?.(toolCallId, stream, chunk)
            })
            const started = managed
            void started.done.then((result) => {
              if (adopted) return
              settleOutcome({ type: 'done', result })
            })
            softTimer = setTimeout(() => {
              if (outcomeSettled || adopted) return
              if (opts.onAdoptCommand) {
                void adoptNow('timeout').then((res) => {
                  if (!res && !outcomeSettled && !adopted) started.kill('timeout')
                })
              } else {
                started.kill('timeout')
              }
            }, t)
            const outcome = await outcomePromise
            if (outcome.type === 'adopted') {
              return formatDetachedOutput(
                outcome.reason,
                outcome.id,
                t,
                started.getOutput()
              )
            }
            return await formatShellOutput(backend, command, outcome.result, t)
          } finally {
            if (softTimer) clearTimeout(softTimer)
            opts.onCommandEnd?.(toolCallId)
            options.abortSignal?.removeEventListener('abort', stop)
          }
        }

        opts.onCommandStart?.(toolCallId, stop)
        try {
          const result = await backend.exec(command, {
            cwd: execDir,
            timeoutMs: t,
            signal: ctrl.signal,
            onOutput: (stream, chunk) => opts.onCommandOutput?.(toolCallId, stream, chunk),
            ...(callSandbox ? { sandbox: callSandbox } : {})
          })
          return await formatShellOutput(backend, command, result, t)
        } finally {
          opts.onCommandEnd?.(toolCallId)
          options.abortSignal?.removeEventListener('abort', stop)
        }
      }
    }),

    // 技能说明通常在**工作区之外**（用户级 / Claude 兼容目录），read 的
    // resolveInside 够不着，所以单独给一个只读工具（范围限制在已发现的技能目录内）。
    // 没有可用技能时干脆不暴露这个工具，免得模型拿着空清单乱试。
    ...(opts.skills?.length ? buildReadSkillTool(opts.skills) : {})
  }
  return filterToolSet(all as ToolSet, opts.includeTools)
}

/**
 * grep 结果（格式固定）：
 *
 * ```
 * Found 3 matches
 *
 * a.ts
 * Line 3: const x = 1
 * ```
 */
function formatGrepOutput(files: WorkspaceSearchFile[], total: number): string {
  const header =
    total > GREP_MAX_MATCHES ? `Found ${GREP_MAX_MATCHES} of ${total} matches` : `Found ${total} match(es)`
  const groups = files.map((f) => {
    const lines = f.hits.map((h) => {
      const text =
        h.text.length > GREP_MAX_LINE_BYTES
          ? `${h.text.slice(0, GREP_MAX_LINE_BYTES)} (line truncated)`
          : h.text
      return `Line ${h.line}: ${text}`
    })
    return `${f.file}\n${lines.join('\n')}`
  })
  return `${header}\n\n${groups.join('\n\n')}`
}

/**
 * `include` 是 glob（`*.ts`、`*.{js,jsx}`），而 Fizz 的本地搜索后端
 * 收的是**文件名正则**。这里做一层最小转换：`**` → `.*`、`*` → `[^/]*`、`?` → `.`、
 * `{a,b}` → `(a|b)`。远端后端本来就把 filePattern 当正则用，两边一致。
 *
 * ⚠️ P4 换成随包 ripgrep 之后，这段可以删掉（rg 直接吃 glob）。
 */
export function globToRegExpSource(glob: string): string {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*'
        i += 1
        if (glob[i + 1] === '/') i += 1
      } else {
        out += '[^/]*'
      }
      continue
    }
    if (ch === '?') {
      out += '.'
      continue
    }
    if (ch === '{') {
      const end = glob.indexOf('}', i)
      if (end > i) {
        const options = glob.slice(i + 1, end).split(',')
        out += `(${options.map((o) => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`
        i = end
        continue
      }
    }
    out += /[.*+?^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch
  }
  return `^${out}$`
}

/** 供 UI / 其他层复用的常量 */
export const TOOL_LIMITS = {
  readLimit: READ_LIMIT,
  readMaxLineLength: READ_MAX_LINE_LENGTH,
  readMaxBytes: READ_MAX_BYTES,
  grepMaxMatches: GREP_MAX_MATCHES,
  globMaxResults: GLOB_MAX_RESULTS
} as const
