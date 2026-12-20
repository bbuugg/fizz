/**
 * Hello World 插件的前端半：界面输出 Hello World。
 *
 * 在插件根跑 `npm run build:plugins`（仓库根目录），生成 `client.js`。
 */
export function render(surfaceId: string) {
  if (surfaceId !== 'main') return null
  return (
    <div className="flex h-full items-center justify-center p-6">
      <h1 className="text-2xl font-semibold text-foreground">Hello World</h1>
    </div>
  )
}
