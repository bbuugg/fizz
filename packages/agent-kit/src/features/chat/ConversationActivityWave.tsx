/** 会话运行时显示在侧栏时间位的脑电波状态提示。 */
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function ConversationActivityWave() {
  const t = useT()
  const signal = 'M1 6h3l2-2 3 4 3-6 3 8 3-4h3l2-2 2 4 2-2h6'

  return (
    <svg
      viewBox="0 0 34 12"
      fill="none"
      className="h-3.5 w-8 shrink-0 text-primary"
      role="status"
      aria-label={t('正在运行')}
      focusable="false"
    >
      <path
        d={signal}
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.3"
      />
      <path
        d={signal}
        pathLength={34}
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="animate-eeg-wave"
      />
    </svg>
  )
}
