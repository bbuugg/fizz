/** 沙箱分阶段握手：未确认连接不发送文档，启动与解析分别计时。 */
export function createSandboxSession(
  sendDocument: () => void,
  fail: (key: 'error.startup' | 'error.timeout') => void
) {
  let phase: 'connecting' | 'parsing' | 'ready' | 'closed' = 'connecting'
  const expire = (key: 'error.startup' | 'error.timeout'): void => {
    if (phase === 'closed') return
    phase = 'closed'
    fail(key)
  }
  let timer = setTimeout(() => expire('error.startup'), 10000)
  return {
    accept(type: unknown): boolean {
      if (phase === 'closed') return false
      if (type === 'connected' && phase === 'connecting') {
        clearTimeout(timer)
        phase = 'parsing'
        timer = setTimeout(() => expire('error.timeout'), 45000)
        try { sendDocument() }
        catch { clearTimeout(timer); expire('error.startup') }
        return false
      }
      if (phase === 'connecting') return false
      if (type === 'ready' && phase === 'parsing') {
        clearTimeout(timer)
        phase = 'ready'
        return true
      }
      if (type === 'error') {
        clearTimeout(timer)
        phase = 'closed'
        return true
      }
      return type === 'navigation'
    },
    dispose(): void {
      phase = 'closed'
      clearTimeout(timer)
    }
  }
}
