/** 手机版底部悬浮胶囊导航：首页 / 插件 / 定时任务 / 设置（磨砂玻璃胶囊 + 仅下方渐变模糊遮罩）。 */
import { useRef } from 'react'
import { CalendarClock, House, Puzzle, Settings } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { SlidingHighlight } from '@/ui/sliding-highlight'

export type MobileBottomTab = 'home' | 'plugins' | 'settings' | 'triggers'

export function MobileBottomNav({
  active,
  onHome,
  onPlugins,
  onSettings,
  onTriggers
}: {
  active: MobileBottomTab
  onHome: () => void
  onPlugins: () => void
  onSettings: () => void
  onTriggers: () => void
}) {
  const tr = useT()
  const language = useLanguage()
  const itemsRef = useRef<HTMLDivElement>(null)
  /**
   * 英文「Scheduled tasks」在四等分胶囊里会折成两行、把整条胶囊撑高；
   * 导航标签用短词「Tasks」，中文仍保留完整的「定时任务」。
   */
  const triggersLabel = tr(language === 'en' ? '任务' : '定时任务')
  const item = (selected: boolean) =>
    cn(
      'relative z-10 flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-full px-1 py-1 text-xs leading-tight font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      selected ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
    )
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-40">
      {/* 仅胶囊下沿以下渐隐：不盖住胶囊背后，否则胶囊的高斯模糊采样到的是一块近纯色底 */}
      <div
        aria-hidden
        className="mobile-bottom-nav-scrim pointer-events-none absolute inset-x-0 bottom-0"
      />
      <div
        className="relative flex justify-center px-4"
        style={{ paddingBottom: 'calc(var(--safe-area-inset-bottom, 0px) + 0.5rem)' }}
      >
        <nav
          aria-label={tr('主导航')}
          className="pointer-events-auto w-full max-w-sm rounded-full border border-border/50 bg-card/80 p-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_10px_30px_-8px_rgb(0_0_0/0.28)] ring-1 ring-white/20 backdrop-blur-[22px] backdrop-saturate-[180%] supports-[backdrop-filter]:bg-card/50 dark:ring-white/10"
        >
          <div ref={itemsRef} className="relative grid grid-cols-4 gap-0.5">
            <SlidingHighlight
              containerRef={itemsRef}
              activeSelector='[aria-current="page"]'
              className="rounded-full bg-primary-soft"
            />
            <button
              type="button"
              aria-current={active === 'home' ? 'page' : undefined}
              onClick={onHome}
              className={item(active === 'home')}
            >
              <House className="size-5" />
              <span className="max-w-full truncate">{tr('首页')}</span>
            </button>
            <button
              type="button"
              aria-current={active === 'plugins' ? 'page' : undefined}
              onClick={onPlugins}
              className={item(active === 'plugins')}
            >
              <Puzzle className="size-5" />
              <span className="max-w-full truncate">{tr('插件')}</span>
            </button>
            <button
              type="button"
              aria-current={active === 'triggers' ? 'page' : undefined}
              onClick={onTriggers}
              className={item(active === 'triggers')}
            >
              <CalendarClock className="size-5" />
              <span className="max-w-full truncate">{triggersLabel}</span>
            </button>
            <button
              type="button"
              aria-current={active === 'settings' ? 'page' : undefined}
              onClick={onSettings}
              className={item(active === 'settings')}
            >
              <Settings className="size-5" />
              <span className="max-w-full truncate">{tr('设置')}</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  )
}
