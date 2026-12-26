/**
 * 删除一条主机清单条目（SSH 主机 / 本机终端）。
 * DELETE /api/ssh/hosts/:id
 *
 * 指向它的跳板引用由领域层一并摘掉（不留悬空跳板）。
 */
import { domain } from '@/lib/server/state'
import { describeError, jsonError } from '@/app/api/_lib/auth'
import { dependentSshHostIds, invalidateSshHostConnections } from '../../../../server/ssh/host-connections'

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const affected = dependentSshHostIds(domain.listSshHosts(), id)
    const next = domain.deleteSshHost(id)
    invalidateSshHostConnections(affected)
    return Response.json(next)
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
