/**
 * 文件标签「无感刷新」的纯判据与媒体预加载（零 React）。
 *
 * 背景：标签上的刷新按钮以前先置 `loading: true`（媒体置 `mediaLoading: true`）再读盘：
 * - Monaco / 只读预览拿到的 `value` 被清成 `''`，整块正文先空一下再回来；
 * - Markdown / HTML 预览被换成转圈占位，读完再卸载重挂；
 * - 图片被换成转圈，再换一张新 `src` 重新解码。
 * 表现就是点一下刷新，内容「闪一下」。
 *
 * 防的回归：
 * 1. 刷新期间**不置 loading / mediaLoading**，旧内容一直留在屏幕上，新内容到手原地替换；
 * 2. 读回来的正文与当前标签完全一致、也没有要清的 loading / error → 不动 state
 *    （连无谓的重渲染都没有，预览 / iframe 更不会重挂）；
 * 3. 读盘期间用户又改了内容 → 保留用户输入，不拿磁盘上的旧内容盖掉；
 * 4. 图片刷新先离屏解码新 URL，再换到可见 `<img>` 上，避免换 `src` 先闪一帧空白。
 */
export interface FileRefreshView {
  content: string
  savedContent: string
  loading: boolean
  error: string | null
}

export type FileReloadOutcome =
  | { kind: 'read-error' }
  | { kind: 'noop' }
  | {
      kind: 'apply'
      patch: Pick<FileRefreshView, 'content' | 'savedContent' | 'loading' | 'error'>
    }
  | { kind: 'keep-edits' }

/**
 * 刷新结果怎么落回标签。
 *
 * `overwriteDirty`：调用方在**发起刷新时**该标签就是脏的（用户已确认「丢弃改动并刷新」）。
 * 传 `false`（默认）时，若读盘期间标签变脏（用户又在编辑器里输入了），返回 `keep-edits`，
 * 不覆盖用户刚写的内容。启动时是脏的则传 `true`：用户已经确认丢弃，直接以盘上内容为准
 * （即使内容相同也要写回 `savedContent`，把标签标回干净）。
 */
export function planFileReload(
  tab: FileRefreshView,
  nextContent: string | null,
  opts: { overwriteDirty?: boolean; confirmedContent?: string } = {}
): FileReloadOutcome {
  if (nextContent === null) return { kind: 'read-error' }
  // Confirmation authorizes discarding only the content shown when the user confirmed.
  // Never let input typed while I/O is in flight be overwritten.
  if (opts.overwriteDirty && opts.confirmedContent !== undefined && tab.content !== opts.confirmedContent) {
    return { kind: 'keep-edits' }
  }
  if (!opts.overwriteDirty && tab.content !== tab.savedContent) return { kind: 'keep-edits' }
  if (
    tab.content === nextContent &&
    tab.savedContent === nextContent &&
    !tab.loading &&
    tab.error === null
  ) {
    return { kind: 'noop' }
  }
  return {
    kind: 'apply',
    patch: { content: nextContent, savedContent: nextContent, loading: false, error: null }
  }
}

/**
 * 先把新的图片 URL 在离屏 `Image` 里加载 / 解码完，再让调用方把它换到可见 `<img>` 上。
 *
 * 失败也 resolve（由调用方决定是否还换）：加载失败时换上去只会得到裂图，调用方通常
 * 会先检查 URL 是否为空；解码异常不该让刷新流程卡住。
 */
export function preloadImage(url: string): Promise<void> {
  if (!url || typeof Image === 'undefined') return Promise.resolve()
  return new Promise((resolve) => {
    const img = new Image()
    let settled = false
    const done = (): void => {
      if (settled) return
      settled = true
      resolve()
    }
    img.onload = done
    img.onerror = done
    img.src = url
    if (typeof img.decode === 'function') {
      void img.decode().then(done, done)
    }
  })
}
