/** 工作区模块贡献新建流程，页面栈只保存模块 / 页面 ID 和本次流程参数。 */
import { FolderPlus } from 'lucide-react'
import { CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@fizz/ui/command'
import type { AgentPaletteModule } from '@fizz/agent-kit/shared/lib/agent-palette'
import { DirectoryBrowser, SystemDirPickerLink, type DirPickerSource } from '@fizz/agent-kit/shared/components/ServerDirPicker'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { HostPaletteList } from '@fizz/agent-kit/features/hosts/HostPaletteList'
import { hostPaletteFields } from '@fizz/agent-kit/features/hosts/host-format'
import { ADD_DIR_ACTION, ADD_REMOTE_ACTION } from './workspace-add-actions'

interface RemoteDirectory { hostId: string; hostName: string; source: DirPickerSource }
export const workspacePaletteModule: AgentPaletteModule = {
  id: 'workspaces',
  resolve({ app, t, workspaceAdd }, actions) {
    return {
      commands: [{ id: 'add', group: t('快捷操作'), title: t('新建工作区'), icon: <FolderPlus aria-hidden="true" />, page: true,
        keywords: ['workspace', 'project', 'new', 'add', 'import', '工作区', '项目', '新建', '添加', '导入'], execute: () => actions.push('add') }],
      page: (id, params) => {
        if (id === 'add') return { id, title: t('新建工作区'), description: t('选择文件夹、从 Git 导入、连接远端服务器或新建容器型项目'),
          render: props => <>
            <CommandInput leading={props.leading} aria-label={t('筛选新建方式…')} placeholder={t('筛选新建方式…')} value={props.query} onValueChange={props.onQueryChange} autoFocus />
            <CommandList ref={props.listRef} className="min-h-0 max-h-[min(24rem,calc(85dvh_-_7rem))] flex-1">
              <CommandEmpty>{t('没有匹配的新建方式。')}</CommandEmpty>
              <CommandGroup>{workspaceAdd.actions.map(action => <CommandItem key={action.value}
                value={[action.label, action.description].filter(Boolean).join(' ')} className="items-start py-2" onSelect={() => {
                  if (action.value === ADD_DIR_ACTION) props.actions.push('local-dir')
                  else if (action.value === ADD_REMOTE_ACTION) props.actions.push('remote-hosts')
                  else props.actions.run(() => workspaceAdd.onAction(action.value))
                }}>
                <span className="mt-0.5 flex shrink-0 items-center">{action.icon}</span>
                <span className="flex min-w-0 flex-col"><span className="truncate">{action.label}</span>
                  {action.description && <span className="truncate text-xs text-muted-foreground">{action.description}</span>}</span>
              </CommandItem>)}</CommandGroup>
            </CommandList>
          </>,
        }
        if (id === 'remote-hosts') return { id, title: t('连接远端服务器'), description: t('选一台 SSH 主机，接下来在它的文件系统里选一个目录'),
          render: props => <>
            <CommandInput leading={props.leading} aria-label={t('搜索远端主机…')} placeholder={t('搜索远端主机…')} value={props.query} onValueChange={props.onQueryChange} autoFocus />
            <CommandList ref={props.listRef} className="min-h-0 max-h-[min(24rem,calc(85dvh_-_7rem))] flex-1">
              {!workspaceAdd.remoteHosts.length ? <p className="px-3 py-6 text-sm text-muted-foreground">{t('还没有 SSH 主机：先在「主机」里添加一台，再回来选它。')}</p> : <>
                <CommandEmpty>{t('没有匹配的主机。')}</CommandEmpty>
                <HostPaletteList hosts={workspaceAdd.remoteHosts} groups={app.hostGroups} onSelect={host => {
                  const { label } = hostPaletteFields(host)
                  props.actions.push('remote-dir', { hostId: host.id, hostName: label, source: workspaceAdd.remoteDirSource(host.id) } satisfies RemoteDirectory)
                }} />
              </>}
            </CommandList>
          </>,
        }
        if (id === 'local-dir') return { id, title: t('选择目录'), description: t('选中的目录会登记为项目。'), shouldFilter: false,
          enterLabel: t('进入'), backspaceLabel: t('上一级'),
          render: props => <DirectoryBrowser key="local-dir" app={app} leading={props.leading}
            onPick={path => props.actions.run(() => workspaceAdd.addDirectory(path))} />,
          footer: props => typeof getAgentHostOrNull()?.pickLocalDirectory === 'function' ? <SystemDirPickerLink className="shrink-0" onPick={() => {
            const pick = getAgentHostOrNull()?.pickLocalDirectory
            if (!pick) return
            // 先收面板再开系统框，避免两个模态争夺焦点；取消不登记项目。
            props.actions.run(() => { void pick().catch(() => null).then(path => {
              if (path && !props.actions.signal.aborted) workspaceAdd.addDirectory(path)
            }) })
          }} /> : null,
        }
        if (id === 'remote-dir') {
          const directory = params as RemoteDirectory | undefined
          if (!directory || !workspaceAdd.remoteHosts.some(host => host.id === directory.hostId)) return
          return { id, title: t('选择远端目录'), description: `${directory.hostName} · ${t('选中的目录会作为这个远端工作区的根，项目名默认取目录名。')}`,
            shouldFilter: false, enterLabel: t('进入'), backspaceLabel: t('上一级'),
            // 不强制 initialPath='/'，让数据源解析 SSH 登录用户的家目录。
            render: props => <DirectoryBrowser key={`remote:${directory.hostId}`} source={directory.source} leading={props.leading}
              onPick={path => props.actions.run(() => workspaceAdd.addRemoteWorkspace(directory.hostId, path))} />,
          }
        }
      },
    }
  },
}
