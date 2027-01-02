/** 防回归：修改/删除主机必须失效 exec、SFTP 和跳板下游；只改名称不打断终端。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostConfig, SshHostConfig } from '@fizz/workspace/host-types'
const mocks = vi.hoisted(() => ({
  list: vi.fn(), save: vi.fn(), remove: vi.fn(), groupIds: vi.fn(), removeGroup: vi.fn(), dropMonitor: vi.fn(), stopTunnels: vi.fn(), closeTerminal: vi.fn(),
  exec: vi.fn(), sftp: vi.fn(), sandbox: vi.fn()
}))
vi.mock('@/lib/server/state', () => ({ domain: {
  listSshHosts: mocks.list, saveSshHost: mocks.save, deleteSshHost: mocks.remove,
  hostIdsInGroupSubtree: mocks.groupIds, deleteHostGroup: mocks.removeGroup
} }))
vi.mock('../../../server/ssh/monitor', () => ({ dropHostMonitor: mocks.dropMonitor }))
vi.mock('../../../server/ssh/tunnels', () => ({ tunnelManager: { stopByHost: mocks.stopTunnels } }))
vi.mock('../../../server/terminal/persistent', () => ({ terminalSessions: { closeHost: mocks.closeTerminal } }))
vi.mock('../../../server/ssh/exec', () => ({ remoteExecService: { dispose: mocks.exec } }))
vi.mock('../../../server/ssh/sftp', () => ({ sftpService: { close: mocks.sftp } }))
vi.mock('../../../server/ssh/sandbox', () => ({ forgetRemoteSandbox: mocks.sandbox }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status }),
  describeError: (err: Error) => ({ status: 400, message: err.message })
}))
import { POST } from './route'
import { DELETE } from './[id]/route'
import { DELETE as deleteGroup } from './groups/[id]/route'
import { dependentSshHostIds } from '../../../server/ssh/host-connections'

function host(id: string, over: Partial<SshHostConfig> = {}): SshHostConfig {
  return { id, name: id, host: `${id}.example`, port: 22, username: 'u', authType: 'password', createdAt: 1, updatedAt: 1, ...over }
}
const initial: HostConfig[] = [host('jump'), host('child', { jumpHostId: 'jump' }), host('grandchild', { jumpHostId: 'child' }), host('other')]
let hosts: HostConfig[]
beforeEach(() => {
  vi.resetAllMocks()
  hosts = initial.map((h) => ({ ...h }))
  mocks.list.mockImplementation(() => hosts)
  mocks.save.mockImplementation((input) => { hosts = hosts.map((h) => h.id === input.id ? { ...h, ...input, updatedAt: 2 } : h) })
  mocks.remove.mockImplementation((id) => {
    hosts = hosts.filter((h) => h.id !== id).map((h) => h.kind !== 'local' && h.jumpHostId === id ? { ...h, jumpHostId: undefined } : h)
    return hosts
  })
  mocks.groupIds.mockReturnValue(['jump'])
  mocks.removeGroup.mockImplementation((_id, deleteHosts) => {
    if (deleteHosts) mocks.remove('jump')
    return { groups: [], hosts }
  })
})
async function save(over: object) {
  return POST(new Request('http://localhost/api/ssh/hosts', { method: 'POST', body: JSON.stringify({ ...host('jump'), ...over }) }))
}
describe('修改 SSH 主机', () => {
  it.each([{ host: 'new.example' }, { username: 'new-user' }, { password: 'new-password' }, { passphrase: '' }, { jumpHostId: 'other' }])('连接参数变更 %j 时回收自身和传递依赖', async (change) => {
    expect((await save(change)).status).toBe(200)
    for (const fn of [mocks.dropMonitor, mocks.stopTunnels, mocks.closeTerminal, mocks.exec, mocks.sftp, mocks.sandbox]) {
      expect(fn.mock.calls.map(([id]) => id).sort()).toEqual(['child', 'grandchild', 'jump'])
    }
  })
  it('只改展示名保留运行中的终端与连接', async () => {
    expect((await save({ name: 'renamed' })).status).toBe(200)
    for (const fn of [mocks.exec, mocks.sftp, mocks.closeTerminal, mocks.stopTunnels]) expect(fn).not.toHaveBeenCalled()
  })
  it('删除前计算跳板依赖，领域层摘掉引用后也能回收全部连接', async () => {
    const response = await DELETE(new Request('http://localhost'), { params: Promise.resolve({ id: 'jump' }) })
    expect(response.status).toBe(200)
    for (const fn of [mocks.dropMonitor, mocks.stopTunnels, mocks.closeTerminal, mocks.exec, mocks.sftp, mocks.sandbox]) {
      expect(fn.mock.calls.map(([id]) => id).sort()).toEqual(['child', 'grandchild', 'jump'])
    }
  })
  it.each([false, true])('删除分组只有 deleteHosts=%s 才回收主机与组外跳板下游', async (deleteHosts) => {
    const response = await deleteGroup(new Request(`http://localhost?deleteHosts=${deleteHosts ? '1' : '0'}`), { params: Promise.resolve({ id: 'group' }) })
    expect(response.status).toBe(200)
    expect(mocks.exec.mock.calls.map(([id]) => id).sort()).toEqual(deleteHosts ? ['child', 'grandchild', 'jump'] : [])
    expect(mocks.sftp.mock.calls.map(([id]) => id).sort()).toEqual(deleteHosts ? ['child', 'grandchild', 'jump'] : [])
  })
  it('跳板依赖即使存在循环也只处理一次', () => {
    expect(dependentSshHostIds([host('a', { jumpHostId: 'b' }), host('b', { jumpHostId: 'a' }), host('c')], 'a')).toEqual(['a', 'b'])
  })

  it('保存失败不能打断已有连接', async () => {
    mocks.save.mockImplementationOnce(() => { throw new Error('invalid') })
    expect((await save({ host: 'changed' })).status).toBe(400)
    expect(mocks.exec).not.toHaveBeenCalled()
  })
})
