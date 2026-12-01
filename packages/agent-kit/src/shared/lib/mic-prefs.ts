/**
 * 「用哪个麦克风」的偏好：**只存本地，绝不同步到服务端**。
 *
 * 原因只有一条但很硬：`deviceId` 是每台机器、每个 origin 各生成一次的随机串。
 * 一旦把它放进 `PREF_KEYS`（服务端权威表），手机上选的 id 会同步到桌面端、
 * 桌面端再同步到另一台电脑 —— 每换一台设备就永远选不中，表现为「设置里明明选着麦，
 * 录音却永远是默认那个」。所以这里用 `writePref` 的本地通道（不触发上行）。
 *
 * 值语义：空串 = 跟随系统默认输入设备（不传 `deviceId` 约束）。
 */
import { useSyncExternalStore } from 'react'
import { readPref, subscribePrefs, writePref } from './prefs-sync'

/**
 * 本地 key（**不在** `PREF_KEYS` 里，见文件头）。
 *
 * 故意不叫 `fizz.web.*`：那批是「服务端要同步的」，混在一起最容易被人顺手加进白名单。
 */
const MICROPHONE_KEY = 'fizz.mic.deviceId'

const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// 别的窗口（桌面端设置窗口 ↔ 主窗口）改了同一个 key 也要跟着变
subscribePrefs(MICROPHONE_KEY, () => {
  for (const listener of listeners) listener()
})

/** 读取选中的麦克风 id（空串 = 系统默认） */
export function getPreferredMicrophone(): string {
  return readPref(MICROPHONE_KEY) ?? ''
}

/** 写入选中的麦克风 id（空串 = 系统默认） */
export function setPreferredMicrophone(deviceId: string): void {
  writePref(MICROPHONE_KEY, deviceId)
  for (const listener of listeners) listener()
}

/** 订阅选中的麦克风（设置页与输入框共用同一份） */
export function usePreferredMicrophone(): string {
  return useSyncExternalStore(subscribe, getPreferredMicrophone, () => '')
}
