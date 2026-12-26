/** 连接编辑弹窗：新增 / 修改共用 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Spinner } from '@fizz/ui/spinner'
import { Switch } from '@fizz/ui/switch'
import { Field, messageOf } from './shared'

  // -------------------------------------------------------------------------
  // 连接编辑弹窗（新增 / 修改共用）
  // -------------------------------------------------------------------------

export const EMPTY_CONN = {
    name: '',
    host: '127.0.0.1',
    port: '6379',
    username: '',
    password: '',
    db: '0',
    tls: false,
    timeoutMs: '10000'
  }

export function ConnDialog({ open, initial, rpc, notify, onClose, onSaved, t }) {
    const [form, setForm] = React.useState(EMPTY_CONN)
    const [busy, setBusy] = React.useState(false)
    const [error, setError] = React.useState('')

    // 每次打开都从 `initial` 重置：**别把上一次的残值带进来**（尤其是密码框）
    React.useEffect(() => {
      if (!open) return
      setError('')
      setForm(
        initial
          ? {
              name: initial.name,
              host: initial.host,
              port: String(initial.port),
              username: initial.username || '',
              // 密码不回传，这里只能是空的 = 「不改」
              password: '',
              db: String(initial.db),
              tls: Boolean(initial.tls),
              timeoutMs: String(initial.timeoutMs || 10000)
            }
          : EMPTY_CONN
      )
    }, [open, initial])

    const set = (key) => (event) =>
      setForm((prev) => ({
        ...prev,
        [key]: event.target ? event.target.value : event
      }))

    async function submit() {
      if (busy) return
      setBusy(true)
      setError('')
      try {
        await rpc('conns.save', {
          ...(initial ? { id: initial.id } : {}),
          name: form.name.trim(),
          host: form.host.trim(),
          port: Number(form.port) || 6379,
          username: form.username.trim(),
          // 留空 = 不改（服务端半按这个约定处理）
          password: form.password,
          db: Number(form.db) || 0,
          tls: form.tls,
          timeoutMs: Number(form.timeoutMs) || 10000
        })
        onSaved()
        onClose()
      } catch (err) {
        setError(t(messageOf(err)))
      } finally {
        setBusy(false)
      }
    }

    return (
      <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{initial ? t("修改连接") : t("新增连接")}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <Field label={t("名字")}>
              <Input variant="muted" value={form.name} onChange={set('name')} placeholder={t("本地开发")} autoFocus />
            </Field>
            <div className="flex gap-2">
              <div className="flex-1">
                <Field label={t("地址")}>
                  <Input variant="muted" value={form.host} onChange={set('host')} placeholder="127.0.0.1" />
                </Field>
              </div>
              <div className="w-24">
                <Field label={t("端口")}>
                  <Input variant="muted" value={form.port} onChange={set('port')} inputMode="numeric" />
                </Field>
              </div>
              <div className="w-20">
                <Field label="DB">
                  <Input variant="muted" value={form.db} onChange={set('db')} inputMode="numeric" />
                </Field>
              </div>
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <Field label={t("用户名")} hint={t("ACL 用户（没有就留空）")}>
                  <Input variant="muted" value={form.username} onChange={set('username')} placeholder="default" />
                </Field>
              </div>
              <div className="flex-1">
                <Field
                  label={t("密码")}
                  hint={initial && initial.hasPassword ? t("已设置，留空表示不改") : t("没有就留空")}
                >
                  <Input
                    variant="muted"
                    type="password"
                    value={form.password}
                    onChange={set('password')}
                    placeholder={initial && initial.hasPassword ? '••••••' : ''}
                  />
                </Field>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Switch checked={form.tls} onCheckedChange={(v) => set('tls')(v)} id="redis-tls" />
                <Label htmlFor="redis-tls" className="text-xs">
                  TLS
                </Label>
              </div>
              <div className="w-28">
                <Field label={t("超时(ms)")}>
                  <Input variant="muted" value={form.timeoutMs} onChange={set('timeoutMs')} inputMode="numeric" />
                </Field>
              </div>
            </div>
            {error ? <p className="text-xs text-red-500">{error}</p> : null}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" size="sm" disabled={busy}>{' '}{t("取消")}{' '}</Button>
            </DialogClose>
            <Button size="sm" disabled={busy} onClick={submit}>
              {busy ? <Spinner className="size-3.5" /> : null}{' '}{t("保存")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

