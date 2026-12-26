/** 自动朗读进行中的「停止朗读」入口：挂在输入框上方工具条里，任何会话页都能停。 */
import { useSyncExternalStore } from 'react'
import { Square } from 'lucide-react'
import { BorderBeam } from 'border-beam'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useTheme } from '@fizz/agent-kit/shared/hooks/useTheme'
import { usePrefersReducedMotion } from '@fizz/agent-kit/shared/hooks/usePrefersReducedMotion'
import {
  getAutoReadAloudState,
  isAutoReadAloudActiveFor,
  stopAutoReadAloud,
  subscribeAutoReadAloud,
  type AutoReadAloudState
} from './auto-read-aloud'
import { IDLE_AUTO_READ_ALOUD_STATE } from './auto-read-aloud-state'

const IDLE_STATE: AutoReadAloudState = IDLE_AUTO_READ_ALOUD_STATE

export function AutoReadAloudStopButton({ conversationId }: { conversationId?: string }) {
  const tr = useT()
  const { theme } = useTheme()
  const reducedMotion = usePrefersReducedMotion()
  const state = useSyncExternalStore(subscribeAutoReadAloud, getAutoReadAloudState, () => IDLE_STATE)
  // 自动朗读是按会话独立的：只在本会话正在朗读时出现，新对话页 / 其它会话不显示。
  if (!isAutoReadAloudActiveFor(state, conversationId)) return null
  return (
    // 与输入框上方活动药丸（ComposerDock）同一套：同尺寸胶囊 + 边框流光，
    // 减少动态效果时退成静态内描边。
    <BorderBeam
      size="sm"
      colorVariant="colorful"
      theme={theme}
      active={!reducedMotion}
      strength={0.9}
      style={{ flexShrink: 0 }}
    >
      <button
        type="button"
        onClick={() => stopAutoReadAloud(conversationId)}
        aria-label={tr('停止朗读')}
        title={tr('停止朗读')}
        className={cn(
          'inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-secondary/70 px-2.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground',
          reducedMotion && 'shadow-[inset_0_0_0_1px_var(--primary)]'
        )}
      >
        <Square className="size-3.5 shrink-0 fill-current text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{tr('停止朗读')}</span>
      </button>
    </BorderBeam>
  )
}
