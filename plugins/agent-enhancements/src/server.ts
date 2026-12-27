/** 一个插件、七个独立作用域。按固定顺序装配，子模块卸载由 Context 统一回收。 */
import type { Context } from '@fizz/plugin'
import toolIntent from './modules/tool-intent'
import timeAwareness from './modules/time-awareness'
import slashCommands from './modules/slash-commands'
import todowrite from './modules/todowrite'
import rtk from './modules/rtk'
import mcpToolSearch from './modules/mcp-tool-search'
import contextInjection from './modules/context-injection'
import { moduleIds, moduleConfig, moduleEnabled, type EnhancementConfig } from './config'
import { isRemoteWorkspace } from './workspace'

const modules = {
  'tool-intent': toolIntent,
  'time-awareness': timeAwareness,
  'slash-commands': slashCommands,
  todowrite,
  rtk,
  'mcp-tool-search': mcpToolSearch,
  'context-injection': contextInjection,
}

export default {
  name: 'agent-enhancements',
  async apply(ctx: Context, config?: EnhancementConfig) {
    for (const id of moduleIds) {
      if (moduleEnabled(config, id)) await ctx.plugin(modules[id], moduleConfig(config, id)).ready
    }
    ctx.inject(['tools'], c => {
      // 远端保持原有支持范围：只有时间感知；其余模块的注册在装配时从工具表移除。
      const localTools = new Set(c.tools.list()
        .filter(registration => registration.pluginId === 'agent-enhancements')
        .map(registration => registration.name))
      c.tools.decorate(tools => isRemoteWorkspace(c)
        ? Object.fromEntries(Object.entries(tools).filter(([name]) => !localTools.has(name)))
        : tools)
    })
  },
}
