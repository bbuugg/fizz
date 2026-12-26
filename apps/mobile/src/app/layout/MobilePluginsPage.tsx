"use client";

/**
 * 手机版「插件中心」一级页（底部胶囊的「插件」页签）。
 *
 * 为什么单独写而不复用桌面 `PluginsSidebar`：桌面那个是左侧窄侧栏（依赖活动栏与
 * `ActivitySidebar` 外壳），手机这里是整页一级导航。列表模型走共享纯函数
 * `mobilePluginListOf`：它同时收编了 `client.activity` 的 `sidebar` 面（如接口请求、Redis），
 * 普通插件则取 `order` 最小的 `view` 面 —— 点一行直接打开插件的主界面，不会在
 * `api-client` 这类插件上错开到缺参数的 `request` 子页。
 *
 * 打开与返回：由外壳调 `openPluginTab` 并 `setMobileScreen('content')`，`bottomTab` 保持
 * `'plugins'` 不动，因此手机顶部返回键、右滑返回、安卓返回键都会落回本页。
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Puzzle, RefreshCw } from "lucide-react";
import { Button } from "@fizz/ui/button";
import { LiquidGlassButton } from "@fizz/ui/liquid-glass";
import { MOBILE_HEADER_GLASS_BUTTON } from "@/app/layout/MobileSubpageHeader";
import { cn } from "@fizz/agent-kit/shared/lib/utils";
import { useAppContext } from "@fizz/agent-kit/shared/hooks/use-app-context";
import { useLanguage, useT } from "@fizz/agent-kit/shared/lib/language";
import {
  loadPluginSurfaces,
  usePluginSurfaces
} from "@fizz/agent-kit/shared/lib/plugin-surfaces";
import {
  mobilePluginListOf,
  type PluginListEntry
} from "@fizz/agent-kit/features/plugins/plugin-list";

export function MobilePluginsPage({
  active,
  onOpenPlugin,
  onOpenPluginSettings
}: {
  active: boolean
  onOpenPlugin: (entry: PluginListEntry) => void
  onOpenPluginSettings: (title: string) => void
}) {
  const t = useT()
  const language = useLanguage()
  const { app } = useAppContext()
  const surfaces = usePluginSurfaces(app)
  const entries = useMemo(() => mobilePluginListOf(surfaces, language), [surfaces, language])
  const appRef = useRef(app)
  appRef.current = app
  const api = app?.api
  const [refreshing, setRefreshing] = useState(false)

  // 切到本页签时现拉一次：在「设置 → 插件」启停插件后切过来立即跟上（inflight 自动去重）
  useEffect(() => {
    if (active && api) void loadPluginSurfaces(appRef.current)
  }, [active, api])

  const refresh = async (): Promise<void> => {
    if (refreshing || !appRef.current?.api) return
    setRefreshing(true)
    try {
      await loadPluginSurfaces(appRef.current)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background text-foreground">
      <header
        className="relative z-10 shrink-0 bg-background"
        style={{ paddingTop: "var(--safe-area-inset-top, 0px)" }}
      >
        <div className="flex h-14 items-center justify-between gap-2 px-4">
          <span className="truncate text-[1.375rem] leading-8 font-semibold text-foreground">
            {t('插件')}
          </span>
          <LiquidGlassButton
            tone="contrast"
            className={cn(MOBILE_HEADER_GLASS_BUTTON, 'disabled:opacity-50')}
            aria-label={t('刷新插件列表')}
            title={t('刷新插件列表')}
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw className={cn('size-5', refreshing && 'animate-spin')} />
          </LiquidGlassButton>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-28">
        {entries.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
            <Puzzle className="size-9 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">{t('没有可打开的插件界面')}</p>
            <p className="text-xs leading-5 text-muted-foreground">
              {t('在「设置 → 插件」里安装并启用带页面的插件后，会出现在这里。')}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => onOpenPluginSettings(t('插件'))}
            >
              {t('去插件设置')}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 pt-1">
            {entries.map((entry) => (
              <button
                key={entry.pluginId}
                type="button"
                onClick={() => onOpenPlugin(entry)}
                className="flex w-full items-center gap-3 rounded-2xl border border-border/60 bg-card p-3 text-left transition-colors hover:bg-muted active:bg-muted"
              >
                {entry.icon ? (
                  <img
                    src={entry.icon}
                    alt=""
                    className="size-11 shrink-0 rounded-xl bg-muted/50 object-contain"
                  />
                ) : (
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <Puzzle className="size-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    <span className="truncate text-sm font-medium text-foreground">{entry.name}</span>
                    {entry.version && (
                      <span className="shrink-0 text-[0.65rem] text-muted-foreground">{entry.version}</span>
                    )}
                  </div>
                  {entry.description && (
                    <p className="mt-1 truncate text-xs text-muted-foreground" title={entry.description}>
                      {entry.description}
                    </p>
                  )}
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
