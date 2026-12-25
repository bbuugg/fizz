/**
 * Fizz 插件**前端半**的项目模式参考实现（实现放 `src/client/index.tsx`）。
 *
 * 用法：把本文件改名为 `src/client/index.tsx`，根目录放薄入口 `client.tsx`
 * （`export { render } from './src/client/index'`），在 `plugin.json` 里声明
 * `client.entry: "client.js"` 与 `client.surfaces`，然后跑 `npm run build:plugins`。
 * 配套的服务端半（`src/server/index.ts`，根 `index.ts` 薄壳转导出）只需注册 rpc 方法：
 *
 * ```ts
 * export default {
 *   name: '示例（前端半）',
 *   inject: ['rpc'],
 *   apply(ctx) {
 *     ctx.rpc.handle('list', async () => ['alpha', 'beta'])
 *     ctx.rpc.handle('add', async (payload) => { ... })
 *   }
 * }
 * ```
 *
 * 说明：
 * - `import ... from 'react'` / `@fizz/ui/*` 由构建脚本映射到宿主那一份，不要自己装 React；
 * - 第三方 npm 包在插件根的 node_modules 里安装，会被打进 client.js（node_modules 不提交）；
 * - `render` 是纯渲染、不能调 hooks：状态组件写在外面，`render` 只负责 `return <YourSurface />`；
 * - 头部（含顶栏按钮）由插件自己画；弹窗用 Dialog* 原语。
 */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@fizz/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@fizz/ui/card'
import { Input } from '@fizz/ui/input'
import { Spinner } from '@fizz/ui/spinner'

/** 宿主注入进来的上下文（与 plugin-client.ts 的 PluginClientRenderContext 对齐） */
interface RenderContext {
  pluginId: string
  surfaceId: string
  kind: 'view'
  params?: Record<string, string | number | boolean>
  rpc: (method: string, payload?: unknown, options?: { workspaceId?: string }) => Promise<unknown>
  /** 拉工作区文件字节用的 blob URL；用完记得 URL.revokeObjectURL(url) */
  fetchWorkspaceFileUrl: (path: string, workspaceId?: string) => Promise<string>
  /** 插件自己的多语言（命名空间隔离）：词典来自 locales/*.ts，经 client.tsx 的 messages 导出 */
  i18n: {
    language: 'zh' | 'en'
    t: (key: string, vars?: Record<string, string | number>) => string
  }
  openView: (req: { surfaceId: string; params?: Record<string, string | number | boolean>; label?: string; title?: string }) => void
  notify: {
    success(message: string): void
    error(message: string): void
    info(message: string): void
    warning(message: string): void
  }
}

function DemoSurface({ surfaceId, params, rpc, openView, notify }: RenderContext) {
  const [items, setItems] = useState<string[] | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(() => {
    rpc('list')
      .then((next) => {
        setItems(Array.isArray(next) ? next.map(String) : [])
        setError(null)
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
  }, [rpc])

  useEffect(() => {
    reload()
  }, [reload])

  const add = () => {
    const value = draft.trim()
    if (!value || busy) return
    setBusy(true)
    rpc('add', { value })
      .then(() => {
        setDraft('')
        notify.success('已添加')
        reload()
      })
      .catch((err) => notify.error(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false))
  }

  if (error) {
    return <div className="p-3 text-xs text-destructive break-words">{error}</div>
  }
  if (!items) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-4 text-muted-foreground" />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-3">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">示例列表 · {surfaceId}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {params && Object.keys(params).length > 0 && (
            <p className="text-[0.6875rem] text-muted-foreground">{JSON.stringify(params)}</p>
          )}
          {items.length === 0 ? (
            <p className="text-xs text-muted-foreground">还没有条目</p>
          ) : (
            items.map((item) => (
              <div key={item} className="text-xs text-foreground">
                {item}
              </div>
            ))
          )}
          <div className="flex items-center gap-2 pt-1">
            <Input
              value={draft}
              placeholder="加一条…"
              className="h-7 text-xs"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') add()
              }}
            />
            <Button size="sm" className="h-7 gap-1 px-2 text-xs" disabled={busy} onClick={add}>
              {busy ? <Spinner className="size-3" /> : null}
              添加
            </Button>
            {/* 同一个面 + 不同 params 就是另一屏（宿主按 params 去重已有标签） */}
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={() =>
                openView({
                  surfaceId,
                  params: { ...(params ?? {}), n: Date.now() },
                  label: '再开一屏'
                })
              }
            >
              再开一屏
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export function render(surfaceId: string, ctx: RenderContext) {
  if (surfaceId !== 'main') return null
  return <DemoSurface {...ctx} />
}

export function dispose() {
  // 插件被停用 / 卸载 / 换版本时调用：清定时器、断开连接
}
