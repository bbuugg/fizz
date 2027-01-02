/**
 * 后台任务登记表：服务端进程内的一份「正在跑 / 刚跑完」清单。
 *
 * ## 为什么需要它
 *
 * 有些活儿天然耗时长（`git clone` 几秒到十几分钟、以后的批量导入 / 备份同理），让用户的
 * HTTP 请求一直挂着等是最差的选择：切个页面就看不见了、关掉弹窗就等于放弃、网络一抖
 * 还以为挂了。所以这类活**统一登记成任务**：
 *
 * - 任务体在服务端跑，跟「谁在等」彻底解耦；
 * - 等待方（HTTP 路由）只是可选的一方 —— 它可以一直等（`wait()`），也可以
 *   `detach()` 后立刻收包（人不等了，活继续干）；
 * - 进度 / 结果落在 `listBackgroundTasks()` 里，状态栏那一小块 UI 直接渲染。
 *
 * ## 生命周期与边界
 *
 * - **进程内存储**，不落盘：跑在进程里的活本来就活不过进程，重启服务后列表清零是诚实的。
 * - 已结束的任务保留最近 `MAX_FINISHED` 条（状态栏要能显示「刚才那件事成了没」），
 *   更老的自动丢；运行中的永不自动丢。
 * - `cancel()` 会 **await 任务收场**再返回：克隆的取消要等「杀进程 + 删半成品目录」做完，
 *   否则用户点完取消立刻重试同一个目录会撞「目标目录已存在」。
 * - **日志随任务走**：任务体通过 `run(signal, log)` 写行（进度 / 外部命令原文 / 失败原因），
 *   每条最多留 `MAX_LOG_LINES` 行、单行截断到 2k 字符；含 `%` 的进度行**原地覆盖**
 *   上一行（git 的进度条几秒就能刷掉几百行额度）。完整日志走 `getBackgroundTaskDetail`，
 *   列表里只带最新一行（`lastLog`）。
 *
 * ⚠️ 别把「取消」写成「删掉这条任务」：任务要留在列表里显示「已取消」，用户才知道
 * 自己那一下点成功了。
 */
import { randomUUID } from 'node:crypto'
import type { BackgroundTaskDetail, BackgroundTaskLogLevel, BackgroundTaskLogLine, BackgroundTaskStatus, BackgroundTaskView } from '@fizz/agent'
import { cleanLogLine } from '@fizz/tools'
import { appLog } from '@fizz/workspace'
import { emitServerEvent } from './state'
import { queueConversationNotice } from './conversation-notices'

/** 已结束的任务最多留这么多条（运行中的不占名额、也不会被挤掉） */
const MAX_FINISHED = 20

/**
 * 每条任务最多留这么多行日志。
 *
 * `git clone` 的进度条能刷上千行（`Receiving objects: 1%…100%`），而人真正要看的是
 * 「现在到哪了 / 最后为什么失败」。留 400 行足够回溯，又不至于把进程内存吃出问题。
 */
const MAX_LOG_LINES = 400

/** 单行上限：git 有时会把整段 help / 脏输出塞进一行，截断比留一坨更难读 */
const MAX_LOG_LINE_CHARS = 2_000

/**
 * 写一行日志。**同步**且不抛 —— 任务体在进程里跑，日志不该成为新的失败点。
 *
 * `level` 缺省 `info`；`warn` / `error` 只是给界面上色用的。
 */
export type BackgroundTaskLogger = (text: string, level?: BackgroundTaskLogLevel) => void

/** 任务体的返回值：`value` 给等待方，`summary` 给任务列表 */
export interface BackgroundTaskOutcome {
  /** 等待方（HTTP 路由）要拿到的原始值 */
  value?: unknown
  /** 列表里展示的结果摘要 */
  summary?: { workspaceId?: string; path?: string }
  /** 完成后的结果正文（子智能体结论 / 命令尾输出），详情与 `task_wait` 读它 */
  result?: string
  /** 任务体显式声明的终态（缺省 done；failed 要带 error；canceled 用于工具侧主动停止） */
  status?: 'done' | 'failed' | 'canceled'
  /** status === 'failed' 时的失败原因 */
  error?: string
}

export interface StartBackgroundTaskInput {
  /**
   * 指定 id（调用方已有自己的句柄时必须传，否则它取消不到这条任务）；
   * 缺省随机生成。
   */
  id?: string
  /**
   * 发起它的会话 id。有值 = 这条任务属于那个会话（会话里那块面板只看自己的、
   * 删会话连带停掉）；缺省 = 全局任务（项目页的克隆这类，只出现在状态栏清单里）。
   *
   * ⚠️ 登记后**不可改**：切换 / 改名 / 归档会话都不重新归属，否则任务会在会话之间跳来跳去。
   */
  sessionId?: string
  /** 任务种类，如 `git-clone` */
  kind: string
  /** 一行标题 */
  title: string
  /** 副标题：目标路径这类定位信息 */
  detail?: string
  /** 开始时刻（毫秒）；缺省 = 登记现在。接管已跑命令时传原命令的启动时刻 */
  startedAt?: number
  /**
   * 任务级硬上限（毫秒）：到点强制 abort 并标记 `[hard timeout]`。
   * 只给「超时转后台」的命令用；显式 `run_in_background` 不传 = 无上限。
   */
  hardTimeoutMs?: number
  /**
   * 是否附着在当前轮次上（子智能体）：父轮收尾时会中止仍附着的任务；
   * 显式 detach 后置 false，父轮收尾不再管它。
   */
  attachedToTurn?: boolean
  /**
   * 任务体。`signal` 被 abort 时应当**尽快收场并清理半成品**，然后抛错或返回。
   *
   * `log` 是这条任务专属的日志入口（写进状态栏那张清单，可展开查看）：
   * 慢慢跑的活儿应该把关键节点和外部输出（git 的进度 / 报错原文）写进去 ——
   * 用户看不到「为什么还没好」时，日志就是唯一的解释。
   * 调用 commit() 前仍允许取消；它会检查取消信号并同步关闭取消入口，只用于不可逆提交。
   */
  run: (
    signal: AbortSignal,
    log: BackgroundTaskLogger,
    report: (done: number, total: number) => void,
    commit: () => void
  ) => Promise<BackgroundTaskOutcome | void>
}

/** 等待结果：任务结束，或等待方主动撤（`detached`） */
export type BackgroundTaskWaitResult =
  | { detached: true }
  | {
      detached: false
      status: BackgroundTaskStatus
      value?: unknown
      error?: string
      /** 失败时的原始异常：路由要按 `ProjectServiceError.status` 回 4xx / 5xx */
      errorObject?: unknown
    }

/** 任务句柄：登记后只通过它读 / 等 / 停，别直接摸内部结构 */
export interface BackgroundTaskHandle {
  id: string
  view: () => BackgroundTaskView
  /**
   * 等结局。`detached: true` 表示**只是等待方撤了**（任务还在跑），
   * 其余情况任务一定已经结束（`status` 为 done / failed / canceled）。
   */
  wait: () => Promise<BackgroundTaskWaitResult>
  /** 取消并**等它收场**（含清理）；已结束的任务不会被打断，直接返回当前视图 */
  cancel: () => Promise<BackgroundTaskView | null>
  /** 转到后台：等待方立刻收包，任务继续；子智能体任务同时脱离当前轮次 */
  detach: () => void
  /** 是否仍附着在当前轮次（子智能体转后台后为 false） */
  isAttachedToTurn: () => boolean
}

interface Entry {
  transferProgress?: BackgroundTaskView['transferProgress']
  id: string
  sessionId?: string
  kind: string
  title: string
  detail?: string
  status: BackgroundTaskStatus
  startedAt: number
  finishedAt?: number
  error?: string
  errorObject?: unknown
  workspaceId?: string
  path?: string
  /** 等待方拿走的原始返回值 */
  value?: unknown
  /** 结果正文（详情 / task_wait 用） */
  result?: string
  /** 任务级硬上限的绝对时刻（毫秒） */
  hardTimeoutAt?: number
  /** 硬上限总时长（报错文案用） */
  hardTimeoutMs?: number
  /** 是否被硬上限主动终止 */
  hardTimedOut?: boolean
  /** 硬上限定时器 */
  hardTimer?: ReturnType<typeof setTimeout>
  /** 子智能体任务是否仍附着在当前轮次（显式转后台 = false） */
  attachedToTurn?: boolean
  /** 日志行（上限 MAX_LOG_LINES，超了从最老的丢） */
  logs: BackgroundTaskLogLine[]
  controller: AbortController
  /** 不可逆的提交已开始，取消只能等待真实终态。 */
  committed?: boolean
  /** 「转到后台」：只让等待方撤，任务继续 */
  detachCtrl: AbortController
  done: Promise<void>
}

const tasks = new Map<string, Entry>()
/** 任务状态变化等待者（`waitForBackgroundTasks`）：每次 notifyChanged 都叫醒重查 */
const changeWaiters = new Set<() => void>()

/** 硬上限默认值：超时转后台的命令默认 30 分钟硬上限（可被调用方覆盖） */
export const DEFAULT_BACKGROUND_HARD_TIMEOUT_MS = 30 * 60_000

/**
 * 广播「清单变了」（`backgroundTasks:changed`）。
 *
 * 只是**失效信号**：不带任务本体，各端收到就重拉一次清单 —— 任务输出是高频的，
 * 把内容塞进事件等于把全局状态 WS 变成日志通道。
 *
 * 包一层 try/catch：这里是任务起跑前最后一道，广播失败不该让任务起不来
 * （单测 / 启动早期没有事件总线时同理）。
 */
function notifyChanged(): void {
  try {
    emitServerEvent({ type: 'backgroundTasks:changed' })
  } catch {
    // 事件总线不可用：清单轮询会兜住
  }
  for (const wake of [...changeWaiters]) wake()
}

function canCancel(entry: Entry): boolean {
  return entry.status === 'running' && !entry.committed && !entry.controller.signal.aborted
}

/** 到点就 resolve 的 promise：`signal` 不 abort 则永不 settle */
function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true })
  })
}

/**
 * 「进度行」的归并键：`Receiving objects: 45% (45/100)` 与 `… 90% (90/100)`
 * 抹掉数字、压掉空白后是同一个串 —— 它们说的是同一件事，只保留最新一条。
 *
 * 空白也要归一：git 的进度是**右对齐**的（`  9%` / ` 99%` / `100%`），只抹数字的话
 * 位数一变就成了三个不同的键，进度条又会刷出好几行。
 *
 * 只对含 `%` 的行生效：普通日志（比如连续两条「重试第 N 次」）不该被吃掉。
 */
function progressKey(text: string): string | null {
  if (!text.includes('%')) return null
  return text.replace(/[\d.]+/g, '#').replace(/\s+/g, ' ')
}

function toView(entry: Entry): BackgroundTaskView {
  const last = entry.logs[entry.logs.length - 1]
  return {
    id: entry.id,
    ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
    kind: entry.kind,
    title: entry.title,
    ...(entry.detail ? { detail: entry.detail } : {}),
    status: entry.status,
    startedAt: entry.startedAt,
    ...(entry.finishedAt ? { finishedAt: entry.finishedAt } : {}),
    ...(entry.error ? { error: entry.error } : {}),
    ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
    ...(entry.path ? { path: entry.path } : {}),
    ...(entry.transferProgress ? { transferProgress: entry.transferProgress } : {}),
    cancelable: canCancel(entry),
    ...(last ? { lastLog: last.text } : {}),
    logCount: entry.logs.length,
    ...(entry.result !== undefined ? { hasResult: true } : {}),
    ...(entry.attachedToTurn !== undefined ? { attachedToTurn: entry.attachedToTurn } : {})
  }
}

/** 只留最近 MAX_FINISHED 条已结束的（按结束时间倒序丢最老的） */
function prune(): void {
  const finished = [...tasks.values()]
    .filter((e) => e.status !== 'running')
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
  for (const stale of finished.slice(MAX_FINISHED)) tasks.delete(stale.id)
}

/**
 * 后台任务终结 → 通知主智能体（失败也唤醒）。
 *
 * 处理脱离轮次（`attachedToTurn !== true`）的 `subagent` 与 `agent-command` 任务：
 * 附着在当前轮次的前台子智能体本来就在本轮 await 里；其它任务（git 克隆、标题生成等）
 * 不唤醒，避免打扰主对话。
 */
function queueBackgroundTaskCompletionNotice(entry: Entry): void {
  if (entry.attachedToTurn === true) return
  const sessionId = entry.sessionId
  if (!sessionId) return
  if (entry.status !== 'done' && entry.status !== 'failed') return
  if (entry.kind !== 'subagent' && entry.kind !== 'agent-command') return
  const base = {
    conversationId: sessionId,
    id: entry.id,
    title: entry.title,
    ...(entry.detail ? { summary: entry.detail } : {}),
    status: entry.status,
    ...(entry.result !== undefined ? { result: entry.result } : {}),
    ...(entry.error ? { error: entry.error } : {}),
    createdAt: entry.finishedAt ?? Date.now(),
    extraLines: () => {
      const running = [...tasks.values()]
        .filter(
          (task) =>
            task.sessionId === sessionId &&
            task.attachedToTurn !== true &&
            (task.kind === 'subagent' || task.kind === 'agent-command') &&
            task.status === 'running' &&
            task.id !== entry.id
        )
        .map((task) => task.id)
      return running.length > 0
        ? [
            `仍在运行的后台任务：${running.join(', ')}。处理完当前工作后，可调用 task_wait（不传 taskIds 或传这些 taskId）等待下一个完成的后台任务。`
          ]
        : []
    }
  }
  queueConversationNotice(
    entry.kind === 'subagent'
      ? { kind: 'subagent', ...base }
      : { kind: 'command', ...base }
  )
}

/** 把内部结构包成句柄（登记与查询共用同一份，别写两遍） */
function handleOf(entry: Entry): BackgroundTaskHandle {
  return {
    id: entry.id,
    view: () => toView(entry),
    wait: async () => {
      // 已经 detach 过（或就在这一刻 detach）：别等，直接告诉等待方撤
      const detached = await Promise.race([
        entry.done.then(() => false),
        aborted(entry.detachCtrl.signal).then(() => true)
      ])
      if (detached) return { detached: true }
      return {
        detached: false,
        status: entry.status,
        ...(entry.value !== undefined ? { value: entry.value } : {}),
        ...(entry.error ? { error: entry.error } : {}),
        ...(entry.errorObject ? { errorObject: entry.errorObject } : {})
      }
    },
    cancel: async () => {
      if (entry.status !== 'running') return toView(entry)
      if (canCancel(entry)) entry.controller.abort()
      await entry.done
      return toView(entry)
    },
    detach: () => {
      const wasAttached = entry.attachedToTurn
      entry.attachedToTurn = false
      if (!entry.detachCtrl.signal.aborted) entry.detachCtrl.abort()
      // 附着中的子智能体转到后台：清单要从「派活卡」切进「后台任务」，立刻广播一次
      if (wasAttached !== false) notifyChanged()
    },
    isAttachedToTurn: () => entry.attachedToTurn !== false
  }
}

/** 登记并**立刻开跑**一条后台任务；返回句柄 */
export function startBackgroundTask(input: StartBackgroundTaskInput): BackgroundTaskHandle {
  const id = input.id?.trim() || randomUUID()
  const startedAt = input.startedAt ?? Date.now()
  const entry: Entry = {
    id,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    kind: input.kind,
    title: input.title,
    ...(input.detail ? { detail: input.detail } : {}),
    status: 'running',
    startedAt,
    logs: [],
    controller: new AbortController(),
    detachCtrl: new AbortController(),
    ...(input.attachedToTurn !== undefined ? { attachedToTurn: input.attachedToTurn } : {}),
    ...(input.hardTimeoutMs && input.hardTimeoutMs > 0
      ? { hardTimeoutMs: input.hardTimeoutMs, hardTimeoutAt: startedAt + input.hardTimeoutMs }
      : {}),
    done: Promise.resolve()
  }
  /*
   * 同一个 id 重复登记（旧任务还没收场就又发了一次）：以新任务为准。
   *
   * ⚠️ **覆盖前必须先把旧任务停掉**。`tasks` 是「谁还在跑」的**唯一**登记处，一旦被
   * 新 entry 顶掉，旧 entry 的 controller 就没有任何引用者了 —— 它的进程还活着，但
   * 列表里查不到、界面上点不到、`stopAllRunning()` 也遍历不到，等于凭空多一个
   * 谁也杀不掉的孤儿。随机 UUID 的调用方打不到这条，但 git-clone 这类由渲染端指定
   * id 的路径重复提交一次就会撞上。
   *
   * 只 abort 不 await：这里是同步登记函数，旧任务体的收场（杀进程树 + 清半成品）
   * 由它自己的 `done` 链走，新任务不该被它拖住。
   */
  const previous = tasks.get(id)
  if (previous && canCancel(previous)) {
    previous.controller.abort()
  }
  tasks.set(id, entry)
  // 先广播再起跑：会话里的面板要能立刻看到这一行（不必等它产出第一行日志）
  notifyChanged()

  /**
   * 写一行日志：剥 ANSI → 裁剪单行长度 → 进度行原地替换 → 追加 → 裁掉超量的老行。
   *
   * 剥 ANSI 放在最前面：外部命令哪怕走的是管道也会带颜色（`npm run` 注入 `FORCE_COLOR`，
   * dev server 的启动横幅就是 `\u001b[32m➜\u001b[39m…`），而日志面板是**纯文本渲染**，
   * 不剥就会原样显示 `[32m➜[39m`。只有转义的行剥完是空的，正好一起丢掉 —— 那是清行 /
   * 光标移动，纯文本里等于空行。规则见 `@fizz/tools` 的 `ansi.ts`。
   *
   * 进度行替换这一步是必需的：`git clone --progress` 在 `\r` 上反复刷同一行，
   * 不归并的话 400 行的额度几秒就被一个进度条吃光，真正的报错反而被挤掉。
   */
  const log: BackgroundTaskLogger = (text, level = 'info') => {
    const trimmed = cleanLogLine(String(text ?? ''))
    if (!trimmed) return
    const clipped =
      trimmed.length > MAX_LOG_LINE_CHARS ? `${trimmed.slice(0, MAX_LOG_LINE_CHARS)}…` : trimmed
    const last = entry.logs[entry.logs.length - 1]
    if (last) {
      const nextKey = progressKey(clipped)
      if (nextKey !== null && progressKey(last.text) === nextKey) {
        last.text = clipped
        last.at = Date.now()
        last.level = level
        return
      }
    }
    entry.logs.push({ at: Date.now(), level, text: clipped })
    if (entry.logs.length > MAX_LOG_LINES) entry.logs.splice(0, entry.logs.length - MAX_LOG_LINES)
  }

  const hardTimeoutMessage = (): string => {
    const ms = entry.hardTimeoutMs ?? input.hardTimeoutMs ?? DEFAULT_BACKGROUND_HARD_TIMEOUT_MS
    const minutes = Math.max(1, Math.round(ms / 60_000))
    return `[hard timeout] 命令超过硬上限（${minutes} 分钟），已终止进程树`
  }

  // 任务级硬上限：到点强制终止（与用户取消区分：终态标 failed + `[hard timeout]`）
  if (entry.hardTimeoutAt !== undefined) {
    const remaining = Math.max(0, entry.hardTimeoutAt - Date.now())
    const timer = setTimeout(() => {
      if (!canCancel(entry)) return
      entry.hardTimedOut = true
      try {
        log(
          `已到达硬上限（${Math.max(1, Math.round((entry.hardTimeoutMs ?? 0) / 60_000))} 分钟），正在终止进程树`,
          'warn'
        )
      } catch {
        // 日志失败不能拖住终止
      }
      entry.controller.abort()
    }, remaining)
    ;(timer as { unref?: () => void }).unref?.()
    entry.hardTimer = timer
  }

  entry.done = (async () => {
    try {
      const outcome = (await input.run(entry.controller.signal, log, (done, total) => {
        entry.transferProgress = { done, total }
      }, () => {
        entry.controller.signal.throwIfAborted()
        entry.committed = true
        notifyChanged()
      })) ?? {}
      if (entry.hardTimedOut) {
        entry.status = 'failed'
        entry.error = hardTimeoutMessage()
        entry.errorObject = new Error(entry.error)
        // 硬上限由 abort 触发，任务体仍可能返回已捕获的输出：和普通失败一样保留结果正文
        entry.result = outcome.result
        log(`失败：${entry.error}`, 'error')
      } else if (entry.controller.signal.aborted || outcome.status === 'canceled') {
        // 取消与「恰好跑完」撞一起时按取消算：被要求 abort 之后的结果不能当成功
        entry.status = 'canceled'
      } else if (outcome.status === 'failed') {
        entry.status = 'failed'
        entry.error = outcome.error ?? '任务失败'
        entry.errorObject = new Error(entry.error)
        entry.result = outcome.result
        log(`失败：${entry.error}`, 'error')
      } else {
        entry.status = 'done'
        entry.value = outcome.value
        entry.result = outcome.result
        entry.workspaceId = outcome.summary?.workspaceId
        entry.path = outcome.summary?.path
        // 先落状态再写终局行，顺序看着才对（日志面板里「完成」永远是最后一行）
        log(
          outcome.summary?.path ? `完成 → ${outcome.summary.path}` : '完成',
          'info'
        )
      }
    } catch (err) {
      // 硬上限导致的 abort 优先于「用户取消」：要明确标出是超时杀的
      if (entry.hardTimedOut) {
        entry.status = 'failed'
        entry.error = hardTimeoutMessage()
        entry.errorObject = err
        log(`失败：${entry.error}`, 'error')
      } else if (entry.controller.signal.aborted) {
        // 被 abort 的任务体抛什么都归「已取消」：那是用户按的，不是故障
        entry.status = 'canceled'
      } else {
        entry.status = 'failed'
        entry.error = err instanceof Error ? err.message : String(err)
        entry.errorObject = err
        log(`失败：${entry.error}`, 'error')
      }
    } finally {
      if (entry.hardTimer) clearTimeout(entry.hardTimer)
      // 取消的收尾话术保持通用（这张表不只服务克隆，别替任务体承诺它做过什么清理）
      if (entry.status === 'canceled') log('已取消', 'warn')
      if (entry.status === 'failed') {
        const reason =
          entry.errorObject instanceof Error
            ? (entry.errorObject.stack ?? entry.errorObject.message)
            : (entry.error ?? '任务失败')
        appLog.error(
          'task',
          `后台任务「${entry.title}」失败：${entry.error ?? '任务失败'}`,
          entry.detail ? `${entry.detail}\n${reason}` : reason
        )
      }
      entry.finishedAt = Date.now()
      prune()
      // 收场（成功 / 失败 / 取消）都要广播：会话里那一行要变成终态、并开始算优雅窗口
      notifyChanged()
      queueBackgroundTaskCompletionNotice(entry)
    }
  })()

  return handleOf(entry)
}

/** 列表：**运行中的排在前面**，同组按开始时间倒序（新活的在最上面） */
export function listBackgroundTasks(): BackgroundTaskView[] {
  return [...tasks.values()]
    .sort((a, b) => {
      const running = Number(b.status === 'running') - Number(a.status === 'running')
      return running !== 0 ? running : b.startedAt - a.startedAt
    })
    .map(toView)
}

/** 取句柄（不存在返回 null） */
export function getBackgroundTask(id: string): BackgroundTaskHandle | null {
  const entry = tasks.get(id)
  return entry ? handleOf(entry) : null
}

/**
 * 单条任务的详情：任务本体 + **保留的**日志行（时间升序，最新在最后）。
 *
 * 单独一条接口而不是塞进列表：列表每 2s 轮询一次，日志只有用户点开某一行时才有人看，
 * 塞进列表等于每次轮询都白传几十 KB。
 */
export function getBackgroundTaskDetail(id: string): BackgroundTaskDetail | null {
  const entry = tasks.get(id)
  if (!entry) return null
  // 复制一份再回：日志数组是活的，序列化过程中还可能被任务体追加
  return {
    task: toView(entry),
    logs: entry.logs.map((line) => ({ ...line })),
    ...(entry.result !== undefined ? { result: entry.result } : {})
  }
}

/** 取消一条任务并等它收场；任务不存在返回 null */
export async function cancelBackgroundTask(id: string): Promise<BackgroundTaskView | null> {
  const handle = getBackgroundTask(id)
  if (!handle) return null
  return await handle.cancel()
}

/**
 * 停掉某个会话名下**所有**还在跑的任务，返回停了几条（删会话时调）。
 *
 * **只发信号、不等收场**：删除路径不能因为某条任务杀不掉而失败，也不能等它慢慢收尾
 * （那条会话马上就要从侧栏消失，用户不该盯着一个转圈等）。任务体自己负责尽快收场。
 *
 * ⚠️ **归档不调这个**：归档是可逆标记，杀进程是不可逆的副作用。只有真删除才停。
 */
export function stopSessionRunning(sessionId: string): number {
  let stopped = 0
  for (const entry of tasks.values()) {
    if (entry.sessionId !== sessionId) continue
    if (!canCancel(entry)) continue
    entry.controller.abort()
    stopped += 1
  }
  return stopped
}

/**
 * 手动停止主智能体对话：结束该会话下所有仍在跑的子智能体任务（前台/后台都算），返回停了几条。
 *
 * 只挑 `kind === 'subagent'`，不碰后台命令（dev server 这类不是子智能体，手动停一轮对话
 * 不该顺带把它们杀了）。只发信号、不等收场；被中止的子智能体会以 canceled 收场，
 * 不会走完成通知去把刚停下的主智能体重新唤醒。
 */
export function stopSessionSubagents(sessionId: string): number {
  let stopped = 0
  for (const entry of tasks.values()) {
    if (entry.sessionId !== sessionId) continue
    if (entry.kind !== 'subagent') continue
    if (!canCancel(entry)) continue
    entry.controller.abort()
    stopped += 1
  }
  return stopped
}

/**
 * 停掉**所有**还在跑的后台任务（进程退出前调），返回停了几条。
 *
 * 为什么必须有这一步：后台命令是 `detached` 起的（自成进程组，`kill(-pid)` 才能一次
 * 带走 `npm run` 派生出来的整棵树），代价是**父进程退出它们不会跟着退**。不停的话，
 * 用户下次开机就会看到一堆占着端口的孤儿 dev server —— 而且再也关不掉了：登记表已经
 * 随进程消失，没有任何界面能停它们。
 *
 * 与 `stopSessionRunning` 同一口径：只发信号、不等收场（退出流程不该被一条杀不掉的
 * 进程拖住，宽限由 `shutdown` 的超时兜底）。
 */
export function stopAllRunning(): number {
  let stopped = 0
  for (const entry of tasks.values()) {
    if (!canCancel(entry)) continue
    entry.controller.abort()
    stopped += 1
  }
  return stopped
}

/** 转到后台；任务不存在返回 null */
export function detachBackgroundTask(id: string): BackgroundTaskView | null {
  const handle = getBackgroundTask(id)
  if (!handle) return null
  handle.detach()
  return handle.view()
}

/** 任务是否仍附着在当前轮次（子智能体）；不存在按仍附着处理（保守：收尾时照常中止） */
export function isBackgroundTaskAttachedToTurn(id: string): boolean {
  const entry = tasks.get(id)
  return entry ? entry.attachedToTurn !== false : true
}

/** 任务结果正文（未结束 / 不存在 / 没结果返回 undefined） */
export function getBackgroundTaskResult(id: string): string | undefined {
  return tasks.get(id)?.result
}

/**
 * 等一批任务结束（`any` = 任意一条结束，`all` = 全部结束），最多等 `timeoutMs`。
 * 不存在的 id 视为已结束（不会永远吊住等待方）。
 */
export function waitForBackgroundTasks(
  ids: string[],
  mode: 'any' | 'all',
  timeoutMs: number,
  signal?: AbortSignal
): Promise<void> {
  if (ids.length === 0 || signal?.aborted) return Promise.resolve()
  const isFinished = (id: string): boolean => {
    const entry = tasks.get(id)
    return !entry || entry.status !== 'running'
  }
  const conditionMet = (): boolean => {
    if (mode === 'all') return ids.every(isFinished)
    return ids.some(isFinished)
  }
  if (conditionMet()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const done = (): void => {
      changeWaiters.delete(onChange)
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const onChange = (): void => {
      if (conditionMet()) done()
    }
    changeWaiters.add(onChange)
    signal?.addEventListener('abort', done, { once: true })
    timer = setTimeout(done, timeoutMs)
    ;(timer as { unref?: () => void }).unref?.()
  })
}

/** 关掉一条**已结束**的任务；还在跑的关不掉（返回 false，调用方回 409） */
export function dismissBackgroundTask(id: string): boolean {
  const entry = tasks.get(id)
  if (!entry || entry.status === 'running') return false
  tasks.delete(id)
  return true
}

/** 清掉全部已结束的任务 */
export function clearFinishedBackgroundTasks(): void {
  for (const entry of [...tasks.values()]) {
    if (entry.status !== 'running') tasks.delete(entry.id)
  }
}
