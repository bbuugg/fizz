/** 防回归：外链确认使用宿主 AlertDialog；取消 / 复制不打开，确认只走宿主 openExternal，失败不误关。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AlertDialog, AlertDialogCancel, AlertDialogContent } from '@fizz/ui/alert-dialog'
import { Button } from '@fizz/ui/button'
import { openExternal } from '@fizz/agent-client/web-host'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { toast } from 'sonner'
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useRef: (current: unknown) => ({ current }) }))
vi.mock('@fizz/agent-client/web-host', () => ({ openExternal: vi.fn() }))
vi.mock('@fizz/agent-kit/shared/lib/clipboard', () => ({ writeClipboard: vi.fn() }))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
import { MarkdownLinkSafetyDialog } from './markdown-link'
function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child) ? [child, ...elements(child.props.children as ReactNode)] : [])
}
function fixture() {
  const props = { isOpen: true, url: 'https://example.com/?a=1&b=2', onClose: vi.fn(), onConfirm: vi.fn() }
  const root = MarkdownLinkSafetyDialog(props)!
  const buttons = elements(root).filter(el => el.type === Button)
  return { props, root, copy: buttons[0]!.props.onClick as () => Promise<void>, open: buttons[1]!.props.onClick as () => Promise<void> }
}
beforeEach(() => { vi.clearAllMocks(); vi.mocked(openExternal).mockResolvedValue({ ok: true }); vi.mocked(writeClipboard).mockResolvedValue() })
describe('MarkdownLinkSafetyDialog', () => {
  it('关闭时不挂弹层；打开时复用可访问宿主确认框与取消入口', () => {
    expect(MarkdownLinkSafetyDialog({ isOpen: false, url: '', onClose: vi.fn(), onConfirm: vi.fn() })).toBeNull()
    const f = fixture()
    expect(f.root.type).toBe(AlertDialog)
    expect(elements(f.root).some(el => el.type === AlertDialogContent)).toBe(true)
    expect(elements(f.root).some(el => el.type === AlertDialogCancel)).toBe(true)
    f.root.props.onOpenChange(false)
    expect(f.props.onClose).toHaveBeenCalledOnce()
    expect(openExternal).not.toHaveBeenCalled()
  })
  it('复制完整 URL，保留确认框且不打开外链', async () => {
    const f = fixture()
    await f.copy()
    expect(writeClipboard).toHaveBeenCalledWith(f.props.url)
    expect(f.props.onClose).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })
  it('确认只走宿主，不调用第三方 window.open 回调；成功才关闭', async () => {
    const f = fixture()
    await f.open()
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(f.props.url)
    expect(f.props.onConfirm).not.toHaveBeenCalled()
    expect(f.props.onClose).toHaveBeenCalledOnce()
  })
  it('宿主拒绝和异常都反馈错误并保留弹层以重试', async () => {
    const f = fixture()
    vi.mocked(openExternal).mockResolvedValueOnce({ ok: false, error: 'blocked' }).mockRejectedValueOnce(new Error('offline'))
    await f.open(); await f.open()
    expect(toast.error).toHaveBeenCalledTimes(2)
    expect(f.props.onClose).not.toHaveBeenCalled()
  })
  it('重复点击确认不重复发起打开', async () => {
    const f = fixture()
    let finish!: (value: { ok: boolean }) => void
    vi.mocked(openExternal).mockReturnValue(new Promise(resolve => { finish = resolve }))
    const pending = f.open()
    await f.open()
    expect(openExternal).toHaveBeenCalledOnce()
    finish({ ok: true }); await pending
  })
})
