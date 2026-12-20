import { Search } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { requestCommandPalette } from '@fizz/agent-kit/shared/lib/command-palette'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/** 顶栏只负责唤起命令面板，输入和焦点都由面板管理。 */
export function TitleBarSearch() {
  const t = useT()
  return (
    <Button
      type="button" variant="ghost" size="icon"
      aria-label={t('搜索')} title={t('搜索')}
      onClick={() => requestCommandPalette()}
      className="size-[28px] text-muted-foreground"
    >
      <Search />
    </Button>
  )
}
