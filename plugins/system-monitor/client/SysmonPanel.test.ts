/** 防止网速历史缺失时网络卡只剩图例和数字。用静态渲染检查实际 SVG 和实时读数。 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SysmonPanel } from './SysmonPanel'

// SDK 的 cn 由宿主在加载插件时注入；静态渲染没有宿主。
vi.mock('./context', () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(' '),
  useT: () => (key: string) => key
}))
vi.mock('./use-sysmon', () => ({
  SYSMON_INTERVALS: [3000],
  useSysmon: () => {
    const net = { rxPerSec: 81818, txPerSec: 63590, rxTotal: 100000, txTotal: 90000 }
    return {
      metrics: {
        snapshot: { at: 4000, net, os: {}, process: {}, cpuLoadPerCore: [], disks: [] },
        history: [{ at: 1000, cpuLoad: 15, memUsedPercent: 58 }, { at: 4000, cpuLoad: 20, memUsedPercent: 58 }]
      },
      networkSamples: [{ at: 4000, ...net }],
      rows: [], query: '', error: null
    }
  }
}))

describe('系统监控网络卡', () => {
  it('旧服务端只返回实时网速时同时渲染实时数字和双线图', () => {
    const html = renderToStaticMarkup(createElement(SysmonPanel, { initialNetworkSamples: [], intervalMs: 3000, onIntervalChange: vi.fn() }))
    expect(html).toContain('79.9 KB/s')
    expect(html).toContain('62.1 KB/s')
    const chart = html.match(/<svg[^>]*aria-label="近期网速趋势[^>]*>.*?<\/svg>/)?.[0] ?? ''
    expect(chart.match(/<path d="M[^"]+L/g)).toHaveLength(2)
    expect(chart).toContain('stroke-dasharray="3 3"')
  })
})
