import { Button, Popover, PopoverTrigger } from '@fizz/ui'
import { Fish, Hand, Moon, PartyPopper, PawPrint, Sun, Volleyball, type LucideIcon } from 'lucide-react'
import { DenPanel, type DenPanelProps } from './den-panel'
import type { Life, Outfit } from './life'
import type { Action } from './pose'
import type { MessageKey, Translate } from './messages'

export interface ToolbarProps {
  t: Translate
  sleeping: boolean
  dancing: boolean
  open: boolean
  onOpenChange(open: boolean): void
  onAction(action: Action): void
  onToggleDance(): void
  life: Life
  onOutfit(outfit: Outfit): void
  options: DenPanelProps['options']
  onToggle: DenPanelProps['onToggle']
  workbenchVisible: boolean
  onToggleWorkbench(visible: boolean): void
  onRecenter(): void
}

interface Tool {
  action: Action
  label: MessageKey
  Icon: LucideIcon
}

const AWAKE: Tool[] = [
  { action: 'eat', label: '喂零食', Icon: Fish },
  { action: 'paw', label: '击掌', Icon: Hand },
  { action: 'ball', label: '玩球', Icon: Volleyball },
  { action: 'dance', label: '跳个舞', Icon: PartyPopper },
  { action: 'sleep', label: '睡一会儿', Icon: Moon }
]
const ASLEEP: Tool[] = [{ action: 'wake', label: '叫醒小麦', Icon: Sun }]

/** 小麦下方的互动按钮条 + 小窝入口。 */
export function Toolbar({ t, sleeping, dancing, open, onOpenChange, onAction, onToggleDance, life, onOutfit, onToggle, workbenchVisible, onToggleWorkbench, onRecenter, options }: ToolbarProps) {
  const tools = sleeping ? ASLEEP : AWAKE
  return (
    <div className="wc-tools" role="group" aria-label={t('和小麦玩')}>
      {tools.map(({ action, label, Icon }) => {
        const shownLabel = action === 'dance' && dancing ? '不跳啦' : label
        return (
          <Button key={action} type="button" variant="ghost" size="icon-sm" className="wc-tool"
            title={t(shownLabel)} aria-label={t(shownLabel)}
            aria-pressed={action === 'dance' ? dancing : undefined}
            onClick={() => (action === 'dance' ? onToggleDance() : onAction(action))}>
            <Icon aria-hidden />
          </Button>
        )
      })}
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon-sm" className="wc-tool"
            aria-label={t('小麦的小窝')} title={t('小麦的小窝')}>
            <PawPrint />
          </Button>
        </PopoverTrigger>
        <DenPanel options={options} t={t} life={life} onOutfit={onOutfit} onToggle={onToggle}
          workbenchVisible={workbenchVisible} onToggleWorkbench={onToggleWorkbench} onRecenter={onRecenter} />
      </Popover>
    </div>
  )
}
