/** 插件只负责渲染；文件读取与 blob URL 回收仍归各预览宿主，远端路径不会被当成本地路径。 */
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { PluginClientSurface } from '@fizz/agent-kit/features/plugins/PluginClientSurface'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'

export function PluginFilePreview({ opener, path, fileUrl }: {
  opener: PluginFileOpenerView
  path: string
  fileUrl: string
}) {
  const { app } = useAppContext()
  const surface = usePluginSurfaces(app).find(
    (item) => item.pluginId === opener.pluginId && item.id === opener.surfaceId
  )
  return <PluginClientSurface
    key={`${opener.pluginId}:${opener.surfaceId}:${path}`}
    app={app}
    kind="view"
    pluginId={opener.pluginId}
    id={opener.surfaceId}
    clientRev={surface?.clientRev}
    params={{ path, fileUrl }}
    className="h-full min-h-0"
  />
}
