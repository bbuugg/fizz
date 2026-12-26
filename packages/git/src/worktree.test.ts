/** 防回归：取消 git 必须终止整个 POSIX 进程组，否则 remote-https 持有管道导致 close 永远不触发。 */
import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChildProcess } from 'node:child_process'
vi.mock('node:child_process', () => ({ spawn: vi.fn(), execFile: vi.fn() }))
import { spawn, execFile } from 'node:child_process'
import { git } from './worktree'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('取消时结束独立进程组，并等 close 后才回报收场', async () => {
  if (process.platform === 'win32') return
  const child = new EventEmitter() as ChildProcess
  Object.assign(child, { pid: 987654, stdout: null, stderr: null, kill: vi.fn() })
  vi.mocked(spawn).mockReturnValueOnce(child)
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    queueMicrotask(() => child.emit('close', null, 'SIGKILL'))
    return true
  })
  const controller = new AbortController()
  const result = git(['clone', 'https://example.com/repo.git'], { signal: controller.signal })
  controller.abort()
  expect(kill).toHaveBeenCalledWith(-987654, 'SIGKILL')
  expect(spawn).toHaveBeenCalledWith('git', expect.any(Array), expect.objectContaining({ detached: true }))
  expect((await result).code).not.toBe(0)
})

it('根进程已退出但管道不 close 时，等整树终止后结束取消，不永久挂起', async () => {
  if (process.platform === 'win32') return
  vi.useFakeTimers()
  const child = new EventEmitter() as ChildProcess
  Object.assign(child, { pid: 987655, stdout: null, stderr: null, kill: vi.fn() })
  vi.mocked(spawn).mockReturnValueOnce(child)
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  const controller = new AbortController()
  const result = git(['clone', 'https://example.com/repo.git'], { signal: controller.signal })
  let finished = false
  void result.then(() => { finished = true })
  child.emit('exit', 1, null)
  controller.abort()
  await vi.advanceTimersByTimeAsync(1_999)
  expect(finished).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(kill).toHaveBeenCalledWith(-987655, 'SIGKILL')
  expect((await result).code).toBe(1)
})

it('Windows 的 close 比 taskkill 早时仍等待整树终止命令收场', async () => {
  vi.stubGlobal('process', { ...process, platform: 'win32' })
  const child = new EventEmitter() as ChildProcess
  Object.assign(child, { pid: 987657, stdout: null, stderr: null })
  vi.mocked(spawn).mockReturnValueOnce(child)
  let taskkillDone!: () => void
  vi.mocked(execFile).mockImplementationOnce((...args: unknown[]) => {
    taskkillDone = args.at(-1) as () => void
    return new EventEmitter() as ChildProcess
  })
  const ctl = new AbortController()
  const result = git(['clone', 'https://example.com/repo.git'], { signal: ctl.signal })
  let finished = false
  void result.then(() => { finished = true })
  ctl.abort()
  expect(execFile).toHaveBeenCalledWith('taskkill', ['/pid', '987657', '/T', '/F'], expect.objectContaining({ timeout: 15_000 }), expect.any(Function))
  child.emit('close', 1, null)
  await Promise.resolve()
  expect(finished).toBe(false)
  taskkillDone()
  expect((await result).code).toBe(1)
})

it('正常 close 不杀进程组，也不留下 exit 宽限定时器', async () => {
  vi.useFakeTimers()
  const child = new EventEmitter() as ChildProcess
  Object.assign(child, { pid: 987656, stdout: null, stderr: null })
  vi.mocked(spawn).mockReturnValueOnce(child)
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  const result = git(['status'])
  child.emit('exit', 0, null)
  child.emit('close', 0, null)
  expect((await result).code).toBe(0)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(kill).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})
