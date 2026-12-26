import './ai-usage.css'
import { messages } from '../locales'
import { SettingsView } from './settings-view'
import { StatusBarItem } from './status-bar'
import type { ClientContext } from './use-usage'

export { messages }

export function render(id: string, ctx: ClientContext) {
  if (id === 'settings') return <SettingsView ctx={ctx} />
  if (id === 'status') return <StatusBarItem ctx={ctx} />
  return null
}
