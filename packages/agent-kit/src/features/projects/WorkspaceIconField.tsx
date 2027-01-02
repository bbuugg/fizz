/**
 * 项目设置里的单一图标控件：点图片上传 / 替换，右上角叉号清除，操作后直接保存。
 *
 * 图片读成 data URL（FileReader）走 JSON + base64 的 PATCH 落进工作区记录 —— 桌面端 IPC
 * 桥只认字符串，不能走 FormData；服务端校验类型 / 体积。没有图标时徽标回退首字母。
 */
import { useEffect, useId, useRef, useState } from 'react'
import { Image as ImageIcon, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { Label } from '@fizz/ui/label'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useT } from '@fizz/agent-kit/shared/lib/language'

const MAX_ICON_BYTES = 256 * 1024
const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/x-icon,image/svg+xml'

export function WorkspaceIconField({
  app,
  workspace,
  disabled = false,
  onBusyChange
}: {
  app: AgentApp
  workspace: AgentWorkspace
  disabled?: boolean
  onBusyChange?: (busy: boolean) => void
}) {
  const tr = useT()
  const [dataUrl, setDataUrl] = useState(workspace.iconData ?? '')
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const savingRef = useRef(false)
  const controlId = useId()
  const hintId = `${controlId}-hint`
  const actionLabel = dataUrl ? tr('更换项目图标') : tr('上传项目图标')

  // withRefresh 后 workspace 是换新对象但弹窗 key 不变，这里把落盘结果同步回预览
  useEffect(() => setDataUrl(workspace.iconData ?? ''), [workspace.iconData])

  useEffect(() => {
    onBusyChange?.(saving)
    return () => onBusyChange?.(false)
  }, [saving, onBusyChange])

  const save = async (file: File | null): Promise<void> => {
    if (disabled || savingRef.current) return
    if (file && file.size > MAX_ICON_BYTES) {
      toast.error(tr('图标不能超过 256 KB'))
      return
    }
    // 读文件也占用同一把锁，避免清除与迟到的 onload 互相覆盖。
    savingRef.current = true
    setSaving(true)
    try {
      let value: string | null = null
      if (file) {
        try {
          value = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result ?? ''))
            reader.onerror = reader.onabort = () => reject(new Error('icon read failed'))
            reader.readAsDataURL(file)
          })
        } catch {
          toast.error(tr('读取图片失败'))
          return
        }
      }
      if (await app.setWorkspaceIcon(workspace.id, value)) {
        setDataUrl(value ?? '')
        toast.success(value ? tr('图标已更新') : tr('图标已清除'))
      } else {
        toast.error(tr('图标保存失败'))
      }
    } catch {
      toast.error(tr('图标保存失败'))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2" aria-busy={saving || undefined}>
      <Label htmlFor={controlId}>{tr('图标')}</Label>
      {/* 固定 flex 外框，避免 inline-flex 的基线随占位 SVG / 图片切换而改变行盒高度。 */}
      <div className="relative flex size-12 shrink-0">
        <Button
          id={controlId}
          type="button"
          size="icon"
          variant="outline"
          aria-label={actionLabel}
          aria-describedby={hintId}
          title={actionLabel}
          disabled={disabled || saving}
          className="relative size-full overflow-hidden rounded-lg border-border p-0 text-muted-foreground"
          onClick={() => {
            if (!disabled && !savingRef.current) fileRef.current?.click()
          }}
        >
          {dataUrl ? (
            <img src={dataUrl} alt="" width={48} height={48} draggable={false} className="block size-full object-cover" />
          ) : (
            <ImageIcon aria-hidden className="size-5" />
          )}
          {saving && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/60">
              <Loader2 aria-hidden className="size-4 animate-spin" />
            </span>
          )}
        </Button>
        {dataUrl && (
          <Button
            type="button"
            size="icon-xs"
            variant="destructive"
            aria-label={tr('清除项目图标')}
            title={tr('清除项目图标')}
            disabled={disabled || saving}
            className="absolute -right-1 -top-1 z-10 rounded-full border-2 border-background shadow-sm"
            onClick={() => void save(null)}
          >
            <X aria-hidden className="size-3" />
          </Button>
        )}
        <input
          ref={fileRef}
          type="file"
          name="workspace-icon"
          accept={ACCEPT}
          aria-label={actionLabel}
          disabled={disabled || saving}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file) void save(file)
            // 允许再次选同一个文件（换图后改回来）
            event.target.value = ''
          }}
        />
      </div>
      <p id={hintId} className="text-xs leading-5 text-muted-foreground">
        {tr('点击图标上传或更换图片（不超过 256 KB）；留空则显示首字母')}
      </p>
    </div>
  )
}
