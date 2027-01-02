import * as React from 'react'
import './player.css'
import { AudioView } from './audio-view'
import { QueuePlayer } from './queue-player'

export { messages } from './messages'

type RenderContext = {
  i18n: { t: (key: string) => string }
  notify: { error(message: string): void }
  params?: Record<string, string | number | boolean>
}

export function render(id: string, ctx: RenderContext) {
  if (id === 'player') return <QueuePlayer t={ctx.i18n.t} notify={ctx.notify} />
  if (id === 'audio') return <AudioView params={ctx.params} t={ctx.i18n.t} />
  return null
}
