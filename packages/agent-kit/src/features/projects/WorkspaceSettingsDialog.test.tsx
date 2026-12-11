/**
 * 防回归：项目设置复用早期 SettingsDialog 的桌面两栏 / 手机两级 UI；
 * 手机二级页实底须保留圆角裁切；切页保留草稿，门控及异步完成协调不能丢。
 * 静态渲染不代替键盘 / 浏览器验证。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { AgentWorkspace } from '@fizz/contracts/agent-api'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  buildWorkspaceSettingsGroups,
  createWorkspaceSettingsCompletion,
  WorkspaceSettingsContent,
  WorkspaceSettingsPages,
  type WorkspaceSettingsPageId
} from './WorkspaceSettingsDialog'
import { WorkspaceSettingsPanel } from './WorkspaceSettingsPanel'
import { WorkspaceSettingsPage } from './WorkspaceSettingsPage'
import { NewWorktreePage } from './NewWorktreePage'
import { ManageWorktreesPage } from './ManageWorktreesPage'
import { ImportConversationsPage } from './ImportConversationsPage'
import { WorkspaceRemovePage } from './WorkspaceRemovePage'
import { ContainerSettingsForm } from './ContainerSettingsForm'

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useLayoutEffect: react.useEffect }
})
vi.mock('@fizz/agent-kit/shared/lib/state-ws', () => ({ useStateValue: (_key: string, fallback: unknown) => fallback }))
vi.mock('@fizz/agent-kit/shared/hooks/useIsMobile', () => ({ useIsMobile: () => false }))
vi.mock('@fizz/agent-kit/shared/components/PluginsPanel', () => ({
  PluginsPanel: ({ workspaceId, inlineSettings }: { workspaceId: string; inlineSettings: boolean }) =>
    <div data-project-plugins={workspaceId} data-inline-settings={inlineSettings} />
}))

const workspace = { id: 'project-a', name: 'Project A', path: '/repo/a' } as AgentWorkspace
const app = { sshHosts: [], acpAgents: [], conversations: [], workspaces: [workspace], error: null } as unknown as AgentApp
const noop = (): void => {}

function renderContent(target: AgentWorkspace = workspace): string {
  return renderToStaticMarkup(<WorkspaceSettingsContent app={app} workspace={target} onOpenChange={noop} onWorkspaceCreated={noop} onImported={noop} onBusyChange={noop} />)
}

function renderPages(target: AgentWorkspace = workspace, active: WorkspaceSettingsPageId = 'general', visited: WorkspaceSettingsPageId[] = [active]): string {
  return renderToStaticMarkup(
    <WorkspaceSettingsPages
      app={app} workspace={target} active={active} visited={visited}
      busyHandlers={{ general: noop, manage: noop, import: noop, plugins: noop, container: noop }}
      onOpenChange={noop} onWorkspaceCreated={noop} onImported={noop}
    />
  )
}

describe('WorkspaceSettingsContent 历史设置布局', () => {
  it('桌面首屏是分组菜单与常规页，不再把所有表单铺成一页', () => {
    const html = renderContent()
    expect(html).toContain('data-slot="settings-nav-list"')
    for (const id of ['general', 'manage', 'import', 'plugins']) {
      expect(html).toContain(`data-settings-item="${id}"`)
    }
    expect(html).not.toContain('data-settings-item="create"')
    expect(html).toContain('aria-current="page"')
    expect(html).toContain('workspace-settings-name')
    expect(html).toContain('aria-label="上传项目图标"')
    expect(html).not.toContain('>选择图片<')
    expect(html).toContain('/repo/a')
    expect(html).not.toContain('data-settings-item="remove"')
    expect(html).not.toContain('重新扫描')
    expect(html).not.toContain('new-worktree-id')
    expect(html).not.toContain('选择 ACP Agent')
    expect(html).not.toContain('data-project-plugins=')
    expect(html).not.toContain('移除工作区？')
    expect(html).not.toMatch(/\sborder-t(?:\s|")/)
    expect(html).not.toContain('role="tab')
    expect(html).not.toContain('role="dialog"')
  })
  it('切页保留已访问表单及其独立滚动容器，只让当前页可操作', () => {
    const html = renderPages(workspace, 'manage', ['general', 'manage'])
    expect(html).toMatch(/data-workspace-settings-page="general"[^>]*hidden=""[^>]*inert=""/)
    expect(html).toContain('workspace-settings-name')
    expect(html).toContain('data-workspace-settings-page="manage"')
    expect(html).not.toContain('data-workspace-settings-page="create"')
    expect(html).not.toContain('new-worktree-id')
    expect(html).not.toContain('new-worktree-name')
    expect(html).toContain('重新扫描')
    expect(html).toContain('新建工作区')
    expect(html).not.toContain('data-project-plugins=')
  })
  it('项目插件仍为内嵌设置，不额外套一层弹窗', () => {
    const html = renderPages(workspace, 'plugins')
    expect(html).toContain('data-project-plugins="project-a"')
    expect(html).toContain('data-inline-settings="true"')
    expect(html).not.toContain('role="dialog"')
  })
  it('移除直接放在常规页，不再保留独立菜单与完整确认页', () => {
    const html = renderPages()
    expect(html).toContain('移除工作区')
    expect(html).toContain('worktree 工作区会一起移出列表，定时任务会一起清掉')
    expect(html).not.toContain('data-workspace-settings-page="remove"')
    expect(buildWorkspaceSettingsGroups(workspace).flatMap((group) => group.items.map((item) => item.id))).not.toContain('remove')
    expect(html).not.toContain('移除工作区？')
    expect(html).not.toContain('同时删除 git worktree')
  })
  it('常规页仍保留 worktree 目录删除选项与数据丢失说明，默认不勾选', () => {
    const html = renderPages({ ...workspace, isWorktree: true })
    expect(html).toContain('同时删除 git worktree')
    expect(html).toContain('未提交的改动会丢')
    expect(html).toContain('aria-checked="false"')
    expect(html).not.toContain('data-checked=""')
  })
  it('远端项目不挂载本地 worktree 清单与新建表单', () => {
    const remote = { ...workspace, remote: { hostId: 'host' } } as AgentWorkspace
    const html = renderPages(remote, 'general', ['general', 'manage', 'plugins'])
    const ids = buildWorkspaceSettingsGroups(remote).flatMap((group) => group.items.map((item) => item.id))
    expect(ids).not.toContain('manage')
    expect(ids).not.toContain('create')
    expect(html).toContain('主机已删除')
    expect(html).not.toContain('重新扫描')
    expect(html).not.toContain('new-worktree-id')
    expect(html).toContain('data-project-plugins="project-a"')
  })
  it('缺失目录时 worktree 与容器只留解释，不挂表单', () => {
    const html = renderPages({ ...workspace, container: {}, dirMissing: true } as AgentWorkspace, 'manage', ['manage', 'container'])
    expect(html).toContain('工作区目录不存在')
    expect(html).not.toContain('重新扫描')
    expect(html).not.toContain('new-worktree-id')
    expect(html).not.toContain('新建工作区')
    expect(html).not.toContain('container-memory-limit')
  })
  it('容器服务不可用时保留解释，不挂载保存表单', () => {
    const html = renderPages({ ...workspace, container: {} } as AgentWorkspace, 'container')
    expect(html).toContain('容器服务不可用')
    expect(html).not.toContain('container-memory-limit')
  })
})

describe('WorkspaceSettingsDialog 弹窗边界', () => {
  it('保留弹窗尺寸，收紧外壳与内容区的叠加内边距，无单页底栏', () => {
    const source = readFileSync(new URL('./WorkspaceSettingsDialog.tsx', import.meta.url), 'utf8')
    expect(source).toContain('max-w-[min(56rem,calc(100%-2rem))]')
    expect(source).toContain('max-md:h-[88dvh]')
    expect(source).not.toContain('h-[min(46rem,88dvh)]')
    expect(source).not.toContain("{tr('关闭')}")
    expect(source).toContain('gap-3 p-3')
    expect(source).not.toContain('max-md:p-4')
    const panel = readFileSync(new URL('./WorkspaceSettingsPanel.tsx', import.meta.url), 'utf8')
    expect(panel).toContain('h-[60dvh]')
    expect(panel).toContain('w-44')
    expect(panel).toContain('rounded-lg bg-background p-3')
    expect(panel).not.toContain('h-[60dvh] gap-2 px-2 pb-2')
    expect(panel).toContain('px-1 pb-1')
  })

  it.each([true, false])('手机菜单 / 详情互相隔离，menuOpen=%s', (menuOpen) => {
    const html = renderToStaticMarkup(
      <WorkspaceSettingsPanel groups={buildWorkspaceSettingsGroups(workspace)} value="general" isMobile menuOpen={menuOpen} busy={false} onSelect={noop} onBack={noop}>
        <input aria-label="名称" />
      </WorkspaceSettingsPanel>
    )
    expect(html).toContain('返回项目设置')
    expect(html).toContain('bg-surface-1')
    const detailTag = html.match(/<div\b[^>]*data-workspace-settings-detail=""[^>]*>/)?.[0] ?? ''
    expect(detailTag).toContain('rounded-lg')
    expect(detailTag).toContain('overflow-hidden')
    expect(detailTag).toContain('px-1 pb-1')
    expect(html).toContain('transition-[left]')
    expect(html).toContain('motion-reduce:transition-none')
    expect(html).toMatch(menuOpen ? /data-workspace-settings-detail=""[^>]*aria-hidden="true"[^>]*inert=""/ : /<nav[^>]*aria-hidden="true"[^>]*inert=""/)
    expect(html).toContain(menuOpen ? 'left-full' : 'left-0')
  })

  it('任一页忙碌时菜单和手机返回键一起禁用', () => {
    const html = renderToStaticMarkup(
      <WorkspaceSettingsPanel groups={buildWorkspaceSettingsGroups(workspace)} value="general" isMobile menuOpen={false} busy onSelect={noop} onBack={noop} />
    )
    expect(html.match(/<button\b[^>]*disabled=""/g)).toHaveLength(5)
  })

  it('worktree 成功不能绕过仍在忙的导入；全部结束后才执行一次最后的成功落点', () => {
    const completion = createWorkspaceSettingsCompletion()
    const created = vi.fn()
    const imported = vi.fn()
    completion.setBusy('import', true)
    completion.setBusy('manage', true)
    completion.complete(created)
    completion.setBusy('manage', false)
    expect(created).not.toHaveBeenCalled()
    completion.complete(imported)
    expect(imported).not.toHaveBeenCalled()
    completion.setBusy('import', false)
    expect(created).not.toHaveBeenCalled()
    expect(imported).toHaveBeenCalledTimes(1)
    completion.setBusy('import', false)
    expect(imported).toHaveBeenCalledTimes(1)
  })

  it('取消待处理落点后，卸载分节的 busy 清理不能再跳转', () => {
    const completion = createWorkspaceSettingsCompletion()
    const navigate = vi.fn()
    completion.setBusy('import', true)
    completion.complete(navigate)
    completion.cancel()
    completion.setBusy('import', false)
    completion.complete(navigate)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('StrictMode 清理后重新激活，仍能完成当前分节的成功导航', () => {
    const completion = createWorkspaceSettingsCompletion()
    const navigate = vi.fn()
    completion.cancel()
    completion.activate()
    completion.setBusy('manage', true)
    completion.complete(navigate)
    expect(navigate).not.toHaveBeenCalled()
    completion.setBusy('manage', false)
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('成功关闭与导航统一通过等待全部分节空闲的入口', () => {
    const source = readFileSync(new URL('./WorkspaceSettingsDialog.tsx', import.meta.url), 'utf8')
    expect(source).toContain('completion.complete(')
    expect(source).toContain('completion.setBusy(id, value)')
    expect(source).toContain('useConversationSeenBlocker(props.workspace !== null)')
  })

  it('图标、名称与移除共同占用常规页忙碌锁，不能在请求途中切走或关闭', () => {
    const dialog = readFileSync(new URL('./WorkspaceSettingsDialog.tsx', import.meta.url), 'utf8')
    const icon = readFileSync(new URL('./WorkspaceIconField.tsx', import.meta.url), 'utf8')
    expect(dialog).toContain('const busy = saving || iconSaving || removing')
    expect(dialog).toContain('onBusyChange={setIconSaving}')
    expect(dialog).toContain('onBusyChange={setRemoving}')
    expect(icon).toContain('onBusyChange?.(saving)')
    expect(icon).toContain('return () => onBusyChange?.(false)')
  })
})

describe('WorkspaceSettingsPage 纯内容迁移', () => {
  it('系统与项目设置共用导航原语，功能页继续保持纯内容', () => {
    for (const path of ['../settings/DesktopSettingsPanel.tsx', '../settings/MobileSettingsPanel.tsx']) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8')
      expect(source).toContain('@fizz/ui/settings-navigation')
      expect(source).toContain('<SettingsNavList')
    }
    for (const name of ['WorkspaceSettingsPage', 'NewWorktreePage', 'ManageWorktreesPage', 'ImportConversationsPage', 'WorkspaceRemovePage', 'ContainerSettingsForm']) {
      const source = readFileSync(new URL(`./${name}.tsx`, import.meta.url), 'utf8')
      expect(source).not.toContain('@fizz/ui/dialog')
      expect(source).not.toMatch(/\bembedded\b|\bonOpenChange\b/)
    }
  })
  it('内容壳使用章节标题和本地操作区，不借用外层 Dialog 的标题', () => {
    const html = renderToStaticMarkup(<WorkspaceSettingsPage title="页面标题" description="页面说明" actions={<button>保存</button>}><input aria-label="值" /></WorkspaceSettingsPage>)
    expect(html).toContain('<h3')
    expect(html).toContain('页面说明')
    expect(html).toContain('保存')
    expect(html).not.toContain('data-slot="dialog')
  })

  it('保存期间向辅助技术暴露忙碌状态', () => {
    const html = renderToStaticMarkup(<WorkspaceSettingsPage busy title="保存中" description="页面说明" />)
    expect(html).toContain('aria-busy="true"')
  })

  it.each([
    ['新建', <NewWorktreePage app={app} workspace={workspace} />],
    ['管理', <ManageWorktreesPage app={app} workspace={workspace} />],
    ['导入', <ImportConversationsPage app={app} workspace={workspace} />],
    ['移除', <WorkspaceRemovePage workspace={workspace} onCancel={noop} onConfirm={noop} />],
    ['容器', <ContainerSettingsForm app={app} workspace={{ ...workspace, container: {} } as AgentWorkspace} />]
  ])('%s 功能可以脱离独立弹窗直接渲染', (_label, element) => {
    const html = renderToStaticMarkup(element)
    expect(html).toContain('<section')
    expect(html).not.toContain('role="dialog"')
    expect(html).not.toContain('data-slot="dialog-content"')
  })
})
