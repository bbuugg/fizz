import * as React from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { Companion } from './companion'
import type { Translate } from './messages'
import type { MotionRef } from './walk'
import './fox.css'

export { messages } from './messages'

function Pet({ Widget, status, t, context }: {
  context: PluginClientRenderContext
  Widget: NonNullable<PluginClientRenderContext['OverlayWidget']>
  status: PluginClientRenderContext['agentStatus']
  t: Translate
}) {
  const control: MotionRef = React.useRef(null)
  return (
    <Widget id="wheat" initial={{ x: window.innerWidth - 230, y: window.innerHeight - 300 }}
      hideHandle controllerRef={control}>
      <Companion context={context} t={t} control={control} status={status ?? 'idle'} />
    </Widget>
  )
}

export function render(id: string, context: PluginClientRenderContext) {
  const { i18n, OverlayWidget, agentStatus } = context
  if (id !== 'fox' || !OverlayWidget) return null
  return <Pet context={context} Widget={OverlayWidget} status={agentStatus} t={i18n.t} />
}
