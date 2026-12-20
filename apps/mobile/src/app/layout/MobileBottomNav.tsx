/** 手机版底部悬浮胶囊导航：首页 / 设置 / 定时任务（磨砂玻璃胶囊 + 仅下方渐变模糊遮罩）。 */
import { useRef } from 'react'
import { CalendarClock, House, Settings } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { SlidingHighlight } from '@/ui/sliding-highlight'

export type MobileBottomTab = 'home' | 'settings' | 'triggers'

export function MobileBottomNav({
  active,
  onHome,
  onSettings,
  onTriggers
}: {
  active: MobileBottomTab
  onHome: () => void
  onSettings: () => void
  onTriggers: () => void
}) {
  const tr = useT()
  const itemsRef = useRef<HTMLDivElement>(null)
  const item = (selected: boolean) =>
    cn(
      'relative z-10 flex min-w-16 flex-col items-center justify-center gap-0.5 rounded-full px-3 py-1.5 text-xs leading-none font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
          className="pointer-events-auto flex items-center rounded-full border border-border/50 bg-card/80 p-1 shadow-[inset_0_1px_0_rgb(255_255_255/0.35),0_10px_30px_-8px_rgb(0_0_0/0.28)] ring-1 ring-white/20 backdrop-blur-[22px] backdrop-saturate-[180%] supports-[backdrop-filter]:bg-card/50 dark:ring-white/10"
        >
          <div ref={itemsRef} className="relative flex items-center gap-0.5">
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
              <House className="size-4" />
              <span>{tr('首页')}</span>
            </button>
            <button
              type="button"
              aria-current={active === 'triggers' ? 'page' : undefined}
              onClick={onTriggers}
              className={item(active === 'triggers')}
            >
              <CalendarClock className="size-4" />
              <span>{tr('定时任务')}</span>
            </button>
            <button
              type="button"
              aria-current={active === 'settings' ? 'page' : undefined}
              onClick={onSettings}
              className={item(active === 'settings')}
            >
              <Settings className="size-4" />
              <span>{tr('设置')}</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  )
}
