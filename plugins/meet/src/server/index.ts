/**
 * 视频会议插件 —— **服务端半**（前端半在 `client.tsx`，构建为 `client.js`）。
 *
 * 架构与参考项目 met 一致：
 * - 服务端只做 **WebSocket 信令服务器 + 房间成员注册表**（`MeetingHub`），不碰音视频媒体流；
 * - 前端通过 `ctx.openSocket('room=...&name=...')` 接入（走宿主 `/api/plugins/ws/meet`，
 *   本插件不另开任何 HTTP / WS 端口），拿到已有成员列表后与各成员建立 mesh `RTCPeerConnection`；
 * - 音视频 / 屏幕流走 `RTCPeerConnection` 媒体轨，文字聊天与文件走 `RTCDataChannel` P2P。
 *
 * 两种独立信令部署方式（都不会另开宿主端口路由）：
 * 1. `signalingUrl` 指向外部信令服务器：前端通过 `config` RPC 拿到地址 / Token / ICE 兜底后直连；
 * 2. `signalingListenEnabled` 开启内置信令服务：本插件在 Fizz 进程内监听独立端口（`embedded.ts`），
 *    协议与 `signaling-server/server.mjs` 一致，供 `signalingUrl` 指向自身，无需单独部署。
 * 内建 hub 始终保留，清空 `signalingUrl` 即可切回同源 `/api/plugins/ws/meet`。
 *
 * `runtime: 'host'`：信令房间状态在内存里，放宿主进程内避免每条 WS 消息跨子进程序列化往返
 * （与内置 `redis` 插件同形态）。`eager: true` 让内置信令服务随 Fizz 启动即开始监听。
 */
import { MeetingHub } from './hub'
import { startEmbeddedSignalingServer, type EmbeddedSignalingHandle } from './embedded'
import {
  buildEmbeddedIceServers,
  embeddedMaxRooms,
  embeddedRoomListEnabled,
  embeddedRoomSizeLimit
} from './embedded-config'
import {
  collectLocalAddresses,
  resolveClientSignalingToken,
  resolveEmbeddedListenToken
} from './listen-auth'
import {
  buildIceServers,
  clampRoomSize,
  normalizeSignalingToken,
  normalizeSignalingUrl
} from '../shared/protocol'

const DEFAULT_LISTEN_PORT = 8787

function toEnabled(raw: unknown): boolean {
  return raw === true || raw === 'true' || raw === 1 || raw === '1'
}

function normalizeListenHost(raw: unknown): string {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : '0.0.0.0'
}

function normalizeListenPort(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN
  if (!Number.isFinite(n)) return DEFAULT_LISTEN_PORT
  return Math.max(1, Math.min(65535, Math.floor(n)))
}

export default {
  name: '视频会议',
  apply(ctx: any, config: any) {
    const logger = ctx.logger ?? console
    const iceServers = buildIceServers(config)
    const maxRoomSize = clampRoomSize(config?.maxRoomSize)
    const rawSignalingUrl = typeof config?.signalingUrl === 'string' ? config.signalingUrl.trim() : ''
    const signalingUrl = normalizeSignalingUrl(rawSignalingUrl)
    const signalingToken = normalizeSignalingToken(config?.signalingToken)

    const embeddedEnabled = toEnabled(config?.signalingListenEnabled)
    const embeddedHost = normalizeListenHost(config?.signalingListenHost)
    const embeddedPort = normalizeListenPort(config?.signalingListenPort)
    const listenToken = resolveEmbeddedListenToken(config?.signalingListenToken, signalingToken)
    const localAddresses = collectLocalAddresses([embeddedHost])
    const listenIceServers = buildEmbeddedIceServers(config)
    const listenMaxRoomSize = embeddedRoomSizeLimit(config)
    const listenMaxRooms = embeddedMaxRooms(config)
    const listenRoomListEnabled = embeddedRoomListEnabled(config)
    let embedded: EmbeddedSignalingHandle | null = null
    let embeddedError: string | null = null
    let disposed = false

    if (embeddedEnabled) {
      void startEmbeddedSignalingServer({
        host: embeddedHost,
        port: embeddedPort,
        token: listenToken,
        iceServers: listenIceServers,
        maxRoomSize: listenMaxRoomSize,
        maxRooms: listenMaxRooms,
        roomListEnabled: listenRoomListEnabled,
        logger
      })
        .then((server) => {
          if (disposed) {
            void server.close().catch(() => undefined)
            return
          }
          embedded = server
        })
        .catch((err) => {
          if (disposed) return
          embeddedError = err instanceof Error ? err.message : String(err)
          logger.warn(`[meet] 内置信令服务启动失败（${embeddedHost}:${embeddedPort}）：${embeddedError}`)
        })
    }

    const hub = new MeetingHub({ iceServers, maxRoomSize })

    // 只有带 ws 服务的全局 runtime context 会进这里（回合 context 没有 ws，自动跳过）
    ctx.inject(['ws'], (c: any) => {
      c.ws.handle((conn: any) => hub.handleConnection(conn))
    })
    ctx.inject(['rpc'], (c: any) => {
      c.rpc.handle('listRooms', () => ({ rooms: hub.listRooms(), maxRoomSize }))
      // 前端连接配置：外部模式由前端直连，Token 只随该 RPC 交给本端页面（连接外部服务器必需）
      c.rpc.handle('config', () => ({
        signalingUrl: signalingUrl ?? '',
        signalingInvalid: Boolean(rawSignalingUrl) && !signalingUrl,
        // 连本机内嵌端口时自动带内嵌 Token；连外部服务器只带外部 Token，绝不外泄内嵌密码
        signalingToken: resolveClientSignalingToken({
          signalingUrl: signalingUrl ?? '',
          embeddedPort: embedded?.port ?? embeddedPort,
          listenHost: embeddedHost,
          localAddresses,
          externalToken: signalingToken,
          listenToken
        }),
        iceServers,
        maxRoomSize,
        embeddedServer: {
          enabled: embeddedEnabled,
          running: embedded !== null,
          host: embedded?.host ?? embeddedHost,
          port: embedded?.port ?? embeddedPort,
          error: embeddedError,
          tokenConfigured: Boolean(listenToken),
          maxRoomSize: listenMaxRoomSize,
          maxRooms: listenMaxRooms,
          roomListEnabled: listenRoomListEnabled
        }
      }))
    })

    // 配置变更 / 插件停用 / 卸载时关闭内置信令监听（释放端口并断开所有连接）
    return async () => {
      disposed = true
      const current = embedded
      embedded = null
      if (current) await current.close().catch(() => undefined)
    }
  }
}
