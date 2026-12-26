import * as React from 'react'
import { AlertCircle, Gauge, Loader2, RefreshCw, Settings } from 'lucide-react'
import { Button } from '@fizz/ui'
import {
  formatError,
  formatRelative,
  providerName,
  unconfiguredProviders,
  visibleProviders
} from './format'
import { ProviderCard } from './provider-card'
import { useNow, useUsage, type ClientContext } from './use-usage'

export function DetailsView({ ctx }: { ctx: ClientContext }) {
  const { t } = ctx.i18n
  const { data, loading, error, load } = useUsage(ctx)
  const now = useNow(30_000)
  const providers = visibleProviders(data)
  const unconfigured = unconfiguredProviders(data)

  return (
    <div className="aiu-scroll h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <Gauge aria-hidden className="size-5 shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold text-foreground">{t('AI 账号用量')}</h1>
            {data && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t('上次更新 {time}', { time: formatRelative(data.fetchedAt, t, now) })}
              </p>
            )}
          </div>
          <Button size="sm" variant="outline" disabled={loading} onClick={() => void load(true)}>
            {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {t('刷新')}
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={t('设置')} title={t('设置')} onClick={() => ctx.openPluginSettings()}>
            <Settings />
          </Button>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{error}</span>
            <Button size="xs" variant="ghost" className="h-5 px-1.5 text-[11px]" onClick={() => void load(false)}>
              {t('重试')}
            </Button>
          </div>
        )}

        {!data && loading && (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('正在获取用量…')}
          </div>
        )}

        {data && providers.length === 0 && !loading && (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/60 px-4 py-10 text-center">
            <Gauge aria-hidden className="size-7 text-muted-foreground/60" />
            <p className="text-sm text-muted-foreground">{t('还没有可显示的 AI 账号')}</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              {t('在插件设置里填写 API Key，或登录 Claude Code / Codex / GitHub Copilot / Gemini CLI 后会自动显示')}
            </p>
            <Button size="sm" variant="outline" onClick={() => ctx.openPluginSettings()}>
              {t('打开设置')}
            </Button>
          </div>
        )}

        {providers.length > 0 && (
          <div className="grid gap-3 md:grid-cols-2">
            {providers.map((provider) => (
              <ProviderCard key={provider.id} provider={provider} t={t} now={now} detailed />
            ))}
          </div>
        )}

        {unconfigured.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">{t('未配置的平台')}</h2>
            <div className="grid gap-2 md:grid-cols-2">
              {unconfigured.map((provider) => (
                <div key={provider.id} className="rounded-xl border border-dashed border-border/60 p-3 text-xs">
                  <div className="font-medium text-foreground">{providerName(provider, t)}</div>
                  <div className="mt-1 break-words text-muted-foreground">{formatError(provider.error, t)}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
