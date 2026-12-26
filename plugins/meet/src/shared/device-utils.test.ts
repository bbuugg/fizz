/**
 * 防回归：未授权时 label 为空要显示「麦克风 1」等兜底名、过滤空 deviceId、去重、按类型分流。
 */
import { describe, expect, it } from 'vitest'
import { hasDevicesOfKind, toDeviceOptions } from './device-utils'

describe('toDeviceOptions', () => {
  it('按类型过滤并保留空标签兜底名，过滤空 deviceId 与重复项', () => {
    const raw = [
      { deviceId: 'mic-1', label: '', kind: 'audioinput' as MediaDeviceKind },
      { deviceId: 'mic-1', label: '重复项', kind: 'audioinput' as MediaDeviceKind },
      { deviceId: '', label: '空id', kind: 'audioinput' as MediaDeviceKind },
      { deviceId: 'cam-1', label: '摄像头A', kind: 'videoinput' as MediaDeviceKind },
      { deviceId: 'spk-1', label: '耳机', kind: 'audiooutput' as MediaDeviceKind }
    ]
    expect(toDeviceOptions(raw, 'audioinput')).toEqual([
      { deviceId: 'mic-1', kind: 'audioinput', label: '麦克风 1' }
    ])
    expect(toDeviceOptions(raw, 'videoinput')[0]?.label).toBe('摄像头A')
    expect(toDeviceOptions(raw, 'audiooutput')[0]?.label).toBe('耳机')
    expect(hasDevicesOfKind(raw, 'audioinput')).toBe(true)
    expect(hasDevicesOfKind(raw, 'videoinput')).toBe(true)
    expect(hasDevicesOfKind([], 'audioinput')).toBe(false)
  })
})
