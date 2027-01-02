import { useEffect, useRef, useState } from 'react'
import { Clock, Music, Play, Upload, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import { DEFAULT_PREFS, NOTIFY_STYLES, NOTIFY_TIMINGS, normalizePref, type PrefKey } from '@fizz/workspace/prefs'
import { Button } from '@fizz/ui/button'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'
import { SettingsSwitchRow } from '@fizz/ui/settings-navigation'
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
      <label htmlFor={key} className="min-w-0 flex-1">{label}</label>
      <Button size="sm" variant="ghost" aria-label={`${tr('试听')} · ${label}`} disabled={volume === 0}
        onClick={async () => {
          if (!await playSound({ event, style, volume }, true)) toast.error(tr('当前环境无法播放音效。'))
        }}>
        <Play />{tr('试听')}
      </Button>
      <Switch id={key} checked={enabled} onCheckedChange={(next) => setPreference(key, next ? '1' : '0')} />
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
    <div className="text-sm">
      <SettingsSwitchRow
        id="notify-sound"
        icon={<Music className="size-3.5" />}
        title={tr('通知音效')}
        description={tr('会话完成、等待或出错时播放提示音')}
        checked={enabled}
        onCheckedChange={(next) => setPreference('fizz.web.notifySound', next ? '1' : '0')}
      />
      {enabled && <>
        <SettingsChoicePopover
          title={tr('音效风格')}
          icon={<Music className="size-3.5" />}
          description={tr('提示音的音色风格')}
          valueLabel={tr(styles[style])}
          value={style}
          options={NOTIFY_STYLES.map((value) => ({ value, label: tr(styles[value]) }))}
          onSelect={(next) => setPreference('fizz.web.notifyStyle', next)}
        />
        <SettingsChoicePopover
          title={tr('播放时机')}
          icon={<Clock className="size-3.5" />}
          description={tr('在什么场景下播放音效')}
          valueLabel={tr(timings[timing as SoundTiming])}
          value={timing}
          options={NOTIFY_TIMINGS.map((value) => ({ value, label: tr(timings[value]) }))}
          onSelect={(next) => setPreference('fizz.web.notifyTiming', next)}
        />
        <div className="space-y-3 px-3.5 py-3">
          {style === 'custom' && <CustomSound />}
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5">
              <Volume2 className="size-3.5 text-muted-foreground" />
              {tr('音量')}
            </span>
            <Slider className="min-w-0 flex-1" value={[volume]} thumbProps={{ 'aria-label': tr('音量'), 'aria-valuetext': `${volume}%` }}
              onValueChange={([value]) => setPreference('fizz.web.notifyVolume', String(value))} />
            <span className="w-12 text-right tabular-nums text-muted-foreground">{volume}%</span>
          </div>
          <div className="space-y-1 border-t pt-2">
            {(['done', 'wait', 'error'] as const).map((event) => <EventRow key={event} event={event} style={style} volume={volume} />)}
          </div>
          {nativeShell && <p className="text-xs text-muted-foreground">{tr('安卓后台提醒的音色和音量由系统通知设置控制。')}</p>}
        </div>
      </>}
    </div>
  )
}
