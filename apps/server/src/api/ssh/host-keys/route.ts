/**
 * 已信任的 SSH 主机密钥管理（TOFU）：列表 / 预置或更新 / 撤销。
 * GET    /api/ssh/host-keys               → `TrustedHostKeyView[]`
 * POST   /api/ssh/host-keys               body `TrustedHostKeyInput`（按 host:port upsert）→ 列表
 * DELETE /api/ssh/host-keys?host=&port=   → 列表
 *
 * 指纹是公钥派生数据、明文；撤销信任即删除对应条目。
 */
import type { TrustedHostKeyInput } from '@fizz/contracts/agent-api'
import { domain, rejectedHostKeys } from '@/lib/server/state'
import { hostIdentity } from '@/lib/server/ssh/host-key'
import { forgetSessionHostKey } from '@/lib/server/ssh/host-key-gate'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET() {
  return Response.json(domain.listTrustedHostKeys())
}

export async function POST(request: Request) {
  const body = await parseJsonBody<TrustedHostKeyInput>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  try {
    domain.trustHostKey(body)
    // 信任状态变了：之前「已拒绝」的内存抑制记录一并清掉，避免后续撤销信任后不再弹窗
    rejectedHostKeys.delete(hostIdentity(body.host, body.port))
    // 永久信任覆盖掉同主机的旧会话信任，避免撤销永久信任后还残留旧指纹
    forgetSessionHostKey(body.host, body.port)
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
  return Response.json(domain.listTrustedHostKeys())
}

export async function DELETE(request: Request) {
  const url = new URL(request.url)
  const host = url.searchParams.get('host')
  if (!host) return jsonError(400, '缺少 host')
  const rawPort = url.searchParams.get('port')
  let port: number | undefined
  if (rawPort !== null) {
    port = Number(rawPort)
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      return jsonError(400, 'port 非法')
    }
  }
  rejectedHostKeys.delete(hostIdentity(host, port))
  forgetSessionHostKey(host, port)
  return Response.json(domain.removeTrustedHostKey(host, port))
}
