/**
 * 设置登录密码：`POST /api/auth/password`，已开启双重验证时另验动态口令或恢复码。
 *
 * 单用户系统里**不校验旧密码**：调用方必须已经登录（web 带 JWT；桌面端走进程内直连，
 * 只有本应用的渲染端能摸到这个路由），「证明自己是这台机器的主人」已经由通道本身给出。
 * 再要一次旧密码只会在「忘了旧密码」时把用户彻底卡死。
 *
 * ⚠️ 这里**绝不能回 401**：客户端把任何 401 都当成「登录已过期」——
 * `agent-client/src/api.ts` 的 unauthorized 钩子会**清空整个界面并退回登录页**。
 * 旧密码校验当年正是踩了这个坑：桌面端的请求本就不走鉴权，却被一条业务校验的 401
 * 掀翻（用户看到的就是「改完密码桌面端一片空白 + 登录已过期」）。密码类业务错误一律 400。
 *
 * 写入只保留 scrypt 哈希，明文不落盘（持久化由 `lib/auth-password.ts` 的 persister 负责：
 * 独立部署写回 `.env`，桌面端远程访问写回 `window-prefs.json`）。
 */
import { authEnabled, verifiedSessionIds } from '@/lib/auth-jwt'
import { setStoredPassword } from '@/lib/auth-password'
import { loginSessions, totp } from '@/lib/server/auth-totp'

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { newPassword?: unknown; code?: unknown } | null
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : ''

  if (!authEnabled()) {
    return Response.json({ error: '登录未启用，无法修改密码' }, { status: 400 })
  }
  if (!newPassword) {
    return Response.json({ error: '新密码不能为空' }, { status: 400 })
  }

  if (totp.enabled && (typeof body?.code !== 'string' || !totp.consume(body.code))) {
    return Response.json({ error: '口令无效或已使用，请重试' }, { status: 400 })
  }
  const revision = totp.revision
  const id = verifiedSessionIds.get(request)
  const valid = () => revision === totp.revision && (!id || loginSessions.active(id))
  if (!(await setStoredPassword(newPassword, valid).finally(() => loginSessions.sync()))) {
    return Response.json({ error: '认证设置已更改，请重试' }, { status: 400 })
  }
  return Response.json({ ok: true })
}
