import type { AgentMessagePart } from '@fizz/contracts/types'
import { ASK_FOLLOWUP_TOOL, toolOutputText, toolState } from './parts'
import { stripAnsi } from './terminal/display'

export interface ProcessSource {
  url: string
  title: string
}

export interface StackFrame {
  line: string
  name?: string
  file: string
  lineNumber: string
  columnNumber?: string
  internal: boolean
}

export interface ParsedStackTrace {
  error: string
  appFrames: StackFrame[]
  internalFrames: StackFrame[]
  raw: string
}

export type TestStatus = 'passed' | 'failed' | 'skipped'

export interface TestCaseResult {
  name: string
  status: TestStatus
  error?: string
}

export interface TestSuiteResult {
  name: string
  counts?: string
  tests: TestCaseResult[]
}

export interface ParsedTestResults {
  suites: TestSuiteResult[]
  summary?: string
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** 只统计抓到的页面。错误也可能是普通字符串，正文里的链接并不代表访问过。 */
export function webSourcesOf(parts: AgentMessagePart[]): ProcessSource[] {
  const sources = new Map<string, ProcessSource>()
  for (const part of parts) {
    if (part.type === 'tool-call' && part.delegation) {
      for (const source of webSourcesOf(part.delegation.parts)) sources.set(source.url, source)
    }
    if ((part.type !== 'tool-call' && part.type !== 'tool-result') || part.toolName !== 'web_fetch' || part.isError) continue
    const header = toolOutputText(part.output)?.match(/^# (.+)\r?\nSource URL: (https?:\/\/\S+)/i)
    if (!header) continue
    try {
      const url = new URL(header[2])
      if (url.username || url.password || sources.has(url.href)) continue
      sources.set(url.href, { url: url.href, title: header[1] === '(untitled)' ? url.hostname : header[1] })
    } catch { /* 历史里的残缺地址不生成入口 */ }
  }
  return [...sources.values()]
}

function internalFrame(file: string): boolean {
  return /(?:node_modules|node:|internal[\\/]|site-packages|vendor[\\/]|\.pnpm[\\/]|webpack:|react-dom|next[\\/]|vite[\\/])/i.test(file)
}

function frameFromLine(line: string): StackFrame | null {
  const trimmed = line.trim()
  if (!trimmed) return null

  // V8 / Bun / Deno: `at name (file:line:column)` and `at file:line:column`.
  const at = trimmed.match(/^at\s+(.+)$/)
  if (at) {
    const named = at[1].match(/^(.+?)\((.+)\)$/)
    const location = (named?.[2] ?? at[1]).match(/^(.+?):(\d+)(?::(\d+))?$/)
    if (location) {
      const [, file, lineNumber, columnNumber] = location
      return { line: trimmed, name: named?.[1].trim(), file, lineNumber, columnNumber, internal: internalFrame(file) }
    }
  }

  // Python: `File "path", line 12, in function`.
  const python = trimmed.match(/^File\s+["'](.+?)["'],\s+line\s+(\d+)(?:,\s+in\s+(.+))?$/)
  if (python) {
    return {
      line: trimmed,
      ...(python[3] ? { name: python[3] } : {}),
      file: python[1],
      lineNumber: python[2],
      internal: internalFrame(python[1])
    }
  }

  return null
}

/** 解析常见 Node / Python / JVM 错误堆栈；没有 frame 时返回 null，避免误判普通日志。 */
export function stackTraceOf(raw: string): ParsedStackTrace | null {
  const normalized = raw.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return null
  const lines = normalized.split('\n')
  const frames = lines
    .map(frameFromLine)
    .filter((frame): frame is StackFrame => frame !== null)
  if (!frames.length) return null
  return {
    error: lines.find(line => /(?:Error|Exception):/.test(line))?.trim() ?? '',
    appFrames: frames.filter((frame) => !frame.internal),
    internalFrames: frames.filter((frame) => frame.internal),
    raw: normalized
  }
}

/** 从 run_command 的结果标记中取退出码；没有标记时返回 null。 */
export function exitCodeOf(value: unknown): number | null {
  const record = recordOf(value)
  const direct = record?.exitCode
  if (typeof direct === 'number' && Number.isFinite(direct)) return direct
  const text = typeof value === 'string' ? value : toolOutputText(value)
  const match = text?.match(/^\[exit code: (-?\d+)\]$/m)
  return match ? Number(match[1]) : null
}

// 流事件以新 part 替换旧值；完成步骤的输出无需在每个 token 到来时重扫。
const failureCache = new WeakMap<AgentMessagePart, boolean>()

export function processFailed(part: AgentMessagePart): boolean {
  if (part.type !== 'tool-call' && part.type !== 'tool-result') return false
  const cached = failureCache.get(part)
  if (cached !== undefined) return cached
  const failed = computeProcessFailed(part)
  failureCache.set(part, failed)
  return failed
}

function computeProcessFailed(part: Extract<AgentMessagePart, { type: 'tool-call' | 'tool-result' }>): boolean {
  if (part.isError || (part.type === 'tool-call' && part.delegation?.status === 'failed')) return true
  return part.toolName === 'run_command' && (Boolean(exitCodeOf(part.output)) ||
    (typeof part.output === 'string' && /^\[(?:timed out after \d+ms|stopped: cancelled)\]$/m.test(part.output)))
}

/** 一个过程组对应一项任务。并行工具可能乱序结束，派活句柄到达也不表示任务结束。 */
export function taskProgress(steps: readonly AgentMessagePart[], turnDone: boolean) {
  const byCall = new Map<string, {
    parts: (Extract<AgentMessagePart, { type: 'tool-call' | 'tool-result' }>)[]
    call?: Extract<AgentMessagePart, { type: 'tool-call' }>
    hasResult: boolean
  }>()
  let running = false
  for (const part of steps) {
    if (part.type !== 'tool-call' && part.type !== 'tool-result') continue
    const progress = byCall.get(part.toolCallId) ?? { parts: [], hasResult: false }
    progress.parts.push(part)
    if (part.type === 'tool-call') progress.call = part
    else progress.hasResult = true
    byCall.set(part.toolCallId, progress)
  }

  let failedCount = 0
  for (const { parts, call, hasResult } of byCall.values()) {
    const status = call?.delegation?.status
    const failed = parts.some(processFailed) || status === 'aborted' || status === 'empty'
    if (failed) failedCount++
    if (!call || call.toolName === ASK_FOLLOWUP_TOOL) continue
    const hasOutput = toolState(call).hasOutput || hasResult
    if (status ? status === 'running' : !hasOutput) {
      if (turnDone) {
        if (!failed) failedCount++
      } else running = true
    }
  }
  return { total: byCall.size, running, failed: failedCount > 0, failedCount }
}

function statusOf(value: unknown): TestStatus | null {
  const valueText = stringOf(value)?.toLowerCase()
  if (!valueText) return null
  if (['passed', 'pass', 'success', 'ok'].includes(valueText)) return 'passed'
  if (['failed', 'fail', 'error'].includes(valueText)) return 'failed'
  if (['skipped', 'skip', 'pending', 'todo'].includes(valueText)) return 'skipped'
  return null
}

function testCaseOf(value: unknown): TestCaseResult | null {
  const record = recordOf(value)
  if (!record) return null
  const name = stringOf(record.fullName ?? record.name ?? record.title)
  const status = statusOf(record.status ?? record.state)
  if (!name || !status) return null
  const error = stringOf(record.error ?? record.failureMessage ?? record.message ?? (Array.isArray(record.failureMessages) ? record.failureMessages.join('\n') : undefined))
  return { name, status, ...(error ? { error } : {}) }
}

function suitesOf(value: unknown): TestSuiteResult[] {
  const record = recordOf(value)
  if (!record) return []
  const suitesValue = Array.isArray(record.suites)
    ? record.suites
    : Array.isArray(record.testResults)
      ? record.testResults
      : null
  if (!suitesValue) return []

  const suites: TestSuiteResult[] = []
  for (const suiteValue of suitesValue) {
    const suite = recordOf(suiteValue)
    if (!suite) continue
    const name = stringOf(suite.name ?? suite.testFilePath ?? suite.file)
    const testsValue = Array.isArray(suite.tests)
      ? suite.tests
      : Array.isArray(suite.assertionResults)
        ? suite.assertionResults
        : []
    const tests = testsValue.map(testCaseOf).filter((test): test is TestCaseResult => test !== null)
    if (name && tests.length) suites.push({ name, tests })
  }

  return suites
}

/** 官方 suites 形状、Jest/Vitest JSON reporter，以及 Vitest 的文件行和用例行。 */
export function testResultsOf(output: unknown): ParsedTestResults | null {
  const raw = stripAnsi(toolOutputText(output) ?? '')
  let report = output
  if (raw.startsWith('{')) {
    try { report = JSON.parse(raw.replace(/\n\[exit code: -?\d+\]$/, '')) } catch { /* 截断日志继续按文本处理 */ }
  }
  const suites = suitesOf(report)
  if (suites.length) return { suites }
  const summary = raw.match(/^\s*Tests\s+((?:\d+ (?:passed|failed|skipped|todo)(?: \| )?)+)\s+\((\d+)\)/m)
  const files = new Map<string, TestSuiteResult>()
  let current: TestSuiteResult | undefined
  let failed: TestCaseResult | undefined
  for (const line of raw.split(/\r?\n/)) {
    const row = line.trim().match(/^([✓✔×✗✕○↓❯])\s+(.+)$/)
    if (!row) {
      if (failed && line.trim().startsWith('→')) failed.error = line.trim().slice(1).trim()
      continue
    }
    const [, icon, label] = row
    const file = label.match(/^(.+?) \((\d+) tests?([^)]*)\)/)
    if (file) {
      current = { name: file[1], tests: [], counts: label.slice(file[1].length + 2, file[0].length - 1) }
      files.set(current.name, current)
      failed = undefined
      continue
    }
    const segments = label.replace(/\s+\d+(?:\.\d+)?ms$/, '').split(' > ')
    if (segments.length > 1 && /\.(?:test|spec)\.[\w]+$/.test(segments[0])) {
      const name = segments.shift()!
      current = files.get(name) ?? { name, tests: [] }
      files.set(name, current)
    }
    if (!current || icon === '❯') continue
    const status = /[×✗✕]/.test(icon) ? 'failed' : /[○↓]/.test(icon) ? 'skipped' : 'passed'
    const test = { name: segments.join(' > '), status } satisfies TestCaseResult
    current.tests.push(test)
    failed = status === 'failed' ? test : undefined
  }
  if (!files.size && !summary) return null
  return { suites: [...files.values()], summary: summary?.[1] }
}
