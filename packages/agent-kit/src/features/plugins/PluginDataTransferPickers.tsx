/**
 * 插件数据导入导出弹窗里的纯展示片段：数据集勾选行、导出勾选与导入预览 / 结果。
 * 状态与 API 调用归 `PluginDataTransferDialog`，这里只负责渲染。
 */
import type { ReactNode } from 'react'
import { Loader2, Upload } from 'lucide-react'
import type { PluginDataImportResultItem, PluginDataInspectResult, PluginDataTransferDeclaration } from '@fizz/plugin/plugin-data'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  summarizeImportResult,
  type ImportResultLabels
} from '@fizz/agent-kit/shared/lib/plugin-data-transfer'

export interface PendingBundle {
  fileName: string
  dataBase64: string
  inspected: PluginDataInspectResult
}

function DatasetCheckRow({
  htmlFor,
  checked,
  disabled,
  onCheckedChange,
  title,
  description,
  footer
}: {
  htmlFor?: string
  checked: boolean
  disabled?: boolean
  onCheckedChange: (checked: boolean) => void
  title: ReactNode
  description?: ReactNode
  footer?: ReactNode
}) {
  return (
    <label htmlFor={htmlFor} className="flex cursor-pointer items-start gap-3 rounded-md border p-3">
      <Checkbox
        id={htmlFor}
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <span className="min-w-0 text-sm">
        <span className="block text-foreground">{title}</span>
        {description ? <span className="block text-muted-foreground">{description}</span> : null}
        {footer}
      </span>
    </label>
  )
}

export function ExportPicker({
  exportable,
  selected,
  busy,
  idPrefix,
  onToggle,
  emptyText
}: {
  exportable: PluginDataTransferDeclaration[]
  selected: string[]
  busy: boolean
  idPrefix: string
  onToggle: (id: string, checked: boolean) => void
  emptyText: string
}) {
  const t = useT()
  return (
    <fieldset disabled={busy} className="space-y-2">
      <legend className="sr-only">{t('选择要导出的数据集')}</legend>
      {exportable.length === 0 ? (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        exportable.map((item) => (
          <DatasetCheckRow
            key={item.id}
            htmlFor={`${idPrefix}-${item.id}`}
            checked={selected.includes(item.id)}
            onCheckedChange={(checked) => onToggle(item.id, checked)}
            title={item.title}
            description={item.description}
          />
        ))
      )}
    </fieldset>
  )
}

export function ImportPicker({
  bundle,
  declarations,
  importable,
  selected,
  results,
  busy,
  idPrefix,
  onToggle,
  onPick,
  titleOf,
  resultLabels
}: {
  bundle: PendingBundle | null
  declarations: PluginDataTransferDeclaration[]
  importable: Set<string>
  selected: string[]
  results: PluginDataImportResultItem[] | null
  busy: boolean
  idPrefix: string
  onToggle: (id: string, checked: boolean) => void
  onPick: () => void
  titleOf: (item: { id: string; title?: string }) => string
  resultLabels: ImportResultLabels
}) {
  const t = useT()
  if (!bundle) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          {t('选择一个 .json 数据文件。只接受当前插件导出的数据包。')}
        </p>
        <Button variant="outline" disabled={busy} onClick={onPick}>
          {busy ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <Upload className="size-4" />}
          {t('选择数据包…')}
        </Button>
      </div>
    )
  }
  return (
    <div className="space-y-3">
      <p className="text-xs break-all text-muted-foreground">
        {t('数据包：{name}', { name: bundle.fileName })}
      </p>
      <fieldset disabled={busy} className="space-y-2">
        <legend className="sr-only">{t('选择要导入的数据集')}</legend>
        {bundle.inspected.datasets.map((dataset) => {
          const declaration = declarations.find((item) => item.id === dataset.id)
          const supported = importable.has(dataset.id)
          const meta = [
            dataset.itemCount !== undefined ? t('{count} 条', { count: dataset.itemCount }) : '',
            dataset.summary ?? ''
          ].filter(Boolean).join(' · ')
          return (
            <DatasetCheckRow
              key={dataset.id}
              htmlFor={`${idPrefix}-import-${dataset.id}`}
              checked={supported && selected.includes(dataset.id)}
              disabled={!supported || busy}
              onCheckedChange={(checked) => onToggle(dataset.id, checked)}
              title={declaration?.title ?? dataset.title ?? dataset.id}
              description={meta}
              footer={!supported ? (
                <span className="block text-xs text-muted-foreground">
                  {declaration ? t('当前插件不支持导入此数据集') : t('当前插件未声明此数据集')}
                </span>
              ) : null}
            />
          )
        })}
      </fieldset>
      <Button variant="outline" size="sm" disabled={busy} onClick={onPick}>
        {t('重新选择数据包…')}
      </Button>
      {results ? (
        <div role="status" className="space-y-1 rounded-md border border-border/60 p-3 text-xs">
          {results.map((item) => (
            <p key={item.id} className={item.error ? 'text-destructive' : 'text-muted-foreground'}>
              {titleOf(item)}：{summarizeImportResult(item, resultLabels)}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  )
}
