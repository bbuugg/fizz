/**
 * 删除一个主机分组（含多级子树）。
 * DELETE /api/ssh/hosts/groups/:id[?deleteHosts=1] → `{ groups, hosts }`
 *
 * 默认只删分组：子孙分组与组内主机（SSH 主机 + 本机终端）整体上移一级；
 * `deleteHosts=1` 时连同子树内主机一起删（挂它们上面的隧道也一并清掉，不留悬空引用）。
 *
 * 两份数据一起返回：渲染端无论如何都要同时更新分组树与主机列表。
 */
import { domain } from '@/lib/server/state'
import { describeError, jsonError } from '@/app/api/_lib/auth'
import { dependentSshHostIds, invalidateSshHostConnections } from '../../../../../server/ssh/host-connections'

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const deleteHosts = new URL(request.url).searchParams.get('deleteHosts') === '1'
  try {
    // 删除前保存跨组的跳板依赖，删除后 jumpHostId/隧道配置已被领域层清掉。
    const hosts = domain.listSshHosts()
    const doomed = deleteHosts ? domain.hostIdsInGroupSubtree(id) : []
    const affected = new Set(doomed.flatMap((hostId) => dependentSshHostIds(hosts, hostId)))
    const next = domain.deleteHostGroup(id, deleteHosts)
    invalidateSshHostConnections([...affected])
    return Response.json(next)
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
