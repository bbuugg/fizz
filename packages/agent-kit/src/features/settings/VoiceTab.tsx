/**
 * 语音设置：本机转写的**模型管理与引擎选择**。
 *
 * ## 这一页回答的问题
 *
 * 桌面端的语音入口不靠浏览器识别（Electron 里没有那套云服务），而是
 * 「渲染端采 PCM → 本机 server 跑本地模型」。所以用户必须先在这里**下载一个模型**，
 * 麦克风按钮点下去才有可能出字。这一页就是把那条链路的状态摊开：
 *
 * - 这台机器能不能跑（平台白名单 / 推理 runner 在不在）；
 * - 有哪些模型、多大、支持哪些语言、支不支持流式；装了哪个、正在下哪个；
 * - 跑在什么后端（CPU / Vulkan / Metal）、空闲多久卸载；
 * - 输入框该用哪个引擎（自动 / 本机 / 浏览器识别）与识别语言。
 *
 * ## 下载为什么按后台任务走
 *
 * 模型 700MB 量级，国内网络常常只有几百 KB/s。挂在请求上等，关掉设置页就等于放弃；
 * 登记成后台任务后关页面不影响，进度在状态栏也能看到，要停就显式取消
 * （`cancelBackgroundTask(speechDownloadTaskId(id))`，服务端顺手删掉半份文件）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Cpu, Download, Loader2, Mic, RefreshCw, Trash2, Waves } from 'lucide-react'
import { toast } from 'sonner'
import { speechDownloadTaskId, type SpeechStatus, type SpeechUnloadTimeout } from '@fizz/contracts'
import { Button } from '@fizz/ui/button'
import { Switch } from '@fizz/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@fizz/ui/select'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { Segmented } from '@fizz/agent-kit/shared/components/Segmented'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { publishSpeechStatus, useSpeechStatus } from '@fizz/agent-kit/shared/lib/speech-status'
import { setPreference, usePreference } from '@fizz/agent-kit/shared/lib/speech-prefs'
import { voiceHostCapabilities } from '@fizz/agent-kit/shared/hooks/useVoiceCapture'
import { requestMicrophoneAccess, useMicrophones, type MicrophoneDevice } from '@fizz/agent-kit/shared/lib/mic-devices'
import { setPreferredMicrophone, usePreferredMicrophone } from '@fizz/agent-kit/shared/lib/mic-prefs'
import { startPcmCapture, type PcmCapture } from '@fizz/agent-kit/shared/lib/pcm-capture'
import { SettingsSectionGroup } from '@fizz/ui/settings-navigation'

/** 下载期间的轮询间隔：700MB 是按分钟计的，1.5s 足够跟手 */
const POLL_MS = 1500

/** 电平条的刷新间隔：采集是 20ms 一块，逐块 setState 会把设置页重渲到卡（见下面的节流） */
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
function deviceLabel(device: MicrophoneDevice, index: number, tr: (key: string, vars?: Record<string, string | number>) => string): string {
  return device.label || tr('麦克风 {index}', { index: index + 1 })
}

/** 模型大小的可读形式（MB 一位小数，够看清量级） */
function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`
}

/** 语言清单压成一句话（超过 6 种只列前 6 个，剩下的写「等 N 种」） */
function languageSummary(languages: readonly string[], tr: (text: string, vars?: Record<string, string | number>) => string): string {
  if (languages.length === 0) return ''
  if (languages.length <= 6) return languages.join(' / ')
  return tr('{list} 等 {count} 种', {
    list: languages.slice(0, 6).join(' / '),
    count: languages.length
  })
}

export function VoiceTab({ app }: { app: AgentApp }) {
  const tr = useT()
  const { api, refresh: refreshApp } = app
  const cached = useSpeechStatus()
  const [status, setStatus] = useState<SpeechStatus | null>(cached)
  const [busy, setBusy] = useState<string | null>(null)

  const backend = usePreference('fizz.web.voiceBackend', 'auto')
  const language = usePreference('fizz.web.voiceLanguage', 'auto')
  const acceleration = usePreference('fizz.agent.speechAcceleration', 'auto')
  const unloadTimeout = usePreference('fizz.agent.speechUnloadTimeout', 'min_15')
  const silenceFilter = usePreference('fizz.agent.speechSilenceFilter', '0') === '1'
  const hostCaps = voiceHostCapabilities()
  /** 选中的输入设备（空串 = 系统默认） */
  const microphoneId = usePreferredMicrophone()
  const { devices, permission, refresh: refreshDevices } = useMicrophones()
  /** 试音：电平条 + 采集句柄 */
  const [testing, setTesting] = useState(false)
  const [level, setLevel] = useState(0)
  const testCaptureRef = useRef<PcmCapture | null>(null)
  const lastLevelAtRef = useRef(0)

  const load = useCallback(async () => {
    if (!api) return
    try {
      const next = await api.speechStatus()
      setStatus(next)
      // 同步给输入框那份缓存：刚下完 / 刚删掉的模型要立刻在麦克风按钮上生效
      publishSpeechStatus(next)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }, [api])

  useEffect(() => {
    void load()
  }, [load])

  /** 有下载在跑就轮询（下载停了自动停轮询） */
  const downloading = status?.models.some((model) => model.download) ?? false
  useEffect(() => {
    if (!downloading) return
    const timer = setInterval(() => {
      void load()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [downloading, load])

  const download = async (modelId: string): Promise<void> => {
    if (!api) return
    setBusy(modelId)
    try {
      await api.speechDownloadModel(modelId)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const cancelDownload = async (modelId: string): Promise<void> => {
    if (!api) return
    setBusy(modelId)
    try {
      await api.cancelBackgroundTask(speechDownloadTaskId(modelId))
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const remove = async (modelId: string): Promise<void> => {
    if (!api) return
    setBusy(modelId)
    try {
      await api.speechRemoveModel(modelId)
      await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const select = async (modelId: string): Promise<void> => {
    if (!api) return
    setBusy(modelId)
    try {
      // 选中项是服务端偏好（模型也跑在服务端），走 prefs 的统一入口
      await api.savePrefs({ 'fizz.agent.speechModel': modelId })
      await load()
      await refreshApp()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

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
   * 下拉里显示的名字。
   *
   * 选中的设备**可能已经拔掉**（用户换了耳机）：这时不能显示成空、也不能假装是默认设备 ——
   * 明确写「当前未连接」，用户才知道「不是软件坏了，是我选的麦不在了」。
   */
  const selectedDeviceIndex = devices.findIndex((device) => device.deviceId === microphoneId)
  const selectedDeviceLabel = !microphoneId
    ? tr('系统默认设备')
    : selectedDeviceIndex >= 0
      ? deviceLabel(devices[selectedDeviceIndex]!, selectedDeviceIndex, tr)
      : tr('指定的麦克风（当前未连接）')

  return (
    <div className="space-y-6">
      <SettingsSectionGroup title={tr('输入设备与状态')}>
      {/* ---- 麦克风 ---- */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Mic className="size-3.5" />
          {tr('麦克风')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr(
            '选择用来收声音的输入设备。只对本机模型转写生效；用「浏览器识别」时由系统决定输入设备。'
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={microphoneId || SYSTEM_DEFAULT}
            onValueChange={(value) =>
              setPreferredMicrophone(value === SYSTEM_DEFAULT ? '' : value)
            }
          >
            <SelectTrigger variant="muted" className="h-8! w-64 max-w-full" aria-label={tr('输入设备')}>
              <span className="truncate text-xs text-foreground">{selectedDeviceLabel}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SYSTEM_DEFAULT}>{tr('系统默认设备')}</SelectItem>
              {devices
                .filter((device) => device.deviceId !== '')
                .map((device, index) => (
                  <SelectItem key={device.deviceId} value={device.deviceId}>
                    {deviceLabel(device, index, tr)}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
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
          <div className="flex items-center gap-2">
            <div className="h-1.5 w-64 max-w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-100"
                style={{ width: `${Math.min(100, Math.round(level * 160))}%` }}
              />
            </div>
            <span className="text-xs text-muted-foreground">{tr('对着麦克风说话')}</span>
          </div>
        )}
        {permission === 'unknown' && devices.length > 0 && devices.every((device) => !device.label) && (
          <p className="text-xs leading-4 text-muted-foreground">
            {tr('还没有麦克风权限，设备名称暂时不可见；点「授权并刷新」后就能按名称挑选。')}
          </p>
        )}
        {permission === 'denied' && (
          <p className="text-xs leading-4 text-destructive">
            {tr('麦克风权限被拒绝，需要在系统 / 浏览器的站点设置里手动允许。')}
          </p>
        )}
      </section>

      {/* ---- 状态 ---- */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Mic className="size-3.5" />
          {tr('本机语音转写')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr(
            '麦克风收音在本机完成，转写由这台机器上的服务端加载本地模型完成 —— 音频不出本机，也不需要任何云服务。'
          )}
        </p>
        {status && !status.supported && (
          <p className="text-xs leading-4 text-destructive">
            {status.unsupportedReason ?? tr('当前环境不支持本机语音转写')}
          </p>
        )}
        {status?.supported && (
          <p className="text-xs leading-4 text-muted-foreground">
            {status.loadedModelId
              ? tr('模型已加载 · 后端 {backend}', { backend: status.loadedBackend ?? 'cpu' })
              : tr('模型未加载（第一次转写时会自动加载）')}
            {' · '}
            {tr('平台 {platform}', { platform: status.platform })}
          </p>
        )}
        {!hostCaps.localServer && (
          <p className="text-xs leading-4 text-muted-foreground">
            {tr('当前连的是远端服务端：转写跑在那台机器上，音频会上传过去。')}
          </p>
        )}
      </section>

      </SettingsSectionGroup>

      <SettingsSectionGroup title={tr('模型与识别')}>
      {/* ---- 模型 ---- */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Download className="size-3.5" />
          {tr('模型')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('下载一次即可，文件存放在数据目录的 speech/models 下。')}
        </p>
        <div className="space-y-2">
          {(status?.models ?? []).map((model) => (
            <div key={model.id} className="rounded-md border border-border/60 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 text-sm">
                    <span className="truncate text-foreground">{model.name}</span>
                    {model.selected && (
                      <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px] text-muted-foreground">
                        {tr('使用中')}
                      </span>
                    )}
                    {model.streaming && (
                      <span className="shrink-0 rounded-sm bg-muted px-1 text-[10px] text-muted-foreground">
                        {tr('流式')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-4 text-muted-foreground">{tr(model.description)}</p>
                  <p className="text-xs text-muted-foreground">
                    {megabytes(model.sizeBytes)}
                    {languageSummary(model.languages, tr) ? ` · ${languageSummary(model.languages, tr)}` : ''}
                    {model.translation ? ` · ${tr('可翻译成英文')}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {model.download ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy === model.id}
                      onClick={() => void cancelDownload(model.id)}
                    >
                      {busy === model.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                      {tr('取消 {percent}%', { percent: model.download.percent })}
                    </Button>
                  ) : model.installed ? (
                    <>
                      {!model.selected && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy === model.id}
                          onClick={() => void select(model.id)}
                        >
                          {tr('使用')}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy === model.id}
                        onClick={() => void remove(model.id)}
                      >
                        {busy === model.id ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="size-3.5" />
                        )}
                        {tr('删除')}
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy === model.id || !status?.supported}
                      onClick={() => void download(model.id)}
                    >
                      {busy === model.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                      {tr('下载')}
                    </Button>
                  )}
                </div>
              </div>
              {model.download && (
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all"
                    style={{ width: `${model.download.percent}%` }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* ---- 输入方式 ---- */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Waves className="size-3.5" />
          {tr('转写方式')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('自动：后端在本机时用本机模型（桌面端唯一可行的一条），连远端服务端时优先用浏览器识别。')}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            value={backend}
            onChange={(value) => setPreference('fizz.web.voiceBackend', value)}
            ariaLabel={tr('转写方式')}
            options={[
              { value: 'auto', label: tr('自动') },
              { value: 'local', label: tr('本机模型') },
              { value: 'browser', label: tr('浏览器识别') }
            ]}
          />
        </div>
      </section>

      {/* ---- 识别语言 ---- */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          {tr('识别语言')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('模型不支持的语言会回落到模型默认（自动判定）。')}
        </p>
        <Segmented
          value={language}
          onChange={(value) => setPreference('fizz.web.voiceLanguage', value)}
          ariaLabel={tr('识别语言')}
          options={[
            { value: 'auto', label: tr('自动') },
            { value: 'zh', label: tr('中文') },
            { value: 'en', label: tr('English') }
          ]}
        />
      </section>

      </SettingsSectionGroup>

      {/* ---- 推理与内存 ---- */}
      <SettingsSectionGroup title={tr('推理与内存')}>
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Cpu className="size-3.5" />
          {tr('推理与内存')}
        </div>
        <div className="space-y-3">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{tr('加速')}</p>
            <Segmented
              value={acceleration}
              onChange={(value) => {
                setPreference('fizz.agent.speechAcceleration', value)
                void load()
              }}
              ariaLabel={tr('加速')}
              options={[
                { value: 'auto', label: tr('自动（有 GPU 就用）') },
                { value: 'cpu', label: tr('仅 CPU') }
              ]}
            />
          </div>
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{tr('空闲卸载')}</p>
            <Segmented
              value={unloadTimeout}
              onChange={(value) => {
                setPreference('fizz.agent.speechUnloadTimeout', value as SpeechUnloadTimeout)
                void load()
              }}
              ariaLabel={tr('空闲卸载')}
              options={[
                { value: 'min_5', label: tr('5 分钟') },
                { value: 'min_15', label: tr('15 分钟') },
                { value: 'hour', label: tr('1 小时') },
                { value: 'never', label: tr('常驻') }
              ]}
            />
          </div>
          <div className="flex items-center gap-3">
            <Switch
              id="speech-silence-filter"
              checked={silenceFilter}
              onCheckedChange={(checked) => {
                setPreference('fizz.agent.speechSilenceFilter', checked ? '1' : '0')
              }}
            />
            <div className="space-y-0.5">
              <label htmlFor="speech-silence-filter" className="text-xs text-foreground">
                {tr('静音过滤')}
              </label>
              <p className="text-xs leading-4 text-muted-foreground">
                {tr('自动跳过静音段，减少模型把空白听成字。首次开启会下载一个 1MB 的检测模型。')}
              </p>
            </div>
          </div>
        </div>
      </section>
      </SettingsSectionGroup>
    </div>
  )
}
