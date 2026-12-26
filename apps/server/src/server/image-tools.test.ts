// 防回归：图片经工作区真路径校验后独立落盘；只发 Markdown，不请求共享用户屏幕。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolExecuteFunction } from 'ai'
import type { WorkspaceBackend } from '@fizz/contracts/workspace'
import { UPLOAD_MAX_BYTES } from '@fizz/contracts/agent-api'
import { imageExtension, imageTools, readWorkspaceImage } from './image-tools'

const mocks = vi.hoisted(() => ({ write: vi.fn(), session: vi.fn() }))
vi.mock('node:fs/promises', () => ({ mkdir: vi.fn(), writeFile: mocks.write }))
vi.mock('@fizz/tools', () => ({ browserSessions: { get: mocks.session } }))
vi.mock('@fizz/workspace', () => ({ resolveDataDir: () => '/mock-data' }))
const png = Buffer.from('89504e470d0a1a0a', 'hex')
const deliver = vi.fn()
const options = { conversationId: 'chat', deliver, browser: true }
const context = { toolCallId: 'call', messages: [], context: undefined }
function execute(tools: ReturnType<typeof imageTools>, name: string, input: Record<string, string>) {
  const run: ToolExecuteFunction<typeof input, string, unknown> = tools[name].execute!
  return run(input, context)
}

beforeEach(() => vi.clearAllMocks())

describe('image delivery', () => {
  it('不信任扩展名，拒绝文本和超限内容', () => {
    expect(() => imageExtension(Buffer.from('<svg/>'))).toThrow()
    expect(() => imageExtension(Buffer.alloc(UPLOAD_MAX_BYTES + 1))).toThrow(/10 MiB/)
    expect(imageExtension(png)).toBe('png')
  })
  it('拒绝远端目录中指向工作区外的链接', async () => {
    const backend = {
      root: '/project', kind: 'remote', resolve: () => '/project/link/photo.png',
      realpath: async (p: string) => p === '/project' ? p : '/private/photo.png', readFile: vi.fn()
    } as unknown as WorkspaceBackend
    await expect(readWorkspaceImage(backend, 'link/photo.png')).rejects.toThrow()
    expect(backend.readFile).not.toHaveBeenCalled()
  })
  it('工作区真路径读取受限，存储副本并按文件内容修正扩展名', async () => {
    const backend = {
      root: '/project', kind: 'remote', resolve: () => '/project/link/photo.jpg',
      realpath: async (p: string) => p.replace('/link/', '/assets/'),
      stat: async () => ({ type: 'file' }), readFile: vi.fn(async () => png), basename: () => 'photo.jpg'
    } as unknown as WorkspaceBackend
    await execute(imageTools({ ...options, backend }), 'send_image', { path: 'link/photo.jpg' })
    expect(backend.readFile).toHaveBeenCalledWith('/project/assets/photo.jpg', { maxBytes: UPLOAD_MAX_BYTES })
    expect(mocks.write).toHaveBeenCalledWith(expect.any(String), png, expect.objectContaining({ flag: 'wx', mode: 0o600 }))
    expect(deliver).toHaveBeenCalledWith({ type: 'text-delta', delta: expect.stringMatching(/^\s*!\[photo.png\]\(\/api\/chat-images\/[\da-f-]+\.png\)\s*$/) })
  })
  it('不挂屏幕共享工具，没有浏览器或工作区时工具集为空', () => {
    expect(Object.keys(imageTools(options))).toEqual(['send_browser_screenshot'])
    expect(Object.keys(imageTools({ ...options, browser: false }))).toEqual([])
  })
  it('截图使用当前标签页，可选全页但不能同时指定元素', async () => {
    const screenshot = vi.fn(async () => png)
    mocks.session.mockReturnValue({ getPage: () => ({ screenshot }), agent: (_name: string, _signal: unknown, fn: () => Promise<Buffer>) => fn() })
    const tools = imageTools(options)
    const run: ToolExecuteFunction<{ fullPage: boolean; selector?: string }, string, unknown> = tools.send_browser_screenshot.execute!
    await run({ fullPage: true }, context)
    expect(screenshot).toHaveBeenCalledWith(expect.objectContaining({ fullPage: true }))
    await expect(run({ fullPage: true, selector: '#card' }, context)).rejects.toThrow(/not both/)
    expect(deliver).toHaveBeenCalledTimes(1)
  })
  it('标题不能截断 Markdown 图片，模型只收到交付状态', async () => {
    const screenshot = vi.fn(async () => png)
    mocks.session.mockReturnValue({ getPage: () => ({ screenshot }), agent: (_name: string, _signal: unknown, fn: () => Promise<Buffer>) => fn() })
    const result = await execute(imageTools(options), 'send_browser_screenshot', { title: '百度](x)\n![其他' })
    expect(mocks.write).toHaveBeenCalledTimes(1)
    expect(deliver).toHaveBeenCalledWith({ type: 'text-delta', delta: expect.stringMatching(/^\s*!\[百度[^\[\]\n]*\]\(\/api\/chat-images\/[\da-f-]+\.png\)\s*$/) })
    expect(result).not.toContain(png.toString('base64'))
    expect(result).not.toContain('/api/')
  })
  it('将页面元素截图直接交付，不需要临时工作区文件', async () => {
    const locator = vi.fn(() => ({ screenshot: async () => png }))
    mocks.session.mockReturnValue({ getPage: () => ({ locator }), agent: (_name: string, _signal: unknown, fn: () => Promise<Buffer>) => fn() })
    await execute(imageTools(options), 'send_browser_screenshot', { selector: '#chart' })
    expect(locator).toHaveBeenCalledWith('css=#chart')
    expect(deliver).toHaveBeenCalledTimes(1)
  })
})
