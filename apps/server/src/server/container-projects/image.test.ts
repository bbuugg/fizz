/** 防回归：首次启动等待基础镜像时，会话须显示基础层构建日志，而非空白或上次环境日志。全程 mock。 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), exists: vi.fn() }))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
vi.mock('../lib/docker', () => ({
  dockerVersion: async () => '28', dockerUnavailableReason: () => undefined,
  findRepoRoot: () => '/repo', imageExists: mocks.exists, inspectImage: async () => null
}))
vi.mock('./fingerprint', () => ({
  FINGERPRINT_LABEL: 'fizz.image-fingerprint', baseFingerprint: () => 'base',
  envFingerprint: () => 'env', imageFingerprint: async () => null
}))

beforeEach(() => { vi.resetModules(); vi.resetAllMocks() })

describe('项目镜像准备日志', () => {
  it('等基础层时显示基础层进度，开始环境层后切换；设置页日志仍按镜像隔离', async () => {
    const processes: Array<EventEmitter & { stdout: PassThrough; stderr: PassThrough }> = []
    mocks.spawn.mockImplementation(() => {
      const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
      processes.push(proc)
      return proc
    })
    mocks.exists.mockResolvedValue(false)
    const image = await import('./image')
    const preparing = image.ensureContainerImage('vite')
    // spawn 是构建的同步边界；只冲刷微任务，不起真实进程、不等真实计时器。
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(processes).toHaveLength(1)
    processes[0]!.stderr.emit('data', '#7 downloading 8.39MB / 51.31MB')
    expect(image.containerProjectImageBuildLog('vite').join('\n')).toContain('8.39MB / 51.31MB')
    expect(image.containerImageBuildLog('vite')).toEqual([])
    expect(image.containerProjectImageBuildLog('node')).toEqual([])
    processes[0]!.emit('exit', 0)
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(processes).toHaveLength(2)
    processes[1]!.stderr.emit('data', '#8 building vite')
    expect(image.containerProjectImageBuildLog('vite')).toEqual(['#8 building vite'])
    processes[1]!.emit('exit', 0)
    await preparing
  })
})
