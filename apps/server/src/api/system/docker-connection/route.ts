/**
 * **Docker 连接方式**：GET / POST `/api/system/docker-connection`。
 *
 * - GET  → `DockerConnectionView`（设置 + `envOverride` + 实际在用的 `endpoint`）
 * - POST → body `Partial<DockerConnectionSettings>`（缺字段 = 保留）
 *
 * ## 为什么需要手动配置
 *
 * 自动探测只覆盖 dockerode 默认 socket + 我们列出的候选（Docker Desktop / rootless）。
 * 远端 daemon（`tcp://host:port`）和装在私有路径的 socket 探不到，只能让用户填。
 *
 * ## 保存即重连
 *
 * 保存后做两件事：`configureDockerConnection`（丢单例 + 探测缓存，事件流换流）和
 * `retryDockerProbe`（清掉 60s 的失败缓存并立刻现问一次）。少了后者，用户刚填对地址，
 * 界面还会在「连不上」状态里停留最多一分钟，看起来就是保存没生效。
 *
 * `DOCKER_HOST` 环境变量优先于这里的设置 —— 此时保存仍然写盘（换个环境就生效），
 * 但 `envOverride: true` 会让界面说明「现在不生效的是哪一层」。
 */
import { DOCKER_CONNECTION_MODES, type DockerConnectionSettings, type DockerConnectionView } from '@fizz/workspace/docker-connection'
import { domain } from '@/lib/server/state'
import { parseJsonBody } from '@/app/api/_lib/auth'
import { configureDockerConnection, dockerEndpoint } from '@/lib/server/lib/docker'
import { retryDockerProbe } from '@/lib/server/container-projects/lifecycle'

function view(): DockerConnectionView {
  return {
    settings: domain.getDockerConnectionSettings(),
    envOverride: Boolean(process.env.DOCKER_HOST?.trim()),
    endpoint: dockerEndpoint()
  }
}

export async function GET(): Promise<Response> {
  return Response.json(view())
}

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<Partial<Record<keyof DockerConnectionSettings, unknown>>>(request)
  if (!body) return Response.json({ error: '请求体必须是 JSON 对象' }, { status: 400 })

  // 校验的是「合并之后」的形状：只改 socketPath 时 mode 来自盘上那份
  const merged = { ...domain.getDockerConnectionSettings(), ...body } as {
    mode?: unknown
    socketPath?: unknown
    host?: unknown
    port?: unknown
  }
  if (!(DOCKER_CONNECTION_MODES as readonly string[]).includes(String(merged.mode))) {
    return Response.json({ error: 'mode 只能是 auto / socket / tcp' }, { status: 400 })
  }
  if (merged.mode === 'socket' && !String(merged.socketPath ?? '').trim()) {
    return Response.json({ error: '选 socket 时必须填 socket 路径' }, { status: 400 })
  }
  if (merged.mode === 'tcp') {
    const host = String(merged.host ?? '').trim()
    if (!host) return Response.json({ error: '选 TCP 时必须填主机地址' }, { status: 400 })
    const port = Number(merged.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return Response.json({ error: '端口必须是 1–65535 的整数' }, { status: 400 })
    }
  }

  domain.saveDockerConnectionSettings(body as unknown as Partial<DockerConnectionSettings>)
  configureDockerConnection(domain.getDockerConnectionSettings())
  await retryDockerProbe()
  return Response.json(view())
}
