/**
 * 给工作区 Agent 用的浏览器工具（注册进 runAgent 的 extraTools）。
 *
 * 用**自己的会话 id**（`agent-browser:<conversationId>`，见 @fizz/contracts/browser）：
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
import { tool } from 'ai'
import { z } from 'zod'
import type { BrowserChannel } from '@fizz/contracts'
import { agentBrowserSessionId } from '@fizz/contracts'
import { resolveInside } from '@fizz/contracts/workspace'
import {
  browserSessions,
  createBrowserSessionHandlers,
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
  /** 工作区绝对路径（browser_screenshot 落盘用） */
  workspacePath?: string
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

export function buildBrowserToolSet(opts: BrowserToolOptions): Record<string, unknown> {
  const { channel, conversationId, workspacePath } = opts
  const sessionId = agentBrowserSessionId(conversationId)

  async function ensureSession(): Promise<BrowserSession> {
    let session = browserSessions.get(sessionId)
    if (session && !session.isAlive()) {
      await browserSessions.close(sessionId, 'Session expired; restarting')
      session = undefined
    }
    if (!session) session = browserSessions.create(sessionId, createBrowserSessionHandlers())
    if (!session.isAlive()) {
      await session.start(channel())
    }
    return session
  }

  const navigate = tool({
    description: 'Open a URL in the browser and return a page snapshot. The browser is real (headless); actions affect the live page.',
    inputSchema: z.object({ url: z.string().describe('URL to open, e.g. https://example.com') }),
    execute: async ({ url }) => {
      const session = await ensureSession()
      await session.navigate(url)
      const page = session.getPage()
      return afterAction(page, `Opened ${page.url()}`)
    }
  })

  const snapshotTool = tool({
    description: 'Get an accessibility snapshot of the current page (YAML): every element has a role, accessible name and [ref=eN]; clickable elements also show [cursor=pointer]. Call it before clicking/typing to get refs. After the page changes (navigation, re-render), old refs become invalid — snapshot again.',
    inputSchema: z.object({}),
    execute: async () => {
      const session = await ensureSession()
      return snapshot(session.getPage())
    }
  })

  const click = tool({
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
      await loc.click({ timeout: args.timeoutMs ?? DEFAULT_ACTION_TIMEOUT })
      return afterAction(page, `Clicked ${args.ref ?? args.selector}`)
    }
  })

  const type = tool({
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
      await loc.fill(args.text, { timeout })
      if (args.submit) await loc.press('Enter', { timeout })
      return afterAction(page, `Filled "${args.text}" into ${args.ref ?? args.selector}${args.submit ? ' and pressed Enter' : ''}`)
    }
  })

  const press = tool({
    description: 'Press a key (e.g. Enter, Escape, Tab, ArrowDown, Control+A). Acts on the page’s current focus.',
    inputSchema: z.object({ key: z.string().describe('Key name, e.g. Enter / Escape / Tab / Control+A') }),
    execute: async ({ key }) => {
      const session = await ensureSession()
      const page = session.getPage()
      await page.keyboard.press(key)
      return afterAction(page, `Pressed ${key}`)
    }
  })

  const waitFor = tool({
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
  })

  const evaluate = tool({
    description: 'Run JavaScript in the page and return the result (JSON-serialized). Good for extracting data, reading element text, and assertions. Examples: "document.title" or "() => [...document.querySelectorAll(\'a\')].map(a => a.href)".',
    inputSchema: z.object({ expression: z.string().describe('JavaScript expression or function body to execute') }),
    execute: async ({ expression }) => {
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
  })

  const screenshot = tool({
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
      if (!workspacePath) {
        return 'This session has no workspace or directory for saving screenshots. Use browser_snapshot to describe the page content.'
      }
      const abs = resolveInside(workspacePath, rel)
      await fs.mkdir(dirname(abs), { recursive: true })
      await fs.writeFile(abs, buf)
      return `Screenshot saved: ${rel} (${(buf.length / 1024).toFixed(1)} KB)`
    }
  })

  const closeT = tool({
    description: 'Close the agent’s browser session and release the browser process. Call when the task is done and the browser is no longer needed.',
    inputSchema: z.object({}),
    execute: async () => {
      if (!browserSessions.has(sessionId)) return 'The browser is not open.'
      await browserSessions.close(sessionId, 'Closed by the agent')
      return 'Browser closed.'
    }
  })

  return {
    browser_navigate: navigate,
    browser_snapshot: snapshotTool,
    browser_click: click,
    browser_type: type,
    browser_press: press,
    browser_wait_for: waitFor,
    browser_evaluate: evaluate,
    browser_screenshot: screenshot,
    browser_close: closeT
  }
}

/**
 * 系统提示词里的浏览器段落：只在挂了浏览器工具时追加。
 *
 * ⚠️ 与工具清单同样的取舍：**不逐个复述工具**（每个 browser_* 的 description 已经
 * 随 schema 发出去），只写 schema 里装不下的跨工具约定 —— 先 snapshot 拿 ref 的
 * 工作流、以及「操作会真的作用在网页上」这个安全前提。
 */
export const BROWSER_PROMPT_SECTION = [
    'Browser automation (Playwright; runs headless and the view is shown on the right):',
    '- Before interacting with a page, **call browser_snapshot to get refs**, then click/type with those refs. Refs become invalid after the page changes, so snapshot again;',
    '- The browser is real: clicks and typing affect the live page (they may submit forms, place orders, or delete data) — explain before irreversible actions;',
    '- To see what the page looks like, use browser_snapshot (text snapshot); it is better than a screenshot for understanding structure.'
  ].join('\n')
