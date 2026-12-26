import type { PluginCtx } from './providers/types'
import { UsageService } from './service'
import { parseSettings } from './settings'

export default {
  name: 'ai-usage',
  apply(ctx: PluginCtx, config: Record<string, unknown> = {}) {
    ctx.inject(['rpc', 'sessions'], (c) => {
      const settings = parseSettings(config)
      const service = new UsageService(c, settings)
      c.rpc.handle(
        'usage',
        async (payload) => {
          const force = Boolean((payload as { force?: unknown } | null)?.force)
          return service.snapshot(force)
        },
        { timeoutMs: 45_000 }
      )
    })
  }
}
