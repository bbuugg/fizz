/** 文件标签工具栏的纯决策，避免文件 / 工作区 diff / 提交快照混用同一条刷新路径。 */
import { isEditable, type PreviewKind } from '@fizz/agent-kit/shared/lib/preview'

/** 工具跟正文形态走：渲染后的 Markdown/HTML/SVG 没有源码行号，预览不可保存。 */
export function fileTextActionVisibility(
  kind: PreviewKind | null | undefined,
  viewMode: 'preview' | 'edit',
  editable: boolean,
): { textControls: boolean; save: boolean } {
  const text = isEditable(kind)
  return {
    textControls: text && (kind === null || viewMode === 'edit'),
    save: text && editable && viewMode === 'edit',
  }
}

export function documentReloadTarget(
  diff: { commit?: { hash: string } } | undefined
): 'file' | 'diff' | null {
  return diff ? (diff.commit ? null : 'diff') : 'file'
}

/** 来源声明了定位方法不代表文件在本机：SSH 工作区必须由下载接位。 */
export function fileTransferActions(
  available: { reveal: boolean; download: boolean; hostReveal: boolean },
  remoteWorkspace: boolean
): { reveal: boolean; download: boolean } {
  const reveal = !remoteWorkspace && available.reveal && available.hostReveal
  return { reveal, download: available.download && !reveal }
}
