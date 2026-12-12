/**
 * 共享浏览器的**内部拖拽**：拖条目到文件夹 / 面包屑上 = 移动（Ctrl / Alt = 复制）。
 *
 * ## 两条不能丢的判定
 *
 * 1. **自定义 MIME**：`dragover` 里必须能区分「从系统拖文件进来（上传）」与「拖着自己
 *    列表里的条目移动」—— 前者 `types` 里有 `Files`，后者没有。只靠 `text/plain` 分不出来。
 * 2. **payload 带 `sourceKey`**：主区域标签不卸载（隐藏而已），本地与 SFTP 面板会同时
 *    活着。只认 MIME 的话，把本地条目拖进隐藏的 SFTP 面板会被当成远端内部拖动；
 *    这里校验来源一致才接受。
 */
import { useCallback, useRef, useState, type DragEvent } from 'react'
import { isInsideDir } from '@fizz/agent-kit/features/file-browser/paths'

export const BROWSER_DRAG_MIME = 'application/x-fizz-browser-paths'

interface DragPayload {
  sourceKey: string
  paths: string[]
}

export interface BrowserDragController {
  /** 是否正在拖自己的条目（用于把被拖的行画淡） */
  dragging: boolean
  /** 正在拖的路径（dragover 里要立刻读到，state 会晚一帧） */
  dragPathsRef: React.MutableRefObject<string[]>
  /** 当前高亮的落点目录 */
  dropPath: string | null
  onItemDragStart: (paths: string[], event: DragEvent) => void
  resetDrag: () => void
  /** 只清掉某个落点的高亮（拖离文件夹/面包屑时用，不打断整次拖动） */
  clearDropPath: (dir: string) => void
  folderDropProps: (entry: { path: string; isDir: boolean }) => Record<string, unknown>
  onDirDragOver: (dir: string, event: DragEvent) => void
  onDirDrop: (dir: string, event: DragEvent) => void
}

export function useBrowserDrag(
  sourceKey: string,
  transfer: (paths: string[], destDir: string, op: 'copy' | 'move') => void
): BrowserDragController {
  const dragSourceRef = useRef<string | null>(null)
  const dragPathsRef = useRef<string[]>([])
  const [dragging, setDragging] = useState(false)
  const [dropPath, setDropPath] = useState<string | null>(null)

  const resetDrag = useCallback(() => {
    dragSourceRef.current = null
    dragPathsRef.current = []
    setDragging(false)
    setDropPath(null)
  }, [])

  const clearDropPath = useCallback((dir: string) => {
    setDropPath((prev) => (prev === dir ? null : prev))
  }, [])

  const onItemDragStart = useCallback(
    (paths: string[], event: DragEvent) => {
      if (!paths.length) {
        event.preventDefault()
        return
      }
      dragSourceRef.current = sourceKey
      dragPathsRef.current = paths
      event.dataTransfer.effectAllowed = 'copyMove'
      // Firefox 必须 setData 才会真的开始拖；自定义类型是「这是内部拖动」的标记
      const payload: DragPayload = { sourceKey, paths }
      event.dataTransfer.setData(BROWSER_DRAG_MIME, JSON.stringify(payload))
      event.dataTransfer.setData('text/plain', paths.join('\n'))
      setDragging(true)
    },
    [sourceKey]
  )

  /** 能不能把正拖着的东西放进 `dir`（来源一致、不能放进自己或自己的子目录） */
  const canDropInto = useCallback(
    (dir: string): boolean => {
      const paths = dragPathsRef.current
      if (!paths.length || !dir) return false
      if (dragSourceRef.current !== sourceKey) return false
      return !paths.some((path) => isInsideDir(path, dir))
    },
    [sourceKey]
  )

  const onDirDragOver = useCallback(
    (dir: string, event: DragEvent) => {
      if (!canDropInto(dir)) return
      // 必须 stopPropagation：否则容器的上传分支也会看到这个事件
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = event.ctrlKey || event.altKey ? 'copy' : 'move'
      setDropPath((prev) => (prev === dir ? prev : dir))
    },
    [canDropInto]
  )

  const onDirDrop = useCallback(
    (dir: string, event: DragEvent) => {
      if (!canDropInto(dir)) return
      event.preventDefault()
      event.stopPropagation()
      const paths = dragPathsRef.current
      const copy = event.ctrlKey || event.altKey
      resetDrag()
      transfer(paths, dir, copy ? 'copy' : 'move')
    },
    [canDropInto, resetDrag, transfer]
  )

  /**
   * 目录条目专用的落点 props（非目录不给）。
   *
   * `dragover` 在没有内部拖动时**必须什么都不做**，否则会把「拖文件进来上传」的落点
   * 抢走（那条走容器的 Files 分支）。
   */
  const folderDropProps = useCallback(
    (entry: { path: string; isDir: boolean }): Record<string, unknown> =>
      entry.isDir
        ? {
            onDragOver: (event: DragEvent) => onDirDragOver(entry.path, event),
            onDragLeave: () => setDropPath((prev) => (prev === entry.path ? null : prev)),
            onDrop: (event: DragEvent) => onDirDrop(entry.path, event)
          }
        : {},
    [onDirDragOver, onDirDrop]
  )

  return {
    dragging,
    dragPathsRef,
    dropPath,
    onItemDragStart,
    resetDrag,
    clearDropPath,
    folderDropProps,
    onDirDragOver,
    onDirDrop
  }
}
