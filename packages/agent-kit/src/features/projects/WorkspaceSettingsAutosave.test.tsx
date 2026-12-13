/**
 * 防回归：项目设置打开不抢焦点；图标单控件上传 / 徽章清除与常规页自动保存不能重复提交。
 * 在 node 中检查 JSX 与事件处理，不模拟 DOM，也不代替浏览器焦点验证。
 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { DialogContent } from '@fizz/ui/dialog'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { getAgentHostOrNull, type AgentHost } from '@fizz/agent-client/host'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { WorkspaceRemoveAction, WorkspaceSettingsDialog, WorkspaceSettingsPages } from './WorkspaceSettingsDialog'
import { WorkspaceIconField } from './WorkspaceIconField'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as (() => void)[] }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useId: () => 'test-workspace-icon',
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => {
      hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next
    }]
  },
  useRef: (current: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = { current }
    return hooks.values[index]
  },
  useEffect: (effect: () => void, deps: unknown[]) => {
    const index = hooks.cursor++
    const previous = hooks.values[index] as unknown[] | undefined
    if (!previous || deps.some((dep, i) => !Object.is(dep, previous[i]))) hooks.effects.push(effect)
    hooks.values[index] = deps
  },
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({ useT: () => (text: string) => text }))
vi.mock('@fizz/agent-kit/shared/hooks/use-conversation-seen-blocker', () => ({ useConversationSeenBlocker: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@fizz/agent-client/host', async (original) => ({
  ...await original<typeof import('@fizz/agent-client/host')>(),
  getAgentHostOrNull: vi.fn(() => null),
}))

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => !isValidElement<Record<string, unknown>>(child)
    ? [] : [child, ...elements(child.props.children as ReactNode)])
}
function find(node: ReactNode, predicate: (element: Element) => boolean): Element {
  const found = elements(node).find(predicate)
  if (!found) throw new Error('Expected JSX element')
  return found
}
function render(component: () => ReactNode): ReactNode {
  hooks.cursor = 0
  const tree = component()
  hooks.effects.splice(0).forEach((effect) => effect())
  return tree
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

const workspace = { id: 'project-a', name: 'Project A', path: '/repo/a' } as AgentWorkspace
const noop = (): void => {}
function generalFixture(renameWorkspace = vi.fn(async () => true), target = workspace) {
  const onBusyChange = vi.fn()
  const app = { sshHosts: [], renameWorkspace } as unknown as AgentApp
  const tree = () => render(() => {
    const pages = WorkspaceSettingsPages({
      app, workspace: target, active: 'general', visited: ['general'],
      busyHandlers: { general: onBusyChange, manage: noop, import: noop, plugins: noop, container: noop },
      onOpenChange: noop, onWorkspaceCreated: noop, onImported: noop,
    })
    const general = find(pages, (element) => element.props.onBusyChange === onBusyChange)
    return (general.type as (props: Record<string, unknown>) => ReactNode)(general.props)
  })
  const input = () => find(tree(), (element) => element.type === Input)
  const change = (value: string) => {
    ;(input().props.onChange as (event: { target: { value: string } }) => void)({ target: { value } })
  }
  const blur = () => { (input().props.onBlur as () => void)() }
  return { tree, input, change, blur, renameWorkspace, onBusyChange }
}

class Reader {
  static instances: Reader[] = []
  result: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  readAsDataURL = vi.fn()
  constructor() { Reader.instances.push(this) }
}
function iconFixture(setWorkspaceIcon = vi.fn(async () => true), iconData = '') {
  const onBusyChange = vi.fn()
  const props = {
    app: { setWorkspaceIcon } as unknown as AgentApp,
    workspace: { ...workspace, iconData }, onBusyChange, disabled: false,
  }
  const tree = () => render(() => WorkspaceIconField(props))
  const upload = () => find(tree(), (element) => /^(上传|更换)项目图标$/.test(String(element.props['aria-label'])))
  const pick = (file: File | undefined = { size: 10 } as File) => {
    const event = { target: { files: file ? [file] : [], value: 'chosen.png' } }
    ;(find(tree(), (element) => element.props.type === 'file').props.onChange as (event: unknown) => void)(event)
    expect(event.target.value).toBe('')
  }
  const clear = () => {
    const button = find(tree(), (element) => element.props['aria-label'] === '清除项目图标')
    ;(button.props.onClick as () => void)()
  }
  return { props, tree, upload, pick, clear, setWorkspaceIcon, onBusyChange }
}

beforeEach(() => {
  hooks.values = []; hooks.cursor = 0; hooks.effects = []
  Reader.instances = []
  vi.clearAllMocks()
  vi.mocked(getAgentHostOrNull).mockReturnValue(null)
  vi.stubGlobal('FileReader', Reader)
})

describe('常规设置就地移除', () => {
  function fixture(deleteWorkspace = vi.fn(async () => true), target = workspace) {
    const onOpenChange = vi.fn()
    const onBusyChange = vi.fn()
    const props = {
      app: { deleteWorkspace } as unknown as AgentApp, workspace: target,
      busy: false, active: true, onOpenChange, onBusyChange,
    }
    const tree = () => render(() => WorkspaceRemoveAction(props))
    const button = () => find(tree(), (element) => element.props['data-workspace-remove'] !== undefined)
    const click = () => { (button().props.onClick as () => void)() }
    const label = () => elements(button()).flatMap((element) => Children.toArray(element.props.children as ReactNode))
      .filter((child) => typeof child === 'string').join('')
    return { props, tree, button, click, label, deleteWorkspace, onOpenChange, onBusyChange }
  }

  it('第一次点击只变为确认按钮，第二次才移除并关闭', async () => {
    const f = fixture()
    expect(f.label()).toContain('移除工作区')
    f.click()
    expect(f.label()).toContain('确认移除吗？')
    expect(f.deleteWorkspace).not.toHaveBeenCalled()
    f.click()
    await vi.waitFor(() => expect(f.onOpenChange).toHaveBeenCalledExactlyOnceWith(false))
    expect(f.deleteWorkspace).toHaveBeenCalledExactlyOnceWith('project-a', { deleteWorktree: false })
  })

  it.each(['onMouseLeave', 'onBlur'] as const)('%s 后恢复按钮，再点击必须重新确认', (event) => {
    const f = fixture()
    f.click()
    ;(f.button().props[event] as () => void)()
    expect(f.label()).not.toContain('确认移除吗？')
    f.click()
    expect(f.label()).toContain('确认移除吗？')
    expect(f.deleteWorkspace).not.toHaveBeenCalled()
  })

  it('切离常规页或其他保存开始时撤销确认，忙碌时不能移除', () => {
    const f = fixture()
    f.click()
    f.props.active = false
    f.tree()
    f.props.active = true
    expect(f.label()).not.toContain('确认移除吗？')
    f.click()
    f.props.busy = true
    expect(f.button().props.disabled).toBe(true)
    f.click()
    f.props.busy = false
    expect(f.label()).not.toContain('确认移除吗？')
    expect(f.deleteWorkspace).not.toHaveBeenCalled()
  })

  it('请求期间显示忙碌，同一个确认回调重复触发也只提交一次', async () => {
    const pending = deferred<boolean>()
    const f = fixture(vi.fn(() => pending.promise))
    f.click()
    const confirm = f.button().props.onClick as () => void
    confirm(); confirm()
    expect(f.button().props.disabled).toBe(true)
    expect(f.label()).toContain('正在移除…')
    expect(f.onBusyChange).toHaveBeenLastCalledWith(true)
    expect(f.deleteWorkspace).toHaveBeenCalledOnce()
    pending.resolve(true)
    await vi.waitFor(() => expect(f.onOpenChange).toHaveBeenCalledWith(false))
    f.tree()
    expect(f.onBusyChange).toHaveBeenLastCalledWith(false)
  })

  it.each(['false', 'throw'])('失败（%s）不关闭，解除忙碌并要求重新确认才能重试', async (failure) => {
    const remove = vi.fn(async () => true)
    if (failure === 'throw') remove.mockRejectedValueOnce(new Error('offline'))
    else remove.mockResolvedValueOnce(false)
    const f = fixture(remove)
    f.click(); f.click()
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('移除工作区失败'))
    expect(f.onOpenChange).not.toHaveBeenCalled()
    expect(f.button().props.disabled).toBe(false)
    expect(f.label()).not.toContain('确认移除吗？')
    f.click()
    expect(remove).toHaveBeenCalledOnce()
    f.click()
    await vi.waitFor(() => expect(f.onOpenChange).toHaveBeenCalledWith(false))
  })

  it('保留 worktree 删除选项；更改选项后需要重新确认', async () => {
    const f = fixture(undefined, { ...workspace, isWorktree: true })
    f.click()
    const option = find(f.tree(), (element) => typeof element.props.onCheckedChange === 'function')
    ;(option.props.onCheckedChange as (checked: boolean) => void)(true)
    expect(f.label()).not.toContain('确认移除吗？')
    f.click(); f.click()
    await vi.waitFor(() => expect(f.deleteWorkspace).toHaveBeenCalledExactlyOnceWith('project-a', { deleteWorktree: true }))
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('项目常规设置自动保存', () => {
  it('名称排在图标上方，图标后仍是位置和移除操作', () => {
    const nodes = elements(generalFixture().tree())
    const nameIndex = nodes.findIndex((element) => element.type === Input)
    const iconIndex = nodes.findIndex((element) => element.type === WorkspaceIconField)
    const pathIndex = nodes.findIndex((element) => Children.toArray(element.props.children as ReactNode).includes('位置'))
    const removeIndex = nodes.findIndex((element) => element.type === WorkspaceRemoveAction)
    expect(nameIndex).toBeLessThan(iconIndex)
    expect(iconIndex).toBeLessThan(pathIndex)
    expect(pathIndex).toBeLessThan(removeIndex)
  })

  function desktopHost(openFileManagerAt = vi.fn<NonNullable<AgentHost['openFileManagerAt']>>(async () => ({ ok: true }))) {
    const host = { capabilities: { localServer: true }, openFileManagerAt } as unknown as AgentHost
    vi.mocked(getAgentHostOrNull).mockReturnValue(host)
    return { host, openFileManagerAt }
  }
  const openDirectoryButton = (tree: ReactNode) => find(tree, (element) => element.type === Button && element.props['aria-label'] === '在文件管理器中打开')

  it('本机宿主在路径末尾显示打开图标，点击调用系统文件管理器并保持宿主上下文', async () => {
    const { host, openFileManagerAt } = desktopHost()
    const tree = generalFixture().tree()
    const path = find(tree, (element) => Children.toArray(element.props.children as ReactNode).includes('/repo/a'))
    const button = openDirectoryButton(path)
    expect(button.props.type).toBe('button')
    expect(button.props.disabled).toBe(false)
    await (button.props.onClick as () => Promise<void>)()
    expect(openFileManagerAt).toHaveBeenCalledExactlyOnceWith('/repo/a')
    expect(openFileManagerAt.mock.contexts[0]).toBe(host)
  })

  it.each(['no-host', 'no-method', 'remote-server', 'remote-workspace', 'empty-path'])('%s 不显示会误开本机目录的入口', (reason) => {
    const { host, openFileManagerAt } = desktopHost()
    let target = workspace
    if (reason === 'no-host') vi.mocked(getAgentHostOrNull).mockReturnValue(null)
    else if (reason === 'no-method') host.openFileManagerAt = undefined
    else if (reason === 'remote-server') host.capabilities.localServer = false
    else if (reason === 'remote-workspace') target = { ...workspace, remote: { hostId: 'ssh-a' } } as AgentWorkspace
    else target = { ...workspace, path: '' }
    expect(elements(generalFixture(undefined, target).tree()).some((element) => element.props['aria-label'] === '在文件管理器中打开')).toBe(false)
    expect(openFileManagerAt).not.toHaveBeenCalled()
  })

  it('目录缺失或正在移除时禁用打开入口，事件也不会调用宿主', async () => {
    const { openFileManagerAt } = desktopHost()
    const missing = generalFixture(undefined, { ...workspace, dirMissing: true })
    expect(openDirectoryButton(missing.tree()).props.disabled).toBe(true)
    await (openDirectoryButton(missing.tree()).props.onClick as () => Promise<void>)()
    hooks.values = []; hooks.effects = []
    const f = generalFixture()
    ;(find(f.tree(), (element) => element.type === WorkspaceRemoveAction).props.onBusyChange as (busy: boolean) => void)(true)
    expect(openDirectoryButton(f.tree()).props.disabled).toBe(true)
    await (openDirectoryButton(f.tree()).props.onClick as () => Promise<void>)()
    expect(openFileManagerAt).not.toHaveBeenCalled()
  })

  it.each(['result-error', 'no-error', 'rejection'])('打开目录失败（%s）显示错误，不产生未处理的拒绝', async (failure) => {
    const open = vi.fn<NonNullable<AgentHost['openFileManagerAt']>>()
    if (failure === 'rejection') open.mockRejectedValueOnce(new Error('IPC failed'))
    else open.mockResolvedValueOnce({ ok: false, ...(failure === 'result-error' ? { error: 'Permission denied' } : {}) })
    desktopHost(open)
    await (openDirectoryButton(generalFixture().tree()).props.onClick as () => Promise<void>)()
    expect(toast.error).toHaveBeenCalledWith(failure === 'result-error' ? 'Permission denied' : '打开文件管理器失败')
  })

  it('上传、保存和清除共享同一个固定尺寸的 flex 图标区域，不受图片基线或固有尺寸影响', async () => {
    const f = iconFixture()
    const frame = () => find(f.tree(), (element) => element.type === 'div' && Children.toArray(element.props.children as ReactNode).some((child) => isValidElement<Record<string, unknown>>(child) && child.props.id === 'test-workspace-icon'))
    const assertFrame = () => {
      const classes = String(frame().props.className).split(/\s+/)
      expect(classes).toContain('flex')
      expect(classes).toContain('size-12')
      expect(f.upload().props.className).toContain('size-full')
    }
    assertFrame()
    f.pick()
    assertFrame()
    Reader.instances[0].result = 'data:image/png;base64,new'
    Reader.instances[0].onload?.()
    await vi.waitFor(() => expect(f.upload().props['aria-label']).toBe('更换项目图标'))
    assertFrame()
    expect(find(f.tree(), (element) => element.type === 'img').props).toMatchObject({ width: 48, height: 48, draggable: false })
    f.clear()
    await vi.waitFor(() => expect(f.upload().props['aria-label']).toBe('上传项目图标'))
    assertFrame()
  })

  it('打开项目设置显式禁止初始聚焦，不改变共享弹窗', () => {
    const tree = render(() => WorkspaceSettingsDialog({
      app: {} as AgentApp, workspace, onOpenChange: noop, onWorkspaceCreated: noop, onImported: noop,
    }))
    expect(find(tree, (element) => element.type === DialogContent).props.initialFocus).toBe(false)
  })

  it('名称与图标均不再显示保存按钮', () => {
    const general = generalFixture()
    expect(elements(general.tree()).some((element) => Children.toArray(element.props.children as ReactNode).includes('保存'))).toBe(false)
    hooks.values = []
    expect(elements(iconFixture().tree()).some((element) => Children.toArray(element.props.children as ReactNode).includes('保存'))).toBe(false)
  })

  it('空图标只显示一个可点击图片控件，不再显示独立选择或清除按钮', () => {
    const f = iconFixture()
    const tree = f.tree()
    expect(elements(tree).filter((element) => element.type === Button)).toHaveLength(1)
    expect(f.upload().props['aria-label']).toBe('上传项目图标')
    expect(f.upload().props.type).toBe('button')
    expect(elements(tree).some((element) => element.props['aria-label'] === '清除项目图标')).toBe(false)
    expect(elements(tree).some((element) => Children.toArray(element.props.children as ReactNode).includes('选择图片'))).toBe(false)
  })

  it('已有图片时直接点图替换，右上角红色叉徽章是独立按钮而非嵌套按钮', () => {
    const f = iconFixture(undefined, 'old-icon')
    const tree = f.tree()
    const upload = f.upload()
    expect(upload.props['aria-label']).toBe('更换项目图标')
    expect(find(upload.props.children as ReactNode, (element) => element.type === 'img').props.src).toBe('old-icon')
    const clear = find(tree, (element) => element.props['aria-label'] === '清除项目图标')
    expect(clear.props.type).toBe('button')
    expect(clear.props.variant).toBe('destructive')
    expect(clear.props.className).toContain('absolute')
    expect(clear.props.className).toContain('-right-1')
    expect(clear.props.className).toContain('-top-1')
    expect(clear.props.className).toContain('rounded-full')
    expect(elements(upload.props.children as ReactNode).some((element) => element.type === Button)).toBe(false)
  })

  it('点击图标打开文件选择器，标签和帮助文字关联到可聚焦的图片按钮', () => {
    const f = iconFixture()
    const tree = f.tree()
    const input = find(tree, (element) => element.props.type === 'file')
    const click = vi.fn()
    ;(input.props.ref as { current: unknown }).current = { click }
    const upload = f.upload()
    ;(upload.props.onClick as () => void)()
    expect(click).toHaveBeenCalledOnce()
    expect(elements(tree).some((element) => element.props.htmlFor === upload.props.id)).toBe(true)
    expect(elements(tree).some((element) => element.props.id === upload.props['aria-describedby'])).toBe(true)
  })

  it('点击清除徽章仅清除图片，不打开选择器；成功后徽章消失并恢复上传状态', async () => {
    const f = iconFixture(undefined, 'old-icon')
    const input = find(f.tree(), (element) => element.props.type === 'file')
    const click = vi.fn()
    ;(input.props.ref as { current: unknown }).current = { click }
    f.clear()
    await vi.waitFor(() => expect(f.setWorkspaceIcon).toHaveBeenCalledExactlyOnceWith('project-a', null))
    await vi.waitFor(() => expect(f.upload().props['aria-label']).toBe('上传项目图标'))
    expect(click).not.toHaveBeenCalled()
    expect(elements(f.tree()).some((element) => element.props['aria-label'] === '清除项目图标')).toBe(false)
    expect(elements(f.tree()).some((element) => element.type === 'img')).toBe(false)
  })

  it('外部忙碌时图片按钮、清除徽章和文件选择均不可用', () => {
    const f = iconFixture(undefined, 'old-icon')
    f.props.disabled = true
    const tree = f.tree()
    const input = find(tree, (element) => element.props.type === 'file')
    const click = vi.fn()
    ;(input.props.ref as { current: unknown }).current = { click }
    expect(f.upload().props.disabled).toBe(true)
    expect(find(tree, (element) => element.props['aria-label'] === '清除项目图标').props.disabled).toBe(true)
    expect(input.props.disabled).toBe(true)
    ;(f.upload().props.onClick as () => void)()
    f.clear()
    expect(click).not.toHaveBeenCalled()
    expect(f.setWorkspaceIcon).not.toHaveBeenCalled()
  })

  it('移除操作纳入常规页忙碌锁，同时禁止改名和更换图标', () => {
    const f = generalFixture()
    f.change('New Name')
    const remove = find(f.tree(), (element) => element.type === WorkspaceRemoveAction)
    ;(remove.props.onBusyChange as (busy: boolean) => void)(true)
    expect(f.input().props.disabled).toBe(true)
    expect(find(f.tree(), (element) => element.type === WorkspaceIconField).props.disabled).toBe(true)
    expect(f.onBusyChange).toHaveBeenLastCalledWith(true)
    f.blur()
    expect(f.renameWorkspace).not.toHaveBeenCalled()
  })

  it.each(['Project A', ' Project A ', '', '  '])('失焦不提交未修改或空白名称：%j', (value) => {
    const f = generalFixture()
    f.change(value)
    f.blur()
    expect(f.renameWorkspace).not.toHaveBeenCalled()
  })

  it('名称只在失焦时提交 trim 后的值，成功后重复失焦不再提交', async () => {
    const f = generalFixture()
    f.change(' New Name ')
    expect(f.renameWorkspace).not.toHaveBeenCalled()
    f.blur()
    await vi.waitFor(() => expect(f.input().props.value).toBe('New Name'))
    f.blur()
    expect(f.renameWorkspace).toHaveBeenCalledExactlyOnceWith('project-a', 'New Name')
  })

  it('保存期间重复 blur 不并发提交，并向外报告忙碌', async () => {
    const pending = deferred<boolean>()
    const f = generalFixture(vi.fn(() => pending.promise))
    f.change('New Name')
    const staleBlur = f.input().props.onBlur as () => void
    staleBlur(); staleBlur()
    expect(f.renameWorkspace).toHaveBeenCalledOnce()
    expect(f.input().props.disabled).toBe(true)
    expect(f.onBusyChange).toHaveBeenLastCalledWith(true)
    pending.resolve(true)
    await vi.waitFor(() => expect(f.input().props.disabled).toBe(false))
    expect(f.onBusyChange).toHaveBeenLastCalledWith(false)
  })

  it.each(['false', 'throw'])('改名失败（%s）保留草稿、解除忙碌并允许下次失焦重试', async (failure) => {
    const rename = vi.fn(async () => true)
    if (failure === 'throw') rename.mockRejectedValueOnce(new Error('offline'))
    else rename.mockResolvedValueOnce(false)
    const f = generalFixture(rename)
    f.change('New Name')
    f.blur()
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('改名失败'))
    expect(f.input().props.value).toBe('New Name')
    expect(f.input().props.disabled).toBe(false)
    f.blur()
    await vi.waitFor(() => expect(rename).toHaveBeenCalledTimes(2))
  })

  it('Enter 通过 blur 保存，输入法确认 Enter 不触发失焦', () => {
    const f = generalFixture()
    const blur = vi.fn()
    const preventDefault = vi.fn()
    const keyDown = f.input().props.onKeyDown as (event: unknown) => void
    keyDown({ key: 'Enter', nativeEvent: { isComposing: true }, currentTarget: { blur }, preventDefault })
    expect(blur).not.toHaveBeenCalled()
    keyDown({ key: 'Enter', nativeEvent: { isComposing: false }, currentTarget: { blur }, preventDefault })
    expect(blur).toHaveBeenCalledOnce()
    expect(preventDefault).toHaveBeenCalledOnce()
  })

  it('图标从读文件到保存全程忙碌，选取完成直接落库且不并发清除', async () => {
    const pending = deferred<boolean>()
    const f = iconFixture(vi.fn(() => pending.promise), 'old-icon')
    f.pick()
    f.tree()
    expect(f.onBusyChange).toHaveBeenLastCalledWith(true)
    expect(f.upload().props.disabled).toBe(true)
    expect(find(f.tree(), (element) => element.props['aria-label'] === '清除项目图标').props.disabled).toBe(true)
    expect(f.tree()).toMatchObject({ props: { 'aria-busy': true } })
    f.pick()
    expect(Reader.instances).toHaveLength(1)
    f.clear()
    expect(f.setWorkspaceIcon).not.toHaveBeenCalled()
    Reader.instances[0].result = 'data:image/png;base64,new'
    Reader.instances[0].onload?.()
    await vi.waitFor(() => expect(f.setWorkspaceIcon).toHaveBeenCalledExactlyOnceWith('project-a', 'data:image/png;base64,new'))
    pending.resolve(true)
    await vi.waitFor(() => {
      f.tree()
      expect(f.onBusyChange).toHaveBeenLastCalledWith(false)
    })
    expect(find(f.tree(), (element) => element.type === 'img').props.src).toBe('data:image/png;base64,new')
  })

  it.each(['onerror', 'onabort'] as const)('图标读取 %s 后不提交，解除忙碌且保留原图', async (event) => {
    const f = iconFixture(undefined, 'old-icon')
    f.pick()
    Reader.instances[0][event]?.()
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('读取图片失败'))
    f.tree()
    expect(f.onBusyChange).toHaveBeenLastCalledWith(false)
    expect(f.setWorkspaceIcon).not.toHaveBeenCalled()
    expect(find(f.tree(), (element) => element.type === 'img').props.src).toBe('old-icon')
  })

  it.each(['false', 'throw'])('图标保存失败（%s）保留原图，可以再次选择同一个文件重试', async (failure) => {
    const save = vi.fn(async () => true)
    if (failure === 'throw') save.mockRejectedValueOnce(new Error('offline'))
    else save.mockResolvedValueOnce(false)
    const f = iconFixture(save, 'old-icon')
    f.pick()
    Reader.instances[0].result = 'data:image/png;base64,new'
    Reader.instances[0].onload?.()
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('图标保存失败'))
    expect(find(f.tree(), (element) => element.type === 'img').props.src).toBe('old-icon')
    expect(f.onBusyChange).toHaveBeenLastCalledWith(false)
    f.pick()
    Reader.instances[1].result = 'data:image/png;base64,new'
    Reader.instances[1].onload?.()
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith('图标已更新'))
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('取消文件选择不读取、不清除已有图标', () => {
    const f = iconFixture(undefined, 'old-icon')
    const event = { target: { files: [], value: '' } }
    ;(find(f.tree(), (element) => element.props.type === 'file').props.onChange as (event: unknown) => void)(event)
    expect(Reader.instances).toHaveLength(0)
    expect(f.setWorkspaceIcon).not.toHaveBeenCalled()
    expect(find(f.tree(), (element) => element.type === 'img').props.src).toBe('old-icon')
  })

  it('超大图标不读取、不提交；清除仍立即保存', async () => {
    const f = iconFixture(undefined, 'old-icon')
    f.pick({ size: 256 * 1024 + 1 } as File)
    expect(Reader.instances).toHaveLength(0)
    expect(f.setWorkspaceIcon).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith('图标不能超过 256 KB')
    f.clear()
    await vi.waitFor(() => expect(f.setWorkspaceIcon).toHaveBeenCalledExactlyOnceWith('project-a', null))
    expect(elements(f.tree()).some((element) => element.type === 'img')).toBe(false)
  })
})
