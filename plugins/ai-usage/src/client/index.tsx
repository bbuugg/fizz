import * as React from 'react'
import './ai-usage.css'
import { messages } from '../locales'
import { DetailsView } from './details-view'
import { StatusBarItem } from './status-bar'
import type { ClientContext } from './use-usage'

export { messages }

export function render(id: string, ctx: ClientContext) {
  if (id === 'status') return <StatusBarItem ctx={ctx} />
  if (id === 'details') return <DetailsView ctx={ctx} />
  return null
}
