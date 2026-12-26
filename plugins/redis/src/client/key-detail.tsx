/** 单个 key 的详情：按类型预览、保存 / 重命名 / 过期 / 删除 */
import * as React from 'react'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Spinner } from '@fizz/ui/spinner'
import { Textarea } from '@fizz/ui/textarea'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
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
        <div className="flex flex-col items-start gap-2 p-3">
          <div className="flex gap-1">
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => void load()}>{' '}{t("重试")}{' '}</Button>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={onClosed}>{' '}{t("返回列表")}{' '}</Button>
          </div>
        </div>
      )
    }
    if (!detail) {
      return (
        <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />{' '}{t("读取中…")}{' '}</div>
      )
    }

    const payload = detail.payload || { kind: 'other' }
    const entries = payload.entries || []
    const editable = Boolean(payload.editable)

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 flex-col gap-1.5 border-b px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-medium" title={name}>
              {name}
            </span>
            <Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">
              {detail.type}
            </Badge>
            <Badge variant="outline" className="shrink-0 px-1.5 py-0 text-[10px]">
              TTL {ttlLabel(detail.ttl, t)}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-[11px]"
              disabled={busy}
              onClick={() => {
                setNewName(name)
                setRenaming(true)
              }}
            >{' '}{t("重命名")}{' '}</Button>
            {[3600, 86400].map((seconds) => (
              <Button
                key={seconds}
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[11px]"
                disabled={busy}
                onClick={() =>
                  run(
                    () => rpc('key.expire', { conn: conn.id, key: name, ttl: seconds }),
                    t("过期设为 {ttl}", { ttl: ttlLabel(seconds, t) })
                  )
                }
              >
                {seconds === 3600 ? t("1 小时") : t("1 天")}
              </Button>
            ))}
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-[11px]"
              disabled={busy}
              onClick={() =>
                run(() => rpc('key.expire', { conn: conn.id, key: name, ttl: 0 }), t("已设为永久"))
              }
            >{' '}{t("永久")}{' '}</Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-[11px] text-red-500"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >{' '}{t("删除")}{' '}</Button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-3">
          {payload.kind === 'string' ? (
            <div className="flex h-full flex-col gap-2">
              <Textarea
                variant="muted"
                value={draft}
                readOnly={!editable}
                className="min-h-32 flex-1 font-mono text-xs"
                onChange={(event) => setDraft(event.target.value)}
              />
              <div className="flex items-center justify-between gap-2">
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
                  >{' '}{t("保存")}{' '}</Button>
                ) : null}
              </div>
            </div>
          ) : payload.kind === 'other' ? (
            <p className="text-xs text-muted-foreground">{t("这个类型的值不支持预览。")}</p>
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
              <ul className="flex flex-col gap-1">
                {entries.map((item) => (
                  <li
                    key={item.id}
                    className="group flex items-start gap-2 rounded border px-2 py-1.5 hover:bg-accent"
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
                      <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-[11px]"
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
                        >{' '}{t("修改")}{' '}</Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title={t("删除")}
                          aria-label={t("删除")}
                          disabled={busy}
                          onClick={() =>
                            run(() =>
                              rpc('entry.remove', {
                                conn: conn.id,
                                type: payload.kind,
                                key: name,
                                entry: item.id
                              })
                            )
                          }
                        >
                          <Icon name="Trash2" className="size-3" />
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

