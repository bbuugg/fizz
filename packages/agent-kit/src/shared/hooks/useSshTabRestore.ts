import { useEffect, useRef } from 'react'
import type { TerminalSessionSummary } from '@fizz/contracts/agent-api'
import type { HostConfig, LocalHostConfig } from '@fizz/contracts/types'
import { activeTabKey, allTabKeys, getPanelState } from '../lib/panel-store'
import { getToolTab, openHostTab, openLocalTerminalTab } from '../lib/tool-tabs'
import { useStateSnapshot } from '../lib/state-ws'

const key = 'fizz.ssh.tabs'
type SavedTab = { host: string; id: string; active: boolean }

/** 每个浏览器标签只记自己的终端 ID。恢复前对照服务端索引，过期的连接不能重新登录。 */
export function useSshTabRestore(state: ReturnType<typeof getPanelState>): void {
  const hosts = useStateSnapshot<HostConfig[]>('sshHosts')
  const live = useStateSnapshot<TerminalSessionSummary[]>('terminalSessions')
  const restored = useRef(false)
  useEffect(() => {
    if (!hosts || !live) return
    if (!restored.current) {
      restored.current = true
      let saved: SavedTab[] = []
      try {
        const value = JSON.parse(sessionStorage.getItem(key) ?? '[]')
        if (Array.isArray(value)) saved = value
      } catch { /* 存储不可用时仍可从状态栏接入 */ }
      const hasToolTab = (predicate: (tool: NonNullable<ReturnType<typeof getToolTab>>) => boolean): boolean =>
        allTabKeys(getPanelState()).some((key) => {
          const tool = getToolTab(key)
          return !!tool && predicate(tool)
        })
      for (const tab of saved) {
        const host = hosts.find(h => h.id === tab?.host)
        if (!host) continue
        if (host.kind === 'local') {
          if (!live.some(t => t.kind === 'local' && t.ownerId === host.id && t.id === tab.id)) continue
          // 面板持久化已经把这颗标签恢复出来了：保留它的布局位置，不再按新 key 重开 / 抢焦点
          if (hasToolTab((tool) => tool.localHostId === host.id && tool.localTerminalId === tab.id)) continue
          const local = host as LocalHostConfig
          openLocalTerminalTab({
            hostId: local.id,
            cwd: local.cwd ?? '',
            shellId: local.shellId ?? null,
            shellName: local.shellName,
            label: local.name,
            args: local.args,
            autoCommand: local.autoCommand,
            resumeId: tab.id,
            background: !tab.active
          })
        } else {
          if (!live.some(t => t.kind === 'ssh' && t.ownerId === host.id && t.id === tab.id)) continue
          if (hasToolTab((tool) => tool.sshHostId === host.id && tool.sshTerminalId === tab.id)) continue
          openHostTab(host, { resumeId: tab.id, background: !tab.active })
        }
      }
    }
    const current = getPanelState()
    const tabs: SavedTab[] = []
    for (const k of allTabKeys(current)) {
      const tool = getToolTab(k)
      if (tool?.sshHostId && tool.sshTerminalId) {
        tabs.push({ host: tool.sshHostId, id: tool.sshTerminalId, active: k === activeTabKey(current) })
      } else if (tool?.localHostId && tool.localTerminalId) {
        tabs.push({ host: tool.localHostId, id: tool.localTerminalId, active: k === activeTabKey(current) })
      }
    }
    try { sessionStorage.setItem(key, JSON.stringify(tabs)) } catch { /* 存储被禁用 */ }
  }, [state, hosts, live])
}
