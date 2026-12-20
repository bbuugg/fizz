/** 手机版横滑手势通用的目标判断：浮层、输入控件、滑条、横向滚动区里不接管。 */

export function startsInHorizontalScroller(target: Element): boolean {
  const messageScroll = target.closest('[data-message-scroll]')
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth + 1) continue
    const overflowX = getComputedStyle(el).overflowX
    if (overflowX !== 'auto' && overflowX !== 'scroll') continue
    if (messageScroll && (el === messageScroll || !messageScroll.contains(el))) continue
    return true
  }
  return false
}

export function hasOpenLayer(): boolean {
  return !!document.querySelector(
    '[role="dialog"], [role="alertdialog"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"], [data-slot="popover-content"], [data-slot="drawer-content"], [data-mobile-dialog]'
  )
}

export function canStartSwipe(target: Element): boolean {
  if (hasOpenLayer()) return false
  if (
    target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
  ) {
    return false
  }
  if (target.closest('[role="slider"], [data-slot="slider"]')) return false
  if (startsInHorizontalScroller(target)) return false
  return true
}
