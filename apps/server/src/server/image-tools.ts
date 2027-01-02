// 图片独立保存；回复里只写受鉴权保护的相对 Markdown 地址，不写原始路径或 base64。
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineTool as tool, type ToolSet } from '@fizz/plugin'
import { z } from 'zod'
import { agentBrowserSessionId } from '@fizz/workspace/browser-types'
import { UPLOAD_MAX_BYTES } from '@fizz/workspace/upload'
import { resolveInside, resolveInsidePosix, type WorkspaceBackend } from '@fizz/workspace/workspace'
import { browserSessions } from '@fizz/tools'
import { resolveDataDir } from '@fizz/workspace'

export function imageExtension(bytes: Buffer): 'png' | 'jpg' | 'webp' | 'gif' {
  if (bytes.length > UPLOAD_MAX_BYTES) throw new Error('Image exceeds 10 MiB. Capture a smaller region.')
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png'
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg'
  if (/^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'gif'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  throw new Error('Expected PNG, JPEG, WebP or GIF image data.')
}

export async function readWorkspaceImage(backend: WorkspaceBackend, path: string): Promise<Buffer> {
  const pathInRoot = backend.resolve(path)
  if (!backend.realpath) throw new Error('Cannot verify workspace boundary.')
  const inside = backend.kind === 'remote' ? resolveInsidePosix : resolveInside
  const file = inside(await backend.realpath(backend.root), await backend.realpath(pathInRoot))
  if ((await backend.stat(file))?.type !== 'file') throw new Error('Expected a regular workspace file.')
  return backend.readFile(file, { maxBytes: UPLOAD_MAX_BYTES })
}

async function imageMarkdown(bytes: Buffer, title: string, signal?: AbortSignal): Promise<string> {
  const ext = imageExtension(bytes)
  const dir = join(resolveDataDir(), 'chat-images')
  const id = `${randomUUID()}.${ext}`
  const name = title.replace(/[\[\]\\/:*?"<>|`\x00-\x1f]/g, '_').replace(/\.(png|jpe?g|gif|webp)$/i, '').trim() || 'image'
  signal?.throwIfAborted()
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, id), bytes, { flag: 'wx', mode: 0o600, signal })
  signal?.throwIfAborted()
  return `![${name}.${ext}](/api/chat-images/${id})`
}

const screenshotSchema = z.object({
  title: z.string().max(100).optional(),
  fullPage: z.boolean().optional(),
  selector: z.string().trim().min(1).optional()
})

async function browserMarkdown(conversationId: string, { title, fullPage, selector }: z.infer<typeof screenshotSchema>, signal?: AbortSignal) {
  if (fullPage && selector) throw new Error('Choose fullPage or selector, not both.')
  const session = browserSessions.get(agentBrowserSessionId(conversationId))
  if (!session) throw new Error('Open a page with browser_navigate first.')
  const bytes = await session.agent('send_browser_screenshot', signal, async () => {
    const page = session.getPage()
    return selector ? page.locator(`css=${selector}`).screenshot({ timeout: 10000 }) : page.screenshot({ fullPage, timeout: 15000 })
  })
  return imageMarkdown(bytes, title || 'screenshot', signal)
}

// 外部 ACP 的 MCP 只返回 Markdown，仍走浏览器会话的轮次校验，不增加文件读取权限。
export function browserMarkdownTool(conversationId: string) {
  return {
    name: 'send_browser_screenshot',
    description: 'Capture the current agent browser tab for the user. Include the returned Markdown image verbatim in your reply, outside code fences. Use fullPage OR a CSS selector. Never ask for screen sharing.',
    inputSchema: screenshotSchema,
    execute: (
      input: unknown,
      options?: { abortSignal?: AbortSignal }
    ) => browserMarkdown(conversationId, screenshotSchema.parse(input), options?.abortSignal)
  }
}

export function imageTools(opts: {
  conversationId: string
  browser: boolean
  backend?: WorkspaceBackend
  deliver: (event: { type: 'text-delta'; delta: string }) => void
}): ToolSet {
  // 内置 Agent 直接写入正文，避免依赖模型抄写 UUID，以及工具结果与正文各显示一次。
  function send(markdown: string) {
    opts.deliver({ type: 'text-delta', delta: `\n\n${markdown}\n\n` })
    return 'Image already embedded in the reply as Markdown. Do not repeat it or give a file path.'
  }
  const tools: ToolSet = {}
  const backend = opts.backend
  if (backend) tools.send_image = tool({
    description: 'Embed any existing or newly generated workspace image in the reply as Markdown, including charts and screenshots from other tools (PNG, JPEG, GIF or WebP up to 10 MiB). Use instead of returning a path.',
    parameters: z.object({ path: z.string().min(1), title: z.string().max(100).optional() }),
    execute: async ({ path, title }, { abortSignal }) => send(await imageMarkdown(await readWorkspaceImage(backend, path), title || backend.basename(path), abortSignal))
  })
  if (opts.browser) tools.send_browser_screenshot = tool({
    description: 'Embed a screenshot of the current agent browser tab in the reply as Markdown. Navigate first. Use fullPage OR a CSS selector. For private visual checks use browser_take_screenshot instead.',
    parameters: screenshotSchema,
    execute: async (input, { abortSignal }) => send(await browserMarkdown(opts.conversationId, input, abortSignal))
  })
  return tools
}
