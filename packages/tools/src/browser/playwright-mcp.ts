/**
 * 内置浏览器的工具集：由**最新 `@playwright/mcp`** 经 CDP 附加到 `BrowserSession`
 * 的 Chromium 上动态提供。
 *
 * 为什么这样做：
 * - 工具清单 / schema / 行为都来自上游 MCP（`npx -y @playwright/mcp@latest`），
 *   上游升级出新工具不需要我们改兼容代码；
 * - MCP 只负责「怎么操作页面」，浏览器进程、持久化 profile、screencast 面板仍归
 *   `./engine`，所以用户在右侧看到的还是同一个内置浏览器；
 * - MCP 在首次 CallTool 时才连 CDP，所以工具清单可以在浏览器启动前就列出来
 *   （引擎先预留 loopback 端口，浏览器启动时用同一个端口）。
 *
 * 拉不起（没装 node / npx、离线首次下载失败等）时回退到 `./tools` 里的旧手写工具，
 * 至少还能完成常见的导航 / 快照 / 点击。
 */
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dynamicTool, jsonSchema, type ToolSet } from 'ai'
import { z } from 'zod'
import {
  agentBrowserSessionId,
  isToolContentOutput,
  type ToolContentOutput,
  type ToolContentPart
} from '@fizz/contracts'
import {
  connectMcpClient,
  type McpClientHandle,
  type McpContentPart,
  type McpToolDefinition
} from '@fizz/mcp'
import {
  browserSessions,
  ensureBrowserSession,
  prepareBrowserCdpEndpoint,
  subscribeBrowser,
  type BrowserSession
} from './engine'
import {
  buildBrowserActions,
  executeBrowserAction,
  type BrowserToolOptions
} from './tools'

/** 始终走 latest：playwright-mcp 更新后无需改代码 */
const PLAYWRIGHT_MCP_PACKAGE = '@playwright/mcp@latest'
/** 全量工具能力（默认 core 只有 25 个；全部打开才是「包含所有 playwright mcp 工具」） */
const PLAYWRIGHT_MCP_CAPS = 'vision,pdf,devtools,network,storage,testing,config'
/** 首次 `npx` 可能要下载包，给足时间；超时后回退旧工具 */
const CONNECT_TIMEOUT_MS = 45_000
const LIST_TOOLS_TIMEOUT_MS = 30_000
/** 单个浏览器动作超时（如 wait_for）— 覆盖 SDK 默认的 60s */
const CALL_TOOL_TIMEOUT_MS = 10 * 60_000

/**
 * 上游的 `browser_run_code_unsafe` 能在 MCP 进程里执行任意 Node 代码
 * （等于把本机权限交给模型），不暴露；未来出现新的 `*_unsafe` 一并按名字挡掉。
 */
const BLOCKED_TOOL = /^browser_run_code_unsafe$|_unsafe$/

export interface BrowserMcpToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export type BrowserToolResult = string | ToolContentOutput

export interface BrowserMcpToolDefinition {
  name: string
  description: string
  /** 上游 MCP 的原始 JSON Schema；回退工具是 Zod schema，两种都原样交给上层适配 */
  inputSchema: unknown
  annotations?: BrowserMcpToolAnnotations
  execute(
    input: unknown,
    options?: { abortSignal?: AbortSignal }
  ): Promise<BrowserToolResult> | BrowserToolResult
}

export interface BrowserMcpToolsResult {
  tools: BrowserMcpToolDefinition[]
  source: 'playwright-mcp' | 'builtin'
  errors: string[]
}

export interface BrowserToolSetBundle {
  tools: ToolSet
  source: 'playwright-mcp' | 'builtin'
  errors: string[]
}

interface BridgeEntry {
  key: string
  handle: McpClientHandle
  unsubscribe: () => void
  disposed: boolean
  /** 引擎面板当前标签是否与 MCP current tab 对齐过 */
  tabSynced: boolean
  /** 用户 / 页面在面板侧切过标签或开过新标签，下次工具调用前需把 MCP 拉回活动标签 */
  tabDirty: boolean
  lastActiveTab: number | null
  /** 正在把 MCP 的标签操作同步回引擎，此时收到的 state 事件不算用户切标签 */
  syncingEngine: boolean
}

const bridges = new Map<string, BridgeEntry>()
const pendingBridges = new Map<string, { key: string; promise: Promise<BridgeEntry> }>()
const bridgeGenerations = new Map<string, number>()

function generationOf(sessionId: string): number {
  return bridgeGenerations.get(sessionId) ?? 0
}

function bumpGeneration(sessionId: string): void {
  bridgeGenerations.set(sessionId, generationOf(sessionId) + 1)
}

function isAllowedPlaywrightTool(name: string): boolean {
  return !BLOCKED_TOOL.test(name)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function workspaceRootOf(opts: BrowserToolOptions): string | undefined {
  const root = typeof opts.workspacePath === 'function' ? opts.workspacePath() : opts.workspacePath
  const trimmed = root?.trim()
  return trimmed ? trimmed : undefined
}

/**
 * Playwright MCP 的 cwd 就是它的工作区根（文件读写 / 截图 / trace 输出都限制在这里）。
 * 没工作区（或远端工作区）时用临时目录，别把文件写到服务进程 cwd 里。
 */
async function resolveBridgeCwd(sessionId: string, opts: BrowserToolOptions): Promise<string> {
  const root = workspaceRootOf(opts)
  if (root) return root
  const dir = join(tmpdir(), 'fizz-browser-mcp', sessionId.replace(/[^a-zA-Z0-9._-]/g, '_'))
  await fs.mkdir(dir, { recursive: true })
  return dir
}

function imageResponsesOf(opts: BrowserToolOptions): 'allow' | 'omit' {
  return opts.imageInput === false ? 'omit' : 'allow'
}

async function disposeBridgeEntry(sessionId: string, entry: BridgeEntry): Promise<void> {
  bumpGeneration(sessionId)
  if (bridges.get(sessionId) === entry) bridges.delete(sessionId)
  if (entry.disposed) return
  entry.disposed = true
  entry.unsubscribe()
  await entry.handle.close().catch(() => undefined)
}

function createBridgeEntry(
  sessionId: string,
  key: string,
  endpoint: string,
  cwd: string,
  imageResponses: 'allow' | 'omit'
): Promise<BridgeEntry> {
  const generation = generationOf(sessionId)
  let entry: BridgeEntry | null = null
  const unsubscribe = subscribeBrowser(sessionId, (event) => {
    if (event.type === 'closed') {
      if (entry) void disposeBridgeEntry(sessionId, entry)
      else bumpGeneration(sessionId)
      return
    }
    if (event.type !== 'state' || !entry) return
    if (event.tabs.length === 0) {
      entry.lastActiveTab = null
      entry.tabDirty = false
      return
    }
    if (entry.syncingEngine || entry.lastActiveTab === null) {
      entry.lastActiveTab = event.activeTab
      return
    }
    if (entry.lastActiveTab !== event.activeTab) {
      entry.lastActiveTab = event.activeTab
      entry.tabDirty = true
    }
  })
  return (async () => {
    let handle: McpClientHandle | null = null
    try {
      handle = await connectMcpClient(
        {
          name: 'playwright-mcp',
          transport: 'stdio',
          command: 'npx',
          args: [
            '-y',
            PLAYWRIGHT_MCP_PACKAGE,
            '--cdp-endpoint',
            endpoint,
            '--caps',
            PLAYWRIGHT_MCP_CAPS,
            '--idle-timeout',
            '0',
            '--image-responses',
            imageResponses
          ]
        },
        { cwd, timeoutMs: CONNECT_TIMEOUT_MS, clientName: 'fizz' }
      )
      if (generationOf(sessionId) !== generation) {
        await handle.close().catch(() => undefined)
        throw new Error('Browser session closed while starting Playwright MCP.')
      }
      const sessionState = browserSessions.get(sessionId)?.state()
      entry = {
        key,
        handle,
        unsubscribe,
        disposed: false,
        tabSynced: false,
        tabDirty: false,
        lastActiveTab:
          sessionState && sessionState.tabs.length > 0 ? sessionState.activeTab : null,
        syncingEngine: false
      }
      const registered = entry
      // closed / state 事件可能在 connect 期间就已经错过了：再绑一次事件回调引用真实 entry
      bridges.set(sessionId, registered)
      return registered
    } catch (err) {
      unsubscribe()
      await handle?.close().catch(() => undefined)
      throw err
    }
  })()
}

async function getBridgeEntry(
  sessionId: string,
  opts: BrowserToolOptions
): Promise<BridgeEntry> {
  const endpoint = await prepareBrowserCdpEndpoint(sessionId)
  const cwd = await resolveBridgeCwd(sessionId, opts)
  const imageResponses = imageResponsesOf(opts)
  const key = JSON.stringify([endpoint, cwd, imageResponses])
  for (;;) {
    const existing = bridges.get(sessionId)
    if (existing && !existing.disposed && !existing.handle.closed && existing.key === key) {
      return existing
    }
    const waiting = pendingBridges.get(sessionId)
    if (waiting) {
      if (waiting.key === key) return waiting.promise
      await waiting.promise.catch(() => undefined)
      continue
    }
    if (existing) await disposeBridgeEntry(sessionId, existing)
    const promise = createBridgeEntry(sessionId, key, endpoint, cwd, imageResponses)
    pendingBridges.set(sessionId, { key, promise })
    try {
      return await promise
    } finally {
      if (pendingBridges.get(sessionId)?.promise === promise) pendingBridges.delete(sessionId)
    }
  }
}

/** 关闭某会话的 Playwright MCP 子进程（会话删除 / 应用退出 / 调试用） */
export function disposeBrowserBridge(sessionId: string): Promise<void> {
  bumpGeneration(sessionId)
  const entry = bridges.get(sessionId)
  if (!entry) return Promise.resolve()
  return disposeBridgeEntry(sessionId, entry)
}

/** 应用退出时清理所有 Playwright MCP 子进程 */
export async function closeAllBrowserBridges(): Promise<void> {
  const ids = new Set([...bridges.keys(), ...pendingBridges.keys()])
  await Promise.all([...ids].map((id) => disposeBrowserBridge(id)))
}

function flattenText(content: McpContentPart[]): string {
  return content
    .map((part) => {
      if (part.type === 'text') return part.text
      if (part.type === 'resource') {
        return 'text' in part.resource
          ? part.resource.text
          : `[embedded resource ${part.resource.uri}]`
      }
      if (part.type === 'resource-link') {
        return `[${part.name ?? 'resource'}](${part.uri})`
      }
      return ''
    })
    .filter(Boolean)
    .join('\n')
}

/**
 * 转成工具输出：纯文本仍返回字符串（保持旧面板 / 文本模型习惯）；带图片等媒体时
 * 返回 `ToolContentOutput`，由 `toModelOutput` 与 `model-messages` 还原给模型。
 */
function toBrowserToolResult(content: McpContentPart[], imageAllowed: boolean): BrowserToolResult {
  const parts: ToolContentPart[] = []
  let omitted = 0
  for (const part of content) {
    if (part.type === 'text') {
      if (part.text) parts.push({ type: 'text', text: part.text })
      continue
    }
    if (part.type === 'image') {
      if (imageAllowed) parts.push({ type: 'image', data: part.data, mimeType: part.mimeType })
      else omitted++
      continue
    }
    if (part.type === 'audio') {
      parts.push({ type: 'text', text: `[audio output omitted (${part.mimeType})]` })
      continue
    }
    if (part.type === 'resource') {
      const resource = part.resource
      if ('text' in resource) {
        parts.push({ type: 'text', text: resource.text })
      } else if (resource.mimeType?.startsWith('image/') && 'blob' in resource) {
        if (imageAllowed) {
          parts.push({ type: 'image', data: resource.blob, mimeType: resource.mimeType })
        } else {
          omitted++
        }
      } else {
        parts.push({
          type: 'text',
          text: `[embedded resource ${resource.uri}${resource.mimeType ? ` (${resource.mimeType})` : ''}]`
        })
      }
      continue
    }
    if (part.type === 'resource-link') {
      parts.push({ type: 'text', text: `[${part.name ?? 'resource'}](${part.uri})` })
    }
  }
  if (omitted > 0) {
    parts.push({
      type: 'text',
      text: `[${omitted} image(s) omitted: the current model does not accept image input]`
    })
  }
  if (parts.some((part) => part.type !== 'text')) {
    return { type: 'tool-content', content: parts }
  }
  return parts.map((part) => (part.type === 'text' ? part.text : '')).join('\n')
}

interface McpTabLine {
  index: number
  current: boolean
  url: string
}

function parseMcpTabs(text: string): McpTabLine[] {
  const tabs: McpTabLine[] = []
  for (const rawLine of text.split('\n')) {
    const match = /^-\s*(\d+):\s*(\(current\)\s*)?\[.*\]\((.*)\)/.exec(rawLine.trim())
    if (!match) continue
    tabs.push({
      index: Number(match[1]),
      current: Boolean(match[2]),
      url: match[3] ?? ''
    })
  }
  return tabs
}

/**
 * 用户在内置浏览器面板切了标签 / 开了新标签后，Playwright MCP 的 current tab 还停在旧页：
 * 执行工具前用它的 `browser_tabs` 把 current tab 拉回面板正在显示的那一页。
 * 单标签且没切换过时不做额外 IPC（MCP 首次连接自然附加到唯一页面）。
 */
async function alignMcpTabToEngine(
  entry: BridgeEntry,
  session: BrowserSession,
  options: { signal?: AbortSignal } = {}
): Promise<void> {
  const state = session.state()
  if (!state.tabs.length) return
  if (entry.tabSynced && !entry.tabDirty) return
  if (!entry.tabDirty && state.tabs.length <= 1) {
    entry.tabSynced = true
    entry.lastActiveTab = state.activeTab
    return
  }
  const activeIndex = state.tabs.findIndex((tab) => tab.id === state.activeTab)
  const activeTab = activeIndex >= 0 ? state.tabs[activeIndex] : state.tabs[0]
  const activeUrl = activeTab?.url ?? state.url
  const ordinal = state.tabs
    .slice(0, Math.max(activeIndex, 0))
    .filter((tab) => tab.url === activeUrl).length
  const callOptions = {
    timeoutMs: LIST_TOOLS_TIMEOUT_MS,
    ...(options.signal ? { signal: options.signal } : {})
  }
  const listed = await entry.handle.callTool('browser_tabs', { action: 'list' }, callOptions)
  if (listed.isError) return
  const tabs = parseMcpTabs(flattenText(listed.content))
  if (!tabs.length) return
  const current = tabs.find((tab) => tab.current)
  const sameUrl = tabs.filter((tab) => tab.url === activeUrl)
  const target = sameUrl[ordinal] ?? sameUrl[0]
  if (!target) return
  if (!current || current.index !== target.index) {
    const selected = await entry.handle.callTool(
      'browser_tabs',
      { action: 'select', index: target.index },
      callOptions
    )
    if (selected.isError) return
  }
  entry.tabSynced = true
  entry.tabDirty = false
  entry.lastActiveTab = state.activeTab
}

/** 把上游 MCP 操作后的页面状态同步回内置浏览器面板（标签 / 视口 / 配色） */
async function syncEngineAfterPlaywrightTool(
  session: BrowserSession,
  entry: BridgeEntry,
  toolName: string,
  args: Record<string, unknown>,
  content: McpContentPart[]
): Promise<void> {
  if (toolName === 'browser_tabs') {
    const action = typeof args.action === 'string' ? args.action : undefined
    const index = typeof args.index === 'number' ? args.index : undefined
    entry.syncingEngine = true
    try {
      await session.syncExternalTabs(flattenText(content), action, index)
      entry.tabSynced = true
      entry.tabDirty = false
      entry.lastActiveTab = session.state().activeTab
    } finally {
      entry.syncingEngine = false
    }
    return
  }
  if (toolName === 'browser_resize') {
    await session.syncExternalViewport()
    return
  }
  if (toolName === 'browser_emulate_media' && 'colorScheme' in args) {
    session.syncExternalScheme(args.colorScheme)
  }
}

async function executePlaywrightMcpTool(
  opts: BrowserToolOptions,
  toolName: string,
  input: unknown,
  options: { abortSignal?: AbortSignal } = {}
): Promise<BrowserToolResult> {
  const sessionId = agentBrowserSessionId(opts.conversationId)
  const args =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {}

  if (toolName === 'browser_close') {
    if (!browserSessions.has(sessionId)) return 'The browser is not open.'
    await browserSessions.close(sessionId, 'Closed by the agent')
    return 'Browser closed.'
  }

  const session = await ensureBrowserSession(sessionId, undefined, opts.channel())
  return session.agent(toolName, options.abortSignal, async () => {
    const entry = await getBridgeEntry(sessionId, opts)
    await alignMcpTabToEngine(entry, session, { signal: options.abortSignal })
    const result = await entry.handle.callTool(toolName, args, {
      ...(options.abortSignal ? { signal: options.abortSignal } : {}),
      timeoutMs: CALL_TOOL_TIMEOUT_MS
    })
    if (result.isError) {
      const text = flattenText(result.content)
      throw new Error(text || `Browser tool ${toolName} failed.`)
    }
    await syncEngineAfterPlaywrightTool(session, entry, toolName, args, result.content)
    return toBrowserToolResult(result.content, opts.imageInput !== false)
  })
}

function legacyToolDefinitions(opts: BrowserToolOptions): BrowserMcpToolDefinition[] {
  const actions = buildBrowserActions(opts)
  const readOnly = new Set([
    'browser_snapshot',
    'browser_screenshot',
    'browser_evaluate',
    'browser_wait_for'
  ])
  return Object.entries(actions).map(([name, action]) => ({
    name,
    description: action.description,
    inputSchema: action.inputSchema,
    annotations: { readOnlyHint: readOnly.has(name), openWorldHint: true },
    execute: (input, options = {}) => executeBrowserAction(opts, name, action, input, options)
  }))
}

async function listBridgeTools(
  sessionId: string,
  opts: BrowserToolOptions
): Promise<McpToolDefinition[]> {
  let entry = await getBridgeEntry(sessionId, opts)
  try {
    return await entry.handle.listTools({ timeoutMs: LIST_TOOLS_TIMEOUT_MS })
  } catch (err) {
    if (!entry.handle.closed) throw err
    await disposeBridgeEntry(sessionId, entry)
    entry = await getBridgeEntry(sessionId, opts)
    return await entry.handle.listTools({ timeoutMs: LIST_TOOLS_TIMEOUT_MS })
  }
}

/**
 * 列出当前会话的浏览器工具定义：优先最新 Playwright MCP 的完整工具清单，
 * 拉不起来时回退内置手写工具集。
 */
export async function listBrowserMcpTools(
  opts: BrowserToolOptions
): Promise<BrowserMcpToolsResult> {
  const sessionId = agentBrowserSessionId(opts.conversationId)
  const errors: string[] = []
  try {
    const defs = (await listBridgeTools(sessionId, opts)).filter((tool) =>
      isAllowedPlaywrightTool(tool.name)
    )
    if (defs.length > 0) {
      return {
        source: 'playwright-mcp',
        errors,
        tools: defs.map((def) => ({
          name: def.name,
          description: def.description?.trim() || def.title?.trim() || `Browser tool ${def.name}`,
          inputSchema: def.inputSchema,
          annotations: def.annotations ?? { openWorldHint: true },
          execute: (input, options = {}) =>
            executePlaywrightMcpTool(opts, def.name, input, options)
        }))
      }
    }
    errors.push('MCP[playwright-mcp] returned no browser tools.')
  } catch (err) {
    const message = errorMessage(err)
    errors.push(
      message.startsWith('MCP[') ? message : `MCP[playwright-mcp] failed to start: ${message}`
    )
  }
  return { source: 'builtin', errors, tools: legacyToolDefinitions(opts) }
}

function isZodSchema(value: unknown): value is z.ZodType {
  return (
    !!value &&
    typeof value === 'object' &&
    ('_zod' in value || '_def' in value)
  )
}

function toolResultToModelOutput(output: unknown) {
  if (isToolContentOutput(output)) {
    return {
      type: 'content' as const,
      value: output.content.map((part) =>
        part.type === 'text'
          ? { type: 'text' as const, text: part.text }
          : {
              type: 'file' as const,
              data: { type: 'data' as const, data: part.data },
              mediaType: part.mimeType
            }
      )
    }
  }
  const text =
    typeof output === 'string' ? output : output == null ? '' : JSON.stringify(output)
  return { type: 'text' as const, value: text }
}

function toAiSdkTool(opts: BrowserToolOptions, def: BrowserMcpToolDefinition) {
  const inputSchema = isZodSchema(def.inputSchema)
    ? def.inputSchema
    : jsonSchema(def.inputSchema as Parameters<typeof jsonSchema>[0])
  return dynamicTool({
    description: def.description,
    inputSchema,
    execute: (input: unknown, options?: { abortSignal?: AbortSignal }) =>
      def.execute(input, options),
    toModelOutput: ({ output }: { output: unknown }) => toolResultToModelOutput(output)
  })
}

/**
 * 构建给内置 Agent 的浏览器工具集（AI SDK ToolSet）。
 * 注意：调用是异步的（要起 Playwright MCP 并 listTools），浏览器本身这时还没启动。
 */
export async function buildBrowserToolSet(
  opts: BrowserToolOptions
): Promise<BrowserToolSetBundle> {
  const { tools: definitions, source, errors } = await listBrowserMcpTools(opts)
  const tools = Object.fromEntries(
    definitions.map((def) => [def.name, toAiSdkTool(opts, def)])
  ) as ToolSet
  return { tools, source, errors }
}
