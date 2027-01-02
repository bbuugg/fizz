/**
 * 给工作区 Agent 用的浏览器工具（注册进 runAgent 的 extraTools）。
 *
 * 用**自己的会话 id**（`agent-browser:<conversationId>`，见 @fizz/workspace/browser-types）：
 * 一个 Agent 会话一份浏览器，互不串台；会话池与渲染端面板共用，事件按 sessionId 各回各家。
 * 会话 id 在**构建时**由调用方（chat-turn，已绑定某条会话）捕获进闭包 —— 工具定义是
 * 静态注册的，不捕获任何一次对话的绑定。
 *
 * 定位用 **ref**（`aria-ref=eN`）而不是让模型拼 CSS 选择器：
 * `locator.ariaSnapshot({ mode: 'ai' })` 会为每个可交互元素生成 `[ref=eN]` 并标出
 * `[cursor=pointer]`，模型照着 ref 点就行 —— 这是 Playwright 自家 MCP 的做法（公开 API）。
 * ref 只在当前页面状态下有效，页面一变（导航 / 重渲染）就得重新 snapshot。
 */
import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import { defineTool as tool } from '@fizz/plugin'
import { z } from 'zod'
import type { BrowserChannel } from '@fizz/workspace/browser-types'
import { agentBrowserSessionId } from '@fizz/workspace/browser-types'
import { resolveInside } from '@fizz/workspace/workspace'
import {
  browserSessions,
  ensureBrowserSession,
  type BrowserSession
} from './engine'
import { pageErrorMessage } from '../headless'

/** 回给模型的快照字符上限 */
const MAX_SNAPSHOT_CHARS = 6000
/** 单次动作的默认超时 */
const DEFAULT_ACTION_TIMEOUT = 15_000
/** browser_evaluate 返回值的字符上限 */
const MAX_EVAL_CHARS = 6000

export interface BrowserToolOptions {
  /** 浏览器来源偏好（函数：执行时现取，偏好可随时改） */
  channel: () => BrowserChannel
  /** 本轮对话 id（闭包捕获，用于推导会话 id） */
  conversationId: string
  /** 工作区绝对路径（browser_screenshot 落盘用）；函数形式用于执行时解析（内部 MCP 在会话落库前就注册） */
  workspacePath?: string | (() => string | undefined)
  /** 当前模型是否接受图片输入；false 时让 Playwright MCP 不返回截图内容块 */
  imageInput?: boolean
}

/** 与传输无关的浏览器工具定义：Pi 与内置 MCP 共用同一份 schema / 执行逻辑。 */
export interface BrowserToolAction {
  description: string
  inputSchema: z.ZodType
  execute(input: unknown, options?: { abortSignal?: AbortSignal }): Promise<string>
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s
  return `${s.slice(0, max)}\n… (truncated; ${s.length} characters total)`
}

function errText(err: unknown): string {
  // 只回第一行（Call log 太啰嗦），但要先剥掉 playwright 附带的终端样式
  return pageErrorMessage(err).split('\n')[0]
}

interface Target {
  ref?: string
  selector?: string
}

/** 解析定位参数为 Locator；两者都没给直接报错 */
function locate(page: import('playwright').Page, target: Target) {
  if (target.ref) return page.locator(`aria-ref=${target.ref}`)
  if (target.selector) return page.locator(target.selector)
  throw new Error('Provide either ref or selector. Refs come from browser_snapshot as [ref=eN].')
}

/** 页面的 AI 可访问性快照：模型据此决定下一步点哪里 */
async function snapshot(page: import('playwright').Page): Promise<string> {
  const url = page.url()
  const title = await page.title().catch(() => '')
  let tree = ''
  try {
    tree = await page.locator('body').ariaSnapshot({ mode: 'ai' })
  } catch (err) {
    tree = `(Could not generate snapshot: ${errText(err)})`
  }
  if (!tree.trim()) tree = '(No accessible elements on the page.)'
  return `Page: ${title || '(untitled)'}\nURL: ${url}\n\n${truncate(tree, MAX_SNAPSHOT_CHARS)}`
}

/** 动作后的回执：附一份最新快照，省掉模型「点完再问一次页面长什么样」的往返 */
async function afterAction(page: import('playwright').Page, what: string): Promise<string> {
  return `${what}\n\n${await snapshot(page)}`
}

export function buildBrowserActions(opts: BrowserToolOptions): Record<string, BrowserToolAction> {
  const { channel, conversationId } = opts
  const sessionId = agentBrowserSessionId(conversationId)
  const workspaceRoot = () => (typeof opts.workspacePath === 'function' ? opts.workspacePath() : opts.workspacePath)

  async function ensureSession(): Promise<BrowserSession> {
    return ensureBrowserSession(sessionId, undefined, channel())
  }

  return {
    browser_navigate: {
      description: 'Open a URL in the browser and return a page snapshot. The browser is real (headless); actions affect the live page.',
      inputSchema: z.object({ url: z.string().describe('URL to open, e.g. https://example.com') }),
      execute: async (raw) => {
        const { url } = raw as { url: string }
        const session = await ensureSession()
        await session.navigate(url)
        const page = session.getPage()
        return afterAction(page, `Opened ${page.url()}`)
      }
    },
    browser_snapshot: {
      description: 'Get an accessibility snapshot of the current page (YAML): every element has a role, accessible name and [ref=eN]; clickable elements also show [cursor=pointer]. Call it before clicking/typing to get refs. After the page changes (navigation, re-render), old refs become invalid — snapshot again.',
      inputSchema: z.object({}),
      execute: async () => {
        const session = await ensureSession()
        return snapshot(session.getPage())
      }
    },
    browser_click: {
      description: 'Click a page element. Prefer the ref from browser_snapshot (e.g. e5); selector is also accepted (CSS, role=button[name="Sign in"], text=Submit, data-testid=go).',
      inputSchema: z.object({
        ref: z.string().optional().describe('Element ref from browser_snapshot, e.g. "e5"'),
        selector: z.string().optional().describe('Playwright selector; fallback when ref is unavailable'),
        timeoutMs: z.number().optional().describe('Timeout in milliseconds; default 15000')
      }),
      execute: async (raw) => {
        const args = raw as Target & { timeoutMs?: number }
        const session = await ensureSession()
        const page = session.getPage()
        const loc = locate(page, args).first()
        const box = await loc.boundingBox({ timeout: 600 }).catch(() => null)
        if (box) session.agentAction('browser_click', box)
        await loc.click({ timeout: args.timeoutMs ?? DEFAULT_ACTION_TIMEOUT })
        return afterAction(page, `Clicked ${args.ref ?? args.selector}`)
      }
    },
    browser_type: {
      description: 'Fill text into an input (clears existing content first). Use ref or selector to locate it; with submit=true press Enter after filling (good for search boxes / login forms).',
      inputSchema: z.object({
        ref: z.string().optional().describe('Input ref from browser_snapshot'),
        selector: z.string().optional().describe('Playwright selector; fallback when ref is unavailable'),
        text: z.string().describe('Text to fill in'),
        submit: z.boolean().optional().describe('Press Enter after filling; default false'),
        timeoutMs: z.number().optional().describe('Timeout in milliseconds; default 15000')
      }),
      execute: async (raw) => {
        const args = raw as Target & { text: string; submit?: boolean; timeoutMs?: number }
        const session = await ensureSession()
        const page = session.getPage()
        const loc = locate(page, args).first()
        const timeout = args.timeoutMs ?? DEFAULT_ACTION_TIMEOUT
        const box = await loc.boundingBox({ timeout: 600 }).catch(() => null)
        if (box) session.agentAction('browser_type', box)
        await loc.fill(args.text, { timeout })
        if (args.submit) await loc.press('Enter', { timeout })
        return afterAction(page, `Filled "${args.text}" into ${args.ref ?? args.selector}${args.submit ? ' and pressed Enter' : ''}`)
      }
    },
    browser_press: {
      description: 'Press a key (e.g. Enter, Escape, Tab, ArrowDown, Control+A). Acts on the page’s current focus.',
      inputSchema: z.object({ key: z.string().describe('Key name, e.g. Enter / Escape / Tab / Control+A') }),
      execute: async (raw) => {
        const { key } = raw as { key: string }
        const session = await ensureSession()
        const page = session.getPage()
        await page.keyboard.press(key)
        return afterAction(page, `Pressed ${key}`)
      }
    },
    browser_wait_for: {
      description: 'Wait for a condition: text waits for it to appear, selector waits for the element to be visible, neither waits for network idle (page loaded). Use it for asynchronously rendered content.',
      inputSchema: z.object({
        text: z.string().optional().describe('Wait for an element containing this text'),
        selector: z.string().optional().describe('Wait for the element matching this selector to be visible'),
        timeoutMs: z.number().optional().describe('Timeout in milliseconds; default 15000')
      }),
      execute: async (raw) => {
        const args = raw as { text?: string; selector?: string; timeoutMs?: number }
        const session = await ensureSession()
        const page = session.getPage()
        const timeout = args.timeoutMs ?? DEFAULT_ACTION_TIMEOUT
        if (args.selector) {
          await page.locator(args.selector).first().waitFor({ state: 'visible', timeout })
          return `Element is visible: ${args.selector}`
        }
        if (args.text) {
          await page.getByText(args.text).first().waitFor({ state: 'visible', timeout })
          return `Text appeared: ${args.text}`
        }
        await page.waitForLoadState('networkidle', { timeout })
        return 'Network is idle (page loaded).'
      }
    },
    browser_evaluate: {
      description: 'Run JavaScript in the page and return the result (JSON-serialized). Good for extracting data, reading element text, and assertions. Examples: "document.title" or "() => [...document.querySelectorAll(\'a\')].map(a => a.href)".',
      inputSchema: z.object({ expression: z.string().describe('JavaScript expression or function body to execute') }),
      execute: async (raw) => {
        const { expression } = raw as { expression: string }
        const session = await ensureSession()
        const page = session.getPage()
        let value: unknown
        try {
          value = await page.evaluate(expression)
        } catch (err) {
          throw new Error(`Page evaluation failed: ${errText(err)}`)
        }
        const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
        return truncate(text ?? String(value), MAX_EVAL_CHARS)
      }
    },
    browser_screenshot: {
      description: 'Screenshot the current page to a PNG (defaults to .fizz/screenshots/ in the workspace) and return the file path. Use it as evidence or to let the user see the page. Note: returns a path, not image contents.',
      inputSchema: z.object({
        path: z.string().optional().describe('Save path (relative to the workspace); auto-named by default'),
        fullPage: z.boolean().optional().describe('Capture the full page including scrolled areas; default false captures only the viewport')
      }),
      execute: async (raw) => {
        const { path, fullPage = false } = raw as { path?: string; fullPage?: boolean }
        const session = await ensureSession()
        const page = session.getPage()
        const buf = await page.screenshot({ fullPage, type: 'png' })
        const rel = path?.trim() || `.fizz/screenshots/shot-${Date.now()}.png`
        // 无工作区会话（path 空）没有落盘根目录：拿相对路径当绝对路径会写进**进程 cwd**，
        // 在仓库根上凭空长出一个 `.fizz/screenshots/`。明确拒绝，让模型改用 browser_snapshot。
        const root = workspaceRoot()
        if (!root) {
          return 'This session has no workspace or directory for saving screenshots. Use browser_snapshot to describe the page content.'
        }
        const abs = resolveInside(root, rel)
        await fs.mkdir(dirname(abs), { recursive: true })
        await fs.writeFile(abs, buf)
        return `Screenshot saved: ${rel} (${(buf.length / 1024).toFixed(1)} KB)`
      }
    },
    browser_close: {
      description: 'Close the agent’s browser session and release the browser process. Call when the task is done and the browser is no longer needed.',
      inputSchema: z.object({}),
      execute: async () => {
        if (!browserSessions.has(sessionId)) return 'The browser is not open.'
        await browserSessions.close(sessionId, 'Closed by the agent')
        return 'Browser closed.'
      }
    }
  }
}

/**
 * 执行单个浏览器动作：Pi 工具与内置 MCP 都经过这里，统一走会话的接管闸门
 * （手动接管时等待、标记 busy / activity / 面板日志，浏览器关闭后不再拉起）。
 */
export async function executeBrowserAction(
  opts: BrowserToolOptions,
  name: string,
  action: BrowserToolAction,
  input: unknown,
  options: { abortSignal?: AbortSignal } = {},
): Promise<string> {
  const sessionId = agentBrowserSessionId(opts.conversationId)
  if (name === 'browser_close' && !browserSessions.has(sessionId)) return 'The browser is not open.'
  const session = await ensureBrowserSession(sessionId, undefined, opts.channel())
  return session.agent(name, options.abortSignal, () => Promise.resolve(action.execute(input, options)))
}

/**
 * 旧的内置手写工具集：**只在最新 @playwright/mcp 拉不起来时回退**。
 * 正常链路见 `./playwright-mcp`（工具清单由上游 MCP 动态提供）。
 */
export function buildLegacyBrowserToolSet(opts: BrowserToolOptions): Record<string, unknown> {
  const actions = buildBrowserActions(opts)
  return Object.fromEntries(Object.entries(actions).map(([name, action]) => [
    name,
    tool({
      description: action.description,
      parameters: action.inputSchema,
      execute: (input: unknown, options: { abortSignal?: AbortSignal } = {}) =>
        executeBrowserAction(opts, name, action, input, options)
    })
  ]))
}

/**
 * 系统提示词里的浏览器段落：只在挂了浏览器工具时追加。
 *
 * ⚠️ 与工具清单同样的取舍：**不逐个复述工具**（每个 browser_* 的 description 已经
 * 随 schema 发出去），只写 schema 里装不下的跨工具约定 —— 先 snapshot 拿 ref 的
 * 工作流、以及「操作会真的作用在网页上」的安全前提。
 */
export const BROWSER_PROMPT_SECTION = [
    'Browser automation (Playwright MCP driving the built-in headless browser; the live view is shown on the right):',
    '- Before interacting with a page, **call browser_snapshot to inspect it and get element refs**, then pass those refs to the interaction tools. Refs become invalid after the page changes, so snapshot again before reusing them;',
    '- Use browser_take_screenshot for visual checks; use browser_snapshot when you need structure or refs;',
    '- The browser is real: clicks and typing affect the live page (they may submit forms, place orders, or delete data) — explain before irreversible actions.'
  ].join('\n')
