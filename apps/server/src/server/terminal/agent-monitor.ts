/**
 * 单个本机 PTY 的前台 agent 轮询器。
 *
 * 进程识别只负责「是谁」；状态细节仍由 hook / OSC 7501 / 输出空闲兜底维护。
 * 连续两次进程表读不到 agent 才判定退出，避免 `ps` 瞬时失败把标签闪没。
 */
import { detectTerminalAgent } from './agent-process'
import { markTerminalAgentGone, observeTerminalAgent } from './agent-status'

export interface AgentProcessMonitor {
  /** 终端有输出时顺手触发一次（节流），让刚敲下的命令尽快被认出来 */
  poke(): void
  stop(): void
}

// Windows 的进程表要起一次 PowerShell，轮询频率压低；刚敲命令时的输出会通过 poke 提前触发
const POLL_INTERVAL_MS = process.platform === 'win32' ? 5000 : 1500
const POKE_THROTTLE_MS = process.platform === 'win32' ? 2000 : 700
const MISSES_BEFORE_EXIT = 2

export function startAgentProcessMonitor(
  terminalId: string,
  rootPid: number,
  options: { unavailable?: boolean; intervalMs?: number } = {}
): AgentProcessMonitor {
  const noop: AgentProcessMonitor = { poke: () => undefined, stop: () => undefined }
  if (options.unavailable || !Number.isFinite(rootPid) || rootPid <= 0) {
    return noop
  }
  let stopped = false
  let running = false
  let misses = 0
  let lastAgentId: string | null = null
  let lastPokeAt = 0

  const check = async (): Promise<void> => {
    if (stopped || running) return
    running = true
    try {
      const found = await detectTerminalAgent(rootPid)
      if (stopped) return
      // undefined = 进程表不可用，不能当退出
      if (found === undefined) return
      if (found) {
        misses = 0
        if (found.agentId !== lastAgentId) {
          lastAgentId = found.agentId
          observeTerminalAgent(terminalId, {
            agentId: found.agentId,
            agentName: found.agentName,
            source: 'process'
          })
        }
        return
      }
      misses += 1
      if (lastAgentId && misses >= MISSES_BEFORE_EXIT) {
        lastAgentId = null
        misses = 0
        markTerminalAgentGone(terminalId)
      }
    } catch {
      // 读进程表失败按「不可用」处理，不误判退出
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => {
    void check()
  }, options.intervalMs ?? POLL_INTERVAL_MS)
  timer.unref?.()
  // 首拍稍等一点：给 shell / 命令实际 exec 出来的时间
  const first = setTimeout(() => {
    void check()
  }, 300)
  first.unref?.()

  return {
    poke: () => {
      const now = Date.now()
      if (now - lastPokeAt < POKE_THROTTLE_MS) return
      lastPokeAt = now
      void check()
    },
    stop: () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(first)
    }
  }
}
