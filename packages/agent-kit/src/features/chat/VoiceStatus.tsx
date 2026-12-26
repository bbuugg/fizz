import { useEffect, useState } from 'react'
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
  const seconds = (now - since) / 1000
  if (seconds < 1) return null
  return (
    <span className="tabular-nums" role="timer">
      {seconds >= 15 && tr('耗时较长，仍在处理…')} {seconds.toFixed(1)}s
    </span>
  )
}

export function VoiceStatus({ voice, disabled }: { voice: UseVoiceCaptureResult; disabled: boolean }) {
  const tr = useT()
  const waiting = voice.phase === 'processing'
  const status = {
    idle: '', starting: tr('正在启动麦克风…'), listening: tr('正在聆听…'),
    processing: tr('正在识别语音…'), success: tr('已插入文字'),
    silent: tr('未检测到语音'), empty: tr('未识别到有效语音'), error: '' // 具体错误由 toast 提示
  }[voice.phase]
  return (
    <div className="flex flex-wrap items-center gap-x-2 px-3 text-xs text-muted-foreground">
      <span role="status" className={waiting && !voice.showSpinner ? 'sr-only' : undefined}>{status}</span>
      {voice.showSpinner && voice.processingSince !== null && (
        <>
          {(!waiting || voice.pendingCount > 1) && tr('识别中：{count} 段', { count: voice.pendingCount })}
          <RecognitionTime key={voice.processingSince} since={voice.processingSince} />
          {waiting && (
            <button type="button" className="py-1 text-primary hover:underline" disabled={disabled} onClick={voice.start}>
              {tr('继续录音')}
            </button>
          )}
        </>
      )}
    </div>
  )
}
