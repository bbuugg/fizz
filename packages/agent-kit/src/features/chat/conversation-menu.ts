import { toast } from 'sonner'
import type { useT } from '../../shared/lib/language'
import { useAgentStore } from '../../shared/lib/stores/agent-store'

/** Web 右键菜单和手机长按抽屉共用。主动重连仅适用于空闲 ACP 会话。 */
export function conversationMenuState({ backend, running, waiting, reloading }: {
  backend?: string | null
  running: boolean
  waiting: boolean
  reloading: boolean
}) {
  return { showReload: backend === 'acp', busy: running || waiting || reloading }
}

export async function reloadMenuSession(
  id: string,
  reload: (id: string) => Promise<boolean>,
  t: ReturnType<typeof useT>
): Promise<void> {
  const slice = () => useAgentStore.getState().slices[id]
  if (slice()?.recoveryPhase) return
  try {
    if (await reload(id)) toast.success(t('已重新加载会话'))
    else toast.error(t('重新加载会话失败：{error}', { error: slice()?.error ?? t('未知错误') }))
  } catch (err) {
    toast.error(t('重新加载会话失败：{error}', { error: err instanceof Error ? err.message : String(err) }))
  }
}
