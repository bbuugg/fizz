/**
 * 主机清单路由（SSH 主机 + 本机终端）：列表 / 新建 / 更新。
 * GET  /api/ssh/hosts  → `HostConfig[]`（SSH 脱敏，不含明文凭据；本机终端无凭据）
 * POST /api/ssh/hosts  body `HostInput`（带 id 更新 / 不带新建；按 kind 区分）→ 列表
 */
import { domain } from '@/lib/server/state'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { dependentSshHostIds, invalidateSshHostConnections, sshConnectionChanged } from '../../../server/ssh/host-connections'

export async function GET() {
  return Response.json(domain.listSshHosts())
}

export async function POST(request: Request) {
  const body = await parseJsonBody<Parameters<typeof domain.saveSshHost>[0]>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  const before = domain.listSshHosts()
  try {
    domain.saveSshHost(body)
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
  const next = domain.listSshHosts()
  // 不能只回收监控和隧道：旧 exec/SFTP 可能仍连着原地址；跳板下游也使用同一旧链。
  if (body.id && sshConnectionChanged(before.find((h) => h.id === body.id), next.find((h) => h.id === body.id), body)) {
    invalidateSshHostConnections(dependentSshHostIds(before, body.id))
  }
  return Response.json(next)
}
