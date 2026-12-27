/**
 * 桌面版「共享屏幕」来源选择弹窗：挂载在桌面渲染端根节点旁。
 *
 * 与主窗口共用同一棵主题 / i18n / `@fizz/ui` Dialog，外观与设置弹窗一致：
 * 缩略图网格选屏幕或窗口、单击选中、双击直接共享、Esc / 取消静默结束。
 */
import { useEffect, useState } from 'react'
import { AppWindow, Monitor } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type {
  DisplayPickerBridge,
  DisplayPickerRequestMessage
} from '../shared/display-picker'

declare global {
  interface Window {
    /** preload 暴露的屏幕共享选择桥（仅桌面壳有） */
    fizzDisplayPicker?: DisplayPickerBridge
  }
}

export function DisplayPickerHost() {
  const t = useT()
  const [request, setRequest] = useState<DisplayPickerRequestMessage | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [shareSystemAudio, setShareSystemAudio] = useState(true)
  const [muteLocalAudio, setMuteLocalAudio] = useState(false)

  useEffect(() => {
    const bridge = window.fizzDisplayPicker
    if (!bridge) return
    return bridge.onRequest((next) => {
      setRequest(next)
      setSelected(null)
      setBusy(false)
      setShareSystemAudio(true)
      setMuteLocalAudio(false)
    })
  }, [])

  const respond = (sourceId: string | null): void => {
    const current = request
    const bridge = window.fizzDisplayPicker
    if (!current || busy) return
    setBusy(true)
    const done = (): void => {
      setRequest((value) => (value && value.requestId === current.requestId ? null : value))
      setBusy(false)
      setSelected(null)
    }
    if (!bridge) {
      done()
      return
    }
    void bridge
      .respond(current.requestId, sourceId, {
        systemAudio: shareSystemAudio,
        muteLocalAudio: shareSystemAudio && muteLocalAudio
      })
      .catch(() => undefined)
      .finally(done)
  }

  const sources = request?.sources ?? []
  const selectedSource = sources.find((item) => item.id === selected) ?? null

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) respond(null)
      }}
    >
      <DialogContent
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        // Esc / 关闭按钮同样走 respond(null)，避免 Dialog 自己关闭后主进程还挂着待选
        showCloseButton={false}
      >
        <DialogHeader className="shrink-0 border-b border-border/60 px-4 pt-4 pb-3 pr-4">
          <DialogTitle className="flex items-center gap-2">
            <Monitor className="size-4 text-muted-foreground" />
            {t('共享屏幕')}
          </DialogTitle>
          <DialogDescription>
            {t('选择要共享的屏幕或窗口，双击可直接共享')}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {sources.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-sm text-muted-foreground">
              <Monitor className="size-8 opacity-50" />
              {t('没有可用的屏幕或窗口')}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {sources.map((source) => {
                const KindIcon = source.kind === 'window' ? AppWindow : Monitor
                const active = source.id === selected
                return (
                  <button
                    key={source.id}
                    type="button"
                    aria-pressed={active}
                    disabled={busy}
                    onClick={() => setSelected(source.id)}
                    onDoubleClick={() => {
                      setSelected(source.id)
                      respond(source.id)
                    }}
                    className={cn(
                      'group flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-2 text-left text-card-foreground transition-colors outline-none',
                      'hover:border-foreground/25 focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      active ? 'border-primary ring-[3px] ring-primary/25' : 'border-border'
                    )}
                  >
                    <div className="flex aspect-video w-full items-center justify-center overflow-hidden rounded-md bg-black">
                      {source.thumbnail ? (
                        <img
                          src={source.thumbnail}
                          alt=""
                          draggable={false}
                          className="size-full object-contain"
                        />
                      ) : (
                        <KindIcon className="size-8 text-muted-foreground/60" />
                      )}
                    </div>
                    <div className="flex min-w-0 items-center gap-1.5 px-0.5">
                      <KindIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate text-xs font-medium" title={source.name}>
                        {source.name}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {request?.canShareSystemAudio && (
          <div className="shrink-0 space-y-2 border-t border-border/60 px-4 py-2.5 text-xs">
            <label className="flex cursor-pointer items-center gap-2">
              <Checkbox
                checked={shareSystemAudio}
                onCheckedChange={(value) => {
                  setShareSystemAudio(value === true)
                  if (value !== true) setMuteLocalAudio(false)
                }}
              />
              <span>{t('共享系统声音')}</span>
            </label>
            {shareSystemAudio && (
              <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
                <Checkbox
                  checked={muteLocalAudio}
                  onCheckedChange={(value) => setMuteLocalAudio(value === true)}
                />
                <span>{t('静音本地播放（防回声）')}</span>
              </label>
            )}
            <p className="text-muted-foreground">
              {t('麦克风已启用回声消除；外放出现回声时可勾选本地静音（本机将听不到共享的系统声音）。')}
            </p>
          </div>
        )}

        <DialogFooter className="mx-0 mb-0 shrink-0 items-center justify-between rounded-none rounded-b-xl border-t border-border/60 px-4 py-3 sm:justify-between">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {selectedSource ? selectedSource.name : ''}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => respond(null)}>
              {t('取消')}
            </Button>
            <Button
              type="button"
              disabled={!selected || busy}
              onClick={() => {
                if (selected) respond(selected)
              }}
            >
              {t('共享')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
