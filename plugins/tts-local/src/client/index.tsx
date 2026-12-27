export { messages } from '../locales'
import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Progress } from '@fizz/ui/progress'
import {
  SettingsChoiceList,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  SettingsSubpageHeader,
  SettingsValueRow
} from '@fizz/ui/settings-navigation'

interface Model {
  id: string
  name: string
  description: string
  bytes: number
  license: string
  recommended: boolean
  languages: string[]
  voices: Array<{ id: string; label: string }>
  defaultVoice: string
  installed: boolean
  download?: DownloadProgress | null
}
interface ListResult { selectedId: string; downloadSource: string; voice: string; models: Model[] }
interface DownloadProgress { modelId: string; receivedBytes: number; totalBytes: number; percent: number }

type View = 'root' | 'models' | 'source' | 'voice'

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  return `${Math.round(bytes / 1024 / 1024)} MB`
}

function LocalTtsModels({ rpc, subscribe, notify, i18n }: any) {
  const t = i18n.t
  const [data, setData] = useState<ListResult | null>(null)
  const [progress, setProgress] = useState<Record<string, DownloadProgress>>({})
  // 已调用 models.download、但还没收到第一帧进度（DNS/TLS/首包可能很慢）的模型：
  // 这期间按钮保持「正在启动…」而不是退回「下载」，避免点一下闪一下。
  const [starting, setStarting] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [savingSource, setSavingSource] = useState(false)
  const [view, setView] = useState<View>('root')
  const [pendingDelete, setPendingDelete] = useState<Model | null>(null)

  const refresh = useCallback(async () => {
    try {
      const result = await rpc('models.list') as ListResult
      setData(result)
      // 服务端 models.list 已带进行中的下载进度：刷新/重进页面时直接对齐，不必等下一帧进度事件。
      setProgress((current) => {
        const next = { ...current }
        for (const model of result.models) {
          if (model.download) next[model.id] = model.download
        }
        return next
      })
      setStarting((current) => {
        if (!Object.keys(current).length) return current
        const next = { ...current }
        for (const model of result.models) {
          if (model.download || model.installed) delete next[model.id]
        }
        return next
      })
    }
    catch (error) { notify.error(error instanceof Error ? error.message : String(error)) }
  }, [rpc, notify])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => subscribe('model-progress', (event: DownloadProgress) => {
    setProgress((current) => ({ ...current, [event.modelId]: event }))
    setStarting((current) => {
      if (!current[event.modelId]) return current
      const next = { ...current }
      delete next[event.modelId]
      return next
    })
    if (event.percent >= 100) void refresh()
  }), [subscribe, refresh])
  useEffect(() => subscribe('model-error', (event: { modelId: string; message: string }) => {
    setBusy(null)
    setStarting((current) => {
      if (!current[event.modelId]) return current
      const next = { ...current }
      delete next[event.modelId]
      return next
    })
    setProgress((current) => { const next = { ...current }; delete next[event.modelId]; return next })
    notify.error(event.message)
  }), [subscribe, notify])
  useEffect(() => subscribe('models-changed', () => {
    void refresh()
    // 模型安装 / 删除会改变 provider 的可用性：让设置页和输入框立刻重新拉一次清单。
    window.dispatchEvent(new Event('fizz:tts-providers-refresh'))
  }), [subscribe, refresh])

  const saveSource = async (downloadSource: string): Promise<void> => {
    if (savingSource) return
    setSavingSource(true)
    try {
      await rpc('settings.save', { downloadSource })
      await refresh()
      notify.success(t("下载源已保存"))
      setView('root')
    } catch (error) {
      notify.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSavingSource(false)
    }
  }

  const saveVoice = async (voice: string): Promise<void> => {
    if (savingSource) return
    setSavingSource(true)
    try {
      await rpc('voice.save', { voice })
      await refresh()
      notify.success(t("音色已保存"))
      setView('root')
    } catch (error) {
      notify.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSavingSource(false)
    }
  }

  const act = async (model: Model, method: string): Promise<void> => {
    setBusy(model.id)
    if (method === 'models.download') setStarting((current) => ({ ...current, [model.id]: true }))
    try {
      await rpc(method, { modelId: model.id })
      if (method === 'models.download') notify.info(t("开始下载 {name}；可在此页面查看进度", { name: model.name }))
      if (method === 'models.cancel') {
        setStarting((current) => { const next = { ...current }; delete next[model.id]; return next })
        setProgress((current) => { const next = { ...current }; delete next[model.id]; return next })
      }
      await refresh()
    } catch (error) {
      if (method === 'models.download') {
        setStarting((current) => { const next = { ...current }; delete next[model.id]; return next })
      }
      notify.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  if (!data) return <div className="h-full overflow-y-auto p-6 text-sm text-muted-foreground">{t("正在读取本地模型…")}</div>

  const selectedModel = data.models.find((model) => model.id === data.selectedId)
  const currentVoice = selectedModel?.voices.find((voice) => voice.id === data.voice)
  const sourceLabel = data.downloadSource === 'hf-mirror' ? t('hf-mirror 镜像') : data.downloadSource === 'huggingface' ? t('Hugging Face 官方') : data.downloadSource

  return (
    // 宿主给插件面的外层是 `h-full overflow-hidden`，滚动必须由这一屏自己接管，
    // 否则内容超出视口的部分会被直接裁掉。
    <div className="h-full overflow-y-auto">
      {view === 'root' && (
        <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
          <header className="space-y-1">
            <h1 className="text-xl font-semibold text-foreground">{t("本地语音合成")}</h1>
            <p className="text-sm text-muted-foreground">{t("文本在本机合成，不联网。模型按需下载，不包含在 Fizz 安装包中。")}</p>
          </header>
          <SettingsGroup>
            <SettingsRow
              title={t("模型管理")}
              description={t("下载、选择与删除本机合成模型")}
              value={selectedModel?.installed ? selectedModel.name : t("未选择")}
              onClick={() => setView('models')}
            />
            <SettingsRow
              title={t("默认音色")}
              description={t("当前模型的音色")}
              value={currentVoice?.label ?? t("未选择")}
              onClick={() => setView('voice')}
            />
            <SettingsRow
              title={t("下载源")}
              description={t("只影响之后开始的下载；文件仍按 SHA-256 校验")}
              value={sourceLabel}
              onClick={() => setView('source')}
            />
            <SettingsValueRow
              title={t("语音服务")}
              description={t("可在 设置 → 语音 → 合成服务 中选择本地模型")}
              value={selectedModel?.installed ? t("已配置") : t("未配置")}
            />
          </SettingsGroup>
          <p className="px-1 text-xs leading-4 text-muted-foreground">{t("首次下载需要网络和较多磁盘空间。模型文件在插件数据目录中保存；模型版权与许可由各模型仓库声明。")}</p>
        </div>
      )}

      {view === 'models' && (
        <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
          <SettingsSubpageHeader
            title={t("模型管理")}
            backLabel={t("返回")}
            onBack={() => setView('root')}
          />
          <SettingsGroup footer={t("下载完成后可在 设置 → 语音 → 合成服务 选择「本地离线模型」。")}>
            {data.models.map((model) => {
              const download = progress[model.id]
              const startingDownload = Boolean(starting[model.id])
              const downloading = Boolean(download && download.percent < 100)
              return (
                <div key={model.id}>
                  <SettingsRow
                    title={(
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span>{model.name}</span>
                        {model.recommended && <Badge variant="secondary">{t("推荐")}</Badge>}
                        {data.selectedId === model.id && <Badge>{t("当前使用")}</Badge>}
                      </span>
                    )}
                    description={t("{description} · {size} · 许可：{license}", { description: model.description, size: formatSize(model.bytes), license: model.license })}
                    trailing={!model.installed ? (
                      downloading || startingDownload ? (
                        <Button size="sm" variant="outline" disabled={busy === model.id} onClick={() => void act(model, 'models.cancel')}>{t("取消下载")}</Button>
                      ) : (
                        <Button size="sm" disabled={busy === model.id} onClick={() => void act(model, 'models.download')}>{busy === model.id ? t("正在启动…") : t("下载")}</Button>
                      )
                    ) : (
                      <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                        {data.selectedId !== model.id && (
                          <Button size="sm" disabled={busy === model.id} onClick={() => void act(model, 'models.select')}>{t("设为当前")}</Button>
                        )}
                        <Button size="sm" variant="outline" disabled={busy === model.id} onClick={() => setPendingDelete(model)}>{t("删除")}</Button>
                      </span>
                    )}
                  />
                  {(downloading || startingDownload) && (
                    <div className="space-y-1.5 px-3.5 pb-3" role="status" aria-live="polite">
                      <div className="flex justify-between text-xs text-muted-foreground">
                        <span>{downloading && download ? t("下载中") : t("正在连接下载源…")}</span>
                        {downloading && download && (
                          <span>{download.percent}% · {formatSize(download.receivedBytes)} / {formatSize(download.totalBytes)}</span>
                        )}
                      </div>
                      <Progress value={downloading && download ? download.percent : null} aria-label={t("下载 {name}", { name: model.name })} />
                    </div>
                  )}
                </div>
              )
            })}
          </SettingsGroup>
        </div>
      )}

      {view === 'source' && (
        <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
          <SettingsSubpageHeader
            title={t("下载源")}
            backLabel={t("返回")}
            onBack={() => setView('root')}
          />
          <SettingsPage>
            <div className="space-y-2">
              <SettingsChoiceList
                value={data.downloadSource}
                disabled={savingSource}
                onSelect={(value) => void saveSource(value)}
                options={[
                  {
                    value: 'hf-mirror',
                    label: t("hf-mirror 镜像"),
                    description: t("hf-mirror.com，适合无法直连官方站的网络")
                  },
                  {
                    value: 'huggingface',
                    label: t("Hugging Face 官方"),
                    description: 'huggingface.co'
                  }
                ]}
              />
              <p className="px-1 text-xs leading-4 text-muted-foreground">{t("Hugging Face 官方在部分网络下无法直连，可切换到 hf-mirror 镜像。只影响之后开始的下载；文件仍按 SHA-256 校验。")}</p>
            </div>
          </SettingsPage>
        </div>
      )}

      {view === 'voice' && (
        <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
          <SettingsSubpageHeader
            title={t("默认音色")}
            backLabel={t("返回")}
            onBack={() => setView('root')}
          />
          <SettingsGroup footer={t("下载并选择模型后可在此选择音色。")}>
            {selectedModel?.installed && selectedModel.voices.length > 0 && (
              <SettingsChoiceList
                value={data.voice}
                disabled={savingSource}
                onSelect={(value) => void saveVoice(value)}
                options={selectedModel.voices.map((voice) => ({ value: voice.id, label: voice.label }))}
              />
            )}
          </SettingsGroup>
        </div>
      )}

      <Dialog open={pendingDelete !== null} onOpenChange={(open) => { if (!open) setPendingDelete(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("删除模型")}</DialogTitle>
            <DialogDescription>{t("删除 {name} 的模型文件？之后需要重新下载才能使用。", { name: pendingDelete?.name ?? '' })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>{t("取消")}</Button>
            <Button
              variant="destructive"
              disabled={busy !== null}
              onClick={() => {
                const model = pendingDelete
                setPendingDelete(null)
                if (model) void act(model, 'models.remove')
              }}
            >{t("删除")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function render(surfaceId: string, ctx: any) {
  if (surfaceId === 'models') return <LocalTtsModels {...ctx} />
  return null
}
