import type { URL } from 'node:url'
import type { Duplex } from 'node:stream'
import { authEnabled } from '@/lib/auth-jwt'
import { loginSessions } from './auth-totp'

/**
 * 校验一条 WS 升级请求的鉴权。`null` = 通过；否则返回要回给客户端的失败原因。
 *
 * - 未启用鉴权（没配凭据/密钥）：放行（开发态，等同旧逻辑）；
 * - 取 `?token=` 查参里的 JWT，验签名 + 过期（浏览器 `WebSocket` 带不了自定义请求头，
 *   连接绑定本次登录，撤销或到期时关闭）。
 *
 * 曾经的「IP 绑定」已移除：IP 随网络漂移会造成无谓掉线，且同网攻击者本来就同 IP。
 */
export async function verifyWsToken(url: URL, socket: Duplex): Promise<string | null> {
  if (!authEnabled()) return null
  const token = url.searchParams.get('token') ?? ''
  if (!token) return '缺少 token'
  const id = await loginSessions.verify(token)
  if (!id || socket.destroyed || !loginSessions.active(id)) return 'token 无效或已过期'
  const unsubscribe = loginSessions.watch(id, () => socket.destroy())
  const touch = () => loginSessions.touch(id)
  // 等 ws 完成升级并接管底层流后再监听，避免提前进入 flowing 模式。
  const observe = setImmediate(() => {
    if (!socket.destroyed) socket.on('data', touch)
  })
  socket.once('close', () => {
    clearImmediate(observe)
    socket.off('data', touch)
    unsubscribe()
  })
  return null
}
