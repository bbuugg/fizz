/** 配置键按模块命名空间隔离；不读取旧插件配置，也不做数据迁移。 */
export const moduleIds = ['tool-intent', 'time-awareness', 'slash-commands', 'todowrite', 'rtk', 'mcp-tool-search', 'context-injection'] as const
export type ModuleId = typeof moduleIds[number]
export type EnhancementConfig = Record<string, unknown>

export function moduleEnabled(config: EnhancementConfig | undefined, id: ModuleId): boolean {
  const value = config?.[`${id}.enabled`]
  return id === 'rtk' ? value === true : value !== false
}

export function moduleConfig(config: EnhancementConfig | undefined, id: ModuleId): Record<string, unknown> {
  const prefix = `${id}.`
  const values = Object.fromEntries(Object.entries(config ?? {}).filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), value]))
  if (id === 'context-injection') {
    delete values.enabled
    if ('promptEnabled' in values) {
      values.enabled = values.promptEnabled
      delete values.promptEnabled
    }
  }
  return values
}
