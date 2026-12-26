import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { HostIcon, errText } from './common'
import {
  bytesToBase64,
  emptyFormField,
  emptyHeader,
  isRowEnabled,
  tidyFormRows,
  tidyHeaderRows
} from './client-utils'
import type { ApiFormField, ApiHeaderPair } from '../shared/types'

// ---------- 通用键值表 ----------

function KeyValueTable({
  t,
  rows,
  onChange,
  keyPlaceholder = t("名称"),
  valuePlaceholder = t("值")
}: {
  t: (key: string, vars?: Record<string, string | number>) => string
  rows: ApiHeaderPair[]
  onChange: (rows: ApiHeaderPair[]) => void
  keyPlaceholder?: string
  valuePlaceholder?: string
}) {
  const list = rows.length ? rows : [emptyHeader()]
  const update = (next: ApiHeaderPair[]) => onChange(tidyHeaderRows(next))
  return (
    <div className="flex flex-col gap-1.5">
      {list.map((row, idx) => (
        <div key={idx} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="size-3.5 shrink-0 accent-primary"
            checked={isRowEnabled(row)}
            title={t("启用 / 停用")}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r)))
            }
          />
          <Input variant="muted"
            className="h-7 flex-1 font-mono text-xs"
            value={row.key}
            placeholder={keyPlaceholder}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
            }
          />
          <Input variant="muted"
            className="h-7 flex-1 font-mono text-xs"
            value={row.value}
            placeholder={valuePlaceholder}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
            }
          />
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("删除这一行")}
            onClick={() => update(list.filter((_, i) => i !== idx))}
          >
            <HostIcon name="X" className="size-3" />
          </Button>
        </div>
      ))}
    </div>
  )
}

function FormFieldTable({
  rows,
  onChange,
  ctx
}: {
  rows: ApiFormField[]
  onChange: (rows: ApiFormField[]) => void
  ctx: any
}) {
  const t = ctx.i18n.t
  const list = rows.length ? rows : [emptyFormField()]
  const update = (next: ApiFormField[]) => onChange(tidyFormRows(next))
  const pickFor = async (idx: number) => {
    try {
      const files = await ctx.pickFiles()
      const file = files?.[0]
      if (!file) return
      update(
        list.map((r, i) =>
          i === idx
            ? {
                ...r,
                isFile: true,
                fileName: file.name,
                value: file.name,
                dataBase64: bytesToBase64(file.data)
              }
            : r
        )
      )
    } catch (err) {
      ctx.notify.error(t("选择文件失败：") + errText(err))
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      {list.map((row, idx) => (
        <div key={idx} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="size-3.5 shrink-0 accent-primary"
            checked={isRowEnabled(row)}
            title={t("启用 / 停用")}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, enabled: e.target.checked } : r)))
            }
          />
          <Input variant="muted"
            className="h-7 w-36 shrink-0 font-mono text-xs"
            value={row.key}
            placeholder={t("字段名")}
            onChange={(e) =>
              update(list.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)))
            }
          />
          <Button
            size="xs"
            variant="outline"
            className="shrink-0"
            title={t("切换字段类型")}
            onClick={() =>
              update(
                list.map((r, i) =>
                  i === idx
                    ? r.isFile
                      ? { ...r, isFile: false, fileName: undefined, dataBase64: undefined }
                      : { ...r, isFile: true, value: '', fileName: undefined, dataBase64: undefined }
                    : r
                )
              )
            }
          >
            {row.isFile ? t("文件") : t("文本")}
          </Button>
          {row.isFile ? (
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              <Input variant="muted"
                className="h-7 flex-1 text-xs"
                value={row.fileName || row.value || ''}
                placeholder={t("未选择文件")}
                readOnly
              />
              <Button size="xs" variant="outline" className="shrink-0" onClick={() => void pickFor(idx)}>{' '}{t("选择文件")}{' '}</Button>
            </div>
          ) : (
            <Input variant="muted"
              className="h-7 flex-1 font-mono text-xs"
              value={row.value}
              placeholder={t("值")}
              onChange={(e) =>
                update(list.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)))
              }
            />
          )}
          <Button
            size="icon-xs"
            variant="ghost"
            title={t("删除这一行")}
            onClick={() => update(list.filter((_, i) => i !== idx))}
          >
            <HostIcon name="X" className="size-3" />
          </Button>
        </div>
      ))}
    </div>
  )
}

export { KeyValueTable, FormFieldTable }
