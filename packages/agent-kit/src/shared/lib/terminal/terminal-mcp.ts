/**
 * 终端工具：读取 / 执行 / 发按键都落在**发起本轮对话的那条可见 xterm** 上。
 *
 * ## 目标固定
 *
 * 每次调用的目标由 `callTerminalTool` 的 `boundTabKey` 显式传入 —— 这是发请求那一刻
 * 捕获的标签 key，**不随焦点 / 可见性变化**。多个终端标签各自跑助手时也不会串台。
 *
 * ## 增量靠原始输出环形缓冲
 *
 * `run_in_terminal` 与 `read_terminal_output` 取「命令之后的新输出」靠
 * `outputOffset` / `readSince`（见 `terminal-registry.ts`），**不能**改成「执行前后比
 * xterm 缓冲长度」：滚动缓冲只有 1000 行，长任务几秒就顶满，长度不再增长，做差出来
 * 的是碎片甚至空串，模型会以为没输出然后连读。
 *
 * ## 等待靠「输出安静」而不是固定 sleep
 *
 * 判定在 `output-settle.ts`：快命令很快返回，长命令在跑完的那一刻返回。安静 ≠ 跑完，
 * 所以工具说明里让模型看末尾有没有提示符，交互式程序用 `send_keys` 退出。
 */
import type { ClientToolSpec } from '@fizz/contracts/agent-api'
import { toTerminalInput } from '@fizz/agent-kit/shared/lib/terminal-input'
import { TERMINAL_EMPTY, TERMINAL_NO_OUTPUT } from '@fizz/agent-kit/shared/lib/terminal/display'
import {
  getActiveTerminalTabKey,
  kindLabel,
  listTerminals,
  liveTerminal,
  type TerminalHandle
} from '@fizz/agent-kit/shared/lib/terminal/terminal-registry'
import { waitForNewOutput, waitForOutputToSettle } from '@fizz/agent-kit/shared/lib/terminal/output-settle'
import { TERMINAL_TOOL_SPECS } from '@fizz/agent-kit/shared/lib/terminal/terminal-tool-specs'

/** 把语义化按键翻译成终端控制字节（与 dogi 的 translateKeys 同一套写法） */
export function translateKeys(keys: string): string {
  return keys
    .replace(/C-([a-zA-Z])/g, (_match, char: string) =>
      String.fromCharCode(char.toUpperCase().charCodeAt(0) & 0x1f)
    )
    .replace(/Escape/gi, '\u001b')
    .replace(/Enter|Return/gi, '\r')
    .replace(/\r?\n/g, '\r')
}

const DEFAULT_WAIT_MS = 10_000
/**
 * 单次调用的等待上限。
 *
 * **必须小于服务端的 `CLIENT_TOOL_TIMEOUT_MS`（60s，见 `apps/server/src/server/client-tool-gate.ts`）**：
 * 客户端工具是「服务端挂起 → 客户端回填」的，超过那个闸门就直接按调用超时收场，
 * 我们精心攒的那段输出一个字都回不去。45s 留 15s 给读缓冲 / 回填。
 */
const MAX_WAIT_MS = 45_000
const DEFAULT_READ_CHARS = 4000
/** 单次回给模型的字符上限：长任务的日志可以几十万字符，整段塞进去会把上下文撑爆 */
const MAX_DELTA_CHARS = 12_000
const MAX_READ_CHARS = 12_000
/**
 * 输出安静多久算「这条命令跑完了」。
 *
 * - 前 5 秒用 600ms：比 shell 回显 → 输出 → 提示符之间的正常间隔宽，又不至于让 `ls`
 *   这种命令白等；
 * - 跑过 5 秒就是长任务了，改成 2 秒：构建 / 安装 / 编译本来就一顿一顿地打日志，
 *   一两秒的间隙是常态，还按 600ms 判会「提前收工」，模型只好反复 `read_terminal_output`。
 */
const SHORT_IDLE_MS = 600
const LONG_IDLE_MS = 2_000
const LONG_AFTER_MS = 5_000
const idleWindow = (elapsedMs: number): number =>
  elapsedMs >= LONG_AFTER_MS ? LONG_IDLE_MS : SHORT_IDLE_MS
/**
 * `read_terminal_output` 的默认等待上限。
 *
 * 它以前是「立刻返回当前缓冲」，模型为了等一条长命令只好**疯狂连读**（每次几十毫秒，
 * 一轮几十次），既刷屏又费 token。现在它会**等新输出出现**：命令还在跑时用它等，
 * 一次调用拿一段，别连着调。
 */
const DEFAULT_READ_WAIT_MS = 20_000
/**
 * `read_terminal_output` 第一阶段的耐心：这么久还没新输出就先返回。
 *
 * 「看一眼当前屏幕」（查交互式程序 / 确认提示符）是它的常见用法，不能因为终端本来
 * 就不动而干等满 `waitMs`。
 */
const FIRST_OUTPUT_MS = 8_000

/**
 * 只有**已登记且存活**的绑定标签才给工具：终端没开 / 已退出时，模型拿到工具也只会
 * 一条条失败。
 */
export function listTerminalToolSpecs(tabKey: string | null | undefined): ClientToolSpec[] {
  if (!tabKey || !liveTerminal(tabKey)) return []
  return TERMINAL_TOOL_SPECS.map((spec) => ({ ...spec }))
}

const tails = new Map<string, Promise<void>>()
/** 按句柄而非标签记录已交付偏移；标签关闭后可自动回收，重建终端不继承旧游标。 */
const consumedOffsets = new WeakMap<TerminalHandle, number>()

function readDelta(handle: TerminalHandle, since: number): ReturnType<TerminalHandle['readSince']> {
  const delta = handle.readSince(since)
  consumedOffsets.set(handle, delta.offset)
  return delta
}

/** 把 task 挂到 `key` 那条队列的队尾（同一条终端上的调用必须串行，见文件头） */
function serializeOn<T>(key: string, task: () => Promise<T> | T): Promise<T> {
  const prev = tails.get(key) ?? Promise.resolve()
  // 前一个失败也要接着跑，所以两个分支都接同一个 task（队列不会因一次报错卡死）
  const run = prev.then(task, task)
  const tail = run.then(
    () => undefined,
    () => undefined
  )
  tails.set(key, tail)
  void tail.then(() => {
    // 只有自己仍是队尾时才清（期间可能已经排了新任务）
    if (tails.get(key) === tail) tails.delete(key)
  })
  return run
}

/** 需要按终端串行的工具：它们读写某条终端的缓冲 / 输入。`list_terminal_sessions` 只读清单，不排队。 */
const SERIALIZED_TOOLS = new Set(['run_in_terminal', 'read_terminal_output', 'send_keys'])

function requireTerminal(boundTabKey: string): TerminalHandle {
  const handle = liveTerminal(boundTabKey)
  if (!handle) throw new Error('本轮绑定的终端已关闭或不可用（请重新打开终端后再试）')
  return handle
}

function clipDelta(text: string): string {
  if (text.length <= MAX_DELTA_CHARS) return text
  return `（本次输出较长，只保留最后 ${MAX_DELTA_CHARS} 字符）\n…${text.slice(text.length - MAX_DELTA_CHARS)}`
}

/** 一段增量 + 必要的「被截断」说明（过长 / 起点已滚出环形缓冲） */
function formatDelta(text: string, truncated: boolean): string {
  const clipped = clipDelta(text.trimEnd())
  return truncated
    ? `（这段输出很长，更早的部分已经滚出缓冲，只能拿到最近的）\n${clipped}`
    : clipped
}

/**
 * 在绑定终端里执行一条命令，**等输出安静下来**（或到 waitMs 上限）后返回这段新增输出。
 *
 * 三处依赖，别改坏：
 * 1. 增量靠 `outputOffset` / `readSince`（渲染端的原始输出环形缓冲）；
 * 2. **只有在同一终端上不与其它调用交错时**增量才不串味 —— 由 `SERIALIZED_TOOLS` 的
 *    队列保证；
 * 3. 安静判定靠 `outputSeq` / `lastOutputAt`，**必须在本轮写入之前取基线** ——
 *    写进去之后 shell 会先回显命令，那次回显本身就是一段输出。
 */
async function runInTerminal(boundTabKey: string, input: Record<string, unknown>, options: TerminalToolOptions): Promise<string> {
  const command = input.command
  if (typeof command !== 'string' || !command.trim()) throw new Error('command 不能为空')
  const handle = requireTerminal(boundTabKey)
  if (!handle.isAlive()) throw new Error('目标终端已退出，无法执行命令')
  const maxMs = Math.max(0, Math.min(
    typeof input.waitMs === 'number' && Number.isFinite(input.waitMs) ? input.waitMs : DEFAULT_WAIT_MS,
    MAX_WAIT_MS
  ))
  // 基线：seq 判「安静了没有」，offset 取「之后的新输出」（**不能**用缓冲长度，见 registry 注释）
  const baselineSeq = handle.outputSeq()
  const baselineOffset = handle.outputOffset()
  // 多行按裸回车写（见 terminal-input.ts），并去掉模型可能多带的结尾换行
  handle.write(toTerminalInput(command.replace(/(?:\r?\n)+$/, '')))
  const settled = await waitForOutputToSettle(handle, baselineSeq, {
    idleMs: idleWindow,
    maxMs,
    ...(options.signal ? { signal: options.signal } : {})
  })
  const { text, truncated } = readDelta(handle, baselineOffset)
  if (!text.trim()) return TERMINAL_NO_OUTPUT
  const delta = formatDelta(text, truncated)
  // 到上限还在往外吐：别让模型把半截输出当成「跑完了」
  return settled === 'timeout'
    ? `${delta}\n（注：到 waitMs 上限（${Math.round(maxMs / 1000)} 秒）时输出还没安静下来，命令可能仍在运行；再用 read_terminal_output 等下一段，别连续快速调用）`
    : delta
}

function listTerminalSessions(boundTabKey: string): string {
  const all = listTerminals()
  if (all.length === 0) return '当前没有打开任何终端会话。'
  const active = getActiveTerminalTabKey()
  const lines = all.map((t) => {
    const marks = [
      t.tabKey === boundTabKey ? '本轮绑定' : '',
      t.tabKey === active ? '正在看着' : '',
      t.isAlive() ? '' : '已退出'
    ].filter(Boolean)
    return `- ${t.tabKey} · ${t.title} · ${kindLabel(t.kind)}${marks.length ? `（${marks.join('，')}）` : ''}`
  })
  return ['当前打开的终端会话：', ...lines].join('\n')
}

/**
 * 读终端输出 —— **会等**，不是「拍一张就走」。
 *
 * 1. 先等**新输出出现**，最多 `FIRST_OUTPUT_MS`：终端本来就不动（命令早跑完 / 只想看
 *    一眼屏幕）时不会干等满 `waitMs`；
 * 2. 有新输出后，再等它**安静下来**（或到 `waitMs` 上限），把这一段一起带回去。
 *
 * `waitMs: 0` = 立刻返回当前屏幕（明确的「就看一眼」）。
 */
async function readTerminalOutput(boundTabKey: string, input: Record<string, unknown>, options: TerminalToolOptions): Promise<string> {
  const handle = requireTerminal(boundTabKey)
  const maxChars = typeof input.maxChars === 'number' && Number.isFinite(input.maxChars)
    ? Math.max(1, Math.min(Math.round(input.maxChars), MAX_READ_CHARS))
    : DEFAULT_READ_CHARS
  const tail = (): string => {
    const text = handle.read(maxChars)
    consumedOffsets.set(handle, handle.outputOffset())
    return text.trim() ? text : TERMINAL_EMPTY
  }
  const waitMs = Math.min(Math.max(0, typeof input.waitMs === 'number' && Number.isFinite(input.waitMs)
    ? input.waitMs
    : DEFAULT_READ_WAIT_MS), MAX_WAIT_MS)
  if (waitMs <= 0) return tail()

  const baselineSeq = handle.outputSeq()
  const currentOffset = handle.outputOffset()
  const baselineOffset = Math.min(consumedOffsets.get(handle) ?? currentOffset, currentOffset)
  const unread = baselineOffset < currentOffset
  const deadline = Date.now() + waitMs
  const appeared = unread || await waitForNewOutput(handle, baselineSeq, {
    maxMs: Math.min(FIRST_OUTPUT_MS, waitMs),
    ...(options.signal ? { signal: options.signal } : {})
  })
  if (!appeared) {
    return (
      `（等了约 ${Math.round(Math.min(FIRST_OUTPUT_MS, waitMs) / 1000)} 秒没有新输出：命令可能仍在运行但暂时没打印，也可能已经跑完。\n` +
      '**不要连续调用本工具**：确实只想看当前屏幕就传 waitMs: 0，要等长命令就再调一次让它继续等。）\n\n' +
      tail()
    )
  }
  const settled = await waitForOutputToSettle(handle, unread ? baselineSeq - 1 : baselineSeq, {
    idleMs: idleWindow,
    maxMs: Math.max(0, deadline - Date.now()),
    ...(options.signal ? { signal: options.signal } : {})
  })
  const { text, truncated } = readDelta(handle, baselineOffset)
  if (!text.trim()) return tail()
  const delta = formatDelta(text, truncated)
  return settled === 'timeout'
    ? `${delta}\n（注：到 waitMs 上限时输出还没安静下来，命令可能仍在运行；可以再调一次继续等）`
    : delta
}

function sendKeys(boundTabKey: string, input: Record<string, unknown>): string {
  if (typeof input.keys !== 'string') throw new Error('keys 必须是字符串')
  const handle = requireTerminal(boundTabKey)
  if (!handle.isAlive()) throw new Error('目标终端已退出，无法发送按键')
  handle.write(translateKeys(input.keys))
  return `已向当前可见终端发送按键：${JSON.stringify(input.keys)}`
}

type TerminalToolName = 'list_terminal_sessions' | 'run_in_terminal' | 'read_terminal_output' | 'send_keys'

export interface TerminalToolOptions {
  signal?: AbortSignal
  deadline?: number
}

/** 工具名 → 实现。新增工具时 `TERMINAL_TOOL_SPECS` 与这里两处都要加 */
const IMPLEMENTATIONS: Record<
  TerminalToolName,
  (boundTabKey: string, input: Record<string, unknown>, options: TerminalToolOptions) => Promise<string> | string
> = {
  list_terminal_sessions: (key) => listTerminalSessions(key),
  read_terminal_output: readTerminalOutput,
  run_in_terminal: runInTerminal,
  send_keys: sendKeys
}

/**
 * 执行一个终端工具（服务端推来 `client-tool-call` 帧时调）。
 *
 * ⚠️ `serializeOn` 必须**同步**入队（中间不许 `await`）：入队顺序就是调用到达顺序。
 */
export async function callTerminalTool(
  name: string,
  input: Record<string, unknown>,
  boundTabKey: string,
  options: TerminalToolOptions = {}
): Promise<string> {
  if (!boundTabKey) throw new Error('本轮助手没有绑定可见终端')
  const impl = IMPLEMENTATIONS[name as TerminalToolName]
  if (!impl) throw new Error(`未知的终端工具：${name}`)
  const execute = (): Promise<string> | string => {
    options.signal?.throwIfAborted()
    if (options.deadline !== undefined && Date.now() >= options.deadline) {
      throw new Error('客户端工具调用已超时，未执行')
    }
    return impl(boundTabKey, input ?? {}, options)
  }
  return SERIALIZED_TOOLS.has(name) ? serializeOn(boundTabKey, execute) : execute()
}
