/** 防止服务端设置迁移时丢失旧开关，或接受不支持的刷新间隔。 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SYSTEM_MONITOR_SETTINGS,
  normalizeSystemMonitorSettings
} from './system-monitor'

describe('normalizeSystemMonitorSettings', () => {
  it('旧配置只含 enabled 时补上默认刷新间隔', () => {
    expect(normalizeSystemMonitorSettings({ enabled: false })).toEqual({
      enabled: false,
      refreshIntervalMs: DEFAULT_SYSTEM_MONITOR_SETTINGS.refreshIntervalMs
    })
  })

  it('保留支持的刷新间隔并回退非法值', () => {
    expect(normalizeSystemMonitorSettings({ enabled: true, refreshIntervalMs: 5_000 }).refreshIntervalMs)
      .toBe(5_000)
    expect(normalizeSystemMonitorSettings({ enabled: true, refreshIntervalMs: 7_000 }).refreshIntervalMs)
      .toBe(DEFAULT_SYSTEM_MONITOR_SETTINGS.refreshIntervalMs)
  })
})
