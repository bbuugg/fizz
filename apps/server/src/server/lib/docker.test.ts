/**
 * 防回归：默认 socket 连不上时，Linux 必须能找到 Docker Desktop 的用户 socket。
 *
 * 现场（Docker Desktop for Linux + 刚加进 docker 组但会话未生效）：
 * - `$HOME/.docker/run/docker.sock` 不存在 → docker-modem 回落 `/var/run/docker.sock`；
 * - 那个 socket 是 `root:docker 660`、当前会话没有 docker 组 → EACCES；
 * - CLI 走 context（`~/.docker/desktop/docker.sock`）能连，Fizz 却检测不到容器环境。
 *
 * 这条测试钉住候选表：漏掉 Desktop 那条，上面的事故就会原样复现。
 * 同时防止短请求永久挂起：短请求必须限时，事件长连接不能继承短请求的空闲超时。全程 mock。
 */
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fallbackDockerSockets, shouldSkipSocketProbe } from './docker'

const mocks = vi.hoisted(() => ({ options: [] as Array<{ timeout?: number }>, events: vi.fn() }))
vi.mock('dockerode', () => ({
  default: class {
    constructor(public options: { timeout?: number } = {}) { mocks.options.push(options) }
    version() { return Promise.resolve({ Version: '28' }) }
    getEvents() { return mocks.events() }
    getContainer() {
      return { start: () => new Promise<void>((_resolve, reject) => {
        if (this.options.timeout) setTimeout(() => reject(new Error('socket timeout')), this.options.timeout)
      }) }
    }
    getImage() {
      return { inspect: () => new Promise<void>((_resolve, reject) => {
        if (this.options.timeout) setTimeout(() => reject(new Error('socket timeout')), this.options.timeout)
      }) }
    }
  }
}))

describe('fallbackDockerSockets', () => {
  it('Linux：优先 Docker Desktop 的用户 socket，再试 rootless', () => {
    expect(fallbackDockerSockets('linux', { XDG_RUNTIME_DIR: '/run/user/1000' }, '/home/u')).toEqual([
      '/home/u/.docker/desktop/docker.sock',
      '/run/user/1000/docker.sock'
    ])
  })

  it('Linux：没有 XDG_RUNTIME_DIR 时只给 Desktop socket', () => {
    expect(fallbackDockerSockets('linux', {}, '/home/u')).toEqual(['/home/u/.docker/desktop/docker.sock'])
  })

  it('Windows：只探 desktop-linux 管道（默认管道刚失败过，不再重复问）', () => {
    expect(fallbackDockerSockets('win32', {}, 'C:/Users/u')).toEqual(['//./pipe/dockerDesktopLinuxEngine'])
  })

  it('macOS / 其它平台不猜（dockerode 默认路径已覆盖）', () => {
    expect(fallbackDockerSockets('darwin', {}, '/Users/u')).toEqual([])
  })
})

/**
 * 防回归：Windows 命名管道不是文件系统路径。早先用 `existsSync` 直接当门禁，
 * 在 Windows 上即使管道存在也会被判成「不存在」而永远跳过，兜底探测形同虚设。
 */
describe('shouldSkipSocketProbe', () => {
  const neverExists = () => false

  it('命名管道不受 existsSync 影响，一定交给 version() 试连', () => {
    expect(shouldSkipSocketProbe('//./pipe/dockerDesktopLinuxEngine', neverExists)).toBe(false)
    expect(shouldSkipSocketProbe('//./pipe/docker_engine', neverExists)).toBe(false)
  })

  it('POSIX socket 仍然按存在性跳过，避免无谓的 ENOENT 日志', () => {
    expect(shouldSkipSocketProbe('/home/u/.docker/desktop/docker.sock', neverExists)).toBe(true)
    expect(shouldSkipSocketProbe('/home/u/.docker/desktop/docker.sock', () => true)).toBe(false)
  })
})

describe('Docker 请求超时', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    mocks.options.length = 0
    mocks.events.mockReset()
  })
  afterEach(() => { vi.useRealTimers() })

  it('daemon 接受连接但不回 start 时，不会一直挂住', async () => {
    const docker = await import('./docker')
    let message: string | undefined
    const request = docker.startContainer('demo').catch((err: Error) => { message = err.message })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(message).toContain('socket timeout')
    await request
  })

  it('镜像 inspect 也必须限时，否则构建后指纹检查会一直卡住', async () => {
    const docker = await import('./docker')
    let done = false
    const request = docker.imageExists('demo').then(() => { done = true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(done).toBe(true)
    await request
  })

  it('事件流使用相同端点但不设置短请求的空闲超时', async () => {
    const docker = await import('./docker')
    docker.configureDockerConnection({ mode: 'socket', socketPath: '/mock/docker.sock', host: '', port: 2375 })
    mocks.events.mockResolvedValue(new PassThrough())
    const watcher = docker.watchDockerEvents(vi.fn())
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(mocks.options).toContainEqual(expect.objectContaining({ socketPath: '/mock/docker.sock', timeout: 0 }))
      expect(mocks.options).toContainEqual(expect.objectContaining({ socketPath: '/mock/docker.sock', timeout: 30_000 }))
    } finally {
      watcher.stop()
    }
  })
})
