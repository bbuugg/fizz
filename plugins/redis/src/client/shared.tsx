/** Redis 插件前端的公共小件与共用样式常量 */
import { Label } from '@fizz/ui/label'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

declare const __FIZZ_HOST__: any

export function Icon({ name, className }: { name: string; className?: string }) {
  const C = __FIZZ_HOST__?.icons?.[name]
  return C ? <C className={className} /> : null
}

  /** 表单一行：标签 + 控件（窄侧栏里也排得下） */
export function Field({ label, children, hint }) {
    return (
      <div className="flex flex-col gap-1.5">
        <Label className="text-xs text-muted-foreground">{label}</Label>
        {children}
        {hint ? <span className="text-[11px] text-muted-foreground">{hint}</span> : null}
      </div>
    )
  }

  /** 状态点：绿=连着，灰=没连，红=出错/掉线 */
export function StatusDot({ tone }) {
    return (
      <span
        className={cn(
          'inline-block size-1.5 shrink-0 rounded-full',
          tone === 'success' ? 'bg-emerald-500' : tone === 'danger' ? 'bg-red-500' : 'bg-muted-foreground'
        )}
      />
    )
  }

  /** 把 rpc 的错误统一成一句人话（服务端半抛的是中文原话，直接显示） */
export function messageOf(err) {
    return err instanceof Error ? err.message : String(err)
  }

export const HEADER_ICON =
    'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8'

  /** 行尾动作按钮底板：与 `RowAction` 的 `ROW_ACTION_CLASS` 同款 */
export const ROW_ACTION =
    'rounded p-0.5 text-muted-foreground transition-[background-color,color,opacity] hover:bg-foreground/10 [@media(hover:none)]:p-1.5'

/** TTL 的人话：-1 永久、-2 不存在（Redis 的约定，别自己另发明） */
export function ttlLabel(ttl, t) {
  if (ttl === -1) return t("永久")
  if (ttl === -2) return t("不存在")
  if (ttl >= 3600) return t("{hours} 小时", { hours: Math.round(ttl / 3600) })
  if (ttl >= 60) return t("{minutes} 分钟", { minutes: Math.round(ttl / 60) })
  return t("{ttl} 秒", { ttl: ttl })
}
