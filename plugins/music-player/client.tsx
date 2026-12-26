import * as React from 'react'
import playerIcon from './icon.svg'
import './player.css'
import { Button, Input, Popover, PopoverContent, PopoverTrigger, Slider } from '@fizz/ui'
import { Disc3, Pause, Play, Plus, SkipBack, SkipForward, Volume2, X } from 'lucide-react'

const en = {
  '音乐播放器': 'Music player', '添加音乐': 'Add music', '选择本机音频': 'Choose local audio',
  '仅在本机播放，不上传文件': 'Played locally. No uploads.', '播放': 'Play', '暂停': 'Pause',
  '上一首': 'Previous', '下一首': 'Next', '音量': 'Volume', '播放进度': 'Playback position',
  '清空列表': 'Clear queue', '无法播放此音频，请尝试其他文件。': 'Cannot play this audio. Try another file.'
}
export const messages = { zh: Object.fromEntries(Object.keys(en).map(key => [key, key])), en }

type Translate = (key: keyof typeof en) => string
const title = (file: File) => file.name.replace(/\.[^.]+$/, '') || file.name
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

function play(node: HTMLAudioElement, onFailure: () => void) {
  const src = node.src
  void node.play().catch(error => {
    if (node.src === src && error.name !== 'AbortError') onFailure()
  })
}

type Notify = { error(message: string): void }

const Player = React.memo(function Player({ t, notify }: { t: Translate; notify: Notify }) {
  // 文件选择器和音频节点常驻状态栏，不能随浮层关闭卸载。
  const picker = React.useRef<HTMLInputElement>(null)
  const audio = React.useRef<HTMLAudioElement>(null)
  const [queue, setQueue] = React.useState<File[]>([])
  const [index, setIndex] = React.useState(0)
  const [playing, setPlaying] = React.useState(false)
  const [position, setPosition] = React.useState(0)
  const [duration, setDuration] = React.useState(0)
  const [volume, setVolume] = React.useState(1)
  // 同一次播放失败可能同时触发 audio.error 和 play() 的拒绝。
  const failed = React.useRef(false)
  const reportFailure = () => {
    if (failed.current) return
    failed.current = true
    notify.error(t('无法播放此音频，请尝试其他文件。'))
  }
  const current = queue[index]

  React.useEffect(() => {
    const node = audio.current
    if (!node || !current) return
    const url = URL.createObjectURL(current)
    node.src = url
    setPosition(0)
    setDuration(0)
    failed.current = false
    play(node, reportFailure)
    return () => {
      node.pause()
      node.removeAttribute('src')
      node.load()
      URL.revokeObjectURL(url)
    }
  }, [current])

  function toggle() {
    const node = audio.current
    if (!node) return
    if (node.paused) {
      failed.current = false
      play(node, reportFailure)
    } else node.pause()
  }

  const name = current ? title(current) : t('音乐播放器')
  return (
    <>
      <Input ref={picker} variant="muted" type="file" className="hidden" multiple accept="audio/*" onChange={event => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (files.length) setQueue(previous => [...previous, ...files])
      }} />
      <audio ref={audio} onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => { setPlaying(false); reportFailure() }}
        onTimeUpdate={event => setPosition(event.currentTarget.currentTime)}
        onDurationChange={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        onEnded={() => { setPlaying(false); if (index + 1 < queue.length) setIndex(index + 1) }} />
      <Popover>
        <PopoverTrigger openOnHover delay={180} closeDelay={250} aria-label={current ? `${t('音乐播放器')} · ${name}` : name}
          className="flex h-full min-w-0 items-center gap-1.5 rounded px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
          {playing ? (
            <span aria-hidden className="flex size-4 shrink-0 items-center justify-center gap-0.5 text-primary">
              {[0, 1, 2].map(i => <span key={i} className="fizz-music-bar" />)}
            </span>
          ) : <img src={playerIcon} alt="" className="size-4 shrink-0" />}
          {current && <span className="hidden max-w-28 truncate leading-4 lg:block">{name}</span>}
        </PopoverTrigger>
        <PopoverContent side="top" align="end" sideOffset={8} aria-label={t('音乐播放器')} className="w-80 gap-3 rounded-2xl p-4 duration-200 motion-reduce:animate-none">
          <div className="flex items-center gap-3">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/20 to-secondary text-primary">
              <Disc3 aria-hidden className={playing ? 'size-9 motion-safe:animate-spin' : 'size-9'} style={{ animationDuration: '5s' }} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-foreground" title={name}>{name}</div>
              <div className="mt-1 text-xs text-muted-foreground">{current ? `${index + 1} / ${queue.length}` : t('仅在本机播放，不上传文件')}</div>
            </div>
            {current && <Button size="icon-sm" variant="ghost" aria-label={t('添加音乐')} onClick={() => picker.current?.click()}><Plus /></Button>}
          </div>
          {!current ? <Button onClick={() => picker.current?.click()}><Plus />{t('选择本机音频')}</Button> : (
            <>
              <div>
                <Slider thumbProps={{ 'aria-label': t('播放进度') }} min={0} max={duration || 1} step={0.1} disabled={!duration} value={[Math.min(position, duration)]}
                  onValueChange={([next]) => { if (audio.current) audio.current.currentTime = next; setPosition(next) }} />
                <div className="mt-1 flex justify-between text-xs tabular-nums text-muted-foreground"><span>{clock(position)}</span><span>{clock(duration)}</span></div>
              </div>
              <div className="flex items-center justify-center gap-3">
                <Button size="icon" variant="ghost" disabled={queue.length < 2} aria-label={t('上一首')} onClick={() => setIndex((index + queue.length - 1) % queue.length)}><SkipBack /></Button>
                <Button size="icon" className="size-11 rounded-full" aria-label={playing ? t('暂停') : t('播放')} onClick={toggle}>{playing ? <Pause /> : <Play />}</Button>
                <Button size="icon" variant="ghost" disabled={queue.length < 2} aria-label={t('下一首')} onClick={() => setIndex((index + 1) % queue.length)}><SkipForward /></Button>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <Volume2 className="size-4 shrink-0" />
                <Slider thumbProps={{ 'aria-label': t('音量') }} value={[volume]} max={1} step={0.01} onValueChange={([next]) => { if (audio.current) audio.current.volume = next; setVolume(next) }} />
                <Button variant="ghost" size="sm" className="text-xs" onClick={() => { setQueue([]); setIndex(0); setPlaying(false) }}><X />{t('清空列表')}</Button>
              </div>
              {queue.length > 1 && <ol className="max-h-32 shrink-0 overflow-y-auto border-t pt-1">
                {queue.map((file, i) => <li key={i}>
                  <Button className="w-full justify-start" size="sm" variant={i === index ? 'secondary' : 'ghost'} aria-current={i === index} onClick={() => i === index ? toggle() : setIndex(i)}>
                    <span className="text-xs tabular-nums text-muted-foreground">{i + 1}</span><span className="truncate">{title(file)}</span>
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

export function render(id: string, ctx: { i18n: { t: Translate }; notify: Notify }) {
  return id === 'player' ? <Player t={ctx.i18n.t} notify={ctx.notify} /> : null
}
