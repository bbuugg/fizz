import React from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { MonitorContext } from './client/context'
import { SystemMonitorBadge } from './client/SystemMonitorBadge'

const en = {
  '系统监控': 'System monitor', '系统监控与进程管理': 'System monitor and process manager',
  '监控不可用': 'Monitor unavailable', '读取中…': 'Loading…', 'CPU': 'CPU', '内存': 'Memory',
  'CPU 近期占用趋势': 'Recent CPU usage', '物理内存': 'Physical memory', '内存近期占用趋势': 'Recent memory usage',
  '可用 {size}': '{size} available', '堆 {size}': 'Heap {size}', '网络': 'Network', '下行': 'Download', '上行': 'Upload',
  '近期网速趋势，实线为下行，虚线为上行': 'Network speed: solid for download, dashed for upload',
  '累计 ↓ {size}': 'Total ↓ {size}', '{n} 秒': '{n}s', '{d} 天 {h} 时': '{d}d {h}h', '{h} 时 {m} 分': '{h}h {m}m', '{m} 分': '{m}m',
  '保存刷新间隔失败：{error}': 'Failed to save the refresh interval: {error}'
}
export const messages = { zh: Object.fromEntries(Object.keys(en).map(key => [key, key])), en }

export function render(id: string, ctx: PluginClientRenderContext) {
  if (id !== 'monitor') return null
  return <MonitorContext.Provider value={ctx}><SystemMonitorBadge /></MonitorContext.Provider>
}
