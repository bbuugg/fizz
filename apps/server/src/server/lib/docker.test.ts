/**
 * 防回归：默认 socket 连不上时，Linux 必须能找到 Docker Desktop 的用户 socket。
 *
 * 现场（Docker Desktop for Linux + 刚加进 docker 组但会话未生效）：
 * - `$HOME/.docker/run/docker.sock` 不存在 → docker-modem 回落 `/var/run/docker.sock`；
 * - 那个 socket 是 `root:docker 660`、当前会话没有 docker 组 → EACCES；
 * - CLI 走 context（`~/.docker/desktop/docker.sock`）能连，Fizz 却检测不到容器环境。
 *
 * 这条测试钉住候选表：漏掉 Desktop 那条，上面的事故就会原样复现。
 */
import { describe, expect, it } from 'vitest'
import { fallbackDockerSockets, shouldSkipSocketProbe } from './docker'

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
