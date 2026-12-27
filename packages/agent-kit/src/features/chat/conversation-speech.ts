/** 会话切换时的朗读协调：离开暂停并保留断点，回来从断点继续；用户点停止才清空断点。 */
import {
  pauseAutoReadAloud,
  pauseAutoReadAloudExcept,
  resumeAutoReadAloud
} from './auto-read-aloud'
import {
  pauseManualReadAloud,
  resumeManualReadAloud
} from './manual-read-aloud'

export function onConversationSpeechVisibility(conversationId: string | null, visible: boolean): void {
  if (!conversationId) return
  if (!visible) {
    pauseAutoReadAloud(conversationId)
    pauseManualReadAloud(conversationId)
    return
  }
  // 全局只有一个播放器：别的会话（后台仍挂着的标签 / 分屏）先暂停并记断点。
  pauseAutoReadAloudExcept(conversationId)
  pauseManualReadAloud()
  // 同一会话里手动朗读优先于自动朗读：有暂停中的手动会话时只恢复手动。
  if (!resumeManualReadAloud(conversationId)) resumeAutoReadAloud(conversationId)
}
