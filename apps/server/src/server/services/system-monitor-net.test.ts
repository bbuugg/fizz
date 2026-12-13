/** 防止网卡空闲时被误判为不可用，或将 loopback 流量计入主机网速。 */
import { describe, expect, it } from 'vitest'
import { parseLinuxNetworkCounters } from './system-monitor-net'

describe('parseLinuxNetworkCounters', () => {
  it('sums non-loopback interfaces and preserves a real zero-traffic result', () => {
    const text = [
      'Inter-| Receive | Transmit',
      ' face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed',
      '    lo: 900 9 0 0 0 0 0 0 900 9 0 0 0 0 0 0',
      '  eth0: 100 1 0 0 0 0 0 0 200 2 0 0 0 0 0 0',
      ' wlan0: 300 3 0 0 0 0 0 0 400 4 0 0 0 0 0 0'
    ].join('\n')

    expect(parseLinuxNetworkCounters(text)).toEqual({ rx: 400, tx: 600 })
    expect(parseLinuxNetworkCounters('  eth0: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0'))
      .toEqual({ rx: 0, tx: 0 })
  })

  it('returns null when there is no usable non-loopback interface', () => {
    expect(parseLinuxNetworkCounters('Inter-| Receive | Transmit\n    lo: 9 0 0 0 0 0 0 0 8 0 0 0 0 0 0 0'))
      .toBeNull()
    expect(parseLinuxNetworkCounters('eth0: malformed counters')).toBeNull()
  })
})
