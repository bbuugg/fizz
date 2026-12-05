/** Parse Linux `/proc/net/dev` counters into host-wide RX/TX totals. */
export function parseLinuxNetworkCounters(text: string): { rx: number; tx: number } | null {
  let foundInterface = false
  let rx = 0
  let tx = 0

  for (const line of text.split('\n')) {
    const separator = line.indexOf(':')
    if (separator < 0) continue

    const iface = line.slice(0, separator).trim()
    if (!iface || iface === 'lo') continue

    const columns = line.slice(separator + 1).trim().split(/\s+/)
    const received = Number(columns[0])
    const transmitted = Number(columns[8])
    if (!Number.isFinite(received) || !Number.isFinite(transmitted)) continue

    foundInterface = true
    rx += received
    tx += transmitted
  }

  // A readable interface with zero counters is still available (and should show 0 B/s).
  return foundInterface ? { rx, tx } : null
}
