/** 防回归：关闭在建 SFTP 不回填；旧连接事件不影响新连接；断线只取消所属连接的传输。 */
import { EventEmitter } from 'node:events'
import { Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ connect: vi.fn(), resolveHost: vi.fn() }))
vi.mock('./connect', () => ({ connectWithJumps: mocks.connect }))
vi.mock('../state', () => ({ domain: { resolveSshHost: mocks.resolveHost } }))
vi.mock('@fizz/workspace', () => ({ appLog: { info: vi.fn(), error: vi.fn() } }))
import { sftpService } from './sftp'

function connection() {
  const writes: Writable[] = []
  const sftp = {
    end: vi.fn(),
    realpath: vi.fn((path, cb) => cb(null, path)),
    createWriteStream: vi.fn(() => {
      const stream = new Writable({ write(_chunk, _encoding, _callback) { /* 模拟慢上传 */ } })
      writes.push(stream)
      return stream
    })
  }
  const client = Object.assign(new EventEmitter(), { sftp: vi.fn((cb) => cb(null, sftp)) })
  return { client, sftp, writes, dispose: vi.fn() }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.resolveHost.mockImplementation((id) => ({ id, username: 'u', host: `${id}.example` }))
})
afterEach(() => sftpService.closeAll())

it.each(['close', 'closeAll'] as const)('%s 使在建连接失效，晚到的结果不能重新入池', async (method) => {
  const old = connection()
  const fresh = connection()
  let complete!: (chain: typeof old) => void
  let signal: AbortSignal | undefined
  mocks.connect.mockImplementationOnce((_host, opts) => {
    signal = opts?.signal
    return new Promise((resolve) => { complete = resolve })
  }).mockResolvedValue(fresh)
  const result = sftpService.realpath('host', '/srv').catch((error: Error) => error)
  sftpService[method]('host')
  const next = sftpService.realpath('host', '/srv/new')
  complete(old)
  expect(await result).toBeInstanceOf(Error)
  expect(signal?.aborted).toBe(true)
  expect(old.dispose).toHaveBeenCalledTimes(1)
  await expect(next).resolves.toBe('/srv/new')
  old.client.emit('close')
  await sftpService.realpath('host', '/srv/again')
  expect(fresh.dispose).not.toHaveBeenCalled()
  expect(mocks.connect).toHaveBeenCalledTimes(2)
})

it('SFTP 通道尚未打开时关闭：立即拒绝，迟到通道也必须关闭', async () => {
  const chain = connection()
  let finishChannel!: (error: null, channel: typeof chain.sftp) => void
  chain.client.sftp.mockImplementation((cb) => { finishChannel = cb })
  mocks.connect.mockResolvedValue(chain)
  const result = sftpService.realpath('host', '/srv').catch((error: Error) => error)
  await vi.waitFor(() => expect(chain.client.sftp).toHaveBeenCalled())
  sftpService.close('host')
  expect(await result).toBeInstanceOf(Error)
  finishChannel(null, chain.sftp)
  expect(chain.dispose).toHaveBeenCalledTimes(1)
  expect(chain.sftp.end).toHaveBeenCalled()
})

it('已回收连接的迟到 error/close 不影响同主机的新连接', async () => {
  const old = connection()
  const fresh = connection()
  mocks.connect.mockResolvedValueOnce(old).mockResolvedValueOnce(fresh)
  await sftpService.realpath('host', '/srv')
  sftpService.close('host')
  await sftpService.realpath('host', '/srv/new')
  old.client.emit('error', new Error('late'))
  old.client.emit('close')
  await sftpService.realpath('host', '/srv/again')
  expect(fresh.dispose).not.toHaveBeenCalled()
  expect(mocks.connect).toHaveBeenCalledTimes(2)
})

it('同一传输 ID 的并发分片必须拒绝，不能覆盖取消句柄或破坏已有上传', async () => {
  const active = connection()
  mocks.connect.mockResolvedValue(active)
  const first = sftpService.appendFile('host', '/srv', 'a', Buffer.from('a'), { index: 1, transferId: 'same' }).catch((error: Error) => error)
  await vi.waitFor(() => expect(active.sftp.createWriteStream).toHaveBeenCalled())
  await expect(sftpService.appendFile('host', '/srv', 'a', Buffer.from('b'), { index: 2, transferId: 'same' })).rejects.toThrow(/串行/)
  expect(active.writes[0]!.destroyed).toBe(false)
  sftpService.abortTransfer('same')
  expect(await first).toBeInstanceOf(Error)
})

it.each(['disconnect', 'close'] as const)('%s 只取消该连接的上传，其他主机继续传输', async (how) => {
  const a = connection()
  const b = connection()
  mocks.connect.mockImplementation(async (host) => host.id === 'a' ? a : b)
  const uploadA = sftpService.appendFile('a', '/srv', 'a', Buffer.from('a'), { index: 1, transferId: 'a' }).catch((error: Error) => error)
  let bSettled = false
  const uploadB = sftpService.appendFile('b', '/srv', 'b', Buffer.from('b'), { index: 1, transferId: 'b' })
    .then(() => { bSettled = true }, () => { bSettled = true })
  await vi.waitFor(() => expect(b.sftp.createWriteStream).toHaveBeenCalled())
  if (how === 'disconnect') a.client.emit('close')
  else sftpService.close('a')
  expect(await uploadA).toBeInstanceOf(Error)
  await Promise.resolve()
  expect(bSettled).toBe(false)
  expect(b.writes[0]!.destroyed).toBe(false)
  expect(b.dispose).not.toHaveBeenCalled()
  b.writes[0]!.emit('finish')
  await uploadB
})
