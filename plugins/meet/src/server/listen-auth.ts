/**
 * 内嵌信令鉴权 Token 与「外部地址指向本机内嵌端口」的判定（纯函数，便于单测）。
 *
 * 安全原则：内嵌 Token 只发给本机内嵌信令端口；外部远端地址（哪怕端口号恰好相同）
 * 只带外部 `signalingToken`，绝不把内嵌监听密码误发给外部服务器。
 */
import { networkInterfaces } from 'node:os'
import { normalizeSignalingToken } from '../shared/protocol'

/** 内嵌监听 Token：优先专用 `signalingListenToken`，留空回退旧的 `signalingToken` */
export function resolveEmbeddedListenToken(listenTokenRaw: unknown, fallbackToken: string): string {
  return normalizeSignalingToken(listenTokenRaw) || fallbackToken
}

/** 收集本机全部 IP 字面量（排除失败的网卡读取），另加调用方给的候选地址 */
export function collectLocalAddresses(extra: string[] = []): string[] {
  const set = new Set<string>(['127.0.0.1', '0.0.0.0', '::1', '::', 'localhost'])
  for (const item of extra) {
    const v = item.trim().replace(/^\[|\]$/g, '').toLowerCase()
    if (v) set.add(v)
  }
  try {
    for (const list of Object.values(networkInterfaces())) {
      for (const info of list ?? []) {
        if (info?.address) set.add(info.address.replace(/^\[|\]$/g, '').toLowerCase())
      }
    }
  } catch {
    // 沙箱环境读不到网卡列表时只用回环与候选地址
  }
  return [...set]
}

/**
 * 判断一条外部信令 URL 是否指向本机这个内嵌监听：端口必须等于内嵌监听端口，
 * 且 hostname 是本机回环 / 通配地址 / 本机网卡 IP / 配置的监听地址之一。
 */
export function isLocalEmbeddedSignalingUrl(
  rawUrl: string,
  embeddedPort: number,
  listenHost: string,
  localAddresses: string[]
): boolean {
  if (!rawUrl || !embeddedPort) return false
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return false
  const port = Number(url.port || (url.protocol === 'wss:' ? 443 : 80))
  if (port !== embeddedPort) return false
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost') return true
  const locals = new Set(localAddresses.map((a) => a.replace(/^\[|\]$/g, '').toLowerCase()))
  if (listenHost.trim()) locals.add(listenHost.trim().replace(/^\[|\]$/g, '').toLowerCase())
  return locals.has(host)
}

/** 给本端会议客户端连接 `signalingUrl` 用的 Token */
export function resolveClientSignalingToken(options: {
  signalingUrl: string
  embeddedPort: number
  listenHost: string
  localAddresses: string[]
  externalToken: string
  listenToken: string
}): string {
  if (!options.signalingUrl) return ''
  if (
    isLocalEmbeddedSignalingUrl(
      options.signalingUrl,
      options.embeddedPort,
      options.listenHost,
      options.localAddresses
    )
  ) {
    return options.listenToken
  }
  return options.externalToken
}
