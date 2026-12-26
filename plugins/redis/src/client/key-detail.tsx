/** 单个 key 的详情：按类型预览、保存 / 重命名 / 过期 / 删除 */
import * as React from 'react'
import { Badge } from '@fizz/ui/badge'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle
} from '@fizz/ui/alert-dialog'
import { Button } from '@fizz/ui/button'
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Spinner } from '@fizz/ui/spinner'
import { Textarea } from '@fizz/ui/textarea'
import { ArrowLeft, Clock3, KeyRound, Pencil, Save, Trash2 } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Field, Icon, messageOf, ttlLabel } from './shared'
import { EntryDialog, fieldsFor } from './key-entry-dialog'

export function KeyDetail({ rpc, notify, conn, name, nonce, onChanged, onClosed, t }) {
    const [detail, setDetail] = React.useState(null)
    const [loadFailed, setLoadFailed] = React.useState(false)
    const [busy, setBusy] = React.useState(false)
    const [draft, setDraft] = React.useState('')
    const [entryDialog, setEntryDialog] = React.useState(null)
    const [renaming, setRenaming] = React.useState(false)
    const [newName, setNewName] = React.useState('')
    const [confirmDelete, setConfirmDelete] = React.useState(false)
    const [removingEntry, setRemovingEntry] = React.useState(null)
    const valueId = React.useId()

    const load = React.useCallback(async () => {
      try {
        const res = await rpc('key.detail', { conn: conn.id, key: name })
        setDetail(res)
        setDraft(res.payload && res.payload.kind === 'string' ? res.payload.text : '')
        setLoadFailed(false)
      } catch (err) {
        setLoadFailed(true)
        notify.error(t(messageOf(err)))
      }
    }, [rpc, conn.id, name])

    React.useEffect(() => {
      void load()
    }, [load, nonce])

    /** 改完统一走这里：重新拉详情 + 通知父层「列表也该刷新了」 */
    async function run(action, okText) {
      setBusy(true)
      try {
        await action()
        await load()
        onChanged()
        if (okText) notify.success(okText)
        return true
      } catch (err) {
        notify.error(t(messageOf(err)))
        return false
      } finally {
        setBusy(false)
      }
    }

    if (loadFailed) {
      return (
        <div className="rd-empty">
          <KeyRound aria-hidden className="size-6" />
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()}>{t('重试')}</Button>
            <Button variant="bare" size="sm" onClick={onClosed}>{t('返回列表')}</Button>
          </div>
        </div>
      )
    }
    if (!detail) {
      return (
        <div className="rd-empty" role="status">
          <Spinner className="size-5" />{t('读取中…')}
        </div>
      )
    }

    const payload = detail.payload || { kind: 'other' }
    const entries = payload.entries || []
    const editable = Boolean(payload.editable)

    return (
      <div className="rd-detail">
        <header className="rd-detail-header">
          <div className="rd-detail-title-row">
            <Button autoFocus variant="bare" size="icon-sm" title={t('返回列表')} aria-label={t('返回列表')} onClick={onClosed}>
              <ArrowLeft aria-hidden />
            </Button>
            <h2 title={name}>{name}</h2>
            <Badge variant="secondary" className="font-mono text-xs">{detail.type}</Badge>
          </div>
          <div className="rd-detail-toolbar">
            <span className="rd-ttl"><Clock3 aria-hidden />TTL <strong>{ttlLabel(detail.ttl, t)}</strong></span>
            <div className="rd-detail-actions">
              <Select value={null} disabled={busy} onValueChange={value => {
                const ttl = Number(value)
                void run(() => rpc('key.expire', { conn: conn.id, key: name, ttl }),
                  ttl === 0 ? t('已设为永久') : t('过期设为 {ttl}', { ttl: ttlLabel(ttl, t) }))
              }}>
                <SelectTrigger variant="muted" className="h-7 w-28 text-xs" aria-label={t('设置过期时间')}>
                  <SelectValue placeholder={t('设置过期时间')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="3600">{t('1 小时')}</SelectItem>
                  <SelectItem value="86400">{t('1 天')}</SelectItem>
                  <SelectItem value="0">{t('永久')}</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="bare" size="icon-sm" disabled={busy} title={t('重命名')} aria-label={t('重命名')}
                onClick={() => { setNewName(name); setRenaming(true) }}><Pencil aria-hidden /></Button>
              <Button variant="bare" size="icon-sm" disabled={busy} title={t('删除')} aria-label={t('删除')}
                onClick={() => setConfirmDelete(true)}><Trash2 aria-hidden /></Button>
            </div>
          </div>
        </header>

        <div className="rd-value-area">
          {payload.kind === 'string' ? (
            <div className="rd-string-editor">
              <div className="rd-value-label"><label htmlFor={valueId}>{t('值')}</label><span>{editable ? t('可编辑') : t('只读')}</span></div>
              <Textarea
                id={valueId}
                variant="muted"
                value={draft}
                readOnly={!editable}
                className="rd-value-input"
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className="rd-value-footer">
                <span className="text-[11px] text-muted-foreground">
                  {t("{bytes} 字节{extra}", { bytes: payload.bytes, extra: payload.binary ? ` ${t("（二进制，只读）")}` : '' })}
                </span>
                {editable ? (
                  <Button
                    size="sm"
                    className="h-7 text-xs"
                    disabled={busy || draft === payload.text}
                    onClick={() =>
                      run(() => rpc('key.set', { conn: conn.id, key: name, value: draft }), t("已保存"))
                    }
                  ><Save aria-hidden />{t('保存')}</Button>
                ) : null}
              </div>
            </div>
          ) : payload.kind === 'other' ? (
            <div className="rd-list-empty"><KeyRound aria-hidden /><p>{t('这个类型的值不支持预览。')}</p></div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {t("{total} 条{extra}", { total: payload.total, extra: payload.total > entries.length ? ` ${t("，只显示前 {length} 条", { length: entries.length })}` : '' })}
                </span>
                {editable ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                    disabled={busy}
                    onClick={() =>
                      setEntryDialog({
                        mode: 'add',
                        title: t("新增条目"),
                        fields: fieldsFor(payload.kind, t),
                        values: {}
                      })
                    }
                  >
                    <Icon name="Plus" className="size-3.5" />{' '}{t("新增")}{' '}</Button>
                ) : null}
              </div>
              <ul className="rd-entries">
                {entries.map((item) => (
                  <li
                    key={item.id}
                    className="rd-entry"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-xs" title={item.label}>
                        {item.label}
                      </div>
                      {item.detail !== undefined ? (
                        <div className="truncate font-mono text-[11px] text-muted-foreground" title={item.detail}>
                          {item.detail}
                        </div>
                      ) : null}
                    </div>
                    {editable ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          variant="bare"
                          size="icon-sm"
                          title={t('修改')}
                          aria-label={t('修改')}
                          disabled={busy}
                          onClick={async () => {
                            try {
                              const res = await rpc('entry.get', {
                                conn: conn.id,
                                type: payload.kind,
                                key: name,
                                entry: item.id
                              })
                              setEntryDialog({
                                mode: 'edit',
                                title: t("修改条目"),
                                fields: res.fields || fieldsFor(payload.kind, t),
                                values: res.values || {},
                                entry: item.id
                              })
                            } catch (err) {
                              notify.error(t(messageOf(err)))
                            }
                          }}
                        ><Pencil aria-hidden /></Button>
                        <Button
                          variant="bare"
                          size="icon-sm"
                          title={t("删除")}
                          aria-label={t("删除")}
                          disabled={busy}
                          onClick={() => setRemovingEntry(item)}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <EntryDialog
          t={t}
          open={Boolean(entryDialog)}
          title={entryDialog ? entryDialog.title : ''}
          fields={entryDialog ? entryDialog.fields : []}
          values={entryDialog ? entryDialog.values : {}}
          busy={busy}
          onClose={() => setEntryDialog(null)}
          onSubmit={async (form) => {
            const current = entryDialog
            if (!current) return
            const ok = await run(() =>
              rpc(current.mode === 'add' ? 'entry.add' : 'entry.save', {
                conn: conn.id,
                type: payload.kind,
                key: name,
                ...(current.entry !== undefined ? { entry: current.entry } : {}),
                args: form
              })
            )
            if (ok) setEntryDialog(null)
          }}
        />

        <AlertDialog open={removingEntry !== null} onOpenChange={next => {
          if (!next && !busy) setRemovingEntry(null)
        }}>
          <AlertDialogContent className="sm:max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle>{t('删除这个条目？')}</AlertDialogTitle>
              <AlertDialogDescription className="whitespace-pre-wrap wrap-anywhere">
                {t('将从「{key}」中删除以下条目。此操作无法撤销。', { key: name })}
                <span className="mt-2 block font-mono text-foreground">{removingEntry?.label}</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel autoFocus disabled={busy}>{t('取消')}</AlertDialogCancel>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={async () => {
                  if (!removingEntry || busy) return
                  const ok = await run(() => rpc('entry.remove', {
                    conn: conn.id,
                    type: payload.kind,
                    key: name,
                    entry: removingEntry.id
                  }), t('已删除'))
                  if (ok) setRemovingEntry(null)
                }}
              >
                {busy && <Spinner className="size-3.5" />}{t('删除')}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* 重命名：不做行内编辑（key 名很长，行内一改整行就跳） */}
        <Dialog open={renaming} onOpenChange={(next) => (next ? undefined : setRenaming(false))}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("重命名")}</DialogTitle>
            </DialogHeader>
            <Field label={t("新名字")} hint={t("目标已存在时 Redis 会直接报错，不会覆盖")}>
              <Input
                variant="muted"
                value={newName}
                autoFocus
                className="font-mono text-xs"
                onChange={(event) => setNewName(event.target.value)}
              />
            </Field>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setRenaming(false)}>{' '}{t("取消")}{' '}</Button>
              <Button
                size="sm"
                disabled={busy || !newName.trim() || newName === name}
                onClick={async () => {
                  const ok = await run(
                    () => rpc('key.rename', { conn: conn.id, key: name, to: newName.trim() }),
                    t("已重命名")
                  )
                  if (ok) {
                    setRenaming(false)
                    onClosed()
                  }
                }}
              >{' '}{t("确定")}{' '}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={confirmDelete} onOpenChange={(next) => (next ? undefined : setConfirmDelete(false))}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t("删除这个 key？")}</DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{name}</span>{' '}{t("会连同内容一起删掉，取消就什么都没有发生。")}{' '}</p>
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>{' '}{t("取消")}{' '}</Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  const ok = await run(
                    () => rpc('key.remove', { conn: conn.id, key: name }),
                    t("已删除")
                  )
                  if (ok) {
                    setConfirmDelete(false)
                    onClosed()
                  }
                }}
              >{' '}{t("删除")}{' '}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    )
  }

