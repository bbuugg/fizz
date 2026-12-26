/** 预览 / 编辑操作固定放在模式切换左侧，但只按正文类型和模式显示适用的按钮。 */
import { Hash, Loader2, Save, WrapText } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { setLineNumbers, setWordWrap } from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import type { PreviewKind } from '@fizz/agent-kit/shared/lib/preview'
import { fileTextActionVisibility } from './file-document-actions'

export function FileTextActions({ kind, viewMode, editable, lineNumbers, wordWrap, saving = false, saveDisabled, onSave }: {
  kind: PreviewKind | null | undefined
  viewMode: 'preview' | 'edit'
  editable: boolean
  lineNumbers: boolean
  wordWrap: 'on' | 'off'
  saving?: boolean
  saveDisabled: boolean
  onSave: () => void
}) {
  const t = useT()
  const { textControls, save } = fileTextActionVisibility(kind, viewMode, editable)
  if (!textControls && !save) return null
  return (
    <div data-file-text-actions className="flex shrink-0 items-center gap-0.5">
      {textControls && (
        <>
          <IconTip label={lineNumbers ? t('隐藏行号') : t('显示行号')}>
            <Button type="button" size="icon-sm" variant="ghost"
              className={cn('size-7!', lineNumbers ? 'text-primary' : 'text-muted-foreground')}
              aria-label={t('切换行号')} aria-pressed={lineNumbers} onClick={() => setLineNumbers(!lineNumbers)}>
              <Hash />
            </Button>
          </IconTip>
          <IconTip label={wordWrap === 'on' ? t('关闭自动换行（Alt+Z）') : t('开启自动换行（Alt+Z）')}>
            <Button type="button" size="icon-sm" variant="ghost"
              className={cn('size-7!', wordWrap === 'on' ? 'text-primary' : 'text-muted-foreground')}
              aria-label={t('切换自动换行')} aria-pressed={wordWrap === 'on'}
              onClick={() => setWordWrap(wordWrap === 'on' ? 'off' : 'on')}>
              <WrapText />
            </Button>
          </IconTip>
        </>
      )}
      {save && (
        <IconTip label={t('保存')}>
          <Button type="button" size="icon-sm" variant="ghost"
            className={cn('size-7!', !saveDisabled ? 'text-primary' : 'text-muted-foreground')}
            aria-label={t('保存')} disabled={saveDisabled || saving} onClick={onSave}>
            {saving ? <Loader2 className="animate-spin" /> : <Save />}
          </Button>
        </IconTip>
      )}
    </div>
  )
}
