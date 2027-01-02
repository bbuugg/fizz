/**
 * 隧道的展示文案（列表行、状态栏徽标共用）。
 *
 * 抽出来是为了让「隧道叫什么 / 转发摘要怎么写」只有一份口径：清单页与底栏徽标
 * 各写一套的话，同一隧道在两处可能叫不同的名字。
 */
import type { SshTunnel } from '@fizz/workspace/host-types'
import { t } from '@fizz/i18n'

/** 一行的转发摘要（与运行日志同风格，见服务端 `ssh/tunnels.ts`） */
export function tunnelSummary(tunnel: SshTunnel): string {
  const bind = `${tunnel.bindHost}:${tunnel.bindPort || t('自动')}`
  if (tunnel.type === 'dynamic') return `SOCKS5 ${bind}`
  const target = `${tunnel.targetHost ?? '?'}:${tunnel.targetPort ?? '?'}`
  return tunnel.type === 'remote' ? `${bind} → ${t('服务端')} ${target}` : `${bind} → ${target}`
}

/** 隧道名字（备注优先） */
export function tunnelName(tunnel: SshTunnel): string {
  return tunnel.label?.trim() || tunnelSummary(tunnel)
}
