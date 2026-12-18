/** 消息区临时状态复用系统 toast；阶段变化只更新原条目，换会话 / 卸载时清场。 */
import { useEffect, useId } from 'react'
import { toast } from 'sonner'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/** 与 git 操作提示同款：屏幕顶部居中、按内容自适应宽度的紧凑提示（桌面端默认是右下角） */
const STATUS_TOAST = {
  position: 'top-center',
  style: {
    // 同 git 提示：fit-content 在 left: 50% 的绝对定位里只按剩余半列宽度收缩，会提前折行
    width: 'max-content',
    maxWidth: 'min(92vw, 420px)',
    // sonner 只把 356px 的列居中，宽度 fit-content 的 toast 仍贴列左缘，看起来偏右；
    // 用独立的 translate 属性把它居中（不动 sonner 动画占用的 transform）。
    left: '50%',
    translate: '-50% 0',
    padding: '6px 12px',
    // rem 跟着根字号缩放（手机端根字号更大，写死 px 会显得特别小）
    fontSize: '0.75rem'
  }
} as const

export interface ChatStatusToastProps {
  conversationId?: string
  progressText: string | null
  reconnectAttempt: number | null
  onReconnect?: (conversationId: string) => void | Promise<unknown>
  /**
   * 这个面板是不是当前正看着的标签：切走的会话标签只是被 hidden 藏着、仍挂载，
   * 不拦的话它的 loading toast 会一直挂在屏幕上（无限时长且原来没有关闭按钮）。
   */
  active?: boolean
}

export function useChatStatusToasts({
  conversationId,
  progressText,
  reconnectAttempt,
  onReconnect,
  active = true,
}: ChatStatusToastProps): void {
  const tr = useT()
  // 实例 + 会话双重隔离：同一会话的分屏卸载时不能收掉另一屏的提示。
  const instanceId = useId()
  const scope = `chat-status:${instanceId}:${conversationId ?? 'local'}`
  const progressId = `${scope}:progress`
  const reconnectId = `${scope}:reconnect`
  const reconnectTitle = tr('连接中断')
  const reconnectDescription = !active || reconnectAttempt === null ? null : tr(
    '正在自动重连（第 {attempt} 次）· 服务端这一轮还在跑，接上就接着出',
    { attempt: reconnectAttempt },
  )
  const reconnectLabel = tr('立即重连')

  useEffect(() => {
    if (active && progressText) {
      // closeButton：同步 / 删除偶尔卡住时用户能手动关掉，不会永远钉在屏幕上
      toast.loading(progressText, { ...STATUS_TOAST, id: progressId, duration: Infinity, closeButton: true })
    } else {
      toast.dismiss(progressId)
    }
  }, [active, progressId, progressText])

  useEffect(() => {
    if (reconnectDescription) {
      toast.warning(reconnectTitle, {
        ...STATUS_TOAST,
        id: reconnectId,
        description: reconnectDescription,
        duration: Infinity,
        closeButton: true,
        action: conversationId && onReconnect ? {
          label: reconnectLabel,
          onClick: () => { void onReconnect(conversationId) },
        } : undefined,
      })
    } else {
      toast.dismiss(reconnectId)
    }
  }, [reconnectId, reconnectTitle, reconnectDescription, reconnectLabel, conversationId, onReconnect])

  // 不在上面两个 effect 的清理里 dismiss：重试次数 / 进度文案变化不应先关再开。
  useEffect(() => () => {
    toast.dismiss(progressId)
    toast.dismiss(reconnectId)
  }, [progressId, reconnectId])
}
