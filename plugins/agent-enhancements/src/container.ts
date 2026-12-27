/** 容器内只装配原本支持的三项能力；项目规则/记忆由宿主读取后注入，不能在容器再读一遍。 */
import type { Context } from '@fizz/plugin'
import toolIntent from './modules/tool-intent'
import timeAwareness from './modules/time-awareness'
import todowrite from './modules/todowrite'
import { moduleConfig, moduleEnabled, type EnhancementConfig } from './config'

export default {
  name: 'agent-enhancements:container',
  async apply(ctx: Context, config?: EnhancementConfig) {
    for (const [id, plugin] of [['tool-intent', toolIntent], ['time-awareness', timeAwareness], ['todowrite', todowrite]] as const) {
      if (moduleEnabled(config, id)) await ctx.plugin(plugin, moduleConfig(config, id)).ready
    }
  },
}
