/** 集合 / 哈希条目的新增与编辑弹窗 */
import * as React from 'react'
import { Button } from '@fizz/ui/button'
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Spinner } from '@fizz/ui/spinner'
import { Textarea } from '@fizz/ui/textarea'
import { Field } from './shared'

export function fieldsFor(kind, t) {
    if (kind === 'hash')
      return [
        { id: 'field', label: t("字段") },
        { id: 'value', label: t("值"), multiline: true }
      ]
    if (kind === 'list') return [{ id: 'value', label: t("元素值"), multiline: true }]
    if (kind === 'set') return [{ id: 'member', label: t("成员") }]
    if (kind === 'zset')
      return [
        { id: 'member', label: t("成员") },
        { id: 'score', label: t("分数") }
      ]
    return []
  }

export function EntryDialog({ open, title, fields, values, busy, error, onClose, onSubmit, t }) {
    const [form, setForm] = React.useState({})
    React.useEffect(() => {
      if (open) setForm({ ...values })
    }, [open, values])

    return (
      <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto">
            {fields.map((field) =>
              field.multiline ? (
                <Field key={field.id} label={t(field.label)}>
                  <Textarea
                    variant="muted"
                    value={form[field.id] || ''}
                    autoFocus
                    className="min-h-24 font-mono text-xs"
                    onChange={(event) => setForm((prev) => ({ ...prev, [field.id]: event.target.value }))}
                  />
                </Field>
              ) : (
                <Field key={field.id} label={t(field.label)}>
                  <Input
                    variant="muted"
                    value={form[field.id] || ''}
                    autoFocus={field.id === fields[0].id}
                    className="font-mono text-xs"
                    onChange={(event) => setForm((prev) => ({ ...prev, [field.id]: event.target.value }))}
                  />
                </Field>
              )
            )}
            {error ? <p className="text-xs text-red-500">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="ghost" size="sm" disabled={busy} onClick={onClose}>{' '}{t("取消")}{' '}</Button>
            <Button size="sm" disabled={busy} onClick={() => onSubmit(form)}>
              {busy ? <Spinner className="size-3.5" /> : null}{' '}{t("保存")}{' '}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

