export { messages } from '../locales'
/**
 * 「接口调试」插件的前端入口：只负责按 surfaceId 分发到对应页面。
 *
 * 三个面：
 * - `sidebar`：活动栏入口里的侧边栏（分组树 + 历史记录 + 新建 / 导入）；
 * - `request`：HTTP 请求编辑页（Params / Headers / Body / Response）；
 * - `ws`：WebSocket 调试页（经插件级 WS 端点中继，支持自定义握手头与跳过 TLS 校验）。
 *
 * 构建：`node scripts/build-plugin-client.mjs plugins/api-client`。
 */
import { SidebarSurface } from './SidebarSurface'
import { RequestSurface } from './RequestSurface'
import { WsSurface } from './WsSurface'

export function render(surfaceId: string, ctx: any) {
  if (surfaceId === 'sidebar') return <SidebarSurface ctx={ctx} />
  if (surfaceId === 'ws') return <WsSurface ctx={ctx} />
  return <RequestSurface ctx={ctx} />
}
