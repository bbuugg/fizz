import { useEffect, useRef, useState } from 'react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { UseVoiceCaptureResult } from '@fizz/agent-kit/shared/hooks/useVoiceCapture'

/** 秒数只更新这个节点，不反复播报、不重绘编辑器。 */
function RecognitionTime({ since }: { since: number }) {
  const tr = useT()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 200)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, (now - since) / 1000)
  if (seconds < 1) return null
  return (
    <span className="shrink-0 tabular-nums" role="timer" title={seconds >= 15 ? tr('耗时较长，仍在处理…') : undefined}>
      {seconds.toFixed(1)}s
    </span>
  )
}

/** 反馈区随实际内容撑高，不为临时文本预留空白；高度变化由输入卡片统一过渡。 */
export function VoiceStatus({ voice, disabled }: { voice: UseVoiceCaptureResult; disabled: boolean }) {
  const tr = useT()
  const interimRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = interimRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [voice.interim])

  // 终态仍保留反馈区，等 useVoiceCapture 的短暂保留期结束后一起收起。
  if (voice.phase === 'idle' && !voice.pendingCount && !voice.interim) return null
  const waiting = voice.phase === 'processing'
  const status = {
    idle: '', starting: tr('正在启动麦克风…'), listening: tr('正在聆听…'),
    processing: tr('正在识别语音…'), success: tr('已插入文字'), // 成功只给读屏播报，视觉反馈留给麦克风勾号
    silent: tr('未检测到语音'), empty: tr('未识别到有效语音'), error: '' // 具体错误由 toast 提示
  }[voice.phase]
  return (
    <div className="flex flex-col px-3 pb-1 text-xs text-muted-foreground">
      <div className="flex h-7 shrink-0 items-center gap-2 whitespace-nowrap">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <span role="status" className={voice.phase === 'success' ? 'sr-only' : 'min-w-0 truncate'} title={status}>{status}</span>
          {voice.pendingCount > 0 && (!waiting || voice.pendingCount > 1) && (
            <span className="min-w-0 truncate">{tr('识别中：{count} 段', { count: voice.pendingCount })}</span>
          )}
        </div>
        {voice.showSpinner && voice.processingSince !== null && (
          <RecognitionTime key={voice.processingSince} since={voice.processingSince} />
        )}
        {voice.listening ? (
          <button type="button" className="shrink-0 py-1 text-primary hover:underline" onClick={voice.stop}>
            {tr('停止录音')}
          </button>
        ) : waiting && (
          <button type="button" className="shrink-0 py-1 text-primary hover:underline disabled:opacity-50" disabled={disabled} onClick={voice.start}>
            {tr('继续录音')}
          </button>
        )}
      </div>
      {/* 关麦后保留临时文本，最终结果仍由会话队列按序插入，不直接写编辑器。 */}
      {voice.interim && (
        <div ref={interimRef} className="max-h-8 overflow-y-auto break-words whitespace-pre-wrap text-xs leading-4 italic">
          {voice.interim}
        </div>
      )}
    </div>
  )
}
