/** 防回归：web 在点击时提交 Promise 保住用户激活，desktop 走宿主写图；能力不可用时不创建无人消费的取图 / 解码任务。 */
import { afterEach, expect, it, vi } from 'vitest'
import { copyImageToClipboard } from './image-clipboard'
import { fetchImageBlob } from './media-url'
import { getAgentHostOrNull } from '@fizz/agent-client/host'

vi.mock('./media-url', () => ({ fetchImageBlob: vi.fn() }))
vi.mock('@fizz/agent-client/host', () => ({ getAgentHostOrNull: vi.fn(() => null) }))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.mocked(getAgentHostOrNull).mockReturnValue(null)
})

it.each([{}, { clipboard: { write: vi.fn() } }])('浏览器写图能力不完整时不启动取图任务：%j', async (navigator) => {
  vi.stubGlobal('navigator', navigator)
  vi.stubGlobal('ClipboardItem', undefined)
  vi.mocked(fetchImageBlob).mockResolvedValue(new Blob(['png'], { type: 'image/png' }))
  await expect(copyImageToClipboard('/api/uploads/a.png')).rejects.toThrow('clipboard unavailable')
  expect(fetchImageBlob).not.toHaveBeenCalled()
})

it('剪贴板不可用时也不解码已预取的图片', async () => {
  vi.stubGlobal('navigator', {})
  const decode = vi.fn().mockResolvedValue({ close: vi.fn() })
  vi.stubGlobal('createImageBitmap', decode)
  await expect(copyImageToClipboard('blob:preview', new Blob(['jpeg'], { type: 'image/jpeg' })))
    .rejects.toThrow('clipboard unavailable')
  expect(decode).not.toHaveBeenCalled()
})

it('不等待取图完成就提交 ClipboardItem，复用已取得的 PNG 字节', async () => {
  let resolve!: (blob: Blob) => void
  vi.mocked(fetchImageBlob).mockReturnValue(new Promise((done) => { resolve = done }))
  const write = vi.fn(async () => undefined)
  class Item {
    constructor(readonly entries: Record<string, Promise<Blob>>) {}
  }
  vi.stubGlobal('ClipboardItem', Item)
  vi.stubGlobal('navigator', { clipboard: { write } })
  const pending = copyImageToClipboard('/api/uploads/a.png')
  expect(write).toHaveBeenCalledTimes(1)
  const item = (write.mock.calls[0] as unknown as [Item[]])[0][0]!
  const blob = new Blob(['png'], { type: 'image/png' })
  resolve(blob)
  await expect(item.entries['image/png']).resolves.toBe(blob)
  await pending
})

it('预取的 Blob 不重复发请求', async () => {
  const blob = new Blob(['png'], { type: 'image/png' })
  vi.stubGlobal('ClipboardItem', class { constructor(readonly entries: unknown) {} })
  vi.stubGlobal('navigator', { clipboard: { write: vi.fn(async () => undefined) } })
  await copyImageToClipboard('blob:preview', blob)
  expect(fetchImageBlob).not.toHaveBeenCalled()
})

it('desktop 宿主提供写图通道时不碰 navigator.clipboard，走宿主写系统剪贴板', async () => {
  const bytes = new Uint8Array([137, 80, 78, 71])
  const png = new Blob([bytes], { type: 'image/png' })
  vi.mocked(fetchImageBlob).mockResolvedValue(png)
  const hostWriteImage = vi.fn(async (_png: Uint8Array) => ({ ok: true }))
  vi.mocked(getAgentHostOrNull).mockReturnValue({
    platform: 'desktop',
    copyImageToClipboard: hostWriteImage
  } as unknown as ReturnType<typeof getAgentHostOrNull>)
  const write = vi.fn(async () => undefined)
  vi.stubGlobal('ClipboardItem', class { constructor(readonly _entries: unknown) {} })
  vi.stubGlobal('navigator', { clipboard: { write } })

  await copyImageToClipboard('/api/uploads/a.png')

  expect(hostWriteImage).toHaveBeenCalledTimes(1)
  expect(Array.from(hostWriteImage.mock.calls[0]![0])).toEqual(Array.from(bytes))
  expect(write).not.toHaveBeenCalled()
})
