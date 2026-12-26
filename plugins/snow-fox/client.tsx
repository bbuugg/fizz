import * as React from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { Companion } from './companion'
import { DesktopPet } from './desktop-pet'
import type { Translate } from './messages'
import { WorkbenchSettings } from './settings'
import { useWorkbenchVisible } from './visibility'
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

function WorkbenchPet({ context, Widget, status, t }: {
  context: PluginClientRenderContext
  Widget: NonNullable<PluginClientRenderContext['OverlayWidget']>
  status: PluginClientRenderContext['agentStatus']
  t: Translate
}) {
  const visible = useWorkbenchVisible()
  if (!visible) return null
  return <Pet context={context} Widget={Widget} status={status} t={t} />
}

export function render(id: string, context: PluginClientRenderContext) {
  const { i18n, OverlayWidget, agentStatus, widget } = context
  if (id === 'settings') return <WorkbenchSettings t={i18n.t} />
  if (id === 'desk' && widget) {
    return <DesktopPet context={context} widget={widget} status={agentStatus} t={i18n.t} />
  }
  if (id !== 'fox' || !OverlayWidget) return null
  return <WorkbenchPet context={context} Widget={OverlayWidget} status={agentStatus} t={i18n.t} />
}
