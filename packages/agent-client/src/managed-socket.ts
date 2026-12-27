import { createLiveness, type LivenessOptions } from './socket-liveness'

/** Web、桌面 IPC 以及插件适配器的最小公共契约。 */
interface Socket {
  send(data: string): void
  onOpen?(cb: () => void): () => void
  onClose(cb: (reason?: string) => void): () => void
  onMessage(cb: (data: string | ArrayBufferLike, binary?: boolean) => void): () => void
  close(): void
}

interface Options<S extends Socket> {
  open(): S
  onOpen?(socket: S): void
  onMessage(data: string | ArrayBufferLike, binary: boolean, ready: () => void): void
  onRetry?(error?: unknown): void
  /** 缺省用指数退避；有固定重试周期的协议可覆盖。 */
  retryMs?: number
  heartbeat?: Pick<LivenessOptions, 'intervalMs' | 'timeoutMs'> & { ping?(socket: S): void }
  probeOnResume?: boolean
  staleMs?: number
}

/** 只用于允许自动重连的订阅。业务确认恢复（init / snapshot）后才重置退避。 */
export function createManagedSocket<S extends Socket>(options: Options<S>) {
  let current: S | undefined
  let closed = false
  let attempts = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let off: Array<() => void> = []
  const heartbeat = createLiveness({
    ...options.heartbeat,
    ping() {
      if (!current) return
      if (options.heartbeat?.ping) options.heartbeat.ping(current)
      else current.send(JSON.stringify({ type: 'ping' }))
    },
    declareDead: () => disconnected()
  })

  function release(): void {
    const socket = current
    current = undefined // close 可能同步回调，必须先撤销身份
    clearTimeout(retry)
    retry = undefined
    heartbeat.stop()
    for (const unsubscribe of off) unsubscribe?.()
    off = []
    try { socket?.close() } catch { /* 已断开 */ }
  }

  function disconnected(error?: unknown): void {
    if (closed || retry !== undefined) return
    release()
    const ceiling = Math.min(15_000, 500 * 2 ** attempts++)
    const delay = options.retryMs ?? Math.round(ceiling * (0.8 + Math.random() * 0.2))
    retry = setTimeout(connect, delay)
    options.onRetry?.(error)
  }

  function connect(): void {
    retry = undefined
    if (closed || current) return
    let socket: S
    try { socket = options.open() } catch (error) { disconnected(error); return }
    current = socket
    heartbeat.start()
    const ready = (): void => { if (socket === current) attempts = 0 }
    off.push(socket.onClose(reason => {
      if (socket === current) disconnected(reason)
    }))
    off.push(socket.onMessage((data, binary) => {
      if (socket !== current) return
      heartbeat.noteFrame()
      options.onMessage(data, !!binary, ready)
    }))
    if (socket.onOpen) off.push(socket.onOpen(() => {
      if (socket !== current) return
      heartbeat.noteFrame()
      options.onOpen?.(socket)
    }))
  }

  function reconnect(): void {
    if (closed) return
    release()
    connect()
  }
  function probe(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (!current) reconnect()
    else heartbeat.probe(options.staleMs)
  }
  const events = options.probeOnResume && typeof window !== 'undefined' ? window : undefined
  const page = options.probeOnResume && typeof document !== 'undefined' ? document : undefined
  events?.addEventListener('online', probe)
  events?.addEventListener('focus', probe)
  page?.addEventListener('visibilitychange', probe)
  connect()
  return {
    get current() { return current },
    reconnect,
    close() {
      closed = true
      events?.removeEventListener('online', probe)
      events?.removeEventListener('focus', probe)
      page?.removeEventListener('visibilitychange', probe)
      release()
    }
  }
}
