/**
 * 内嵌信令服务器专属配置规范化与合并（纯函数，便于单测）。
 *
 * 与「会议设置」里的外部 / 本端配置相互独立；可选下发项留空时回退复用会议设置对应值。
 */
import { buildIceServers, clampRoomSize, type IceServerConfig } from '../shared/protocol'
import { clampMaxRooms } from './hub'

function nonEmptyString(raw: unknown): string {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : ''
}

function toBoolean(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null || raw === '') return fallback
  return raw === true || raw === 'true' || raw === 1 || raw === '1'
}

/** 内嵌单房间人数上限（独立默认 12，范围 2–32） */
export function embeddedRoomSizeLimit(config: unknown): number {
  const cfg = (config ?? {}) as Record<string, unknown>
  const raw = cfg.signalingListenMaxRoomSize
  if (raw === undefined || raw === null || raw === '') return 12
  return clampRoomSize(Number(raw))
}

/** 内嵌下发的 ICE：每个字段优先用 `signalingListen*` 专用值，留空回退会议设置的 STUN / TURN */
export function buildEmbeddedIceServers(config: unknown): IceServerConfig[] {
  const cfg = (config ?? {}) as Record<string, unknown>
  return buildIceServers({
    stunUrls: nonEmptyString(cfg.signalingListenStunUrls) || cfg.stunUrls,
    turnUrl: nonEmptyString(cfg.signalingListenTurnUrl) || cfg.turnUrl,
    turnUsername: nonEmptyString(cfg.signalingListenTurnUsername) || cfg.turnUsername,
    turnPassword: nonEmptyString(cfg.signalingListenTurnPassword) || cfg.turnPassword
  })
}

/** 内嵌是否开放大厅 `list-rooms` 查询（默认开放） */
export function embeddedRoomListEnabled(config: unknown): boolean {
  const cfg = (config ?? {}) as Record<string, unknown>
  return toBoolean(cfg.signalingListenRoomListEnabled, true)
}

/** 内嵌最大同时房间总数（0 = 不限；默认 100，上限 100000） */
export function embeddedMaxRooms(config: unknown): number {
  const cfg = (config ?? {}) as Record<string, unknown>
  return clampMaxRooms(cfg.signalingListenMaxRooms, 100)
}
