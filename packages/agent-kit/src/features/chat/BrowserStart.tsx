import { ArrowUpRight, Globe, History, Server, Star, Trash2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@fizz/ui/empty'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/** 新标签页和「历史与收藏」共用同一份入口。只用本地图标，避免为历史记录额外请求站点。 */
export function BrowserStart({ projects, stars, history, expanded, disabled, navigate, clear, showAll }: {
  projects: string[]
  stars: readonly string[]
  history: string[]
  expanded: boolean
  disabled: boolean
  navigate: (url: string) => void
  clear: () => void
  showAll: () => void
}) {
  const tr = useT()
  const groups = [
    { label: tr('项目地址'), urls: projects, icon: Server },
    { label: tr('收藏夹'), urls: stars, icon: Star },
    { label: tr('最近访问'), urls: history, icon: History }
  ].filter(({ urls }) => urls.length)
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 p-3 text-left text-xs @md:px-5">
      {groups.map(({ label, urls, icon: Icon }) => (
        <section key={label}>
          <div className="mb-1 flex min-h-7 items-center gap-2">
            <Icon className="size-4 text-muted-foreground" />
            <h3 className="font-medium text-foreground">{label}</h3>
            <span className="mr-auto tabular-nums text-muted-foreground">{urls.length}</span>
            {!expanded && urls.length > 5 && (
              <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={showAll}>
                {tr('查看全部')}
              </Button>
            )}
            {urls === history && (
              <Button size="xs" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={clear}>
                <Trash2 />{tr('清空历史')}
              </Button>
            )}
          </div>
          <div className="divide-y overflow-hidden rounded-xl border bg-card text-card-foreground">
            {urls.slice(0, expanded ? 60 : 5).map((link) => {
              const [host, ...path] = link.replace(/^https?:\/\//, '').split('/')
              const suffix = path.join('/')
              return (
                <Button
                  key={link}
                  type="button"
                  variant="ghost"
                  className="group h-auto min-h-11 w-full justify-start gap-2.5 rounded-none py-1.5 text-left focus-visible:ring-inset"
                  title={link}
                  aria-label={link}
                  disabled={disabled}
                  onClick={() => navigate(link)}
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                    <Globe className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {host}
                    {suffix && <span className="font-normal text-muted-foreground">/{suffix}</span>}
                  </span>
                  <ArrowUpRight className="size-3.5 text-muted-foreground group-hover:text-foreground" />
                </Button>
              )
            })}
          </div>
        </section>
      ))}
      {!groups.length && expanded && (
        <Empty className="p-3">
          <EmptyHeader>
            <EmptyMedia variant="icon"><History /></EmptyMedia>
            <EmptyTitle className="text-sm">{tr('暂无记录')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  )
}
