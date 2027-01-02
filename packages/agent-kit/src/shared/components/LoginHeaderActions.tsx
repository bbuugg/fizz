/**
 * 登录页顶栏右侧动作：界面语言 + 亮暗主题切换。
 *
 * 登录页还没有连上服务端（也不该在打开页面时发请求），所以语言切换只更新本机
 * i18n 单例与本地偏好（`persistLanguage`）；连上服务端后仍由服务端设置页同步为准。
 * 明暗主题走 `useTheme()`，本来就落本机宿主，与工作台完全一致。
 */
import { Languages, Moon, Sun } from 'lucide-react'
import { setLanguage } from '@fizz/i18n'
import { Button } from '@fizz/ui/button'
import { useTheme } from '@fizz/agent-kit/shared/hooks/useTheme'
import { persistLanguage, useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

export function LoginHeaderActions({ className }: { className?: string }) {
  const language = useLanguage()
  const tr = useT()
  const { theme, setMode } = useTheme()
  const themeLabel = tr('切换主题（当前{theme}）', {
    theme: theme === 'dark' ? tr('暗色') : tr('亮色')
  })

  return (
    <div className={cn('flex items-center gap-1', className)}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        title={tr('切换语言')}
        aria-label={tr('切换语言')}
        onClick={() => {
          const next = language === 'zh' ? 'en' : 'zh'
          setLanguage(next)
          persistLanguage(next)
        }}
      >
        <Languages />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-foreground"
        title={themeLabel}
        aria-label={themeLabel}
        onClick={() => setMode(theme === 'dark' ? 'light' : 'dark')}
      >
        {theme === 'dark' ? <Sun /> : <Moon />}
      </Button>
    </div>
  )
}
