/** Markdown 外链确认接宿主弹层：手机复用 z-200 抽屉，不被会话页面栈遮住。 */
import { useRef } from 'react'
import type { LinkSafetyConfig, LinkSafetyModalProps } from 'streamdown'
import { Copy, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { openExternal } from '@fizz/agent-client/web-host'
import { Button } from '@fizz/ui/button'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@fizz/ui/alert-dialog'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'

export function MarkdownLinkSafetyDialog({ isOpen, onClose, url }: LinkSafetyModalProps) {
  const t = useT()
  const opening = useRef(false)
  if (!isOpen) return null
  const open = async () => {
    if (opening.current) return
    opening.current = true
    try {
      // 不调 Streamdown 的 onConfirm：它直接 window.open，会绕过手机 / 桌面宿主。
      const result = await openExternal(url)
      if (result.ok) onClose()
      else toast.error(result.error || t('打开失败'))
    } catch {
      toast.error(t('打开失败'))
    } finally {
      opening.current = false
    }
  }
  const copy = async () => {
    try { await writeClipboard(url); toast.success(t('已复制')) }
    catch { toast.error(t('复制失败')) }
  }
  return <AlertDialog open={isOpen} onOpenChange={value => { if (!value) onClose() }}>
    <AlertDialogContent className="sm:max-w-md">
      <AlertDialogHeader>
        <AlertDialogTitle>{t('打开外部链接')}</AlertDialogTitle>
        <AlertDialogDescription>{t('你将离开当前应用并打开以下链接，请确认链接可信。')}</AlertDialogDescription>
      </AlertDialogHeader>
      <p dir="ltr" className="max-h-32 select-text overflow-auto break-all rounded-md bg-muted p-3 font-mono text-sm">{url}</p>
      <AlertDialogFooter>
        <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
        <Button variant="outline" onClick={copy}><Copy aria-hidden />{t('复制链接')}</Button>
        <Button onClick={open}><ExternalLink aria-hidden />{t('打开链接')}</Button>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}

/** 稳定配置供正文、思考内容、文件预览等所有 Markdown 入口共用。 */
export const markdownLinkSafety: LinkSafetyConfig = {
  enabled: true,
  renderModal: props => <MarkdownLinkSafetyDialog {...props} />,
}
