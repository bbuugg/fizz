/**
 * 插件前端半的 bundle 源码：GET /api/plugins/client?pluginId=…
 *
 * ## 为什么是「读文件 + 返回文本」而不是静态托管
 *
 * - desktop 的渲染进程没有 HTTP 端口（渲染端 ↔ 服务端只有 IPC 桥），`<script src>` 发不出去；
 * - `<script>` 也带不了 `authorization` 头，开了鉴权就等于所有插件 UI 全白；
 * - 三端共用一条通道，前端拿文本后用 `new Function` 执行（模块表注入见 agent-kit）。
 *
 * ## 边界
 *
 * - 只服务**已启用**且 manifest 里真的声明了 `client.entry` 的插件；
 * - 分包路径只接受当前清单的白名单，不接受任意相对路径；校验体积与 SHA-256。
 * - 入口和单个 chunk 均封顶 10MB，清单封顶 256KB。
 */
import {
  readClientChunk, readClientChunkManifest, readClientFile
} from '@/lib/server/plugin-client-chunks'
import { clientBundleRev, discoverServerPlugins } from '@/lib/server/plugin-roots'
import { jsonError } from '@/app/api/_lib/auth'

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const pluginId = (url.searchParams.get('pluginId') ?? '').trim()
  if (!pluginId) return jsonError(400, '缺少 pluginId')
  const all = await discoverServerPlugins()
  const descriptor = all.find((item) => item.id === pluginId)
  if (!descriptor) return jsonError(404, `找不到插件 ${pluginId}`)
  if (!descriptor.enabled) return jsonError(404, `插件「${descriptor.name}」已停用`)
  if (!descriptor.clientFile) {
    return jsonError(404, `插件「${descriptor.name}」没有声明 client.entry`)
  }
  const rev = await clientBundleRev(descriptor.clientFile)
  if (!rev) return jsonError(404, `插件「${descriptor.name}」的 client.entry 文件不存在`)

  const expectedRev = url.searchParams.get('rev')
  if (expectedRev && expectedRev !== rev) return jsonError(409, '插件版本已变更，请刷新插件列表')
  try {
    const bytes = await readClientFile(descriptor.clientFile)
    const chunks = await readClientChunkManifest(descriptor.clientFile, bytes)
    const file = url.searchParams.get('chunk')
    if (file !== null) {
      if (!expectedRev) return jsonError(400, '加载插件分包必须指定版本')
      const chunk = chunks?.chunks.find(item => item.file === file)
      if (!chunk) return jsonError(404, '插件分包不在产物清单中')
      const code = await readClientChunk(descriptor.clientFile, chunk)
      if (await clientBundleRev(descriptor.clientFile) !== rev) return jsonError(409, '插件版本已变更，请刷新插件列表')
      return Response.json({ code: code.toString('utf8'), rev }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (await clientBundleRev(descriptor.clientFile) !== rev) return jsonError(409, '插件版本已变更，请刷新插件列表')
    return Response.json({ code: bytes.toString('utf8'), rev, ...(chunks ? { chunks } : {}) },
      { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return jsonError(400, error instanceof Error ? error.message : '插件前端产物读取失败')
  }
}
