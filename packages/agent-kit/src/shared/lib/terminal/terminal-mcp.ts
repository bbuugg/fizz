/** Client-side tools that read and control the user's registered xterm instances. */
import type { ClientToolSpec } from '@fizz/contracts/agent-api'
import { toTerminalInput } from '@fizz/agent-kit/shared/lib/terminal-input'
import {
  listTerminalSummaries,
  liveTerminal
} from '@fizz/agent-kit/shared/lib/terminal/terminal-registry'

const MAX_WAIT_MS = 45_000
const DEFAULT_WAIT_MS = 10_000
const MAX_OUTPUT_CHARS = 12_000

export function stripAnsi(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b[@-Z\\-_]/g, '')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
}

export function translateKeys(keys: string): string {
  return keys
    .replace(/C-([a-zA-Z])/g, (_match, char: string) =>
      String.fromCharCode(char.toUpperCase().charCodeAt(0) & 0x1f)
    )
    .replace(/Escape/gi, '\u001b')
    .replace(/Enter|Return/gi, '\r')
    .replace(/\r?\n/g, '\r')
}

const TOOL_SPECS: ClientToolSpec[] = [
  {
    name: 'list_terminal_sessions',
    description: '列出当前打开的终端会话（仅供查看，不切换本轮绑定目标）。',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'read_terminal_output',
    description: '读取本轮绑定的可见终端 xterm 缓冲区。',
    inputSchema: {
      type: 'object',
      properties: { maxChars: { type: 'integer', minimum: 1, maximum: MAX_OUTPUT_CHARS } }
    }
  },
  {
    name: 'run_in_terminal',
    description: '把命令写入本轮绑定的可见终端并回车，等待输出短暂稳定后返回终端输出。',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要在终端中输入的命令，不要附加换行符。' },
        waitMs: { type: 'integer', minimum: 0, maximum: MAX_WAIT_MS }
      },
      required: ['command']
    },
    mutating: true
  },
  {
    name: 'send_keys',
    description: '向本轮绑定的可见终端发送按键；支持 C-c、C-d、Escape、Enter。',
    inputSchema: {
      type: 'object',
      properties: { keys: { type: 'string' } },
      required: ['keys']
    },
    mutating: true
  }
]

export function listTerminalToolSpecs(tabKey: string | null | undefined): ClientToolSpec[] {
  if (!tabKey || !liveTerminal(tabKey)) return []
  return TOOL_SPECS.map((spec) => ({ ...spec }))
}

const tails = new Map<string, Promise<void>>()

function serializeOn<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve()
  const result = previous.then(task, task)
  const tail = result.then(() => undefined, () => undefined)
  tails.set(key, tail)
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key)
  })
  return result
}

function output(handle: NonNullable<ReturnType<typeof liveTerminal>>, maxChars: number): string {
  return stripAnsi(handle.read(maxChars)).trimEnd() || '终端当前没有可见输出。'
}

function deltaAfter(previous: string, current: string): string {
  if (current.startsWith(previous)) return current.slice(previous.length).trim() || current
  let common = 0
  const limit = Math.min(previous.length, current.length)
  while (common < limit && previous[common] === current[common]) common += 1
  return current.slice(common).trim() || current
}

async function runInTerminal(
  tabKey: string,
  handle: NonNullable<ReturnType<typeof liveTerminal>>,
  input: Record<string, unknown>
): Promise<string> {
  const command = input.command
  if (typeof command !== 'string' || !command.trim()) throw new Error('command 不能为空')
  const previous = output(handle, MAX_OUTPUT_CHARS)
  handle.write(toTerminalInput(command))

  const maxWait = typeof input.waitMs === 'number' && Number.isFinite(input.waitMs)
    ? Math.max(0, Math.min(input.waitMs, MAX_WAIT_MS))
    : DEFAULT_WAIT_MS
  const startedAt = Date.now()
  let lastText = previous
  let changedAt = startedAt
  while (Date.now() - startedAt < maxWait) {
    await new Promise<void>((resolve) => setTimeout(resolve, 200))
    if (!liveTerminal(tabKey)) throw new Error('目标终端已关闭')
    const current = output(handle, MAX_OUTPUT_CHARS)
    if (current !== lastText) {
      lastText = current
      changedAt = Date.now()
      continue
    }
    if (Date.now() - changedAt >= 600) break
  }
  return deltaAfter(previous, output(handle, MAX_OUTPUT_CHARS)) || '命令已输入；终端尚无新增输出。'
}

/** Execute only on the terminal key captured when this assistant request was sent. */
export async function callTerminalTool(
  name: string,
  input: Record<string, unknown>,
  boundTabKey: string
): Promise<string> {
  const key = boundTabKey
  const run = async (): Promise<string> => {
    const handle = liveTerminal(key)
    if (!handle) throw new Error('本轮绑定的终端已关闭或不可用')
    if (name === 'list_terminal_sessions') {
      const all = listTerminalSummaries()
      return all.length
        ? ['当前打开的终端会话：', ...all.map((item) => `- ${item.tabKey} · ${item.title} · ${item.kind}`)].join('\n')
        : '当前没有打开任何终端会话。'
    }
    if (name === 'read_terminal_output') {
      const maxChars = typeof input.maxChars === 'number'
        ? Math.max(1, Math.min(Math.round(input.maxChars), MAX_OUTPUT_CHARS))
        : 4000
      return output(handle, maxChars)
    }
    if (name === 'run_in_terminal') return runInTerminal(key, handle, input)
    if (name === 'send_keys') {
      if (typeof input.keys !== 'string') throw new Error('keys 必须是字符串')
      handle.write(translateKeys(input.keys))
      return `已向当前可见终端发送按键：${JSON.stringify(input.keys)}`
    }
    throw new Error(`未知的终端工具：${name}`)
  }
  return serializeOn(key, run)
}
