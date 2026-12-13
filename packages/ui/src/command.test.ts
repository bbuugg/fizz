/**
 * 防回归：命令面板二级页按 Esc 必须「先回上一级」，不许直接把面板关掉。
 *
 * 根因是 `CommandDialog` 先调宿主的 `onOpenChange(false)` 再问 `onEscapeKeyDown` 要不要拦：
 * 受控的 `open` 已经被置成 false，后面的 `preventDefault()` 拦不住 —— 面板当场消失
 * （2026-12 用户报「进入下级后按 esc 直接关了」）。这里只搭元素树、不渲染（仓库没有 jsdom），
 * 直接取 Root 的 `onOpenChange` 回调验顺序。
 */
import { describe, expect, it, vi } from 'vitest'
import { Children, isValidElement, type ReactElement, type FocusEventHandler } from 'react'

// 命令面板的弹层外壳只跟 DOM 打交道，搭元素树时用不到
vi.mock('./height-transition', () => ({ useHeightTransition: () => () => {} }))
vi.mock('./liquid-glass', () => ({
  useGlassPanel: () => ({ className: '', handlers: {}, edge: null })
}))

import { CommandDialog } from './command'
import { DialogContent } from './dialog'

type CommandDialogProps = Parameters<typeof CommandDialog>[0]
type RootOpenChange = (open: boolean, details: unknown) => void

/** 造一个没有渲染的 `CommandDialog`，取它交给 Base UI Root 的 `onOpenChange` */
function rootOpenChange(props: Partial<CommandDialogProps>): RootOpenChange {
  const element = CommandDialog({ open: true, ...props } as CommandDialogProps)
  return (element.props as { onOpenChange: RootOpenChange }).onOpenChange
}

/** Base UI 交给回调的 change details（Esc 场景） */
function escapeDetails(): { reason: string; event: KeyboardEvent; cancel: ReturnType<typeof vi.fn> } {
  return {
    reason: 'escape-key',
    event: { preventDefault: vi.fn(), defaultPrevented: false } as unknown as KeyboardEvent,
    cancel: vi.fn()
  }
}

type EscapeDetails = ReturnType<typeof escapeDetails>

/** 调用方拿到的是 `(open, details)`；这里的 details 形状随原因不同，用元素树直接调 */
function dispatchOpenChange(
  handler: RootOpenChange,
  open: boolean,
  details: EscapeDetails | { reason: string; event: undefined; cancel: () => void }
): void {
  ;(handler as unknown as (open: boolean, details: unknown) => void)(open, details)
}

describe('CommandDialog 的 Esc 顺序', () => {
  it('二级页拦下 Esc：不通知宿主关闭，并 cancel 掉这次关闭', () => {
    const host = vi.fn()
    const handler = rootOpenChange({
      onOpenChange: host,
      onEscapeKeyDown: (event) => event.preventDefault()
    })
    const details = escapeDetails()

    dispatchOpenChange(handler, false, details)

    expect(host).not.toHaveBeenCalled()
    expect(details.cancel).toHaveBeenCalled()
  })

  it('没人拦 Esc（根级）：照常通知宿主关闭', () => {
    const host = vi.fn()
    const handler = rootOpenChange({ onOpenChange: host })
    const details = escapeDetails()

    dispatchOpenChange(handler, false, details)

    expect(host).toHaveBeenCalledWith(false)
    expect(details.cancel).not.toHaveBeenCalled()
  })

  it('非 Esc 的关闭（点外部 / 代码关闭）不受拦截影响', () => {
    const host = vi.fn()
    const escape = vi.fn()
    const handler = rootOpenChange({ onOpenChange: host, onEscapeKeyDown: escape })

    dispatchOpenChange(handler, false, {
      reason: 'outside-press',
      event: undefined,
      cancel: vi.fn()
    })

    expect(escape).not.toHaveBeenCalled()
    expect(host).toHaveBeenCalledWith(false)
  })
})

/**
 * 防回归：切到本地 / 远端目录页会卸载旧搜索框，Base UI 的 restoreFocus="popup"
 * 会把焦点退回 Popup（且会在下一帧再做一次）。Popup 在 cmdk 根外，↑↓ 无法冒泡到列表。
 * 这里只重放焦点回退事件，不依赖 DOM 环境；真实方向键选行仍交给 cmdk。
 */
describe('CommandDialog 页面切换后的焦点回退', () => {
  function popupFocusHandler(): FocusEventHandler<HTMLDivElement> {
    const dialog = CommandDialog({ open: true })
    const popup = Children.toArray(dialog.props.children).find((child) =>
      isValidElement(child) && child.type === DialogContent,
    ) as ReactElement<{ onFocus?: FocusEventHandler<HTMLDivElement> }>
    return popup.props.onFocus ?? (() => {})
  }

  function fixture() {
    const focus = vi.fn()
    const popup = { querySelector: vi.fn((): { focus: typeof focus } | null => ({ focus })) }
    const dispatch = (target: unknown) => popupFocusHandler()({
      target,
      currentTarget: popup,
    } as unknown as Parameters<FocusEventHandler<HTMLDivElement>>[0])
    return { focus, popup, dispatch }
  }

  it('外壳接到回退焦点时交回 cmdk，让上下键仍由命令列表处理', () => {
    const f = fixture()
    f.dispatch(f.popup)
    expect(f.popup.querySelector).toHaveBeenCalledWith('[cmdk-root]')
    expect(f.focus).toHaveBeenCalledWith({ preventScroll: true })
    // Base UI 下一帧再次恢复到 Popup 时，也不会把焦点留在列表外。
    f.dispatch(f.popup)
    expect(f.focus).toHaveBeenCalledTimes(2)
  })

  it.each(['路径输入框', '新建文件夹输入框', '按钮', '目录本体'])('%s 已有焦点时不抢走', () => {
    const f = fixture()
    f.dispatch({})
    expect(f.popup.querySelector).not.toHaveBeenCalled()
    expect(f.focus).not.toHaveBeenCalled()
  })

  it('命令节点已卸载时不尝试聚焦', () => {
    const f = fixture()
    f.popup.querySelector.mockReturnValue(null)
    expect(() => f.dispatch(f.popup)).not.toThrow()
    expect(f.focus).not.toHaveBeenCalled()
  })
})
