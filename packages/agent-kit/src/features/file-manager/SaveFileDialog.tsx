/**
 * 「另存为」弹窗：给临时文件选保存目录和文件名，不直接写盘。
 *
 * 目录导航走共享的 `BrowserSource`（列目录 / 拼路径），与文件管理器共用一套数据源；
 * 真正写入在调用方（`FileEditorDialog`）里完成，失败时弹窗保持打开并显示原因。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { ArrowUp, Folder, Loader2, Save } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { LinkIcon } from '@fizz/agent-kit/features/file-browser/LinkIcon'
import { isBrowseDirectory, type LinkEntry } from '@fizz/agent-kit/features/file-browser/file-link'
import type { BrowserSource } from '@fizz/agent-kit/features/file-browser/browser-types'
import { dirOf, trimSep } from '@fizz/agent-kit/features/file-browser/paths'

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export type SaveFileResult = { ok: true; path: string } | { ok: false; error: string; conflict?: boolean }

/** 另存为弹窗的目录项（工作区相对路径与本地绝对路径共用这一形状） */
export interface SaveFileDirEntry extends LinkEntry {
  isDir: boolean
}

/**
 * 非 `BrowserSource` 的目录来源（工作区文件面板用：路径是相对工作区的，
 * 根目录是空串，没有 `startPath` 概念）。`SaveFileDialog` 只做「列目录 / 进子目录 /
 * 回上一级 / 输入路径跳转」，真正的写入仍由调用方的 `onSave` 完成。
 */
export interface SaveFileDirSource {
  /** 列目录；`path` 是归一化后的目录（根目录为空串） */
  list: (dir: string) => Promise<{ path: string; entries: SaveFileDirEntry[] }>
  /** 上一级目录（根目录返回自身） */
  parent: (dir: string) => string
  /** 把用户输入的路径归一化（缺省原样返回） */
  normalize?: (dir: string) => string
  /** 输入框 / 面包屑里显示的路径（缺省原样返回；工作区把空串显示成 `/`） */
  display?: (dir: string) => string
}

export function SaveFileDialog({
  open,
  initialDir,
  defaultName,
  source = null,
  dirSource = null,
  onOpenChange,
  onSave,
  onSaved
}: {
  open: boolean
  /** 默认保存目录（当前浏览器所在目录 / 工作区相对目录为空串时是根） */
  initialDir: string
  defaultName: string
  source?: BrowserSource | null
  /** 工作区相对路径来源；优先于 `source` */
  dirSource?: SaveFileDirSource | null
  onOpenChange: (open: boolean) => void
  /** 写入目标文件；返回 `path` 表示成功，`error` 会显示在弹窗里 */
  onSave: (dir: string, name: string, overwrite: boolean) => Promise<SaveFileResult>
  /** 保存成功并关闭后回调（调用方据此刷新目录 / 关闭编辑器） */
  onSaved?: (path: string) => void
}): React.JSX.Element {
  const tr = useT()
  const [dir, setDir] = useState(initialDir)
  const [pathText, setPathText] = useState(initialDir)
  const [entries, setEntries] = useState<SaveFileDirEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [listingError, setListingError] = useState<string | null>(null)
  const [name, setName] = useState(defaultName)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** 同名冲突时要求再点一次保存（不弹第二层对话框） */
  const [overwriteTarget, setOverwriteTarget] = useState<string | null>(null)
  const [conflictTarget, setConflictTarget] = useState<string | null>(null)
  const seqRef = useRef(0)

  const formatDir = useCallback(
    (dir: string): string => (dirSource?.display ? dirSource.display(dir) : dir),
    [dirSource]
  )

  const load = useCallback(
    async (target: string, fallback: string): Promise<void> => {
      if (!source && !dirSource) {
        setListingError(tr('当前文件来源不可用'))
        return
      }
      const ticket = ++seqRef.current
      setLoading(true)
      setListingError(null)
      try {
        let result: { path: string; entries: SaveFileDirEntry[] }
        if (dirSource) {
          const raw = target.trim()
          const resolved = dirSource.normalize ? dirSource.normalize(raw) : raw
          const listing = await dirSource.list(resolved)
          result = {
            path: dirSource.normalize ? dirSource.normalize(listing.path) : listing.path,
            entries: listing.entries
          }
        } else {
          const resolved = target.trim() || (await source!.startPath())
          result = await source!.list(resolved)
        }
        if (seqRef.current !== ticket) return
        setEntries(result.entries)
        setDir(result.path)
        setPathText(formatDir(result.path))
      } catch (err) {
        if (seqRef.current !== ticket) return
        setListingError(tr('无法打开目录：{reason}', { reason: messageOf(err) }))
        setPathText(formatDir(fallback))
      } finally {
        if (seqRef.current === ticket) setLoading(false)
      }
    },
    [source, dirSource, formatDir]
  )

  useEffect(() => {
    if (!open) {
      seqRef.current += 1
      return
    }
    seqRef.current += 1
    setDir(initialDir)
    setPathText(formatDir(initialDir))
    setEntries([])
    setListingError(null)
    setName(defaultName)
    setError(null)
    setSaving(false)
    setOverwriteTarget(null)
    setConflictTarget(null)
    void load(initialDir, initialDir)
    return () => {
      seqRef.current += 1
    }
  }, [open, initialDir, defaultName, load, formatDir])

  const dirs = entries.filter(isBrowseDirectory).sort((a, b) => a.name.localeCompare(b.name))
  const trimmed = name.trim()
  const invalidName =
    !trimmed || /[\\/]/.test(trimmed) || trimmed === '.' || trimmed === '..'
  const collisionEntry = !invalidName ? entries.find((entry) => entry.name === trimmed) : undefined
  const folderCollision = !!collisionEntry && isBrowseDirectory(collisionEntry)
  const target = JSON.stringify([dir, trimmed])
  const fileCollision = (collisionEntry !== undefined && !folderCollision) || conflictTarget === target
  const overwriteArmed = overwriteTarget === target

  const parent = dirSource ? dirSource.parent(dir) : dirOf(dir)
  const canUp = trimSep(parent) !== trimSep(dir)

  const goUp = (): void => {
    if (canUp) void load(parent, dir)
  }
  const goToPath = (): void => {
    const next = pathText.trim()
    const normalized = dirSource?.normalize ? dirSource.normalize(next) : next
    if (!next || trimSep(normalized) === trimSep(dir)) return
    void load(next, dir)
  }

  const submit = async (): Promise<void> => {
    if ((!source && !dirSource) || invalidName || folderCollision || loading || saving) return
    if (fileCollision && !overwriteArmed) {
      setOverwriteTarget(target)
      return
    }
    setSaving(true)
    setError(null)
    try {
      const result = await onSave(dir, trimmed, fileCollision)
      if (!result.ok) {
        if (result.conflict) {
          setConflictTarget(target)
          setOverwriteTarget(target)
        }
        setError(result.error)
        setSaving(false)
        return
      }
      setSaving(false)
      onOpenChange(false)
      onSaved?.(result.path)
    } catch (err) {
      setError(messageOf(err))
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Save className="size-4" />
            {tr('另存为')}
          </DialogTitle>
          <DialogDescription>{tr('选择保存位置并输入文件名；确认前不会写入磁盘。')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="fm-save-dir">{tr('保存位置')}</Label>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="size-8 shrink-0"
                aria-label={tr('上一级')}
                title={tr('上一级')}
                disabled={!canUp || loading}
                onClick={goUp}
              >
                <ArrowUp className="size-4" />
              </Button>
              <Input
                variant="muted"
                id="fm-save-dir"
                value={pathText}
                spellCheck={false}
                onChange={(e) => setPathText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    goToPath()
                  }
                }}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 shrink-0 text-xs"
                disabled={loading || !pathText.trim()}
                onClick={goToPath}
              >
                {tr('前往')}
              </Button>
            </div>
            {listingError ? <p className="text-xs text-destructive">{listingError}</p> : null}
          </div>

          <div
            role="group"
            aria-label={tr('子文件夹')}
            className="max-h-44 overflow-auto rounded-md border border-border/70 bg-secondary/20 p-1"
          >
            {loading ? (
              <div className="flex items-center justify-center gap-2 p-3 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" />
                {tr('正在读取…')}
              </div>
            ) : dirs.length ? (
              dirs.map((entry) => (
                <button
                  key={entry.path}
                  type="button"
                  className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-background/80"
                  onClick={() => void load(entry.path, dir)}
                >
                  <LinkIcon entry={entry} inspect={dirSource ? undefined : source?.inspectLink}>
                    <Folder className="size-3.5 shrink-0 text-amber-500" />
                  </LinkIcon>
                  <span className="truncate">{entry.name}</span>
                </button>
              ))
            ) : (
              <p className="p-3 text-center text-xs text-muted-foreground">{tr('没有子文件夹')}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="fm-save-name">{tr('文件名')}</Label>
            <Input
              variant="muted"
              id="fm-save-name"
              autoFocus
              value={name}
              placeholder={tr('如 notes.md')}
              onChange={(e) => {
                setName(e.target.value)
                setOverwriteTarget(null)
                setConflictTarget(null)
                setError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submit()
              }}
            />
            {invalidName && trimmed ? (
              <p className="text-xs text-destructive">{tr('文件名不能包含路径分隔符，也不能是 . 或 ..')}</p>
            ) : null}
            {folderCollision ? (
              <p className="text-xs text-destructive">{tr('当前目录已有同名文件夹，请换一个名字。')}</p>
            ) : null}
            {fileCollision ? (
              <p className="text-xs text-amber-600">
                {overwriteArmed
                  ? tr('再次点击保存将覆盖同名文件。')
                  : tr('当前目录已有同名文件「{name}」，再次点击保存可覆盖。', { name: trimmed })}
              </p>
            ) : null}
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
        </div>

        <DialogFooter>
          <Button
            data-dialog-dismiss=""
            variant="ghost"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {tr('取消')}
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={(!source && !dirSource) || invalidName || folderCollision || loading || saving}
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {fileCollision && overwriteArmed ? tr('覆盖保存') : tr('保存')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
