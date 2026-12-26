import * as React from 'react'
import { AlertCircle, ChevronRight, Gauge, Loader2, RefreshCw, Settings } from 'lucide-react'
import { Button, Popover, PopoverContent, PopoverTrigger } from '@fizz/ui'
import { formatRelative, summaryForSnapshot, visibleProviders } from './format'
import { ProviderCard } from './provider-card'
import { useNow, useUsage, type ClientContext } from './use-usage'

export function StatusBarItem({ ctx }: { ctx: ClientContext }) {
  const { t } = ctx.i18n
  const { data, loading, error, load } = useUsage(ctx)
  const [open, setOpen] = React.useState(false)
  const now = useNow(30_000, open)
  const summary = summaryForSnapshot(data, t)
  const providers = visibleProviders(data)

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) void load(false)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger
        openOnHover
        delay={180}
        closeDelay={250}
        aria-label={summary ? `${t('AI 账号用量')} · ${summary}` : t('AI 账号用量')}
        className="flex h-full min-w-0 items-center gap-1.5 rounded px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <Gauge aria-hidden className="size-4 shrink-0" />
        <span className="hidden max-w-28 truncate leading-4 tabular-nums lg:block">
          {summary || t('AI 用量')}
        </span>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        aria-label={t('AI 账号用量')}
        className="w-[360px] gap-0 rounded-2xl p-0 duration-200 motion-reduce:animate-none"
      >
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2.5">
          <Gauge aria-hidden className="size-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium text-foreground">{t('AI 账号用量')}</div>
            {data && (
              <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                {t('上次更新 {time}', { time: formatRelative(data.fetchedAt, t, now) })}
              </div>
            )}
          </div>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t('刷新')}
            title={t('刷新')}
            disabled={loading}
            onClick={() => void load(true)}
          >
            {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t('设置')}
            title={t('设置')}
            onClick={() => ctx.openPluginSettings()}
          >
            <Settings />
          </Button>
        </div>

        <div className="aiu-scroll max-h-[min(56vh,420px)] space-y-2 overflow-y-auto p-3">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-lg bg-destructive/10 px-2 py-1.5 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <Button size="xs" variant="ghost" className="h-5 px-1.5 text-[11px]" onClick={() => void load(false)}>
                {t('重试')}
              </Button>
            </div>
          )}

          {!data && loading && (
            <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t('正在获取用量…')}
            </div>
          )}

          {data && providers.length === 0 && !loading && (
            <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
              <Gauge aria-hidden className="size-6 text-muted-foreground/60" />
              <p className="text-xs text-muted-foreground">{t('还没有可显示的 AI 账号')}</p>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {t('在插件设置里填写 API Key，或登录 Claude Code / Codex / GitHub Copilot / Gemini CLI 后会自动显示')}
              </p>
              <Button size="sm" variant="outline" onClick={() => ctx.openPluginSettings()}>
                {t('打开设置')}
              </Button>
            </div>
          )}

          {providers.map((provider) => (
            <ProviderCard key={provider.id} provider={provider} t={t} now={now} />
          ))}
        </div>

        <div className="border-t border-border/60 p-1.5">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-center text-xs"
            onClick={() => ctx.openView({ surfaceId: 'details', title: t('AI 用量'), label: t('AI 用量') })}
          >
            {t('查看详情')}
            <ChevronRight className="size-3.5" />
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
