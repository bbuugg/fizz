// APK 的 WebView 不与服务端同源：防止媒体请求误打到 localhost。
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchImageBlob, fetchMarkdownBlob, loadMediaObjectUrl, needsMarkdownBlob } from './media-url'

const state = vi.hoisted(() => ({ local: false, base: 'http://192.0.2.1:7801' as string | null }))

vi.mock('@fizz/agent-client/host', () => ({
  getAgentHostOrNull: () => ({ capabilities: { localMediaFetch: state.local }, loadConnection: () => ({ token: 'secret' }) }),
  getServerBaseOverride: () => state.base
}))
vi.mock('@fizz/agent-client/api', () => ({
  hostFetch: vi.fn(),
  resolveServerUrl: (base: string | undefined, path: string) => base ? `${base}${path}` : path
}))
import { hostFetch } from '@fizz/agent-client/api'

beforeEach(() => {
  state.local = false
  state.base = 'http://192.0.2.1:7801'
  vi.mocked(hostFetch).mockReset()
  vi.stubGlobal('location', { href: 'https://localhost/' })
})
afterEach(() => vi.unstubAllGlobals())

// 防回归：桌面媒体必须走 IPC，跨源媒体走服务端地址和鉴权，外链绝不能收到 token。
it('Markdown 私有图片所有端预取，公开截图只在桌面预取，不接管外链', () => {
  const id = '9145d3bf-fb86-495b-ada9-f7eeaad22ddc'
  const image = `/api/chat-images/${id}.gif`
  const shot = `/api/screenshots/${id}.png`
  expect(needsMarkdownBlob(image)).toBe(true)
  expect(needsMarkdownBlob(shot)).toBe(false)
  state.local = true
  expect(needsMarkdownBlob(image)).toBe(true)
  expect(needsMarkdownBlob(shot)).toBe(true)
  expect(needsMarkdownBlob(`https://other.example${image}`)).toBe(false)
  expect(needsMarkdownBlob(`//other.example${image}`)).toBe(false)
  expect(needsMarkdownBlob(`/api/chat-images/../uploads/${id}.png`)).toBe(false)
})

it('私有聊天图片用连接凭据获取，不把 token 拼在地址上', async () => {
  vi.mocked(hostFetch).mockResolvedValue(new Response(new Blob(['png'], { type: 'image/png' })))
  const path = '/api/chat-images/9145d3bf-fb86-495b-ada9-f7eeaad22ddc.png'
  await expect(fetchMarkdownBlob(`https://other.example${path}`)).rejects.toThrow()
  expect(hostFetch).not.toHaveBeenCalled()
  expect((await fetchMarkdownBlob(path)).type).toBe('image/png')
  expect(hostFetch).toHaveBeenCalledWith(`${state.base}${path}`, {
    headers: { Authorization: 'Bearer secret' }
  })
})

it('桌面 Markdown 私有图片使用 IPC，不把其他不透明来源当成本地服务', async () => {
  state.local = true
  state.base = null
  vi.stubGlobal('location', { href: 'file:///app/renderer/index.html' })
  const path = '/api/chat-images/9145d3bf-fb86-495b-ada9-f7eeaad22ddc.webp'
  vi.mocked(hostFetch).mockResolvedValue(new Response(new Blob(['webp'], { type: 'image/webp' })))
  expect((await fetchMarkdownBlob(path)).type).toBe('image/webp')
  expect(hostFetch).toHaveBeenCalledWith(path, expect.anything())
  vi.stubGlobal('fetch', vi.fn(async () => new Response('external')))
  await fetchImageBlob(`file://other.example${path}`)
  expect(hostFetch).toHaveBeenCalledTimes(1)
})

it('桌面 file: 上传图片地址通过相对路径交给 IPC', async () => {
  state.local = true
  state.base = null
  vi.stubGlobal('location', { href: 'file:///app/renderer/index.html' })
  vi.mocked(hostFetch).mockResolvedValue(new Response(new Blob(['png'], { type: 'image/png' })))
  expect((await fetchImageBlob('file:///api/uploads/a.png')).type).toBe('image/png')
  expect(hostFetch).toHaveBeenCalledWith('/api/uploads/a.png', expect.anything())
})

it('工作区媒体地址两端都预取成 blob（受鉴权保护），外链不接管', async () => {
  const path = '/api/workspaces/ws-1/media?path=docs%2Fa.png'
  expect(needsMarkdownBlob(path)).toBe(true)
  expect(needsMarkdownBlob(`https://other.example${path}`)).toBe(false)
  vi.mocked(hostFetch).mockResolvedValue(new Response(new Blob(['png'], { type: 'image/png' })))
  await expect(fetchMarkdownBlob(path)).resolves.toMatchObject({ type: 'image/png' })
  expect(hostFetch).toHaveBeenCalledWith(`${state.base}${path}`, {
    headers: { Authorization: 'Bearer secret' }
  })
})

it('跨源工作区媒体请求带鉴权，外链和 blob 使用原生 fetch 且不带 token', async () => {
  vi.mocked(hostFetch).mockResolvedValue(new Response(new Blob(['png'], { type: 'image/png' })))
  await fetchImageBlob('http://192.0.2.1:7801/api/workspaces/ws/media?path=a.png')
  expect(hostFetch).toHaveBeenCalledWith('http://192.0.2.1:7801/api/workspaces/ws/media?path=a.png', {
    headers: { Authorization: 'Bearer secret' }
  })
  const native = vi.fn(async () => new Response(new Blob(['png'], { type: 'image/png' })))
  vi.stubGlobal('fetch', native)
  await fetchImageBlob('https://other.example/api/uploads/a.png')
  await fetchImageBlob('blob:https://localhost/local-image')
  expect(native.mock.calls).toEqual([
    ['https://other.example/api/uploads/a.png'], ['blob:https://localhost/local-image']
  ])
  expect(hostFetch).toHaveBeenCalledTimes(1)
})

it('resolves uploaded images against the configured APK server and leaves external URLs alone', async () => {
  await expect(loadMediaObjectUrl('/api/uploads/example.png')).resolves.toBe('http://192.0.2.1:7801/api/uploads/example.png')
  await expect(loadMediaObjectUrl('https://example.org/image.png')).resolves.toBe('https://example.org/image.png')
  await expect(loadMediaObjectUrl('//example.org/image.png')).resolves.toBe('//example.org/image.png')
})
