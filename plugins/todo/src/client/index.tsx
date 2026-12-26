import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { TodoPage } from './TodoPage'
import { TodoWidget } from './TodoWidget'
import './todo.css'

export { messages } from '../locales'

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  if (surfaceId === 'board') return <TodoPage ctx={ctx} />
  if (surfaceId === 'widget' && ctx.widget) return <TodoWidget ctx={ctx} />
  return null
}
