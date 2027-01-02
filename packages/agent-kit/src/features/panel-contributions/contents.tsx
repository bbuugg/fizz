"use client";

import { useState, type ReactNode } from 'react'
import { Button } from '@fizz/ui/button'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { ConversationTab } from '@fizz/agent-kit/features/chat/ConversationTab'
import { TerminalPanel } from '@fizz/agent-kit/features/terminal/TerminalPanel'
import { TerminalTabView } from '@fizz/agent-kit/features/terminal/TerminalTabView'
import { SftpPanel } from '@fizz/agent-kit/features/sftp/SftpPanel'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { sftpHostIdOfTabKey } from '@fizz/agent-kit/shared/lib/panel-tabs'
import {
  conversationOfTab,
  useConversationTabsVersion
} from '@fizz/agent-kit/features/chat/conversation-tabs'
import { getToolTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import type { PanelContentProps } from '@fizz/agent-kit/shell/layout/panel-view/registry'
import type { SshHostConfig } from '@fizz/workspace/host-types'

/** 对话功能提供的主区域内容。 */
export function ConversationPanelContent({ tabKey, active }: PanelContentProps): ReactNode {
  useConversationTabsVersion()
  return (
    <ConversationTab
      tabKey={tabKey}
      conversationId={conversationOfTab(tabKey) ?? null}
      active={active}
    />
  )
}

/** SFTP 功能提供的主区域内容。 */
export function SftpPanelContent({ tabKey }: PanelContentProps): ReactNode {
  const { app } = useAppContext()
  const hostId = sftpHostIdOfTabKey(tabKey) ?? ''
  const host = app.sshHosts.find(
    (item): item is SshHostConfig => item.kind !== 'local' && item.id === hostId
  )
  if (!host) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
        这台主机已不存在，关闭标签后重新打开即可。
      </div>
    )
  }
  return <SftpPanel host={host} />
}

/** 终端功能提供的内容适配器。主区域终端恒为宿主本机 / SSH，不推断当前项目的容器类型。 */
export function TerminalPanelContent({ tabKey, active }: PanelContentProps): ReactNode {
  const tr = useT()
  const [reopened, setReopened] = useState(false)
  const tool = getToolTab(tabKey)
  if (!tool) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">
        这个标签的数据已失效，关闭后重新打开即可。
      </div>
    )
  }
  // 临时终端和旧版本缺少保活 ID 的标签没有可接回的进程。
  if (tool.resume && !tool.localTerminalId && !tool.sshTerminalId && !reopened) {
    return (
      <div className="flex h-full items-center justify-center">
        <Button variant="outline" onClick={() => setReopened(true)}>{tr('原终端无法接回，重新打开终端')}</Button>
      </div>
    )
  }
  return (
    <TerminalTabView tabKey={tabKey}>
      <TerminalPanel
        cwd={tool.cwd}
        visible={active}
        shellId={tool.shellId ?? null}
        localHistory={tool.kind === 'local'}
        sshHostId={tool.sshHostId}
        persistent={tool.sshTerminalId ? {
          terminalId: tool.sshTerminalId, workspaceId: '', conversationId: null, resume: tool.resume
        } : tool.localTerminalId ? {
          terminalId: tool.localTerminalId, workspaceId: '', conversationId: null, resume: tool.resume,
          localHostId: tool.localHostId
        } : undefined}
        onHostAttached={() => {
          tool.resume = true
          tool.scriptInput = undefined
        }}
        args={tool.kind === 'local' ? tool.args : undefined}
        autoCommand={tool.kind === 'local' ? tool.autoCommand : undefined}
        scriptInput={tool.scriptInput}
        tabKey={tabKey}
      />
    </TerminalTabView>
  )
}
