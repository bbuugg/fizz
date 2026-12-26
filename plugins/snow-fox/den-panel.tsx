import { Button, PopoverContent, Switch } from '@fizz/ui'
import { Check, Fish, Heart, PawPrint, Shirt } from 'lucide-react'
import { outfits, type Life, type Outfit } from './life'
import { outfitNames, type Translate } from './messages'

export interface DenPanelProps {
  t: Translate
  life: Life
  onOutfit(outfit: Outfit): void
  options: {
    choose(reset: boolean): void
    kind?: 'model' | 'video'
    onPower(power: number): void
  }
  onToggle(key: 'wander' | 'chase' | 'auto', value: boolean): void
  workbenchVisible: boolean
  onToggleWorkbench(visible: boolean): void
  onRecenter(): void
}

/** 爪印按钮弹出的「小麦的小窝」：好感度、饥饿值、衣橱、自主行为开关。 */
export function DenPanel({ t, life, onOutfit, onToggle, workbenchVisible, onToggleWorkbench, onRecenter, options }: DenPanelProps) {
  return (
    <PopoverContent side="top" align="end" className="wc-den" style={{ overflowY: 'auto', maxHeight: 'min(80dvh, var(--radix-popover-content-available-height, 80dvh))' }} aria-label={t('小麦的小窝')}>
      <strong><PawPrint size={17} />{t('小麦的小窝')}</strong>
      {(['affection', 'hunger'] as const).map(key => {
        const Icon = key === 'affection' ? Heart : Fish
        const label = t(key === 'affection' ? '好感度' : '饥饿值')
        return (
          <div key={key} className="wc-meter" data-stat={key}>
            <Icon size={15} />{label}
            <meter aria-label={label} min={0} max={100} value={life[key]} />
            <span>{life[key]}</span>
          </div>
        )
      })}
      <strong><Shirt size={17} />{t('衣橱')}</strong>
      <div className="wc-outfits">
        {outfits.map(outfit => (
          <Button key={outfit} size="sm" variant={life.outfit === outfit ? 'secondary' : 'ghost'}
            aria-pressed={life.outfit === outfit} onClick={() => onOutfit(outfit)}>
            {life.outfit === outfit && <Check />}{t(outfitNames[outfit])}
          </Button>
        ))}
      </div>
      {(['auto', 'wander', 'chase'] as const).map(key => (
        <label key={key}>
          {t(key === 'auto' ? '自主互动' : key === 'wander' ? '自主散步' : '追逐鼠标')}
          <Switch checked={life[key] !== false} onCheckedChange={(checked: boolean) => onToggle(key, checked)} />
        </label>
      ))}
      <strong>{t('显示位置')}</strong>
      <label>
        {t('工作台内显示')}
        <Switch checked={workbenchVisible} onCheckedChange={(checked: boolean) => onToggleWorkbench(checked)} />
      </label>
      <strong>{t('甩抛力度')}</strong>
      <div className="wc-outfits">
        {([0, .55, 1] as const).map((power, i) => (
          <Button key={power} size="sm" variant={(life.power ?? 1) === power ? 'secondary' : 'ghost'}
            aria-pressed={(life.power ?? 1) === power} onClick={() => options.onPower(power)}>
            {t((['关闭甩抛', '轻柔', '标准'] as const)[i])}
          </Button>
        ))}
      </div>
      <strong>{t(options.kind === 'video' ? '透明动画' : options.kind === 'model' ? '本地模型' : '内置小麦')}</strong>
      <span className="text-xs text-muted-foreground">{t('选择一个 GLB、VRM（可同时选 VRMA 动作）或含 idle.webm 的动画包（共 ≤96 MiB）')}</span>
      <Button variant="outline" size="sm" onClick={() => options.choose(false)}>{t('导入角色包')}</Button>
      {options.kind && <Button variant="outline" size="sm" onClick={() => options.choose(true)}>{t('恢复内置小麦')}</Button>}
      <Button variant="outline" size="sm" onClick={onRecenter}>{t('回到右下角')}</Button>
    </PopoverContent>
  )
}
