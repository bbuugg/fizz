/**
 * 插件数据导入导出弹窗：勾选导出、选择数据包预览后导入；状态与 API 调用都在这里。
 */
import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Download, Loader2, Upload } from 'lucide-react'
import type { PluginDataImportResultItem, PluginDataTransferDeclaration } from '@fizz/plugin/plugin-data'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { triggerBlobDownload } from '@fizz/agent-client/download-file'
import { base64ToBytes, pickFileBase64 } from '@fizz/agent-kit/shared/lib/pick-file'
import type { AgentApi } from '@fizz/agent-client/api'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  importableDatasetIds,
  summarizeImportResult,
  type ImportResultLabels
} from '@fizz/agent-kit/shared/lib/plugin-data-transfer'
import { ExportPicker, ImportPicker, type PendingBundle } from './PluginDataTransferPickers'

export type PluginDataTransferMode = 'export' | 'import' | null

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export function PluginDataTransferDialog({
  api,
  mode,
  pluginId,
  declarations,
  onClose
}: {
  api: AgentApi
  mode: PluginDataTransferMode
  pluginId: string
  declarations: PluginDataTransferDeclaration[]
  onClose: () => void
}) {
  const t = useT()
  const idPrefix = useId()
  const [selected, setSelected] = useState<string[]>([])
  const [bundle, setBundle] = useState<PendingBundle | null>(null)
  const [results, setResults] = useState<PluginDataImportResultItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const exporting = mode === 'export'
  const exportable = declarations.filter((item) => item.direction !== 'import')
  const importable = importableDatasetIds(declarations)
  const titleOf = (item: { id: string; title?: string }): string =>
    declarations.find((declaration) => declaration.id === item.id)?.title ?? item.title ?? item.id
  const resultLabels: ImportResultLabels = {
    added: t('新增'),
    updated: t('覆盖'),
    skipped: t('跳过'),
    done: t('已完成')
  }

  useEffect(() => {
    if (mode === null) return
    setSelected(mode === 'export' ? declarations.filter((item) => item.direction !== 'import').map((item) => item.id) : [])
    setBundle(null)
    setResults(null)
    setBusy(false)
    submitting.current = false
    // 只在打开 / 切换模式时重置；声明对象由上层每次渲染新建，不能进依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, pluginId])

  const close = (): void => {
    if (submitting.current) return
    onClose()
  }

  const toggle = (id: string, checked: boolean): void => {
    setSelected((previous) =>
      checked ? (previous.includes(id) ? previous : [...previous, id]) : previous.filter((item) => item !== id)
    )
  }

  const handleExport = async (): Promise<void> => {
    if (!selected.length || submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const result = await api.exportPluginData(pluginId, selected)
      const bytes = base64ToBytes(result.dataBase64)
      triggerBlobDownload(new Blob([bytes as BlobPart], { type: result.mime }), result.fileName)
      const parts = result.datasets.map((item) => {
        const title = titleOf(item)
        return item.itemCount !== undefined ? `${title} ${item.itemCount} 条` : title
      })
      toast.success(t('已导出数据：{items}', { items: parts.join('、') }))
      onClose()
    } catch (err) {
      toast.error(t('导出失败：{message}', { message: messageOf(err) }))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const handlePick = async (): Promise<void> => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const file = await pickFileBase64('.json,application/json')
      if (!file) return
      const inspected = await api.inspectPluginData(pluginId, {
        dataBase64: file.dataBase64,
        fileName: file.name
      })
      setBundle({ fileName: file.name, dataBase64: file.dataBase64, inspected })
      setResults(null)
      setSelected(inspected.datasets.filter((item) => importable.has(item.id)).map((item) => item.id))
    } catch (err) {
      toast.error(t('读取数据包失败：{message}', { message: messageOf(err) }))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const handleImport = async (): Promise<void> => {
    if (!bundle || !selected.length || submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const result = await api.applyPluginData(pluginId, {
        dataBase64: bundle.dataBase64,
        datasets: selected
      })
      setResults(result.results)
      const failed = result.results.filter((item) => item.error)
      const summary = result.results
        .map((item) => `${titleOf(item)} ${summarizeImportResult(item, resultLabels)}`)
        .join('；')
      if (failed.length) {
        toast.error(t('部分数据集导入失败：{summary}', { summary }))
      } else {
        toast.success(t('导入完成：{summary}', { summary }))
        onClose()
      }
    } catch (err) {
      toast.error(t('导入失败：{message}', { message: messageOf(err) }))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const canSubmit = exporting ? selected.length > 0 : Boolean(bundle) && selected.length > 0

  return (
    <Dialog open={mode !== null} onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {exporting ? <Download className="size-4" /> : <Upload className="size-4" />}
            {exporting ? t('导出插件数据') : t('导入插件数据')}
          </DialogTitle>
          <DialogDescription>
            {exporting
              ? t('勾选要导出的数据集，下载为本插件的 JSON 数据文件。')
              : t('选择之前导出的插件数据文件，预览后勾选要导入的数据集。')}
          </DialogDescription>
        </DialogHeader>

        {exporting ? (
          <ExportPicker
            exportable={exportable}
            selected={selected}
            busy={busy}
            idPrefix={idPrefix}
            onToggle={toggle}
            emptyText={t('这个插件没有可导出的数据集')}
          />
        ) : (
          <ImportPicker
            bundle={bundle}
            declarations={declarations}
            importable={importable}
            selected={selected}
            results={results}
            busy={busy}
            idPrefix={idPrefix}
            onToggle={toggle}
            onPick={() => void handlePick()}
            titleOf={titleOf}
            resultLabels={resultLabels}
          />
        )}

        {busy ? (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            {exporting ? t('正在导出…') : bundle ? t('正在处理…') : t('正在读取…')}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {t('取消')}
          </Button>
          {exporting ? (
            <Button disabled={busy || !canSubmit} onClick={() => void handleExport()}>
              {t('导出所选数据')}
            </Button>
          ) : (
            <Button disabled={busy || !canSubmit} onClick={() => void handleImport()}>
              {t('导入所选数据')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
