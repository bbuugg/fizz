/** 防回归：入口/chunk 共用已启用插件与版本闸，路径仅能命中产物清单。 */
import { beforeEach, expect, it, vi } from 'vitest'
vi.mock('@/app/api/_lib/auth', () => ({ jsonError: (status: number, error: string) => Response.json({ error }, { status }) }))
vi.mock('@/lib/server/plugin-roots', () => ({ discoverServerPlugins: vi.fn(), clientBundleRev: vi.fn() }))
vi.mock('@/lib/server/plugin-client-chunks', () => ({ readClientFile: vi.fn(), readClientChunkManifest: vi.fn(), readClientChunk: vi.fn() }))
import { clientBundleRev, discoverServerPlugins } from '@/lib/server/plugin-roots'
import { readClientChunk, readClientChunkManifest, readClientFile } from '@/lib/server/plugin-client-chunks'
import { GET } from './route'

const chunk = { file: 'client-chunks/entry-abc.js', imports: [], bytes: 3, sha256: 'a'.repeat(64) }
const manifest = { version: 1 as const, entry: chunk.file, entrySha256: 'b'.repeat(64), chunks: [chunk] }
const request = (query = '') => new Request(`http://localhost/api/plugins/client?pluginId=demo${query}`)
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(discoverServerPlugins).mockResolvedValue([{ id: 'demo', name: 'Demo', enabled: true, clientFile: '/plugins/demo/client.js' }] as Awaited<ReturnType<typeof discoverServerPlugins>>)
  vi.mocked(clientBundleRev).mockResolvedValue('v1')
  vi.mocked(readClientFile).mockResolvedValue(Buffer.from('entry'))
  vi.mocked(readClientChunkManifest).mockResolvedValue(manifest)
  vi.mocked(readClientChunk).mockResolvedValue(Buffer.from('chunk'))
})
it('入口返回分包清单，chunk 通过同一 JSON 通道返回源码', async () => {
  expect(await (await GET(request())).json()).toEqual({ code: 'entry', rev: 'v1', chunks: manifest })
  const response = await GET(request('&chunk=client-chunks%2Fentry-abc.js&rev=v1'))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ code: 'chunk', rev: 'v1' })
  expect(readClientChunk).toHaveBeenCalledWith('/plugins/demo/client.js', chunk)
})
it('旧单文件响应保持原状', async () => {
  vi.mocked(readClientChunkManifest).mockResolvedValue(undefined)
  expect(await (await GET(request())).json()).toEqual({ code: 'entry', rev: 'v1' })
})
it('停用后不读入口也不读 chunk', async () => {
  vi.mocked(discoverServerPlugins).mockResolvedValue([{ id: 'demo', name: 'Demo', enabled: false, clientFile: '/plugins/demo/client.js' }] as Awaited<ReturnType<typeof discoverServerPlugins>>)
  expect((await GET(request('&chunk=client-chunks%2Fentry-abc.js&rev=v1'))).status).toBe(404)
  expect(readClientFile).not.toHaveBeenCalled()
})
it('未指定版本、不匹配版本及读取过程中换代均拒绝', async () => {
  expect((await GET(request('&chunk=client-chunks%2Fentry-abc.js'))).status).toBe(400)
  expect((await GET(request('&chunk=client-chunks%2Fentry-abc.js&rev=v0'))).status).toBe(409)
  expect(readClientChunk).not.toHaveBeenCalled()
  vi.mocked(clientBundleRev).mockResolvedValueOnce('v1').mockResolvedValueOnce('v2')
  expect((await GET(request('&chunk=client-chunks%2Fentry-abc.js&rev=v1'))).status).toBe(409)
})
it('未知/越界路径不触碰文件系统 chunk 读取', async () => {
  expect((await GET(request('&chunk=..%2Fsecret.js&rev=v1'))).status).toBe(404)
  expect(readClientChunk).not.toHaveBeenCalled()
})
