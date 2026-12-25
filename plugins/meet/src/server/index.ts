/**
 * 视频会议插件 —— **服务端半**（前端半在 `client.tsx`，构建为 `client.js`）。
 *
 * 架构与参考项目 met 一致：
 * - 服务端只做 **WebSocket 信令服务器 + 房间成员注册表**（`MeetingHub`），不碰音视频媒体流；
 * - 前端通过 `ctx.openSocket('room=...&name=...')` 接入（走宿主 `/api/plugins/ws/meet`，
 *   本插件不另开任何 HTTP / WS 端口），拿到已有成员列表后与各成员建立 mesh `RTCPeerConnection`；
 * - 音视频 / 屏幕流走 `RTCPeerConnection` 媒体轨，文字聊天与文件走 `RTCDataChannel` P2P。
 *
 * `runtime: 'host'`：信令房间状态在内存里，放宿主进程内避免每条 WS 消息跨子进程序列化往返
 * （与内置 `redis` 插件同形态）。
 */
import { MeetingHub } from './hub'
import { buildIceServers, clampRoomSize } from '../shared/protocol'

export default {
  name: '视频会议',
  apply(ctx: any, config: any) {
    const hub = new MeetingHub({
      iceServers: buildIceServers(config),
      maxRoomSize: clampRoomSize(config?.maxRoomSize)
    })

    // 只有带 ws 服务的全局 runtime context 会进这里（回合 context 没有 ws，自动跳过）
    ctx.inject(['ws'], (c: any) => {
      c.ws.handle((conn: any) => hub.handleConnection(conn))
    })
    ctx.inject(['rpc'], (c: any) => {
      c.rpc.handle('listRooms', () => ({ rooms: hub.listRooms(), maxRoomSize: clampRoomSize(config?.maxRoomSize) }))
    })
  }
}
