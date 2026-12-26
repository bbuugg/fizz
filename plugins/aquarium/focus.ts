// 每个窗口只转发一次；跨窗口的同一事件由存档的 recent 去重。
export function createFocusBridge() {
  const receivers = new Set<(id: string) => void>()
  let channel: BroadcastChannel | undefined
  return (receive: (id: string) => void) => {
    if (!channel) {
      try {
        channel = new BroadcastChannel('fizz:focus-completed:v1')
        channel.onmessage = ({ data }) => {
          if (data?.minutes !== 25 || typeof data.id !== 'string' || !data.id || data.id.length > 180) return
          receivers.values().next().value?.(data.id)
        }
      } catch { return () => {} }
    }
    receivers.add(receive)
    return () => {
      receivers.delete(receive)
      if (receivers.size || !channel) return
      channel.onmessage = null
      channel.close()
      channel = undefined
    }
  }
}
