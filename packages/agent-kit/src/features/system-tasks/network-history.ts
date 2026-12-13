import type { SystemSample, SystemTaskNet } from '@fizz/contracts/agent-api'

type Rates = Pick<SystemTaskNet, 'rxPerSec' | 'txPerSec'>
export type NetworkSample = Rates & { at: number }
type Reading = { at: number; net: Rates | null }
export type NetworkReading<T> = { data: T | null; samples: NetworkSample[] }

/** 复用已有轮询，兼容只返回当前网速的服务端。与服务端一样最多保留约 6 分钟。 */
export function appendNetworkSample(
  samples: NetworkSample[],
  { at, net }: Reading
): NetworkSample[] {
  if (!net || (samples.at(-1)?.at ?? -Infinity) >= at) return samples
  const recent = samples.filter((point) => point.at > at - 360_000).slice(-179)
  return [...recent, { at, rxPerSec: net.rxPerSec, txPerSec: net.txPerSec }]
}

function readingOf(data: Reading | { snapshot: Reading }): Reading {
  return 'snapshot' in data ? data.snapshot : data
}

/** 系统快照和进程表取样时间不同，各自保留数据和曲线，避免先到的进程表覆盖快照。 */
export function updateNetworkReading<T extends Reading | { snapshot: Reading }>(
  previous: NetworkReading<T>,
  data: T
): NetworkReading<T> {
  const reading = readingOf(data)
  if (previous.data && readingOf(previous.data).at > reading.at) return previous
  return { data, samples: appendNetworkSample(previous.samples, reading) }
}

export function networkSeries(
  history: Pick<SystemSample, 'at' | 'rxPerSec' | 'txPerSec'>[],
  samples: NetworkSample[]
) {
  // 只带 CPU / 内存的历史不能拿来当网速时间轴，否则刚积累的几个点会被挤在最右边。
  const first = history.findIndex((point) => point.rxPerSec != null && point.txPerSec != null)
  const current = samples.at(-1)
  const points = first < 0 ? samples : history.slice(first)
  if (first >= 0 && current) {
    const last = points.at(-1)!
    if (last.at === current.at) points[points.length - 1] = current
    else if (last.at < current.at) points.push(current)
  }
  return { solid: points.map((p) => p.rxPerSec), dashed: points.map((p) => p.txPerSec) }
}
