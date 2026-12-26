/** 文件树与文件管理器共用的打开方式选择器；临时选择只通过回调传递。 */
import { useId, useState } from 'react'
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { Label } from '@fizz/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { getLanguage } from '@fizz/i18n'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { findFileOpener, matchingFileOpeners, openerExtensionOf, useFileOpeners } from '@fizz/agent-kit/shared/lib/file-openers'
import { setDefaultFileOpener } from '@fizz/agent-kit/shared/lib/file-opener-prefs'

export const fileOpenerKey = (opener: { pluginId: string; id: string }): string => JSON.stringify([opener.pluginId, opener.id])
export const fileOpenerLabel = (opener: PluginFileOpenerView): string =>
  `${localizePluginText(opener.pluginI18n, getLanguage() === 'en' ? 'en' : 'zh', 'name', opener.pluginName)} · ${opener.id}`

export function OpenWithDialog({ path, previewOnly = false, onClose, onChoose }: {
  path: string
  /** 无工作区上下文的绝对路径浏览器只能使用支持 fileUrl 的嵌入打开器。 */
  previewOnly?: boolean
  onClose: () => void
  onChoose: (opener: PluginFileOpenerView) => void
}) {
  const t = useT()
  const id = useId()
  const candidates = matchingFileOpeners(path, useFileOpeners()).filter(o => !previewOnly || o.preview)
  const [selection, setSelection] = useState(() => {
    const initial = findFileOpener(path, candidates)
    return initial ? fileOpenerKey(initial) : ''
  })
  const [makeDefault, setMakeDefault] = useState(false)
  const selected = candidates.find(o => fileOpenerKey(o) === selection)
  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{t('打开方式')}</DialogTitle>
        <DialogDescription className="break-all">{path}</DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <Label htmlFor={id}>{t('选择打开插件')}</Label>
        <Select value={selected ? selection : ''} onValueChange={setSelection}>
          <SelectTrigger id={id} variant="muted" autoFocus><SelectValue placeholder={t('没有可用的打开方式')} /></SelectTrigger>
          <SelectContent>{candidates.map(o => <SelectItem key={fileOpenerKey(o)} value={fileOpenerKey(o)}>{fileOpenerLabel(o)}</SelectItem>)}</SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <Checkbox id={`${id}-default`} checked={makeDefault} onCheckedChange={v => setMakeDefault(v === true)} />
          <Label htmlFor={`${id}-default`}>{t('设为 .{ext} 文件的默认打开方式', { ext: openerExtensionOf(path) })}</Label>
        </div>
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>{t('取消')}</Button>
        <Button disabled={!selected} onClick={() => {
          if (!selected) return
          if (makeDefault) setDefaultFileOpener(openerExtensionOf(path), selected)
          onChoose(selected)
        }}>{t('打开')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
