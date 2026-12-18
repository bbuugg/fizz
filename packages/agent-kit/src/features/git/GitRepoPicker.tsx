/** 仓库选择器：与分支选择器同一套头部触发器与 PickerPanel 面板。 */
import { useState } from 'react'
import { ChevronDown, FolderGit2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Popover, PopoverTrigger } from '@fizz/ui/popover'
import { PickerEmpty, PickerItem, PickerList, PickerPanel, PickerSearch } from '@fizz/ui/picker-panel'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function GitRepoPicker({ repos, value, onChange }: {
  repos: string[]
  value: string
  onChange: (value: string) => void
}) {
  const t = useT()
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const label = (name: string): string => name === '.' ? t('工作区根目录') : name
  const keyword = query.trim().toLowerCase()
  const items = repos.filter(name => !keyword || name.toLowerCase().includes(keyword) || label(name).toLowerCase().includes(keyword))
  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setQuery('') }}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          className="h-6! min-w-0 gap-1 px-1.5! text-sm font-normal"
          aria-label={t('选择 Git 仓库：{repo}', { repo: label(value) })}
          title={label(value)}
        >
          <span className="max-w-[160px] truncate">{label(value)}</span>
          <ChevronDown className="size-3 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PickerPanel side="bottom" align="start" sideOffset={6} collisionPadding={8}>
        <PickerSearch
          autoFocus={!isMobile}
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder={t('搜索仓库')}
          aria-label={t('搜索仓库')}
        />
        <PickerList>
          {items.length ? items.map(name => (
            <PickerItem
              key={name}
              value={name}
              icon={<FolderGit2 />}
              active={name === value}
              onSelect={() => {
                setOpen(false)
                setQuery('')
                if (name !== value) onChange(name)
              }}
            >
              {label(name)}
            </PickerItem>
          )) : <PickerEmpty>{t('没有匹配的仓库')}</PickerEmpty>}
        </PickerList>
      </PickerPanel>
    </Popover>
  )
}
