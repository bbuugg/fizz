import * as React from 'react'
import playerIcon from './icon.svg'
import { Button, Input, Popover, PopoverContent, PopoverTrigger, Slider } from '@fizz/ui'
import { Disc3, Pause, Play, Plus, Repeat1, RotateCcw, RotateCw, SkipBack, SkipForward, Volume2, VolumeX, X } from 'lucide-react'
import { clock, titleOfFile } from './format'
import { inspect } from './metadata'
import type { Translate } from './messages'
import { useWaveform } from './waveform'

const rates = [1, 1.25, 1.5, 2, 0.5, 0.75]
const SEEK_STEP = 10

function play(node: HTMLAudioElement, onFailure: () => void) {
  const src = node.src
  void node.play().catch(error => {
    if (node.src === src && error.name !== 'AbortError') onFailure()
  })
}

type Notify = { error(message: string): void }

export const QueuePlayer = React.memo(function QueuePlayer({ t, notify }: { t: Translate; notify: Notify }) {
  // 文件选择器和音频节点常驻状态栏，不能随浮层关闭卸载。
  const picker = React.useRef<HTMLInputElement>(null)
  const audio = React.useRef<HTMLAudioElement>(null)
  const wave = useWaveform()
  const [queue, setQueue] = React.useState<File[]>([])
  const [index, setIndex] = React.useState(0)
  const [position, setPosition] = React.useState(0)
  const [duration, setDuration] = React.useState(0)
  const [volume, setVolume] = React.useState(1)
  const [muted, setMuted] = React.useState(false)
  const [loop, setLoop] = React.useState(false)
  const [rate, setRate] = React.useState(1)
  const [ended, setEnded] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const [info, setInfo] = React.useState<Awaited<ReturnType<typeof inspect>>>()
  // 同一次播放失败可能同时触发 audio.error 和 play() 的拒绝。
  const failureReported = React.useRef(false)
  const reportFailure = () => {
    if (failureReported.current) return
    failureReported.current = true
    setFailed(true)
    notify.error(t('无法播放此音频，请尝试其他文件。'))
  }
  const current = queue[index]

  React.useEffect(() => {
    const node = audio.current
    if (!node || !current) return
    const url = URL.createObjectURL(current)
    const controller = new AbortController()
    node.src = url
    setPosition(0)
    setDuration(0)
    setEnded(false)
    setFailed(false)
    setInfo(undefined)
    failureReported.current = false
    void inspect(url, controller.signal).then(setInfo).catch(() => { /* 元数据非播放前置条件 */ })
    play(node, reportFailure)
    return () => {
      controller.abort()
      node.pause()
      node.removeAttribute('src')
      node.load()
      wave.setPlaying(false)
      URL.revokeObjectURL(url)
    }
  }, [current])

  function toggle() {
    const node = audio.current
    if (!node) return
    if (node.paused) {
      failureReported.current = false
      setFailed(false)
      void wave.activate(node)
      play(node, reportFailure)
    } else node.pause()
  }

  function select(next: number) {
    if (audio.current) void wave.activate(audio.current)
    setEnded(false)
    setIndex(next)
  }

  function step(delta: number) {
    if (queue.length < 2) return
    select((index + delta + queue.length) % queue.length)
  }

  function seek(value: number) {
    if (!duration) return
    const next = Math.max(0, Math.min(duration, value))
    if (audio.current) audio.current.currentTime = next
    setPosition(next)
    setEnded(false)
  }

  function cycleRate() {
    const next = rates[(rates.indexOf(rate) + 1) % rates.length]
    if (audio.current) audio.current.playbackRate = next
    setRate(next)
  }

  function clear() {
    setQueue([])
    setIndex(0)
    setEnded(false)
    setFailed(false)
    wave.setPlaying(false)
  }

  const tags = info?.tags ?? {}
  const title = current ? titleOfFile(current) : t('音乐播放器')
  const displayName = tags.title || title
  const playing = wave.playing
  const status = failed ? null : t(playing ? '播放中' : ended ? '已结束' : position ? '已暂停' : '待播放')
  return (
    <>
      <Input ref={picker} variant="muted" type="file" className="hidden" multiple accept="audio/*,.opus,.weba,.flac,.oga" onChange={event => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (!files.length) return
        if (audio.current) void wave.activate(audio.current)
        setQueue(previous => [...previous, ...files])
      }} />
      <audio ref={audio} loop={loop} muted={muted}
        onPlaying={() => { wave.setPlaying(true); setEnded(false); setFailed(false); failureReported.current = false }}
        onPause={() => wave.setPlaying(false)}
        onError={() => { wave.setPlaying(false); reportFailure() }}
        onTimeUpdate={event => setPosition(event.currentTarget.currentTime)}
        onDurationChange={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        onEnded={() => {
          wave.setPlaying(false)
          setEnded(true)
          if (index + 1 < queue.length) setIndex(index + 1)
        }} />
      <Popover>
        <PopoverTrigger openOnHover delay={180} closeDelay={250} aria-label={current ? `${t('音乐播放器')} · ${displayName}` : displayName}
          className="flex h-full min-w-0 items-center gap-1.5 rounded px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
          {playing ? (
            <span aria-hidden className="flex size-4 shrink-0 items-center justify-center gap-0.5 text-primary">
              {[0, 1, 2].map(i => <span key={i} className="fizz-music-bar" />)}
            </span>
          ) : <img src={playerIcon} alt="" className="size-4 shrink-0" />}
          {current && <span className="hidden max-w-28 truncate leading-4 lg:block">{displayName}</span>}
        </PopoverTrigger>
        <PopoverContent side="top" align="end" sideOffset={8} aria-label={t('音乐播放器')} className="fizz-audio w-80 gap-3 rounded-2xl p-4 duration-200 motion-reduce:animate-none">
          <div className="flex items-center gap-3">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/20 to-secondary text-primary">
              <Disc3 aria-hidden className={playing ? 'size-9 motion-safe:animate-spin' : 'size-9'} style={{ animationDuration: '5s' }} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-foreground" title={displayName}>{displayName}</div>
              <div className="mt-1 truncate text-xs text-muted-foreground">
                {current ? [tags.artist, tags.album, `${index + 1} / ${queue.length}`].filter(Boolean).join(' · ') : t('仅在本机播放，不上传文件')}
              </div>
            </div>
            {current && <>
              <Button size="icon-sm" variant="ghost" aria-label={t('添加音乐')} title={t('添加音乐')} onClick={() => picker.current?.click()}><Plus /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={t('清空列表')} title={t('清空列表')} onClick={clear}><X /></Button>
            </>}
          </div>
          {!current ? <Button onClick={() => picker.current?.click()}><Plus />{t('选择本机音频')}</Button> : (
            <>
              <div className="fa-monitor fizz-music-wave">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{t(wave.unavailable ? '波形不可用' : '实时波形')}</span>
                  {status && <span>{status}</span>}
                </div>
                <canvas ref={wave.canvas} width={1200} height={240} aria-hidden="true" />
              </div>
              {failed && <p role="alert" className="text-sm text-destructive">{t('无法播放此音频，请尝试其他文件。')}</p>}
              <div>
                <Slider thumbProps={{ 'aria-label': t('播放进度'), 'aria-valuetext': clock(position) }} min={0} max={duration || 1} step={0.1} disabled={!duration}
                  value={[Math.min(position, duration)]} onValueChange={([next]) => seek(next)} />
                <div className="mt-1 flex justify-between text-xs tabular-nums text-muted-foreground"><span>{clock(position)}</span><span>{duration ? clock(duration) : '–:––'}</span></div>
              </div>
              <div className="flex items-center justify-between gap-0.5">
                <Button size="icon" variant={loop ? 'secondary' : 'ghost'} aria-label={t('单曲循环')} title={t('单曲循环')} aria-pressed={loop} onClick={() => setLoop(!loop)}><Repeat1 /></Button>
                <Button size="icon" variant="ghost" disabled={queue.length < 2} aria-label={t('上一首')} onClick={() => step(-1)}><SkipBack /></Button>
                <Button size="icon" variant="ghost" disabled={!duration} aria-label={t('后退 10 秒')} title={t('后退 10 秒')} onClick={() => seek(position - SEEK_STEP)}><RotateCcw /></Button>
                <Button size="icon" className="size-11 rounded-full" aria-label={playing ? t('暂停') : t('播放')} onClick={toggle}>{playing ? <Pause /> : <Play />}</Button>
                <Button size="icon" variant="ghost" disabled={!duration} aria-label={t('前进 10 秒')} title={t('前进 10 秒')} onClick={() => seek(position + SEEK_STEP)}><RotateCw /></Button>
                <Button size="icon" variant="ghost" disabled={queue.length < 2} aria-label={t('下一首')} onClick={() => step(1)}><SkipForward /></Button>
                <Button size="sm" variant="ghost" className="fizz-music-rate" aria-label={`${t('播放速度')} ${rate}×`} title={t('播放速度')} onClick={cycleRate}>{rate}×</Button>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <Button size="icon" variant="ghost" className="size-8 shrink-0" aria-label={t(muted ? '取消静音' : '静音')} onClick={() => setMuted(!muted)}>{muted || !volume ? <VolumeX /> : <Volume2 />}</Button>
                <Slider thumbProps={{ 'aria-label': t('音量') }} value={[muted ? 0 : volume]} max={1} step={0.01} onValueChange={([next]) => {
                  if (audio.current) audio.current.volume = next
                  setMuted(false)
                  setVolume(next)
                }} />
                <span className="w-8 text-right text-xs tabular-nums text-muted-foreground">{muted ? 0 : Math.round(volume * 100)}%</span>
              </div>
              {queue.length > 1 && <ol aria-label={t('播放队列')} className="max-h-32 shrink-0 overflow-y-auto border-t pt-1">
                {queue.map((file, i) => <li key={i}>
                  <Button className="w-full justify-start" size="sm" variant={i === index ? 'secondary' : 'ghost'} aria-current={i === index} onClick={() => i === index ? toggle() : select(i)}>
                    <span className="text-xs tabular-nums text-muted-foreground">{i + 1}</span><span className="truncate">{titleOfFile(file)}</span>
                  </Button>
                </li>)}
              </ol>}
            </>
          )}
        </PopoverContent>
      </Popover>
    </>
  )
})
