import { Button, PopoverContent, Switch } from '@fizz/ui'
import { Check, Fish, Heart, PawPrint, Shirt } from 'lucide-react'
import { outfits, type Life, type Outfit } from './life'
import { outfitNames, type Translate } from './messages'

export interface DenPanelProps {
  t: Translate
  life: Life
  onOutfit(outfit: Outfit): void
  onToggle(key: 'wander' | 'chase', value: boolean): void
  onRecenter(): void
}

/** 爪印按钮弹出的「小麦的小窝」：好感度、饥饿值、衣橱、自主行为开关。 */
export function DenPanel({ t, life, onOutfit, onToggle, onRecenter }: DenPanelProps) {
  return (
    <PopoverContent side="top" align="end" className="wc-den" aria-label={t('小麦的小窝')}>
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
      {(['wander', 'chase'] as const).map(key => (
        <label key={key}>
          {t(key === 'wander' ? '自主散步' : '追逐鼠标')}
          <Switch checked={life[key]} onCheckedChange={(checked: boolean) => onToggle(key, checked)} />
        </label>
      ))}
      <Button variant="outline" size="sm" onClick={onRecenter}>{t('回到右下角')}</Button>
    </PopoverContent>
  )
}
