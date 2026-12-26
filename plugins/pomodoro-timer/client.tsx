import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, RotateCcw, SkipForward, Sparkles, Volume2, VolumeX } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { advance, durations, left, restore, type Action } from './timer'
import { createEffects } from './effects'
import { Tomato } from './Tomato'
import './timer.css'

const captions = {
  zh: {
    focus: '专注', short: '短休息', long: '长休息', start: '开始', resume: '继续', pause: '暂停',
    reset: '重置本段', skip: '跳过本段', sound: '提示音', motion: '番茄动画',
    focusDone: '专注完成！', restDone: '休息结束！', total: '已完成专注次数'
  },
  en: {
    focus: 'Focus', short: 'Short break', long: 'Long break', start: 'Start', resume: 'Resume', pause: 'Pause',
    reset: 'Reset phase', skip: 'Skip phase', sound: 'Sound effects', motion: 'Tomato animation',
    focusDone: 'Well done!', restDone: 'Break over!', total: 'Completed focus sessions'
  }
}

function Pomodoro({ instanceId, language }: { instanceId: string; language: 'zh' | 'en' }) {
  const key = `fizz:pomodoro-timer:${instanceId}`
  const t = captions[language]
  const audio = useMemo(createEffects, [])
  const [state, setState] = useState(() => {
    let saved = null
    try { saved = localStorage.getItem(key) } catch { /* 仍可在内存中运行 */ }
    return restore(saved, Date.now())
  })
  const current = useRef(state)
  const [now, setNow] = useState(Date.now)
  const dispatch = useCallback((action: Action) => {
    const time = Date.now(), before = current.current
    const next = advance(before, time, action)
    setNow(time)
    if (before === next) return
    current.current = next
    setState(next)
    // 同源插件可选订阅，仅公开一次性完成事件，不共享计时器存档或窗口标识。
    if (next.completed > before.completed && typeof BroadcastChannel !== 'undefined') {
      try {
        const channel = new BroadcastChannel('fizz:focus-completed:v1')
        channel.postMessage({ id: `${time}-${Math.random().toString(36).slice(2)}`, minutes: 25 })
        channel.close()
      } catch { /* 通知不可用时不影响计时和铃声 */ }
    }
    if (!next.sound) audio.stop()
    else if (before.deadline !== null && next.finished) audio.play('done')
    else if (action === 'toggle') audio.play(next.deadline === null ? 'pause' : 'start')
    else if (action !== 'motion') audio.play('reset')
  }, [audio])

  useEffect(() => () => audio.stop(), [audio])
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(state)) } catch { /* 不阻塞计时 */ }
  }, [key, state])
  useEffect(() => {
    if (state.deadline === null) return
    const deadline = state.deadline
    let timer: ReturnType<typeof setTimeout>
    // 每个显示秒仅唤醒一次，后台降频后按截止时间重新对齐。
    const update = () => {
      clearTimeout(timer)
      dispatch('tick')
      if (current.current.deadline !== deadline) return
      const ms = Math.max(0, deadline - Date.now())
      timer = setTimeout(update, ms === 0 ? 1 : ms % 1000 || 1000)
    }
    update()
    window.addEventListener('focus', update)
    document.addEventListener('visibilitychange', update)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [state.deadline, dispatch])

  const remaining = left(state, now), seconds = Math.ceil(remaining / 1000)
  const running = state.deadline !== null, resting = state.phase !== 'focus'
  const label = running ? t.pause : state.remaining === durations[state.phase] ? t.start : t.resume
  const message = state.finished ? (resting ? t.focusDone : t.restDone) : ''
  const count = state.phase === 'long' ? 4 : state.completed % 4
  return <section className="pomo" data-running={running} data-motion={state.motion} data-done={state.finished}>
    <Tomato resting={resting} done={state.finished} />
    <div className="pomo-dial">
      <div className="pomo-phase" role="status">{message} {t[state.phase]}</div>
      <div className="pomo-time" role="timer">{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</div>
      <div className="pomo-track" aria-hidden="true">
        <span style={{ transform: `scaleX(${remaining / durations[state.phase]})` }} />
      </div>
    </div>
    <div className="pomo-actions">
      <Button variant="ghost" size="icon" aria-label={t.reset} title={t.reset} onClick={() => dispatch('reset')}><RotateCcw /></Button>
      <Button variant="ghost" className="pomo-start" onClick={() => dispatch('toggle')}>
        {running ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}{label}
      </Button>
      <Button variant="ghost" size="icon" aria-label={t.skip} title={t.skip} onClick={() => dispatch('skip')}><SkipForward /></Button>
    </div>
    <div className="pomo-tools">
      <Button variant="ghost" size="icon" aria-pressed={state.sound} aria-label={t.sound} title={t.sound} onClick={() => dispatch('sound')}>
        {state.sound ? <Volume2 /> : <VolumeX />}
      </Button>
      <span className="pomo-rounds" title={`${t.total}: ${state.completed}`} aria-label={`${t.total}: ${state.completed}`} role="img">
        {[1, 2, 3, 4].map(i => <i key={i} data-filled={i <= count} />)}
      </span>
      <Button variant="ghost" size="icon" aria-pressed={state.motion} aria-label={t.motion} title={t.motion} onClick={() => dispatch('motion')}><Sparkles /></Button>
    </div>
  </section>
}

export function render(id: string, ctx: PluginClientRenderContext) {
  return id === 'timer' && ctx.widget ? <Pomodoro instanceId={ctx.widget.instanceId} language={ctx.i18n.language} /> : null
}
