export { messages } from '../locales'
/**
 * Redis 客户端 —— **前端半**（服务端半在 `index.ts`）。
 *
 * 构建：`node scripts/build-plugin-client.mjs plugins/redis`，产出 `client.js`。
 * **`client.js` 是产物，别手改**；改这个文件再构建。
 *
 * 两个面（实现各在同级模块）：
 * - `connections`：`connections-view.tsx`（活动栏侧栏里的连接列表，点一条 openView 开 `key` 面）；
 * - `key`：`key-view.tsx`（某个连接的 Key 浏览：数据 / 信息 / 命令行，按 params.conn 区分标签页）。
 *
 * 界面状态全在各标签页自己的组件里：游标 / 过滤词 / 打开哪个 key / 命令行输出 ——
 * 同一个连接开两页互不干扰。
 */
import { ConnectionsView } from './connections-view'
import { Pane } from './key-view'

export function render(surfaceId: string, ctx: any) {
  if (surfaceId === 'connections') return <ConnectionsView {...ctx} t={ctx.i18n.t} />
  if (surfaceId === 'key') return <Pane {...ctx} t={ctx.i18n.t} />
  return <div className="p-3 text-xs text-muted-foreground">{ctx.i18n.t("这个面还没实现：{surfaceId}", { surfaceId })}</div>
}
