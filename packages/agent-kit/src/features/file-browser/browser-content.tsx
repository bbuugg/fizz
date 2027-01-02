/**
 * 共享浏览器的内容区：网格/列表 + 框选 + 键盘 + 拖拽 + 右键菜单 + 空/错/截断态。
 *
 * ⚠️ 整块内容区**只包一个** Radix 菜单根，trigger 就是这个滚动容器：右键落在条目上 →
 * 条目的菜单项；落在空白处 →「对当前目录做什么」。不能给每块磁贴单独包 `ContextMenu`
 * —— 那样既没法做空白处菜单，又踩了 `composeEventHandlers` 的 `checkForDefaultPrevented`
 * （条目自己的 `onContextMenu` 一 preventDefault，冒泡到 trigger 时「打开菜单」就被跳过）。
 *
 * ⚠️ 上传的拖拽与「拖动条目移动」是两套判定：前者认 `dataTransfer.types` 里的 `Files`，
 * 后者认自造 MIME；`dragover` 两个分支必须互斥。
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { Loader2, RefreshCw, Upload } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@fizz/ui/context-menu'
import {
  GridTile,
  ListRow
} from '@fizz/agent-kit/features/file-browser/browser-tile'
import { kindOf } from '@fizz/agent-kit/features/file-browser/file-kind'
import type { BrowserEntry } from '@fizz/agent-kit/features/file-browser/browser-types'
import type { FileBrowserController } from '@fizz/agent-kit/features/file-browser/use-file-browser'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export interface BrowserContentProps {
  browser: FileBrowserController
  /** 打开一个条目（目录进入 / 文件交给面板的默认动作） */
  onOpenEntry: (entry: BrowserEntry) => void
  /** 请求重命名（打开弹窗） */
  onRequestRename: (entry: BrowserEntry) => void
  /** 请求删除（打开确认框；mode 由面板决定） */
  onRequestDelete: (paths: string[], permanent: boolean) => void
  /** 条目菜单项 */
  renderEntryMenu: (entry: BrowserEntry, targets: string[]) => React.ReactNode
  /** 空白处菜单项 */
  renderBlankMenu: () => React.ReactNode
  /** 缩略图数据源（本地有；远端没有） */
  mediaUrl?: (path: string) => Promise<string>
  /** 缩略图缓存命名空间 */
  cachePrefix?: string
  /** 首次加载的文案（SFTP 是「正在连接 …」） */
  loadingText?: string
  /** 上传入口禁用（连接中 / 已有上传在跑） */
  uploadDisabled?: boolean
}

type MenuTarget = { kind: 'entry'; entry: BrowserEntry } | { kind: 'blank' } | null

export function BrowserContent({
  browser,
  onOpenEntry,
  onRequestRename,
  onRequestDelete,
  renderEntryMenu,
  renderBlankMenu,
  mediaUrl,
  cachePrefix,
  loadingText,
  uploadDisabled
}: BrowserContentProps): React.JSX.Element {
  const t = useT()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const dragDepthRef = useRef(0)
  const [dragActive, setDragActive] = useState(false)
  const [menuTarget, setMenuTarget] = useState<MenuTarget>(null)

  const { source, entries, visibleEntries, selected } = browser
  const selectedEntries = entries.filter((entry) => selected.has(entry.path))
  const singleEntry = selectedEntries.length === 1 ? selectedEntries[0] : null
  const canUpload = Boolean(source.upload) && !browser.loading && !uploadDisabled

  // ---------------- 右键菜单 ----------------

  /**
   * 先认领「右键的是谁」，再交给 Radix 打开菜单。
   *
   * ⚠️ **不要在这里 `preventDefault()`**：`ContextMenuTrigger` 的处理器是
   * `composeEventHandlers(props.onContextMenu, 打开菜单)`，默认 `checkForDefaultPrevented`
   * 为 true —— 我们一 preventDefault，它那段「打开」直接不执行，菜单永远不出来。
   */
  const onContentContextMenu = (event: React.MouseEvent<HTMLDivElement>): void => {
    const el = (event.target as HTMLElement).closest<HTMLElement>('[data-fb-id]')
    const path = el?.dataset.fbPath
    if (path) {
      const entry = entries.find((item) => item.path === path)
      if (entry) {
        // 右键未选中的条目：先选中它（与资源管理器一致），已选中就保留整批
        if (!selected.has(entry.path)) browser.setSelected(new Set([entry.path]))
        setMenuTarget({ kind: 'entry', entry })
        return
      }
    }
    setMenuTarget({ kind: 'blank' })
  }

  const menuTargets =
    menuTarget?.kind === 'entry'
      ? selected.has(menuTarget.entry.path)
        ? selectedEntries.map((entry) => entry.path)
        : [menuTarget.entry.path]
      : []

  // ---------------- 框选 ----------------

  const [marquee, setMarquee] = useState<{
    x1: number
    y1: number
    x2: number
    y2: number
  } | null>(null)
  const marqueeStartRef = useRef<{ x: number; y: number } | null>(null)

  const onContentPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    // 点在条目 / 滚动条 / 按钮上都不算框选起点
    if ((event.target as HTMLElement).closest('[data-fb-id],button,input,[role="checkbox"]')) return
    // 原生滚动条也属于滚动容器（会以容器为 target 派发 pointerdown）：按在滚动条上
    // 若也起框选，拖竖向滚动条时会画出一个 0 宽的小点贴在右缘，把内容顶宽 →
    // 横向滚动条冒出来（用户反馈）。滚动条区域 = 内容盒（clientWidth/Height）之外。
    const container = event.currentTarget
    const rect = container.getBoundingClientRect()
    if (
      event.clientX >= rect.left + container.clientWidth ||
      event.clientY >= rect.top + container.clientHeight
    ) {
      return
    }
    const keep = event.ctrlKey || event.metaKey
    if (!keep) browser.clearSelection()
    marqueeStartRef.current = { x: event.clientX, y: event.clientY }
    setMarquee({ x1: event.clientX, y1: event.clientY, x2: event.clientX, y2: event.clientY })
  }

  const onContentPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = marqueeStartRef.current
    if (!start) return
    setMarquee({ x1: start.x, y1: start.y, x2: event.clientX, y2: event.clientY })
    const container = containerRef.current
    if (!container) return
    const left = Math.min(start.x, event.clientX)
    const right = Math.max(start.x, event.clientX)
    const top = Math.min(start.y, event.clientY)
    const bottom = Math.max(start.y, event.clientY)
    const hits = new Set<string>()
    for (const el of container.querySelectorAll<HTMLElement>('[data-fb-id]')) {
      const rect = el.getBoundingClientRect()
      if (rect.right < left || rect.left > right || rect.bottom < top || rect.top > bottom) continue
      const key = el.dataset.fbPath
      if (key) hits.add(key)
    }
    browser.setSelected(hits)
  }

  const endMarquee = (): void => {
    marqueeStartRef.current = null
    setMarquee(null)
  }

  // ---------------- 键盘 ----------------

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const mod = event.ctrlKey || event.metaKey
    const canClipboard = Boolean(source.copy && source.move)
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      browser.selectAll()
      return
    }
    if (canClipboard && mod && event.key.toLowerCase() === 'c' && selectedEntries.length) {
      event.preventDefault()
      browser.copySelection(selectedEntries.map((entry) => entry.path))
      return
    }
    if (canClipboard && mod && event.key.toLowerCase() === 'x' && selectedEntries.length) {
      event.preventDefault()
      browser.cutSelection(selectedEntries.map((entry) => entry.path))
      return
    }
    if (canClipboard && mod && event.key.toLowerCase() === 'v' && browser.clipboard) {
      event.preventDefault()
      void browser.paste()
      return
    }
    if (event.key === 'Delete' && selectedEntries.length) {
      event.preventDefault()
      onRequestDelete(selectedEntries.map((entry) => entry.path), event.shiftKey)
      return
    }
    if (event.key === 'F2' && singleEntry && source.rename) {
      event.preventDefault()
      onRequestRename(singleEntry)
      return
    }
    if (event.key === 'Enter' && singleEntry) {
      event.preventDefault()
      onOpenEntry(singleEntry)
      return
    }
    if (event.key === 'Backspace' && browser.canUp) {
      event.preventDefault()
      browser.goUp()
      return
    }
    if (event.key === 'Escape') browser.clearSelection()
  }

  // ---------------- 上传（从系统拖文件进来） ----------------

  const onDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    if (!canUpload) return
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    dragDepthRef.current = 0
    setDragActive(false)
    const files = Array.from(event.dataTransfer.files)
    if (files.length) void browser.upload(files)
  }

  /** 首次读完之后把焦点交给内容区：键盘快捷键才有落点（只做一次，别抢用户打字） */
  const focusedOnceRef = useRef(false)
  useEffect(() => {
    if (focusedOnceRef.current || browser.loading) return
    focusedOnceRef.current = true
    containerRef.current?.focus({ preventScroll: true })
  }, [browser.loading])

  const viewIsGrid = browser.view === 'grid'
  /** 这一批条目带权限位才画权限列（本地文件管理器没有，列表不会多一列占位） */
  const showMode = visibleEntries.some((entry) => entry.mode != null)

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={containerRef}
          tabIndex={0}
          className="relative min-h-0 flex-1 overflow-auto outline-none"
          onKeyDown={onKeyDown}
          onPointerDown={onContentPointerDown}
          onPointerMove={onContentPointerMove}
          onPointerUp={endMarquee}
          onPointerLeave={endMarquee}
          onContextMenu={onContentContextMenu}
          onDragEnter={(event) => {
            // 只认「从系统里拖文件进来」；内部拖动条目移动走 folder 自己的 dragover
            if (!canUpload || !event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            dragDepthRef.current++
            setDragActive(true)
          }}
          onDragOver={(event) => {
            if (!canUpload || !event.dataTransfer.types.includes('Files')) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }}
          onDragLeave={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
            if (dragDepthRef.current === 0) setDragActive(false)
          }}
          onDrop={onDrop}
        >
          {dragActive && canUpload ? (
            <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-primary/60 bg-primary/5">
              <div className="flex flex-col items-center gap-2 text-primary">
                <Upload className="size-7" />
                <span className="text-sm">{t('松手即上传到 {path}', { path: browser.path })}</span>
              </div>
            </div>
          ) : null}

          {browser.error ? (
            <div className="mx-4 mt-10 flex flex-col items-center gap-3 rounded-md border border-dashed border-destructive/40 px-4 py-6 text-center text-sm text-destructive">
              <span>{browser.error}</span>
              <Button variant="outline" size="sm" onClick={browser.retry}>
                <RefreshCw className="size-3.5" />
                {t('重试')}
              </Button>
            </div>
          ) : browser.loading && entries.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {loadingText ?? t('正在读取目录…')}
            </div>
          ) : (
            /*
             * `min-h-full` + 末尾 `flex-1` 的留白：列表短时把剩余高度铺满，长时也至少留一截
             * 空白 —— 那块空白正是右键「新建 / 粘贴 / 上传 / 刷新」等目录级菜单的落点
             * （与文件面板 `FilesPanel` 的文件树同一套做法）。
             */
            <div className="flex min-h-full flex-col">
              {visibleEntries.length === 0 ? (
                <div className="mx-4 mt-10 rounded-md px-4 py-8 text-center text-xs text-muted-foreground">
                  {browser.showHidden
                    ? t('这个目录是空的。')
                    : t('这个目录是空的（也可能全是隐藏文件，点右上角那只眼睛）。')}
                </div>
              ) : viewIsGrid ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-1 p-2">
                  {visibleEntries.map((entry) => (
                    <div
                      key={entry.path}
                      className="min-w-0"
                      draggable
                      onDragStart={(event) => {
                        const paths = selected.has(entry.path)
                          ? selectedEntries.map((item) => item.path)
                          : [entry.path]
                        if (!selected.has(entry.path)) browser.setSelected(new Set([entry.path]))
                        browser.onItemDragStart(paths, event)
                      }}
                      onDragEnd={browser.resetDrag}
                      {...browser.folderDropProps(entry)}
                    >
                      <GridTile
                        entry={entry}
                        inspect={source.inspectLink}
                        id={entry.path}
                        name={entry.name}
                        kind={kindOf(entry.name, entry.isDir)}
                        size={entry.size}
                        selected={selected.has(entry.path)}
                        dragging={browser.dragging && browser.dragPathsRef.current.includes(entry.path)}
                        dropActive={browser.dropPath === entry.path}
                        mediaUrl={mediaUrl}
                        cachePrefix={cachePrefix}
                        onSelect={(event) => browser.selectItem(entry.path, event)}
                        onOpen={() => onOpenEntry(entry)}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-col">
                  {visibleEntries.map((entry) => (
                    <div
                      key={entry.path}
                      draggable
                      onDragStart={(event) => {
                        const paths = selected.has(entry.path)
                          ? selectedEntries.map((item) => item.path)
                          : [entry.path]
                        if (!selected.has(entry.path)) browser.setSelected(new Set([entry.path]))
                        browser.onItemDragStart(paths, event)
                      }}
                      onDragEnd={browser.resetDrag}
                      {...browser.folderDropProps(entry)}
                    >
                      <ListRow
                        entry={entry}
                        inspect={source.inspectLink}
                        id={entry.path}
                        name={entry.name}
                        kind={kindOf(entry.name, entry.isDir)}
                        size={entry.size}
                        mtime={entry.mtime}
                        mode={entry.mode}
                        isLink={entry.isLink}
                        showMode={showMode}
                        selected={selected.has(entry.path)}
                        dragging={browser.dragging && browser.dragPathsRef.current.includes(entry.path)}
                        dropActive={browser.dropPath === entry.path}
                        onSelect={(event) => browser.selectItem(entry.path, event)}
                        onOpen={() => onOpenEntry(entry)}
                        onCheck={() =>
                          browser.selectItem(entry.path, {
                            ctrlKey: true,
                            metaKey: false,
                            shiftKey: false
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}

              {browser.truncated ? (
                <p className="px-3 py-2 text-xs text-amber-600">
                  {t('条目太多，只显示了前 5000 项 —— 请进入更具体的目录。')}
                </p>
              ) : null}
              <div data-fb-blank="" aria-hidden className="min-h-16 flex-1" />
            </div>
          )}

          {marquee ? (
            (() => {
              const container = containerRef.current
              if (!container) return null
              const rect = container.getBoundingClientRect()
              const scrollTop = container.scrollTop
              // 夹在内容盒内：指针拖到右缘 / 滚动条上时，框选层不能比容器更宽（否则
              // 会把滚动容器撑出横向滚动条）；描边改用 ring（box-shadow 不计入滚动溢出）。
              const left = Math.max(0, Math.min(marquee.x1, marquee.x2) - rect.left)
              const top = Math.max(
                0,
                Math.min(marquee.y1, marquee.y2) - rect.top + scrollTop
              )
              const right = Math.min(
                container.clientWidth,
                Math.max(marquee.x1, marquee.x2) - rect.left
              )
              const bottom = Math.min(
                container.scrollHeight,
                Math.max(marquee.y1, marquee.y2) - rect.top + scrollTop
              )
              const width = Math.max(0, right - left)
              const height = Math.max(0, bottom - top)
              if (width === 0 && height === 0) return null
              return (
                <div
                  className="pointer-events-none absolute z-10 rounded-sm bg-primary/10 ring-1 ring-primary"
                  style={{ left, top, width, height }}
                />
              )
            })()
          ) : null}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        {menuTarget?.kind === 'entry'
          ? renderEntryMenu(menuTarget.entry, menuTargets)
          : menuTarget?.kind === 'blank'
            ? renderBlankMenu()
            : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}
