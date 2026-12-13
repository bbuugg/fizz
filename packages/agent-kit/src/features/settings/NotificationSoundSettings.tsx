import { useEffect, useRef, useState } from 'react'
import { Play, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { DEFAULT_PREFS, NOTIFY_STYLES, NOTIFY_TIMINGS, normalizePref, type PrefKey } from '@fizz/contracts'
import { Button } from '@fizz/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Slider } from '@fizz/ui/slider'
import { Switch } from '@fizz/ui/switch'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { setPreference, usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import {
  customSoundName, playSound, saveCustomSound, SOUND_KEYS,
  type SoundEvent, type SoundStyle, type SoundTiming
} from '@fizz/agent-kit/shared/lib/notification-sound'

const styles: Record<SoundStyle, string> = {
  glass: '轻盈', drop: '水滴', wood: '木琴', digital: '电子', minimal: '极简', custom: '自定义'
}
const timings: Record<SoundTiming, string> = {
  unseen: '未查看该会话时', always: '始终播放', background: '仅在后台'
}
const events: Record<SoundEvent, string> = {
  done: '会话完成', wait: '等待确认或回答', error: '会话出错'
}

function useSoundPref(key: PrefKey) {
  return normalizePref(key, usePreference(key, DEFAULT_PREFS[key]))
}

function SoundSelect({ pref, label, value, items }: {
  pref: 'fizz.web.notifyStyle' | 'fizz.web.notifyTiming'
  label: string
  value: string
  items: { value: string; label: string }[]
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={pref} className="block">{label}</label>
      <Select value={value} items={items} onValueChange={(next) => setPreference(pref, next)}>
        <SelectTrigger id={pref} variant="muted" className="w-full">
          <SelectValue className="min-w-0 truncate" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

function CustomSound() {
  const tr = useT()
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState(true)
  useEffect(() => {
    void customSoundName().then((value) => {
      setName(value)
      setBusy(false)
    })
  }, [])

  async function changeFile(file: File | null) {
    setBusy(true)
    const result = await saveCustomSound(file)
    setBusy(false)
    if (result === 'saved') setName(file?.name ?? null)
    else toast.error(result === 'invalid' ? tr('请选择可播放的音频，限 1 MB、5 秒以内。') : tr('本机无法保存或读取音效。'))
  }

  return (
    <div className="space-y-1.5 text-xs text-muted-foreground">
      <input ref={input} type="file" accept="audio/*" hidden onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void changeFile(file)
      }} />
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          <Upload />{name ? tr('更换') : tr('选择音频')}
        </Button>
        {name && <>
          <span className="min-w-0 truncate" title={name}>{name}</span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void changeFile(null)}>{tr('移除')}</Button>
        </>}
      </div>
      <p>{tr('音频限 1 MB、5 秒以内，仅保存在本机。未选择文件时使用「轻盈」。')}</p>
    </div>
  )
}

function EventRow({ event, style, volume }: { event: SoundEvent; style: SoundStyle; volume: number }) {
  const tr = useT()
  const key = SOUND_KEYS[event]
  const enabled = useSoundPref(key) === '1'
  const label = tr(events[event])
  return (
    <div className="flex items-center gap-2">
      <Switch id={key} checked={enabled} onCheckedChange={(next) => setPreference(key, next ? '1' : '0')} />
      <label htmlFor={key} className="flex-1">{label}</label>
      <Button size="sm" variant="ghost" aria-label={`${tr('试听')} · ${label}`} disabled={volume === 0}
        onClick={async () => {
          if (!await playSound({ event, style, volume }, true)) toast.error(tr('当前环境无法播放音效。'))
        }}>
        <Play />{tr('试听')}
      </Button>
    </div>
  )
}

export function NotificationSoundSettings({ nativeShell }: { nativeShell: boolean }) {
  const tr = useT()
  const enabled = useSoundPref('fizz.web.notifySound') === '1'
  const style = useSoundPref('fizz.web.notifyStyle') as SoundStyle
  const timing = useSoundPref('fizz.web.notifyTiming')
  const volume = Number(useSoundPref('fizz.web.notifyVolume'))
  return (
    <div className="space-y-3 rounded-lg border p-3 text-sm">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="notify-sound" className="font-medium">{tr('通知音效')}</label>
        <Switch id="notify-sound" checked={enabled} onCheckedChange={(next) => setPreference('fizz.web.notifySound', next ? '1' : '0')} />
      </div>
      {enabled && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <SoundSelect
            pref="fizz.web.notifyStyle"
            value={style}
            label={tr('音效风格')}
            items={NOTIFY_STYLES.map((value) => ({ value, label: tr(styles[value]) }))}
          />
          <SoundSelect
            pref="fizz.web.notifyTiming"
            value={timing}
            label={tr('播放时机')}
            items={NOTIFY_TIMINGS.map((value) => ({ value, label: tr(timings[value]) }))}
          />
        </div>
        {style === 'custom' && <CustomSound />}
        <div className="flex items-center gap-3">
          <span>{tr('音量')}</span>
          <Slider className="min-w-0 flex-1" value={[volume]} thumbProps={{ 'aria-label': tr('音量'), 'aria-valuetext': `${volume}%` }}
            onValueChange={([value]) => setPreference('fizz.web.notifyVolume', String(value))} />
          <span className="w-12 text-right tabular-nums text-muted-foreground">{volume}%</span>
        </div>
        <div className="space-y-1 border-t pt-2">
          {(['done', 'wait', 'error'] as const).map((event) => <EventRow key={event} event={event} style={style} volume={volume} />)}
        </div>
        {nativeShell && <p className="text-xs text-muted-foreground">{tr('安卓后台提醒的音色和音量由系统通知设置控制。')}</p>}
      </>}
    </div>
  )
}
