/** 主机配置变更的连接失效边界：同一 SSH 身份的所有池及跳板下游一起回收。 */
import type { HostConfig, HostInput, SshHostConfig } from '@fizz/workspace/host-types'
import { terminalSessions } from '../terminal/persistent'
import { remoteExecService } from './exec'
import { dropHostMonitor } from './monitor'
import { forgetRemoteSandbox } from './sandbox'
import { sftpService } from './sftp'
import { tunnelManager } from './tunnels'

const connectionKeys = ['host', 'port', 'username', 'authType', 'jumpHostId', 'charset', 'keepaliveInterval'] as const satisfies readonly (keyof SshHostConfig)[]

/** 名称/分组不是连接身份；凭据只存在本次入参，不能靠脱敏后的 has* 判定是否改变。 */
export function sshConnectionChanged(before: HostConfig | undefined, after: HostConfig | undefined, input: HostInput): boolean {
  if (!before || !after) return false
  if (before.kind === 'local' || after.kind === 'local') return before.kind !== after.kind
  if (connectionKeys.some((key) => before[key] !== after[key])) return true
  return input.kind !== 'local' && [input.password, input.privateKey, input.passphrase].some((value) => value !== undefined)
}

/** 用变更前的快照计算传递依赖；删除主机后领域层会摘除 jumpHostId，届时再算就晚了。 */
export function dependentSshHostIds(hosts: readonly HostConfig[], hostId: string): string[] {
  const ids = new Set([hostId])
  for (const id of ids) {
    for (const host of hosts) {
      if (host.kind !== 'local' && host.jumpHostId === id) ids.add(host.id)
    }
  }
  return [...ids]
}

export function invalidateSshHostConnections(hostIds: readonly string[]): void {
  for (const id of hostIds) {
    dropHostMonitor(id)
    terminalSessions.closeHost(id)
    tunnelManager.stopByHost(id)
    remoteExecService.dispose(id)
    sftpService.close(id)
    forgetRemoteSandbox(id)
  }
}
