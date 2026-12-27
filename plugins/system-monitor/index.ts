import type { Context } from '@fizz/plugin-sdk/server'
import { createMonitor } from './server/system-monitor'
import { killSystemTask, listSystemTasks } from './server/system-tasks/index'
import { refreshInterval } from './system-monitor'
import type { SystemTaskKillInput } from './types'

// 必须在 host 运行：自身进程指标与进程保护都以 Fizz 服务的 process.pid 为准。
export default {
  name: 'system-monitor',
  apply(ctx: Context, config: Record<string, unknown> = {}) {
    ctx.inject(['rpc'], c => {
      const refreshIntervalMs = refreshInterval(config.refreshIntervalMs)
      const monitor = createMonitor(c.logger)
      c.rpc.handle('metrics', async detail => ({ ...await monitor.metrics(detail === true), refreshIntervalMs }))
      c.rpc.handle('tasks', () => listSystemTasks(c.logger))
      c.rpc.handle('kill', payload => {
        const input = payload as Partial<SystemTaskKillInput> | null
        if (!input || typeof input.pid !== 'number' || !Number.isSafeInteger(input.pid)) throw new Error('无效的 PID')
        return killSystemTask({ pid: input.pid, mode: input.mode === 'kill' ? 'kill' : 'term', tree: input.tree === true })
      })
      return monitor.stop
    })
  }
}
