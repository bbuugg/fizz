/** 归档表单独立于通用文件弹窗，避免压缩格式和解压选项继续挤进 browser-dialogs。 */
import { useEffect, useId, useState } from 'react'
import { FileArchive, FolderInput, FolderOpen } from 'lucide-react'
import { FM_COMPRESS_FORMATS, fmArchiveBaseName, fmArchiveFileName, fmArchiveFormat } from '@fizz/contracts/agent-api'
import { Button } from '@fizz/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { BrowserEntry } from './browser-types'

export function CompressDialog({ open, count, singleFile, defaultName, dirPath, onOpenChange, onConfirm }: {
  open: boolean; count: number; singleFile: boolean; defaultName: string; dirPath: string
  onOpenChange: (open: boolean) => void; onConfirm: (name: string) => void
}) {
  const t = useT(), id = useId()
  const [name, setName] = useState(defaultName)
  useEffect(() => { if (open) setName(defaultName) }, [open, defaultName])
  const fileName = fmArchiveFileName(name)
  const format = fmArchiveFormat(fileName)
  const single = format === 'gz' || format === 'xz'
  const valid = !!fileName && !/[\\/:\0]/.test(fileName) && !!format && !format.endsWith('bz2') && (!single || singleFile)
  const submit = () => { if (valid) { onConfirm(fileName); onOpenChange(false) } }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-md">
      <form onSubmit={e => { e.preventDefault(); submit() }} className="space-y-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileArchive className="size-4" />{t('压缩选中项')}</DialogTitle>
          <DialogDescription>{t('把选中的 {count} 项打包到 {path}', { count, path: dirPath })}</DialogDescription>
        </DialogHeader>
        <p className="text-xs text-muted-foreground">{t('压缩会包含所选目录中的隐藏文件，不应用 .gitignore 过滤，可能包含 .env、密钥和缓存；确认压缩前请检查所选内容。')}</p>
        <div className="space-y-2">
          <Label htmlFor={id}>{t('压缩包名')}</Label>
          <Input variant="muted" id={id} autoFocus required value={name} onChange={e => setName(e.target.value)} aria-describedby={`${id}-hint`} />
          <div className="flex flex-wrap gap-1">
            {FM_COMPRESS_FORMATS.map(fmt => <Button key={fmt} type="button" size="sm" variant={format === fmt ? 'secondary' : 'ghost'}
              disabled={!singleFile && (fmt === 'gz' || fmt === 'xz')}
              aria-pressed={format === fmt} onClick={() => setName(`${fmArchiveBaseName(name.trim()) || 'archive'}.${fmt}`)}>.{fmt}</Button>)}
          </div>
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t('格式由扩展名决定，未填写扩展名时使用 ZIP。GZ / XZ 只能压缩单个文件，XZ 需要服务端安装 xz。')}</p>
          {!valid && name.trim() && <p className="text-xs text-destructive" role="alert">{t('请使用合法的单层文件名与可用的压缩格式。')}</p>}
        </div>
        <DialogFooter>
          <Button type="button" data-dialog-dismiss="" variant="ghost" onClick={() => onOpenChange(false)}>{t('取消')}</Button>
          <Button type="submit" disabled={!valid}>{t('压缩')}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

export function ExtractDialog({ open, archive, defaultTarget, description, onPickDirectory, onOpenChange, onConfirm }: {
  open: boolean; archive: BrowserEntry | null; defaultTarget: string; description?: string
  onPickDirectory?: () => Promise<string | null>
  onOpenChange: (open: boolean) => void; onConfirm: (target: string) => void
}) {
  const t = useT(), id = useId()
  const [target, setTarget] = useState(defaultTarget)
  useEffect(() => { if (open) setTarget(defaultTarget) }, [open, defaultTarget])
  const submit = () => { if (target.trim()) { onConfirm(target.trim()); onOpenChange(false) } }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-md">
      <form onSubmit={e => { e.preventDefault(); submit() }} className="space-y-4">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FolderInput className="size-4" />{t('解压')}</DialogTitle>
          <DialogDescription>{archive?.name} · {description ?? t('解压全部')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={id}>{t('解压到')}</Label>
          <div className="flex gap-2">
            <Input variant="muted" id={id} autoFocus required value={target} onChange={e => setTarget(e.target.value)} className="min-w-0 font-mono text-xs" aria-describedby={`${id}-hint`} />
            {onPickDirectory && <Button type="button" variant="outline" size="icon" aria-label={t('选择文件夹…')}
              onClick={() => { void onPickDirectory().then(path => { if (path) setTarget(path) }) }}><FolderOpen className="size-4" /></Button>}
          </div>
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">{t('同名普通文件会被覆盖，已有目录会合并；链接和特殊文件不会写入。')}</p>
        </div>
        <DialogFooter>
          <Button type="button" data-dialog-dismiss="" variant="ghost" onClick={() => onOpenChange(false)}>{t('取消')}</Button>
          <Button type="submit" disabled={!target.trim()}>{t('解压')}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
