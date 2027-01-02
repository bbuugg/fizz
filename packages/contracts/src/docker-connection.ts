/**
 * **Docker 连接方式**（全局一份，落 `CoreData.dockerConnectionSettings`）。
 *
 * ## 为什么需要它
 *
 * dockerode 不读 `~/.docker/config.json` 的 `currentContext`，只认 `DOCKER_HOST` 或自己的
 * 默认 socket。于是「`docker` CLI 能连、Fizz 检测不到」的场景一直存在：
 *
 * - Docker Desktop for Linux 的 socket 在 `~/.docker/desktop/docker.sock`；
 * - rootless dockerd 在 `$XDG_RUNTIME_DIR/docker.sock`；
 * - 远端 daemon 走 `tcp://host:port`（本机会话连不上 socket）。
 *
 * 自动探测（`fallbackDockerSockets`）能覆盖前两种；第三种、以及探测不到的私有安装，
 * 只能让用户自己填。设置页「容器 → Docker 连接」写的就是这份。
 *
 * ## 优先级
 *
 * `DOCKER_HOST` 环境变量 > 这里的设置 > 自动探测。环境变量是 docker 自己的约定，
 * 用户显式设了就以它为准（见 `apps/server/src/server/lib/docker.ts` 的 `buildClient`）。
 */

/** 三种连接方式：自动探测 / 本地 socket / TCP */
export const DOCKER_CONNECTION_MODES = ['auto', 'socket', 'tcp'] as const

export type DockerConnectionMode = (typeof DOCKER_CONNECTION_MODES)[number]

export interface DockerConnectionSettings {
  mode: DockerConnectionMode
  /**
   * `mode: 'socket'` 时用：unix socket 或 Windows 命名管道路径。
   *
   * 允许直接粘贴 `unix:///var/run/docker.sock` / `npipe:////./pipe/docker_engine`，
   * 归一化时会把协议前缀去掉（dockerode 的 `socketPath` 只要路径本体）。
   */
  socketPath: string
  /** `mode: 'tcp'` 时用：主机名或 IP（不带协议、不带端口） */
  host: string
  /** `mode: 'tcp'` 时用：1–65535 */
  port: number
}

export const DEFAULT_DOCKER_CONNECTION_SETTINGS: DockerConnectionSettings = {
  mode: 'auto',
  socketPath: '',
  host: '',
  port: 2375
}

/**
 * 设置页的**生效视图**（`GET/POST /api/system/docker-connection` 的响应）。
 *
 * 多出来的两个字段都不是盘上的原值：
 * - `envOverride`：`DOCKER_HOST` 是否正在覆盖设置（为 true 时改这里不生效）；
 * - `endpoint`：**现在实际在用**的连接（自动探测命中某个 socket 时就是那个 socket）。
 */
export interface DockerConnectionView {
  settings: DockerConnectionSettings
  envOverride: boolean
  endpoint: string
}

/**
 * 收敛一份连接设置。手改坏的数据文件 / 缺字段都不该让读接口抛错
 * （同 `normalizeContainerPublicSettings`）。
 *
 * 形状不完整（`socket` 没填路径、`tcp` 没填主机）时**回落到自动探测**：设置页保存前
 * 会先校验并返回 400，所以走到这里只有「盘上被手改坏」这一种情况。
 */
export function normalizeDockerConnectionSettings(value: unknown): DockerConnectionSettings {
  const raw = (value && typeof value === 'object' ? value : {}) as {
    mode?: unknown
    socketPath?: unknown
    host?: unknown
    port?: unknown
  }
  const mode: DockerConnectionMode =
    raw.mode === 'socket' || raw.mode === 'tcp' ? raw.mode : 'auto'

  // 允许粘贴完整 URL：dockerode 的 socketPath 只认路径本体
  const socketPath =
    typeof raw.socketPath === 'string'
      ? raw.socketPath.trim().replace(/^(unix|npipe):\/\//i, '')
      : ''

  // 主机框里允许粘贴 `tcp://1.2.3.4:2375` / `1.2.3.4/`：协议、路径都不要，端口能拆就拆
  let host =
    typeof raw.host === 'string'
      ? raw.host.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/.*$/, '')
      : ''
  let port =
    typeof raw.port === 'number' ? Math.floor(raw.port) : Number.parseInt(String(raw.port ?? ''), 10)
  const hostWithPort = /^(.+):(\d+)$/.exec(host)
  if (hostWithPort) {
    host = hostWithPort[1]!
    // 粘贴进来的端口优先：覆盖表单里那个默认 2375 才是用户的本意
    port = Number(hostWithPort[2])
  }
  if (!Number.isFinite(port) || port < 1 || port > 65535) port = DEFAULT_DOCKER_CONNECTION_SETTINGS.port

  if (mode === 'socket' && !socketPath) return { ...DEFAULT_DOCKER_CONNECTION_SETTINGS }
  if (mode === 'tcp' && !host) return { ...DEFAULT_DOCKER_CONNECTION_SETTINGS }
  return { mode, socketPath, host, port }
}

/** docker 与镜像的可用性（流程页顶部的状态条用） */
export interface DockerStatus {
  /** docker 守护进程可达 */
  available: boolean;
  /** 不可达时的原因（给用户看的一句话） */
  error?: string;
  /** docker 版本（探到才有） */
  version?: string;
  /** 使用的镜像名 */
  image: string;
  /** 镜像是否已构建好 */
  imageReady: boolean;
  /** 正在构建（避免重复触发构建） */
  building: boolean;
  /** 最近一次构建失败的原因 */
  buildError?: string;
}
