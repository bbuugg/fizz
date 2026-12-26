/** 文件面板正文层：每颗标签各持有一个实例，切换只改变可见性，关闭才回收。
 * 不能只给单个 activeTab 换 value，也不能按激活状态改 key —— 那会丢滚动、选区、撤销栈。
 * inactive 用 visibility 而非 display:none，保持 Monaco/iframe 的非零布局尺寸，避免滚动被夹到 0。
 */
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { OpenTab, DiffTab } from './files-panel-types'
import { FilesPanelFileBody } from './FilesPanelFileBody'

type SharedProps = Pick<ComponentProps<typeof FilesPanelFileBody>,
  'panelError' | 'source' | 'wordWrap' | 'onWordWrapChange' | 'lineNumbers' | 'reveal' | 'onInsertSnippet' | 'onZoom' | 'imageSource'>

export function FilesPanelBodies({ files, diffs, activeFilePath, activeDiffKey, renderDiffHeader, onOpenDiffFile, onChange, ...shared }: SharedProps & {
  files: readonly OpenTab[]
  diffs: readonly DiffTab[]
  activeFilePath: string | null
  activeDiffKey: string | null
  renderDiffHeader?: (tab: DiffTab) => ReactNode
  onOpenDiffFile?: (tab: DiffTab, line: number) => void
  onChange: (path: string, content: string) => void
}) {
  const slots = [
    ...files.map((file) => ({
      key: JSON.stringify(['file', file.path]), file, diff: null as DiffTab | null,
      active: !activeDiffKey && activeFilePath === file.path,
    })),
    ...diffs.map((diff) => ({
      key: JSON.stringify(['diff', diff.key]), file: null as OpenTab | null, diff,
      active: activeDiffKey === diff.key,
    })),
  ]
  if (slots.length === 0) return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <FilesPanelFileBody {...shared} activeTab={null} diffTab={null} fileName={null} onChange={() => {}} />
    </div>
  )
  return (
    <div className="relative min-h-0 flex-1">
      {slots.map(({ key, file, diff, active }) => (
        <div key={key} data-file-body={key} inert={!active} aria-hidden={!active}
          className={cn('absolute inset-0 flex min-h-0 min-w-0 flex-col', !active && 'invisible pointer-events-none')}>
          <FilesPanelFileBody
            {...shared}
            activeTab={file}
            diffTab={diff}
            fileName={file ? file.draft?.name ?? file.path.split('/').pop() ?? file.path : null}
            panelError={active ? shared.panelError ?? file?.error ?? null : file?.error ?? null}
            diffHeaderStart={active && diff ? renderDiffHeader?.(diff) : undefined}
            onOpenInFiles={diff && !diff.deleted && onOpenDiffFile ? (line) => onOpenDiffFile(diff, line) : undefined}
            reveal={active ? shared.reveal : undefined}
            onChange={(content) => { if (file) onChange(file.path, content) }}
          />
        </div>
      ))}
    </div>
  )
}
