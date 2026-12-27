/** 防回归：可选编解码器不用 shell，取消等待关闭；清理时的 SIGTERM 不能覆盖原始写盘错误。 */
import { EventEmitter } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
import { withArchiveCodec } from './archive-codecs'

function process() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() })
  child.stdin.resume()
  child.kill.mockImplementation(() => {
    queueMicrotask(() => { child.stdin.destroy(); child.stdout.destroy(); child.emit('close', null) })
    return true
  })
  mocks.spawn.mockReturnValue(child)
  return child
}
const drain = async (stream: Readable) => { for await (const _chunk of stream) { /* 排空 */ } }
beforeEach(() => vi.resetAllMocks())

it('XZ 单线程限内存、无 shell，缺少命令给出可操作的提示', async () => {
  const child = process()
  const result = withArchiveCodec(Readable.from(['source']), 'tar.xz', true, drain)
  child.emit('error', Object.assign(new Error('spawn failed'), { code: 'ENOENT' }))
  child.stdin.destroy(); child.stdout.end(); child.emit('close', -2)
  await expect(result).rejects.toThrow('未安装 xz')
  expect(mocks.spawn).toHaveBeenCalledWith('xz', ['--threads=1', '--memlimit=256MiB', '-dc'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
})

it('消费失败后等子进程关闭，保留原始写盘失败而非清理 SIGTERM', async () => {
  const child = process()
  child.kill.mockImplementation(() => true)
  const result = withArchiveCodec(Readable.from(['source']), 'xz', true, async () => { throw new Error('磁盘已满') })
  let settled = false
  void result.then(() => { settled = true }, () => { settled = true })
  await vi.waitFor(() => expect(child.kill).toHaveBeenCalled())
  expect(settled).toBe(false)
  child.emit('close', null)
  await expect(result).rejects.toThrow('磁盘已满')
})

it('任务取消会停止编解码进程并等待清理', async () => {
  const child = process(), controller = new AbortController()
  const result = withArchiveCodec(Readable.from(['source']), 'bz2', true, drain, { signal: controller.signal })
  controller.abort()
  await expect(result).rejects.toThrow()
  expect(child.kill).toHaveBeenCalled()
  expect(child.stdin.destroyed).toBe(true)
  expect(child.stdout.destroyed).toBe(true)
})
