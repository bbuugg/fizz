/** 防回归：工作区流程迁出外壳后仍复用宿主的新建动作与目录源；系统框的迟到结果不能越过模块注销。 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { CommandItem } from '@fizz/ui/command'
import type { AgentPaletteContext } from '@fizz/agent-kit/shared/lib/agent-palette'
import type { PaletteActions, PalettePageProps } from '@fizz/agent-kit/shared/lib/palette-modules'
import { DirectoryBrowser } from '@fizz/agent-kit/shared/components/ServerDirPicker'
import { HostPaletteList } from '@fizz/agent-kit/features/hosts/HostPaletteList'
import { ADD_DIR_ACTION, ADD_REMOTE_ACTION } from './workspace-add-actions'
import { workspacePaletteModule } from './workspace-palette'

const native = vi.hoisted(() => ({ pick: vi.fn(async () => '/project') }))
vi.mock('@fizz/agent-client/host', async original => ({
  ...await original<typeof import('@fizz/agent-client/host')>(),
  getAgentHostOrNull: () => ({ pickLocalDirectory: native.pick }),
}))
type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap(child => isValidElement<Record<string, unknown>>(child) ? [child, ...elements(child.props.children as ReactNode)] : [])
}
function fixture() {
  const controller = new AbortController()
  const closed = vi.fn()
  const actions: PaletteActions = { signal: controller.signal, query: '', push: vi.fn(), back: vi.fn(), close: closed,
    run: action => { closed(); void action() } }
  const source = { list: vi.fn(), mkdir: vi.fn() }
  const host = { id: 'ssh', name: 'Server', kind: 'ssh', host: 'example.test', username: 'user', port: 22 }
  const context = { app: { hostGroups: [] }, t: (key: string) => key, workspaceAdd: {
    actions: [{ value: ADD_DIR_ACTION, label: 'Local' }, { value: ADD_REMOTE_ACTION, label: 'Remote' }, { value: 'git', label: 'Git' }],
    onAction: vi.fn(), addDirectory: vi.fn(), addRemoteWorkspace: vi.fn(), remoteHosts: [host], remoteDirSource: vi.fn(() => source),
  } } as unknown as AgentPaletteContext
  const contribution = () => workspacePaletteModule.resolve(context, actions)
  const props = (): PalettePageProps => ({ active: true, query: '', params: undefined, leading: null,
    onQueryChange: vi.fn(), actions, listRef: { current: null } })
  return { controller, closed, actions, source, host, context, contribution, props }
}
describe('workspace palette module', () => {
  it('本地 / 远端在模块内导航，其他新建方式先关闭再交回原有宿主动作', () => {
    const f = fixture()
    const root = f.contribution().page!('add', undefined)!.render(f.props())
    const commands = elements(root).filter(el => el.type === CommandItem)
    ;(commands[0]!.props.onSelect as () => void)()
    expect(f.actions.push).toHaveBeenCalledWith('local-dir')
    ;(commands[1]!.props.onSelect as () => void)()
    expect(f.actions.push).toHaveBeenCalledWith('remote-hosts')
    const order: string[] = []
    f.closed.mockImplementation(() => { order.push('close') })
    vi.mocked(f.context.workspaceAdd.onAction).mockImplementation(value => { order.push(value) })
    ;(commands[2]!.props.onSelect as () => void)()
    expect(order).toEqual(['close', 'git'])
  })
  it('远端页保存所选主机的数据源，保留家目录起点并通过原入口登记目录', () => {
    const f = fixture()
    const hostPage = f.contribution().page!('remote-hosts', undefined)!.render(f.props())
    const list = elements(hostPage).find(el => el.type === HostPaletteList)!
    ;(list.props.onSelect as (host: unknown) => void)(f.host)
    const params = { hostId: 'ssh', hostName: 'Server', source: f.source }
    expect(f.actions.push).toHaveBeenCalledWith('remote-dir', params)
    const page = f.contribution().page!('remote-dir', params)!.render({ ...f.props(), params })
    const browser = elements(page).find(el => el.type === DirectoryBrowser)!
    expect(browser.props.source).toBe(f.source)
    expect(browser.props.initialPath).toBeUndefined()
    ;(browser.props.onPick as (path: string) => void)('/srv/project')
    expect(f.closed).toHaveBeenCalledOnce()
    expect(f.context.workspaceAdd.addRemoteWorkspace).toHaveBeenCalledWith('ssh', '/srv/project')
    f.context.workspaceAdd.remoteHosts = []
    expect(f.contribution().page!('remote-dir', params)).toBeUndefined()
  })
  it('先关面板再弹系统框，模块注销后不接受系统框迟到的目录', async () => {
    const f = fixture()
    native.pick.mockClear()
    const footer = f.contribution().page!('local-dir', undefined)!.footer!(f.props()) as ReactElement<{ onPick: () => void }>
    footer.props.onPick()
    expect(f.closed).toHaveBeenCalledOnce()
    expect(native.pick).toHaveBeenCalledOnce()
    f.controller.abort()
    await Promise.resolve(); await Promise.resolve()
    expect(f.context.workspaceAdd.addDirectory).not.toHaveBeenCalled()
  })
})
