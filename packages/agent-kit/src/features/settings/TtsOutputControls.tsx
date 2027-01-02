/** 浏览器 TTS 设备设置与统一试听：音色保存在本设备，不同步到其他端。 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Gauge, Loader2, Music, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  browserTtsSupported, browserTtsVoices, readBrowserTtsSettings,
  saveBrowserTtsSettings, subscribeBrowserTtsVoices, ttsPlayback,
  type TtsSpeakOptions
} from '@fizz/agent-client/tts'
import { TTS_AUTO_PROVIDER_ID, TTS_BROWSER_PROVIDER_ID, TTS_NONE_PROVIDER_ID, type TtsProviderInfo } from '@fizz/plugin/tts'
import { Input } from '@fizz/ui/input'
import { Button } from '@fizz/ui/button'
import { SettingsRow } from '@fizz/ui/settings-navigation'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function TtsOutputControls({ providerId, providers, synthesize }: {
  providerId: string
  providers: TtsProviderInfo[]
  synthesize: TtsSpeakOptions['synthesize']
}) {
  const tr = useT()
  const [voices, setVoices] = useState(browserTtsVoices)
  const [settings, setSettings] = useState(readBrowserTtsSettings)
  const [previewing, setPreviewing] = useState(false)
  const preview = useRef<AbortController | null>(null)
  const state = useSyncExternalStore(ttsPlayback.subscribe, ttsPlayback.getState, () => 'idle')
  const browser = providerId === TTS_BROWSER_PROVIDER_ID || (
    providerId === TTS_AUTO_PROVIDER_ID && !providers.some(p => p.configured)
  )
  const supported = browserTtsSupported()
  useEffect(() => {
    const refresh = () => setVoices(browserTtsVoices())
    const unsubscribe = subscribeBrowserTtsVoices(refresh)
    refresh()
    return unsubscribe
  }, [])
  useEffect(() => () => { preview.current?.abort() }, [providerId])
  const update = (patch: Partial<typeof settings>) => {
    const next = { ...settings, ...patch }
    setSettings(next)
    saveBrowserTtsSettings(next)
  }
  const play = async () => {
    preview.current?.abort()
    const controller = new AbortController()
    preview.current = controller
    setPreviewing(true)
    try {
      await ttsPlayback.speak({
        text: tr('你好，这是语音合成试听。'), providerId, providers, synthesize,
        browserSettings: settings, signal: controller.signal
      })
    } catch (error) {
      if (!controller.signal.aborted) {
        toast.error(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (preview.current === controller) { preview.current = null; setPreviewing(false) }
    }
  }
  if (providerId === TTS_NONE_PROVIDER_ID) return null
  return <>
    {browser && <>
      <SettingsChoicePopover
        title={tr('浏览器音色')}
        icon={<Music className="size-3.5" />}
        description={tr('本机系统音色；联网音色由系统服务处理')}
        value={settings.voiceURI || '__system__'}
        valueLabel={voices.find(v => v.voiceURI === settings.voiceURI)?.name || tr('系统默认')}
        options={[
          { value: '__system__', label: tr('系统默认') },
          ...Array.from(new Map(voices.map(v => [v.voiceURI, v])).values()).filter(v => v.voiceURI).map(v => ({
            value: v.voiceURI, label: `${v.name} (${v.lang})`
          }))
        ]}
        onSelect={value => {
          const voice = voices.find(v => v.voiceURI === value)
          update({ voiceURI: voice?.voiceURI || '', language: voice?.lang || '' })
        }}
      />
      {([
        ['rate', '朗读语速', '语速倍率，范围 0.1–10', <Gauge key="i" className="size-3.5" />, 0.1, 10, 0.1],
        ['pitch', '朗读音调', '音调高低，范围 0–2', <Music key="i" className="size-3.5" />, 0, 2, 0.1],
        ['volume', '朗读音量', '播放音量比例，范围 0–1', <Volume2 key="i" className="size-3.5" />, 0, 1, 0.1]
      ] as const).map(([key, label, desc, icon, min, max, step]) => (
        <SettingsRow key={key} title={tr(label)} description={tr(desc)} icon={icon} trailing={
          <Input variant="muted" className="w-24" aria-label={tr(label)} type="number"
            min={min} max={max} step={step} value={settings[key]}
            onChange={event => {
              if (!event.target.value) return
              const value = Number(event.target.value)
              if (Number.isFinite(value)) update({ [key]: Math.min(max, Math.max(min, value)) })
            }} />
        } />
      ))}
      {!supported && (
        <SettingsRow
          icon={<Volume2 className="size-3.5" />}
          title={tr('当前设备不支持浏览器语音')}
          description={tr('可改用服务端语音合成插件')}
        />
      )}
    </>}
    <SettingsRow
      icon={<Volume2 className="size-3.5" />}
      title={tr('语音试听')}
      description={tr('用当前音色与参数朗读一句示例')}
      trailing={
        <Button variant="ghost" size="sm" disabled={browser && !supported}
          onClick={() => { if (previewing) preview.current?.abort(); else void play() }}>
          {previewing && state !== 'speaking' && <Loader2 className="size-3.5 animate-spin" />}
          {previewing ? tr('停止试听') : tr('试听')}
        </Button>
      }
    />
    {/* 屏幕阅读器播报走 sr-only：不参与排版，试听过程不改变设置行高度 */}
    <span role="status" aria-live="polite" className="sr-only">
      {previewing ? tr(state === 'speaking' ? '正在朗读' : '正在准备语音') : ''}
    </span>
  </>
}
