/** 插件详情「清除数据」的选择项；不包括插件代码、启停记录或浏览器端的自定义存储。 */
export const PLUGIN_DATA_CATEGORIES = ['settings', 'secrets', 'storage'] as const
export type PluginDataCategory = typeof PLUGIN_DATA_CATEGORIES[number]
export interface ClearPluginDataInput {
  pluginId: string
  taskId: string
  categories: PluginDataCategory[]
}
export function parsePluginDataCategories(value: unknown): PluginDataCategory[] {
  if (!Array.isArray(value) || !value.length || value.length > PLUGIN_DATA_CATEGORIES.length ||
    value.some(item => !PLUGIN_DATA_CATEGORIES.includes(item as PluginDataCategory)) || new Set(value).size !== value.length) {
    throw new Error('请选择有效且不重复的数据清理类别')
  }
  return [...value] as PluginDataCategory[]
}
