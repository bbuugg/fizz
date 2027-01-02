/**
 * 共享文件浏览器的状态与动作（一个 hook 装完，面板只负责画）。
 *
 * 本地文件管理器与 SFTP 面板**共用这一份**：读、历史、选中、剪贴板、批量进度、拖拽、
 * 上传全在这里，两个 adapter 只实现 `BrowserSource` 的 I/O。这样「SFTP 少了 Shift 连选 /
 * 没有前进后退」这类漂移不会再出现。
 *
 * ## 三条踩过的坑（别改回去）
 *
 * 1. **数据源不进依赖数组**：`source` 由面板用 `useMemo` 建，操作一律经 `sourceRef` 读；
 *    初始化 effect 只依赖 `source.key`。否则父级每重渲染一次就会「重连 + 顶回根目录」。
 * 2. **刷新分两档**：进入目录 / 手动刷新才显示 loading（行变淡）；改完东西后的刷新
 *    **静默**（数据回来原地换行），否则每建一个文件夹整屏闪一下。
 * 3. **请求序号**：静默刷新可能顶掉一次非静默请求，只认最后一次回包；`finally` 里
 *    「谁最后落地谁清 loading」，否则 loading 会永远停在 true。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FmExtractOptions } from '@fizz/workspace/archive'
import { toast } from 'sonner'
import { subscribePrefs, writePref } from '@fizz/agent-kit/shared/lib/prefs-sync'
import {
  breadcrumbOf,
  dirOf,
  isInsideDir,
  nameOf,
  trimSep
} from '@fizz/agent-kit/features/file-browser/paths'
import {
  applySelection,
  visibleEntriesOf
} from '@fizz/agent-kit/features/file-browser/browser-selection'
import { useBrowserDrag } from '@fizz/agent-kit/features/file-browser/use-browser-drag'
import type {
  BrowserEntry,
  BrowserBackgroundOperation,
  BrowserRoots,
  BrowserSource,
  BrowserView,
  BrowserRemoveMode,
  OpProgress
} from '@fizz/agent-kit/features/file-browser/browser-types'
import { onDirectoryChanged } from '@fizz/agent-kit/shared/lib/file-transfer/jobs'
import { useT } from '@fizz/agent-kit/shared/lib/language'

const VIEW_KEY = 'fizz.file-manager.view'
const HIDDEN_KEY = 'fizz.file-manager.show-hidden'

function readStoredView(): BrowserView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

function readStoredHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === '1'
  } catch {
    return false
  }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export interface BatchResult {
  ok: number
  failures: string[]
}

/**
 * `initialPath`：挂载时直接进这个目录（不再走 `source.startPath()`）。只在首次挂载时
 * 读一次 —— 之后换目标目录走 `navigateTo`（文件管理面板的「在某个目录打开」指令），
 * 不能因为父级重渲染换了参数就把用户弹回起点。
 */
export function useFileBrowser(source: BrowserSource, initialPath?: string) {
  const t = useT()
  const sourceRef = useRef(source)
  sourceRef.current = source
  const initialPathRef = useRef(initialPath)

  const [path, setPath] = useState('')
  const [entries, setEntries] = useState<BrowserEntry[]>([])
  const [truncated, setTruncated] = useState(false)
  const [roots, setRoots] = useState<BrowserRoots | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<string[]>([])
  const [historyIndex, setHistoryIndex] = useState(-1)
  const [view, setViewState] = useState<BrowserView>(readStoredView)
  const [showHidden, setShowHiddenState] = useState<boolean>(readStoredHidden)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'cut'; paths: string[] } | null>(null)
  const [progress, setProgress] = useState<OpProgress | null>(null)
  /** 初始化失败后点「重试」：递增触发重新 init */
  const [initTick, setInitTick] = useState(0)

  /** 请求序号：只认最后一次列表请求的回包 */
  const seqRef = useRef(0)
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const setView = useCallback((next: BrowserView) => {
    setViewState(next)
    writePref(VIEW_KEY, next)
  }, [])

  const setShowHidden = useCallback((next: boolean) => {
    setShowHiddenState(next)
    writePref(HIDDEN_KEY, next ? '1' : '0')
  }, [])

  // 服务端下行 / 别的窗口改了偏好：本组件用 useState，不会自己重读
  useEffect(
    () =>
      subscribePrefs([VIEW_KEY, HIDDEN_KEY], () => {
        setViewState(readStoredView())
        setShowHiddenState(readStoredHidden())
      }),
    []
  )

  // ---------------- 读 ----------------

  /**
   * 列目录。
   *
   * `silent` = 不显示 loading（改完东西后的刷新走这条）。任何情况下都不清空现有条目：
   * 列表在数据回来前保持原样，才不会「点一下全屏白一下」。
   */
  const loadDir = useCallback(
    async (dir: string, opts?: { silent?: boolean }) => {
      const seq = ++seqRef.current
      if (!opts?.silent) setLoading(true)
      try {
        const result = await sourceRef.current.list(dir)
        if (!aliveRef.current || seq !== seqRef.current) return null
        setEntries(result.entries)
        setTruncated(result.truncated === true)
        setPath(result.path)
        setError(null)
        return result
      } catch (err) {
        if (!aliveRef.current || seq !== seqRef.current) return null
        const message = messageOf(err)
        if (opts?.silent) toast.error(t('刷新失败：{reason}', { reason: message }))
        else setError(message)
        return null
      } finally {
        // 不看 silent：静默刷新可能顶掉一次非静默请求，谁最后落地谁收尾
        if (aliveRef.current && seq === seqRef.current) setLoading(false)
      }
    },
    []
  )

  /** 按当前目录重新读一遍（改完东西后调它，静默） */
  const reload = useCallback(
    (opts?: { silent?: boolean }) => {
      void loadDir(path, opts)
    },
    [path, loadDir]
  )

  /**
   * 打开面板：先问数据源从哪进（本地 home / 远端 realpath），再列目录。
   *
   * 只依赖 `source.key`：同一实例挂到另一台主机时换 key 才会重新初始化。
   */
  useEffect(() => {
    let cancelled = false
    setEntries([])
    setTruncated(false)
    setSelected(new Set())
    setClipboard(null)
    setHistory([])
    setHistoryIndex(-1)
    setError(null)
    setLoading(true)
    void (async () => {
      try {
        const start = initialPathRef.current || (await sourceRef.current.startPath())
        if (cancelled || !aliveRef.current) return
        const result = await loadDir(start)
        if (cancelled || !aliveRef.current || !result) return
        setHistory([result.path])
        setHistoryIndex(0)
      } catch (err) {
        if (cancelled || !aliveRef.current) return
        setError(messageOf(err))
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [source.key, initTick, loadDir])

  // 盘符 / 常用位置（本地才有）
  useEffect(() => {
    const src = sourceRef.current
    if (!src.roots) {
      setRoots(null)
      return
    }
    let cancelled = false
    void src
      .roots()
      .then((next) => {
        if (!cancelled && aliveRef.current) setRoots(next)
      })
      .catch(() => {
        /* 拿不到常用位置不影响浏览 */
      })
    return () => {
      cancelled = true
    }
  }, [source.key, initTick])

  /**
   * 跳到某个目录并记进历史。
   *
   * `fromHistory` = 前进 / 后退触发的跳转，不再写历史（否则历史会长出重复项）。
   */
  const navigateTo = useCallback(
    async (target: string, opts?: { fromHistory?: boolean }) => {
      const result = await loadDir(target)
      if (result && !opts?.fromHistory) {
        setHistory((prev) => {
          const cut = prev.slice(0, historyIndex + 1)
          return [...cut, result.path]
        })
        setHistoryIndex((i) => i + 1)
      }
      setSelected(new Set())
    },
    [loadDir, historyIndex]
  )

  const back = useCallback(() => {
    if (historyIndex <= 0) return
    const target = history[historyIndex - 1]
    setHistoryIndex(historyIndex - 1)
    void navigateTo(target, { fromHistory: true })
  }, [history, historyIndex, navigateTo])

  const forward = useCallback(() => {
    if (historyIndex >= history.length - 1) return
    const target = history[historyIndex + 1]
    setHistoryIndex(historyIndex + 1)
    void navigateTo(target, { fromHistory: true })
  }, [history, historyIndex, navigateTo])

  const goUp = useCallback(() => {
    const crumbs = breadcrumbOf(path)
    if (crumbs.length < 2) return
    void navigateTo(crumbs[crumbs.length - 2].path)
  }, [path, navigateTo])

  const goHome = useCallback(async () => {
    const src = sourceRef.current
    const home = roots?.home ?? (src.home ? await src.home().catch(() => '') : '')
    if (home) void navigateTo(home)
  }, [roots, navigateTo])

  /**
   * 出错页的「重试」：有当前目录就重列当前目录（与本地文件管理器一致），
   * 初始化阶段（还没有 path）才重新走 startPath。
   */
  const retry = useCallback(() => {
    setError(null)
    if (path) {
      void loadDir(path)
      return
    }
    setInitTick((n) => n + 1)
  }, [path, loadDir])

  // ---------------- 选中 ----------------

  const visibleEntries = useMemo(
    () => visibleEntriesOf(entries, showHidden),
    [entries, showHidden]
  )

  /** Shift 范围选的锚点 */
  const anchorRef = useRef<string | null>(null)
  const selectedRef = useRef(selected)
  selectedRef.current = selected

  const clearSelection = useCallback(() => {
    setSelected(new Set())
    anchorRef.current = null
  }, [])

  const selectAll = useCallback(() => {
    setSelected(new Set(visibleEntries.map((entry) => entry.path)))
    anchorRef.current = visibleEntries.length
      ? visibleEntries[visibleEntries.length - 1].path
      : null
  }, [visibleEntries])

  /** 一次点击的选中语义：普通 = 单选，Ctrl/⌘ = 切换，Shift = 从锚点连选 */
  const selectItem = useCallback(
    (id: string, event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
      const list = visibleEntries.map((entry) => entry.path)
      const result = applySelection(list, selectedRef.current, anchorRef.current, id, event)
      anchorRef.current = result.anchor
      setSelected(result.selected)
    },
    [visibleEntries]
  )

  // ---------------- 批量动作 ----------------

  /** 单条 op + 统一错误提示；返回是否成功 */
  const runOp = useCallback(async (fn: () => Promise<void>, success?: string): Promise<boolean> => {
    try {
      await fn()
      if (success) toast.success(success)
      return true
    } catch (err) {
      toast.error(messageOf(err))
      return false
    }
  }, [])

  /** 后台提交成功不等于文件操作完成；这里只清选中，完成刷新由全局任务同步负责。 */
  const enqueueOperation = useCallback(async (operation: BrowserBackgroundOperation): Promise<boolean> => {
    const enqueue = sourceRef.current.enqueueOperation
    if (!enqueue) return false
    const ok = await runOp(() => enqueue(operation))
    if (ok && aliveRef.current) setSelected(new Set())
    return ok
  }, [runOp])

  /**
   * 批量动作的统一壳：逐条跑，收集失败，最后静默刷新一次。
   * `label` 直接显示在进度条上（「正在复制」「正在删除」）。
   */
  const runBatch = useCallback(
    async (
      label: string,
      items: string[],
      fn: (item: string) => Promise<unknown>
    ): Promise<BatchResult> => {
      if (!items.length) return { ok: 0, failures: [] }
      const failures: string[] = []
      let ok = 0
      setProgress({ label, done: 0, total: items.length })
      for (let i = 0; i < items.length; i++) {
        try {
          await fn(items[i])
          ok++
        } catch (err) {
          failures.push(messageOf(err))
        }
        if (!aliveRef.current) return { ok, failures }
        setProgress({ label, done: i + 1, total: items.length })
      }
      setProgress(null)
      return { ok, failures }
    },
    []
  )

  /** 改完东西后的收尾：清选中 + 静默刷新 + 汇总失败 */
  const afterBatch = useCallback(
    (result: BatchResult, successText: string) => {
      if (result.ok) toast.success(t('{verb} {count} 项', { verb: successText, count: result.ok }))
      if (result.failures.length) toast.error(result.failures[0])
      setSelected(new Set())
      reload({ silent: true })
    },
    [reload]
  )

  const mkdir = useCallback(
    async (name: string): Promise<boolean> => {
      const src = sourceRef.current
      if (!src.mkdir) return false
      const ok = await runOp(() => src.mkdir!(path, name), t('已新建文件夹「{name}」', { name }))
      if (ok) reload({ silent: true })
      return ok
    },
    [path, runOp, reload]
  )

  const createFile = useCallback(
    async (name: string): Promise<boolean> => {
      const src = sourceRef.current
      if (!src.createFile) return false
      const ok = await runOp(() => src.createFile!(path, name), t('已新建文件「{name}」', { name }))
      if (ok) reload({ silent: true })
      return ok
    },
    [path, runOp, reload]
  )

  const rename = useCallback(
    async (target: string, name: string): Promise<boolean> => {
      const src = sourceRef.current
      if (!src.rename) return false
      const ok = await runOp(() => src.rename!(target, name))
      if (ok) reload({ silent: true })
      return ok
    },
    [runOp, reload]
  )

  const batchRename = useCallback(
    async (paths: string[], base: string): Promise<boolean> => {
      const src = sourceRef.current
      if (!src.batchRename) return false
      if (src.enqueueOperation) return enqueueOperation({ op: 'batchRename', paths, base })
      const ok = await runOp(() => src.batchRename!(paths, base), t('已重命名 {count} 项', { count: paths.length }))
      if (ok) {
        setSelected(new Set())
        reload({ silent: true })
      }
      return ok
    },
    [runOp, reload, enqueueOperation]
  )

  const copySelection = useCallback((paths: string[]) => {
    setClipboard({ mode: 'copy', paths })
    toast.success(t('已复制 {count} 项', { count: paths.length }))
  }, [])

  const cutSelection = useCallback((paths: string[]) => {
    setClipboard({ mode: 'cut', paths })
    toast.success(t('已剪切 {count} 项', { count: paths.length }))
  }, [])

  /** 粘贴到当前目录（剪切 = 移动，复制 = 复制） */
  const paste = useCallback(async (): Promise<void> => {
    const src = sourceRef.current
    if (!clipboard || !src.copy || !src.move) return
    const { mode: clipMode, paths } = clipboard
    if (src.enqueueOperation) {
      const accepted = await enqueueOperation({ op: clipMode === 'cut' ? 'move' : 'copy', paths, to: path })
      if (accepted && clipMode === 'cut') setClipboard(null)
      return
    }
    const run = clipMode === 'cut' ? src.move : src.copy
    const result = await runBatch(clipMode === 'cut' ? t('正在移动') : t('正在复制'), paths, (item) =>
      run(item, path)
    )
    afterBatch(result, clipMode === 'cut' ? t('已移动') : t('已复制'))
    // 剪切成功后剪贴板就该空了；复制保留（可以连续粘贴到多个目录）
    if (clipMode === 'cut' && !result.failures.length) setClipboard(null)
  }, [clipboard, path, runBatch, afterBatch, enqueueOperation])

  /**
   * 把一批路径**移动 / 复制到某个目录**（拖拽到文件夹 / 面包屑上时走这里）。
   *
   * 先做三件客户端筛除：本来就在那个目录里 → 跳过；目标是自己的子目录 → 整体拒绝；
   * 空目标 → 不干。
   */
  const transfer = useCallback(
    async (paths: string[], destDir: string, op: 'copy' | 'move'): Promise<void> => {
      const src = sourceRef.current
      const run = op === 'copy' ? src.copy : src.move
      if (!run || !destDir || !paths.length) return
      const skipped: string[] = []
      const items: string[] = []
      for (const item of paths) {
        if (trimSep(dirOf(item)) === trimSep(destDir)) continue
        if (isInsideDir(item, destDir) || isInsideDir(destDir, item)) {
          skipped.push(nameOf(item))
          continue
        }
        items.push(item)
      }
      if (skipped.length) {
        toast.error(
          t('「{name}」{verb}它自己或它的子目录里', {
            name: skipped[0],
            verb: op === 'move' ? t('不能移动到') : t('不能复制到')
          })
        )
        return
      }
      if (!items.length) return
      if (src.enqueueOperation) {
        await enqueueOperation({ op, paths: items, to: destDir })
        return
      }
      const result = await runBatch(op === 'copy' ? t('正在复制') : t('正在移动'), items, (item) =>
        run(item, destDir)
      )
      afterBatch(result, op === 'copy' ? t('已复制') : t('已移动'))
    },
    [runBatch, afterBatch, enqueueOperation]
  )

  const drag = useBrowserDrag(source.key, (paths, destDir, op) => {
    void transfer(paths, destDir, op)
  })

  /** 删除（回收站 / 永久）；支持托管的数据源整批入后台，否则保留逐项进度。 */
  const remove = useCallback(
    async (paths: string[], mode: BrowserRemoveMode): Promise<void> => {
      const src = sourceRef.current
      if (!src.remove || !paths.length) return
      if (src.enqueueOperation) {
        await enqueueOperation({ op: mode === 'trash' ? 'trash' : 'delete', paths })
        return
      }
      const result = await runBatch(
        mode === 'trash' ? t('正在移到回收站') : t('正在删除'),
        paths,
        (item) => src.remove!(item, mode)
      )
      afterBatch(result, mode === 'trash' ? t('已移到回收站') : t('已删除'))
    },
    [runBatch, afterBatch, enqueueOperation]
  )

  const compress = useCallback(
    async (paths: string[], to: string): Promise<boolean> => {
      const src = sourceRef.current
      if (!src.compress) return false
      try {
        const ok = await src.compress(paths, to)
        if (ok) {
          setSelected(new Set())
          reload({ silent: true })
        }
        return ok
      } catch (err) {
        toast.error(messageOf(err))
        return false
      }
    },
    [reload]
  )

  const extract = useCallback(
    async (archive: string, to: string, options?: FmExtractOptions): Promise<boolean> => {
      const src = sourceRef.current
      if (!src.extract) return false
      try {
        const ok = await src.extract(archive, to, options)
        if (ok) reload({ silent: true })
        return ok
      } catch (err) {
        toast.error(messageOf(err))
        return false
      }
    },
    [reload]
  )

  const download = useCallback(async (items: BrowserEntry[]): Promise<void> => {
    const src = sourceRef.current
    if (!src.download || !items.length) return
    try {
      await src.download(items)
    } catch (err) {
      toast.error(t('下载失败：{reason}', { reason: messageOf(err) }))
    }
  }, [])

  /** 远程下载：让服务端按链接把文件拉到当前目录（本地独有） */
  const downloadUrl = useCallback(
    async (url: string, name?: string): Promise<boolean> => {
      const src = sourceRef.current
      if (!src.downloadUrl) return false
      try {
        const ok = await src.downloadUrl(path, url, name)
        if (ok) reload({ silent: true })
        return ok
      } catch (err) {
        toast.error(t('下载失败：{reason}', { reason: messageOf(err) }))
        return false
      }
    },
    [path, reload]
  )

  // 只刷新当前仍在看的目录；重试、切标签后重新挂载、后台下载也走同一入口。
  useEffect(() => {
    if (source.key !== 'local' || !path) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = onDirectoryChanged((dir) => {
      if (dir !== '*' && dir !== path) return
      clearTimeout(timer)
      timer = setTimeout(() => reload({ silent: true }), 200)
    })
    return () => { stop(); clearTimeout(timer) }
  }, [source.key, path, reload])
  const upload = useCallback(
    async (files: File[]): Promise<void> => {
      const src = sourceRef.current
      if (!files.length || !src.upload) return
      try {
        await src.upload(files, path)
      } catch (err) {
        toast.error(t('上传失败：{reason}', { reason: messageOf(err) }))
      }
      if (src.key !== 'local' && aliveRef.current) reload({ silent: true })
    },
    [path, reload]
  )

  const crumbs = useMemo(() => breadcrumbOf(path), [path])

  return {
    // 数据源（UI 按可选方法显隐入口）
    source,
    // 状态
    path,
    crumbs,
    entries,
    visibleEntries,
    truncated,
    roots,
    loading,
    error,
    view,
    showHidden,
    selected,
    clipboard,
    progress,
    canBack: historyIndex > 0,
    canForward: historyIndex < history.length - 1,
    canUp: crumbs.length > 1,
    // 读
    navigateTo,
    back,
    forward,
    goUp,
    goHome,
    reload,
    retry,
    setView,
    setShowHidden,
    // 选中
    selectItem,
    selectAll,
    clearSelection,
    setSelected,
    // 动作
    mkdir,
    createFile,
    rename,
    batchRename,
    copySelection,
    cutSelection,
    paste,
    transfer,
    remove,
    compress,
    extract,
    download,
    downloadUrl,
    upload,
    // 拖拽
    dragging: drag.dragging,
    dragPathsRef: drag.dragPathsRef,
    dropPath: drag.dropPath,
    onItemDragStart: drag.onItemDragStart,
    resetDrag: drag.resetDrag,
    clearDropPath: drag.clearDropPath,
    folderDropProps: drag.folderDropProps,
    onDirDragOver: drag.onDirDragOver,
    onDirDrop: drag.onDirDrop
  }
}

export type FileBrowserController = ReturnType<typeof useFileBrowser>
