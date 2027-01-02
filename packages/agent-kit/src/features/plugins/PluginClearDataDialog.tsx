/** 插件详情的数据清理选择框：默认不选，必须显式选择；执行阶段不允许误关闭 / 重复提交。 */
import { useId, useRef, useState } from 'react'
import type { PluginDataCategory } from '@fizz/plugin/plugin-data'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Loader2 } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function PluginClearDataDialog({ open, pluginName, onOpenChange, onConfirm }: {
  open: boolean
  pluginName: string
  onOpenChange: (open: boolean) => void
  onConfirm: (categories: PluginDataCategory[], report: (lines: string[]) => void) => Promise<boolean>
}) {
  const t = useT()
  const id = useId()
  const [selected, setSelected] = useState<PluginDataCategory[]>([])
  const [running, setRunning] = useState(false)
  const [logs, setLogs] = useState<string[]>([])
  const submitting = useRef(false)
  const choices: Array<{ id: PluginDataCategory; title: string; description: string }> = [
    { id: 'settings', title: t('设置值'), description: t('清除已保存的普通设置，恢复插件默认值。') },
    { id: 'secrets', title: t('密钥与凭据'), description: t('清除设置页保存的 API Key、令牌等加密凭据。') },
    { id: 'storage', title: t('插件存储数据'), description: t('删除插件存储目录中的全部文件，可能包括下载的模型、缓存和业务数据。') },
  ]
  const close = () => {
    if (submitting.current) return
    onOpenChange(false)
    setSelected([])
    setLogs([])
  }
  const submit = async () => {
    if (!selected.length || submitting.current) return
    submitting.current = true
    setRunning(true)
    setLogs([])
    try {
      if (await onConfirm([...selected], setLogs)) {
        onOpenChange(false)
        setSelected([])
      }
    } finally {
      submitting.current = false
      setRunning(false)
    }
  }
  return <Dialog open={open} onOpenChange={value => { if (!value) close() }}>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" showCloseButton={!running}>
      <DialogHeader>
        <DialogTitle>{t('清除「{name}」的数据', { name: pluginName })}</DialogTitle>
        <DialogDescription>{t('仅清理选中的数据，不卸载插件、不改变启停状态。清理无法撤销。')}</DialogDescription>
      </DialogHeader>
      <fieldset disabled={running} className="space-y-3">
        <legend className="sr-only">{t('选择清理内容')}</legend>
        {choices.map(choice => <label key={choice.id} htmlFor={`${id}-${choice.id}`} className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
          <Checkbox id={`${id}-${choice.id}`} className="mt-0.5" checked={selected.includes(choice.id)} onCheckedChange={checked => {
            setSelected(previous => checked === true ? [...new Set([...previous, choice.id])] : previous.filter(value => value !== choice.id))
          }} />
          <span className="min-w-0 text-sm"><span className="block text-foreground">{choice.title}</span><span className="block text-muted-foreground">{choice.description}</span></span>
        </label>)}
      </fieldset>
      <p className="text-sm text-muted-foreground">{t('清理时会停止插件及其任务和连接，之后按原启停状态恢复。插件可能重新生成默认数据。此操作不清理插件自行使用的浏览器存储或外部目录。')}</p>
      {logs.length > 0 && <pre aria-label={t('清理日志')} className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-3 text-xs text-muted-foreground">{logs.join('\n')}</pre>}
      {running && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" />{t('正在清理数据…')}</p>}
      <DialogFooter>
        <Button variant="outline" autoFocus disabled={running} onClick={close}>{t('取消')}</Button>
        <Button variant="destructive" disabled={running || selected.length === 0} onClick={submit}>{t('清除所选数据')}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
}
