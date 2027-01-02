/**
 * 语音设置：麦克风 + 识别服务（下拉选择）+ 识别语言。
 *
 * ## 这一页回答的问题
 *
 * 语音输入不再内置本地模型，而是「客户端适配器 + 服务端插件 provider」：
 * - 浏览器识别（Web Speech API）：客户端内置，音频不出本机；
 * - 服务端识别服务：插件通过 `ctx.speech.register()` 注入（如内置的「腾讯云语音识别」），
 *   渲染端采 PCM 经 WS 发给服务端，由对应插件完成转写。
 *
 * 识别服务**自己的配置**（凭据 / 引擎 / 热词 / 过滤选项…以及「测试连接」）不在这里：
 * 那是插件配置，统一在「插件」页对应插件的配置里。这一页只负责**选**：
 * 自动 / 关闭语音输入 / 浏览器识别 / 某个插件服务 —— 选「关闭语音输入」= 输入框不显示麦克风。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Languages, Layers, Loader2, Mic, RefreshCw, Timer, Volume2, Waves } from 'lucide-react'
import { toast } from 'sonner'
import { SPEECH_AUTO_PROVIDER_ID, SPEECH_BROWSER_PROVIDER_ID, SPEECH_NONE_PROVIDER_ID, type SpeechProviderInfo, type SpeechProvidersResult } from '@fizz/plugin/speech'
import { TTS_AUTO_PROVIDER_ID, TTS_BROWSER_PROVIDER_ID, TTS_NONE_PROVIDER_ID, type TtsProviderInfo, type TtsProvidersResult } from '@fizz/plugin/tts'
import { DEFAULT_TTS_PREFETCH_COUNT, DEFAULT_TTS_TIMEOUT_SEC, MAX_TTS_PREFETCH_COUNT, MAX_TTS_TIMEOUT_SEC, MIN_TTS_PREFETCH_COUNT, MIN_TTS_TIMEOUT_SEC, ttsPrefetchCountFromPref, ttsTimeoutSecFromPref } from '@fizz/workspace/prefs'
import { Button } from '@fizz/ui/button'
import { NumberField } from '@fizz/ui/number-field'
import { Switch } from '@fizz/ui/switch'
import { getAgentHost } from '@fizz/agent-client/host'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'
import {
  publishSpeechProviders,
  useSpeechProviders
} from '@fizz/agent-kit/shared/lib/speech-status'
import {
  publishTtsProviders,
  useTtsProviders
} from '@fizz/agent-kit/shared/lib/tts-status'
import { setPreference, usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { requestMicrophoneAccess, useMicrophones, type MicrophoneDevice } from '@fizz/agent-kit/shared/lib/mic-devices'
import { setPreferredMicrophone, usePreferredMicrophone } from '@fizz/agent-kit/shared/lib/mic-prefs'
import {
  setVoiceSilenceTimeout,
  useVoiceSilenceTimeout
} from '@fizz/agent-kit/shared/lib/voice-prefs'
import { startPcmCapture, type PcmCapture } from '@fizz/agent-kit/shared/lib/pcm-capture'
import { createBrowserVoiceAdapter } from '@fizz/agent-kit/shared/lib/voice-adapters'
import {
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSectionGroup
} from '@fizz/ui/settings-navigation'
import {
  SettingsInlineSubpageHeader,
  useSettingsNavigation
} from '@fizz/agent-kit/features/settings/navigation'
import { TtsOutputControls } from '@fizz/agent-kit/features/settings/TtsOutputControls'
import { notifyAutoReadAloudSettingsChanged } from '@fizz/agent-kit/features/chat/auto-read-aloud'
import '@fizz/agent-kit/features/settings/voice-mic-demo.css'

/** 电平条的刷新间隔：采集是 20ms 一块，逐块 setState 会把设置页重渲到卡 */
const LEVEL_REFRESH_MS = 80

/**
 * 「系统默认」在下拉里的哨兵值。
 *
 * 不用空串：Base UI / Radix 的 `SelectItem` 都不接受空字符串作为 value，
 * 而且空串在受控值里也容易被当成「没选」。真正的语义（空 = 不约束 deviceId）在
 * 提交时再映射回去。
 */
const SYSTEM_DEFAULT = '__fizz-system-default__'

/** 设备显示名：没拿到标签（未授权）时用序号兜底，别全叫「麦克风」 */
function deviceLabel(
  device: MicrophoneDevice,
  index: number,
  tr: (key: string, vars?: Record<string, string | number>) => string
): string {
  return device.label || tr('麦克风 {index}', { index: index + 1 })
}

export function VoiceTab({ app, subpage }: { app: AgentApp; subpage?: string }) {
  const tr = useT()
  const { api } = app
  const cached = useSpeechProviders()
  const [providersResult, setProvidersResult] = useState<SpeechProvidersResult | null>(cached)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const cachedTts = useTtsProviders()
  const [ttsResult, setTtsResult] = useState<TtsProvidersResult | null>(cachedTts)
  const [ttsLoadError, setTtsLoadError] = useState<string | null>(null)

  const providerPref = usePreference('fizz.agent.speechProvider', 'auto')
  const ttsProviderPref = usePreference('fizz.agent.ttsProvider', 'auto')
  const ttsAutoPlay = usePreference('fizz.agent.ttsAutoPlay', '0') !== '0'
  const ttsPrefetchCount = ttsPrefetchCountFromPref(usePreference('fizz.agent.ttsPrefetchCount', String(DEFAULT_TTS_PREFETCH_COUNT)))
  const ttsTimeoutSec = ttsTimeoutSecFromPref(usePreference('fizz.agent.ttsTimeout', String(DEFAULT_TTS_TIMEOUT_SEC)))
  const language = usePreference('fizz.web.voiceLanguage', 'auto')
  const silenceSec = useVoiceSilenceTimeout()
  const voiceSupported = getAgentHost().capabilities.voice
  /** 选中的输入设备（空串 = 系统默认） */
  const microphoneId = usePreferredMicrophone()
  const { devices, permission, refresh: refreshDevices } = useMicrophones()
  /** 试音：电平条 + 采集句柄 */
  const [testing, setTesting] = useState(false)
  const [level, setLevel] = useState(0)
  const testCaptureRef = useRef<PcmCapture | null>(null)
  const lastLevelAtRef = useRef(0)

  const browserSupported = createBrowserVoiceAdapter().isSupported()

  const load = useCallback(
    async (force = false): Promise<SpeechProvidersResult | null> => {
      if (!api) return null
      setLoading(true)
      try {
        const next = await api.speechProviders()
        setProvidersResult(next)
        publishSpeechProviders(next)
        setLoadError(null)
        return next
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setLoadError(message)
        if (force) toast.error(message)
        return null
      } finally {
        setLoading(false)
      }
    },
    [api]
  )

  useEffect(() => {
    void load()
  }, [load])

  const loadTts = useCallback(
    async (force = false): Promise<TtsProvidersResult | null> => {
      if (!api) return null
      try {
        const next = await api.ttsProviders()
        setTtsResult(next)
        publishTtsProviders(next)
        setTtsLoadError(null)
        return next
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setTtsLoadError(message)
        if (force) toast.error(message)
        return null
      }
    },
    [api]
  )

  useEffect(() => {
    void loadTts()
  }, [loadTts])

  // 共享缓存被别处刷新（插件配置弹窗保存 / 插件启停）时同步过来
  useEffect(() => {
    if (cached) setProvidersResult(cached)
  }, [cached])

  useEffect(() => {
    if (cachedTts) setTtsResult(cachedTts)
  }, [cachedTts])

  const providers: SpeechProviderInfo[] = providersResult?.providers ?? []
  const selectedProvider = providers.find((provider) => provider.id === providerPref)
  const ttsProviders: TtsProviderInfo[] = ttsResult?.providers ?? []
  const selectedTtsProvider = ttsProviders.find((provider) => provider.id === ttsProviderPref)

  /** 下拉当前值的显示名（选中的服务可能已被停用 / 卸载：明确写出来，别显示空白） */
  const selectedLabel =
    providerPref === SPEECH_AUTO_PROVIDER_ID
      ? tr('自动')
      : providerPref === SPEECH_NONE_PROVIDER_ID
        ? tr('关闭语音输入')
        : providerPref === SPEECH_BROWSER_PROVIDER_ID
          ? tr('浏览器识别')
          : selectedProvider
            ? selectedProvider.configured
              ? selectedProvider.name
              : tr('{name}（未配置）', { name: selectedProvider.name })
            : tr('已不可用的识别服务')

  const selectProvider = (value: string): void => {
    setPreference('fizz.agent.speechProvider', value)
  }

  const ttsSelectedLabel =
    ttsProviderPref === TTS_AUTO_PROVIDER_ID
      ? tr('自动')
      : ttsProviderPref === TTS_NONE_PROVIDER_ID
        ? tr('关闭语音输出')
        : ttsProviderPref === TTS_BROWSER_PROVIDER_ID
          ? tr('浏览器语音（系统音色）')
        : selectedTtsProvider
          ? selectedTtsProvider.configured
            ? selectedTtsProvider.name
            : tr('{name}（未配置）', { name: selectedTtsProvider.name })
          : tr('已不可用的合成服务')

  const ttsOptions = [
    {
      value: TTS_NONE_PROVIDER_ID,
      label: tr('关闭语音输出'),
      description: tr('不启用文字转语音。')
    },
    {
      value: TTS_AUTO_PROVIDER_ID,
      label: tr('自动'),
      description: tr('优先使用插件合成服务，没有可用插件时使用浏览器语音。')
    },
    {
      value: TTS_BROWSER_PROVIDER_ID,
      label: tr('浏览器语音（系统音色）'),
      description: tr('由当前设备直接朗读，不生成音频文件。')
    },
    ...ttsProviders.map((provider) => ({
      value: provider.id,
      label: provider.configured ? provider.name : tr('{name}（未配置）', { name: provider.name }),
      description: provider.configured
        ? tr('服务端插件合成')
        : tr('尚未配置：到插件设置里填写参数。')
    }))
  ]

  const ttsFooter = ttsLoadError ? (
    <p role="alert" className="text-xs leading-4 text-destructive">
      {tr('读取合成服务失败：{error}', { error: ttsLoadError })}
    </p>
  ) : ttsResult?.errors?.length ? (
    <div className="space-y-0.5 text-xs leading-4 text-destructive">
      <p className="font-medium">{tr('部分插件加载失败')}</p>
      {ttsResult.errors.map((error, index) => (
        <p key={index} className="break-words">{error}</p>
      ))}
    </div>
  ) : selectedTtsProvider && !selectedTtsProvider.configured ? (
    <p className="text-xs leading-4 text-destructive">
      {tr('「{name}」尚未配置', { name: selectedTtsProvider.name })}
      {selectedTtsProvider.missingReason ? ` ${tr(selectedTtsProvider.missingReason)}` : ` ${tr('到插件设置里填写参数。')}`}
    </p>
  ) : undefined

  /** 申请一次麦克风权限并刷新设备列表（拿到权限后设备标签才可见） */
  const authorize = async (): Promise<void> => {
    try {
      await requestMicrophoneAccess()
      await refreshDevices()
      toast.success(tr('已获得麦克风权限，设备列表已刷新'))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  /** 停掉试音（幂等；卸载时也走它） */
  const stopTest = useCallback(() => {
    testCaptureRef.current?.stop()
    testCaptureRef.current = null
    setTesting(false)
    setLevel(0)
  }, [])

  const startTest = async (): Promise<void> => {
    try {
      const capture = await startPcmCapture({
        ...(microphoneId ? { deviceId: microphoneId } : {}),
        // 试音不送音频，只取电平
        onChunk: () => undefined,
        onLevel: (next) => {
          // 节流：采集每 20ms 一块，直接在回调里 setState 会让整页每秒重渲 50 次
          const now = Date.now()
          if (now - lastLevelAtRef.current < LEVEL_REFRESH_MS) return
          lastLevelAtRef.current = now
          setLevel(next)
        },
        onEnded: () => stopTest()
      })
      testCaptureRef.current = capture
      setTesting(true)
      await refreshDevices()
    } catch (error) {
      stopTest()
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }

  // 离开设置页时一定要把测试用的麦克风关掉（否则系统托盘一直亮着「正在使用麦克风」）
  useEffect(() => stopTest, [stopTest])

  /**
   * 下拉里显示的名字。选中的设备可能已经拔掉：明确写「当前未连接」，
   * 用户才知道「不是软件坏了，是我选的麦不在了」。
   */
  const selectedDeviceIndex = devices.findIndex((device) => device.deviceId === microphoneId)
  const selectedDeviceLabel = !microphoneId
    ? tr('系统默认设备')
    : selectedDeviceIndex >= 0
      ? deviceLabel(devices[selectedDeviceIndex]!, selectedDeviceIndex, tr)
      : tr('指定的麦克风（当前未连接）')

  const languageLabel =
    language === 'auto' ? tr('自动') : language === 'zh' ? tr('中文') : 'English'

  /** 只有麦克风设备需要钻取（授权 / 试音）；识别服务与识别语言都是短单选，改成行内弹出层。 */
  const view = subpage === 'microphone' ? 'microphone' : 'root'
  const { openSubpage } = useSettingsNavigation()

  const providerOptions = [
    {
      value: SPEECH_NONE_PROVIDER_ID,
      label: tr('关闭语音输入'),
      description: tr('输入框不显示麦克风按钮。')
    },
    {
      value: SPEECH_AUTO_PROVIDER_ID,
      label: tr('自动'),
      description: tr('优先使用已配置的服务端识别，其次浏览器识别。')
    },
    {
      value: SPEECH_BROWSER_PROVIDER_ID,
      label: browserSupported ? tr('浏览器识别') : tr('浏览器识别（当前环境不支持）'),
      description: tr('音频不出本机；由浏览器 / 系统提供识别。')
    },
    ...providers.map((provider) => ({
      value: provider.id,
      label: provider.configured ? provider.name : tr('{name}（未配置）', { name: provider.name }),
      description: provider.configured
        ? tr('服务端插件识别')
        : tr('尚未配置：到插件设置里填写凭据。')
    }))
  ]

  const providerFooter = loadError ? (
    <p role="alert" className="text-xs leading-4 text-destructive">
      {tr('读取识别服务失败：{error}', { error: loadError })}
    </p>
  ) : providersResult?.errors?.length ? (
    <div className="space-y-0.5 text-xs leading-4 text-destructive">
      <p className="font-medium">{tr('部分插件加载失败')}</p>
      {providersResult.errors.map((error, index) => (
        <p key={index} className="break-words">{error}</p>
      ))}
    </div>
  ) : selectedProvider && !selectedProvider.configured ? (
    <p className="text-xs leading-4 text-destructive">
      {tr('「{name}」尚未配置', { name: selectedProvider.name })}
      {selectedProvider.missingReason ? ` ${tr(selectedProvider.missingReason)}` : ` ${tr('到插件设置里填写凭据。')}`}
    </p>
  ) : providerPref === SPEECH_BROWSER_PROVIDER_ID && !browserSupported ? (
    <p className="text-xs leading-4 text-destructive">
      {tr('当前环境不支持浏览器识别')}
    </p>
  ) : undefined

  if (view === 'root') {
    return (
      <SettingsPage>
        <SettingsGroup
          title={tr('语音输入')}
          footer={tr('识别服务的凭据与测试连接在「插件」页对应插件的设置里。')}
        >
          <SettingsRow
            icon={<Mic className="size-3.5" />}
            title={tr('麦克风')}
            description={tr('选择输入设备并试音确认')}
            value={selectedDeviceLabel}
            onClick={() => openSubpage('microphone', { title: tr('麦克风') })}
          />
          <SettingsChoicePopover
            title={tr('识别服务')}
            icon={<Waves className="size-3.5" />}
            description={tr('自动选择、浏览器识别或服务端插件')}
            valueLabel={selectedLabel}
            value={providerPref}
            options={providerOptions}
            onSelect={selectProvider}
            footer={providerFooter}
          />
          <SettingsChoicePopover
            title={tr('识别语言')}
            icon={<Languages className="size-3.5" />}
            description={tr('语音识别语种；不支持的引擎自动回落')}
            valueLabel={languageLabel}
            value={language}
            options={[
              { value: 'auto', label: tr('自动') },
              { value: 'zh', label: tr('中文') },
              { value: 'en', label: 'English' }
            ]}
            onSelect={(value) => setPreference('fizz.web.voiceLanguage', value)}
            footer={(
              <p className="text-xs leading-4 text-muted-foreground">
                {tr('不支持的引擎会回落到默认语言（自动判定）。')}
              </p>
            )}
          />
          {voiceSupported && (
            <SettingsRow
              icon={<Mic className="size-3.5" />}
              title={tr('语音输入静音超时')}
              description={tr('静音超过该时长自动停止，0 = 不停止')}
              trailing={
                <span className="flex shrink-0 items-center gap-1.5">
                  <NumberField
                    variant="muted"
                    value={silenceSec}
                    min={0}
                    max={3600}
                    onValueChange={(next) => setVoiceSilenceTimeout(next ?? 60)}
                    invalidHint={tr('需为 0–3600 的整数秒，离开输入框会夹到最近的边界')}
                    aria-label={tr('语音输入静音超时')}
                    className="w-24 font-mono"
                  />
                  <span className="text-xs text-muted-foreground">{tr('秒')}</span>
                </span>
              }
            />
          )}
        </SettingsGroup>

        <SettingsGroup
          title={tr('语音输出')}
          footer={tr('合成服务的音色、语速与测试连接在「插件」页对应插件的设置里。')}
        >
          <SettingsChoicePopover
            title={tr('合成服务')}
            icon={<Volume2 className="size-3.5" />}
            description={tr('自动选择、浏览器合成、关闭或服务端插件')}
            valueLabel={ttsSelectedLabel}
            value={ttsProviderPref}
            options={ttsOptions}
            onSelect={(value) => {
              setPreference('fizz.agent.ttsProvider', value)
              notifyAutoReadAloudSettingsChanged()
            }}
            footer={ttsFooter}
          />
          <SettingsRow
            icon={<Timer className="size-3.5" />}
            title={tr('合成超时')}
            description={tr('单次语音合成的最长等待时间，超时后终止请求')}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                <NumberField
                  variant="muted"
                  value={ttsTimeoutSec}
                  min={MIN_TTS_TIMEOUT_SEC}
                  max={MAX_TTS_TIMEOUT_SEC}
                  onValueChange={(next) => setPreference('fizz.agent.ttsTimeout', String(next ?? DEFAULT_TTS_TIMEOUT_SEC))}
                  invalidHint={tr('需为 10–3600 的整数秒')}
                  aria-label={tr('合成超时')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">{tr('秒')}</span>
              </span>
            )}
          />
          <SettingsRow
            icon={<Waves className="size-3.5" />}
            title={tr('自动朗读新消息')}
            description={tr('回复文本段结束后自动顺序朗读')}
            trailing={(
              <Switch
                checked={ttsAutoPlay && ttsProviderPref !== TTS_NONE_PROVIDER_ID}
                disabled={ttsProviderPref === TTS_NONE_PROVIDER_ID}
                onCheckedChange={(checked) => setPreference('fizz.agent.ttsAutoPlay', checked ? '1' : '0')}
                aria-label={tr('自动朗读新消息')}
              />
            )}
          />
          <SettingsRow
            icon={<Layers className="size-3.5" />}
            title={tr('自动朗读预取段数')}
            description={tr('提前合成的后续段数；0 = 不预取')}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                <NumberField
                  variant="muted"
                  value={ttsPrefetchCount}
                  min={MIN_TTS_PREFETCH_COUNT}
                  max={MAX_TTS_PREFETCH_COUNT}
                  disabled={!ttsAutoPlay || ttsProviderPref === TTS_NONE_PROVIDER_ID}
                  onValueChange={(next) => {
                    setPreference('fizz.agent.ttsPrefetchCount', String(next ?? DEFAULT_TTS_PREFETCH_COUNT))
                    notifyAutoReadAloudSettingsChanged()
                  }}
                  invalidHint={tr('需为 0–5 的整数')}
                  aria-label={tr('自动朗读预取段数')}
                  className="w-24 font-mono"
                />
                <span className="text-xs text-muted-foreground">{tr('段')}</span>
              </span>
            )}
          />
          <TtsOutputControls providerId={ttsProviderPref} providers={ttsProviders}
            synthesize={(input, signal) => api?.ttsSynthesize(input, signal) ?? Promise.reject(new Error('API 不可用'))} />
        </SettingsGroup>
      </SettingsPage>
    )
  }

  const demoBars = [0.34, 0.62, 0.9, 0.72, 0.48, 0.28]

  return (
    <SettingsPage>
      <SettingsInlineSubpageHeader
        title={tr('麦克风')}
        backLabel={tr('返回语音设置')}
      />
      {/* 顶部演示动画：手机轮廓 + 麦克风脉冲 + 声波柱，仅作视觉演示。 */}
      <div
        className="flex items-center justify-center rounded-3xl bg-card px-6 py-7"
        aria-hidden
      >
        <div className={cn('fizz-voice-demo relative h-52 w-36', testing && 'is-live')}>
          <div className="absolute inset-0 overflow-hidden rounded-[1.75rem] border-[3px] border-muted-foreground/25 bg-background">
            {/* 顶部蓝色麦克风点 + 扩散脉冲 */}
            <div className="absolute left-1/2 top-5 -translate-x-1/2">
              <div className="relative flex size-10 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_6px_18px_var(--primary-soft)]">
                <Mic className="size-4" />
                <span className="fizz-voice-ring absolute inset-0 rounded-full border-2 border-primary/60" />
                <span className="fizz-voice-ring fizz-voice-ring-delay absolute inset-0 rounded-full border-2 border-primary/40" />
              </div>
            </div>
            {/* 下半部灰色面板：跳动的声波柱 */}
            <div className="absolute inset-x-3 bottom-4 top-24 overflow-hidden rounded-2xl bg-muted">
              <div className="flex h-full items-center justify-center gap-1.5 px-4">
                {demoBars.map((height, index) => (
                  <span
                    key={index}
                    className="fizz-voice-bar w-1.5 rounded-full bg-primary"
                    style={{
                      height: `${Math.round(height * 46)}px`,
                      animationDelay: `${index * 0.12}s`
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="absolute bottom-1.5 left-1/2 h-1 w-8 -translate-x-1/2 rounded-full bg-muted-foreground/25" />
          </div>
        </div>
      </div>

      <SettingsGroup>
        <SettingsChoicePopover
          title={tr('输入设备')}
          icon={<Mic className="size-3.5" />}
          description={tr(
            '选择用来收声音的输入设备。服务端识别使用这里选的麦克风；浏览器识别由系统决定输入设备。'
          )}
          valueLabel={selectedDeviceLabel}
          value={microphoneId || SYSTEM_DEFAULT}
          onSelect={(value) =>
            setPreferredMicrophone(value === SYSTEM_DEFAULT ? '' : value)
          }
          options={[
            { value: SYSTEM_DEFAULT, label: tr('系统默认设备') },
            ...devices
              .filter((device) => device.deviceId !== '')
              .map((device, index) => ({
                value: device.deviceId,
                label: deviceLabel(device, index, tr)
              }))
          ]}
        />

        <div className="space-y-2 px-3.5 py-3">
          <div className="text-sm text-foreground">{tr('授权与试音')}</div>
          <p className="text-xs leading-4 text-muted-foreground">
            {tr('授权后才能看到设备名称；测试麦克风确认能收到声音。')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void authorize()}>
              <RefreshCw className="size-3.5" />
              {tr('授权并刷新')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => (testing ? stopTest() : void startTest())}
            >
              {testing ? <Loader2 className="size-3.5 animate-spin" /> : <Mic className="size-3.5" />}
              {testing ? tr('停止试音') : tr('测试麦克风')}
            </Button>
          </div>
          {testing && (
            <div className="space-y-1.5" role="status" aria-live="polite">
              <div className="flex items-center gap-2">
                <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-100"
                    style={{ width: `${Math.min(100, Math.round(level * 160))}%` }}
                  />
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {tr('对着麦克风说话')}
                </span>
              </div>
            </div>
          )}
        </div>

        {permission === 'unknown' && devices.length > 0 && devices.every((device) => !device.label) && (
          <SettingsRow
            title={tr('还没有麦克风权限')}
            description={tr('设备名称暂时不可见；点「授权并刷新」后就能按名称挑选。')}
          />
        )}
        {permission === 'denied' && (
          <SettingsRow
            title={tr('麦克风权限被拒绝')}
            description={tr('需要在系统 / 浏览器的站点设置里手动允许。')}
          />
        )}
      </SettingsGroup>
    </SettingsPage>
  )
}
