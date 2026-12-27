/** 工具目录是命令清单与前端入口的共同真源，不从运行中的网站获取。 */
import catalog from './catalog.json'
export const categories = catalog.categories
export const tools = catalog.tools
export type Tool = (typeof tools)[number]
export type Language = 'zh' | 'en'
export function titleOf(tool: Pick<Tool, 'title' | 'enTitle'>, language: Language): string {
  return language === 'en' ? tool.enTitle : tool.title
}
export function toolById(value: unknown): Tool | undefined {
  return typeof value === 'string' ? tools.find(tool => tool.id === value) : undefined
}
export function searchTools(query: string, category = 'all'): Tool[] {
  const words = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean)
  return tools.filter(tool => {
    if (category !== 'all' && tool.category !== category) return false
    const group = categories.find(group => group.id === tool.category)!
    const text = [tool.title, tool.enTitle, tool.description, tool.id, group.title, group.enTitle, ...tool.keywords].join(' ').normalize('NFKC').toLocaleLowerCase()
    return words.every(word => text.includes(word))
  })
}
