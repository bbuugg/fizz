/** 自动朗读进行中的「停止朗读」入口：挂在输入框上方工具条里，任何会话页都能停。 */
import { useSyncExternalStore } from 'react'
import { Square } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  getAutoReadAloudState,
  stopAutoReadAloud,
  subscribeAutoReadAloud,
  type AutoReadAloudState
} from './auto-read-aloud'

const IDLE_STATE: AutoReadAloudState = { active: false, key: null }

export function AutoReadAloudStopButton() {
  const tr = useT()
  const state = useSyncExternalStore(subscribeAutoReadAloud, getAutoReadAloudState, () => IDLE_STATE)
  if (!state.active) return null
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => stopAutoReadAloud()}
      aria-label={tr('停止朗读')}
      title={tr('停止朗读')}
      className="h-8 shrink-0 rounded-full px-3"
    >
      <Square className="size-3.5 fill-current" aria-hidden="true" />
      {tr('停止朗读')}
    </Button>
  )
}
