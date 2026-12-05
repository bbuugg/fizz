/**
 * 麦克风设备枚举与授权（纯浏览器 API 的薄封装）。
 *
 * ## 为什么单独一层
 *
 * 1. **标签要权限**：`enumerateDevices()` 在没拿到麦克风权限时只返回空 `label`
 *    （Chrome / Electron 都一样），列表会变成一排「麦克风 1 / 麦克风 2」，
 *    用户根本挑不出来。所以设置页要能主动「授权并刷新」。
 * 2. **热插拔**：插拔 USB 麦 / 蓝牙耳机切走之后设备表就变了，`devicechange` 要跟着刷新，
 *    否则用户选中的那个 id 已经不存在，采集会直接失败。
 * 3. **node 环境安全**：本仓库的单测跑在 node 里（没有 jsdom），模块顶层不能碰 `navigator`。
 *
 * ⚠️ 设备 id 是**每台机器、每个 origin 各一份**的随机串（Safari/Chrome 都是）。
 * 所以「用哪个麦克风」这个偏好**绝不能**进 `PREF_KEYS`（那会把 A 机器的 id 同步到 B 机器上，
 * 换台设备就永远选不中）。见 `mic-prefs.ts`。
 */
import { useCallback, useEffect, useState } from 'react'

export interface MicrophoneDevice {
  /** `''` = 系统默认输入设备（不指定 deviceId，交给系统策略） */
  deviceId: string
  label: string
}
/** 授权状态：`unknown` = 还没问过（或浏览器不支持查询） */
export type MicrophonePermission = 'unknown' | 'granted' | 'denied'

/** 系统默认那一项（永远排在第一位，且只要有设备就一定有） */
export const DEFAULT_MICROPHONE: MicrophoneDevice = { deviceId: '', label: '' }

function mediaDevices(): MediaDevices | null {
  if (typeof navigator === 'undefined') return null
  return navigator.mediaDevices ?? null
}

/** 当前麦克风授权状态（查询失败一律当 `unknown`，不拦用户点「授权」） */
export async function microphonePermission(): Promise<MicrophonePermission> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unknown'
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName })
    return status.state === 'granted' ? 'granted' : status.state === 'denied' ? 'denied' : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * 枚举输入设备（不含系统默认那一项；调用方自己补 {@link DEFAULT_MICROPHONE}）。
 *
 * `audioinput` 之外的一律忽略 —— 摄像头 / 扬声器在这里没有意义。
 */
export async function listMicrophones(): Promise<MicrophoneDevice[]> {
  const devices = mediaDevices()
  if (!devices?.enumerateDevices) return []
  try {
    const all = await devices.enumerateDevices()
    return all
      .filter((device) => device.kind === 'audioinput')
      .map((device) => ({
        deviceId: device.deviceId,
        // 没授权时 label 是空串：给个可区分的占位名，别全叫「麦克风」
        label: device.label.trim()
      }))
  } catch {
    return []
  }
}

/**
 * 请求一次麦克风权限（拿到就立刻释放）。
 *
 * 只为两件事：**让设备标签可见**、让用户在设置页就知道权限有没有问题 ——
 * 而不是等他点麦克风按钮时才被系统弹窗打断。
 *
 * 失败时抛出的错误带一句人话（与 `startPcmCapture` 同一套措辞）。
 */
export async function requestMicrophoneAccess(): Promise<void> {
  const devices = mediaDevices()
  if (!devices?.getUserMedia) throw new Error('当前环境不支持麦克风采集')
  let stream: MediaStream
  try {
    stream = await devices.getUserMedia({ audio: true })
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new Error('麦克风权限被拒绝：请在系统 / 浏览器的站点设置里允许后重试')
    }
    if (name === 'NotFoundError' || name === 'NotReadableError') {
      throw new Error('没有可用的麦克风（设备被占用或未接入）')
    }
    throw error instanceof Error ? error : new Error(String(error))
  }
  for (const track of stream.getTracks()) {
    try {
      track.stop()
    } catch {
      // 已经被系统收走
    }
  }
}

/**
 * 设备列表 + 授权状态（设置页用）。
 *
 * 挂载时拉一次，之后跟 `devicechange` 走：插拔 USB 麦 / 蓝牙耳机接管时列表自动刷新，
 * 用户不会对着一个已经不存在的设备反复点。
 */
export function useMicrophones(): {
  devices: MicrophoneDevice[]
  permission: MicrophonePermission
  refresh: () => Promise<void>
} {
  const [devices, setDevices] = useState<MicrophoneDevice[]>([])
  const [permission, setPermission] = useState<MicrophonePermission>('unknown')

  const refresh = useCallback(async () => {
    const [nextDevices, state] = await Promise.all([listMicrophones(), microphonePermission()])
    setDevices(nextDevices)
    setPermission(state)
  }, [])

  useEffect(() => {
    void refresh()
    const media = typeof navigator === 'undefined' ? null : navigator.mediaDevices
    if (!media?.addEventListener) return
    media.addEventListener('devicechange', refresh)
    return () => media.removeEventListener('devicechange', refresh)
  }, [refresh])

  return { devices, permission, refresh }
}
