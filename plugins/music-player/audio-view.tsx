import * as React from 'react'
import { Button, Input, Slider } from '@fizz/ui'
import { AudioLines, FolderOpen, Pause, Play, Repeat1, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react'
import { clipName, clock } from './format'
import { inspect } from './metadata'
import type { Translate } from './messages'
import { TrackDetails } from './track-details'
import { useWaveform } from './waveform'

const rates = [1, 1.25, 1.5, 2, 0.5, 0.75]

function Track({ url, path, local, fallbackSize, t }: {
  url: string
  path: string
  local: boolean
  fallbackSize?: number
  t: Translate
}) {
  const audio = React.useRef<HTMLAudioElement>(null)
  const wave = useWaveform()
  const [info, setInfo] = React.useState<Awaited<ReturnType<typeof inspect>>>()
  const [duration, setDuration] = React.useState(0)
  const [time, setTime] = React.useState(0)
  const [volume, setVolume] = React.useState(1)
  const [muted, setMuted] = React.useState(false)
  const [loop, setLoop] = React.useState(false)
  const [rate, setRate] = React.useState(1)
  const [failed, setFailed] = React.useState(false)
  const [ended, setEnded] = React.useState(false)
  const name = clipName(path) || t('音频播放器')
  const format = path.match(/\.([a-z0-9]+)$/i)?.[1].toUpperCase()

  React.useEffect(() => {
    const node = audio.current!
    const controller = new AbortController()
    setInfo(undefined)
    setTime(0)
    setDuration(0)
    setFailed(false)
    setEnded(false)
    node.src = url
    void inspect(url, controller.signal).then(setInfo).catch(() => { /* 元数据非播放前置条件 */ })
    return () => {
      controller.abort()
      node.pause()
      node.removeAttribute('src')
      node.load()
    }
  }, [url])

  function toggle() {
    const node = audio.current!
    if (!node.paused) return node.pause()
    setFailed(false)
    void wave.activate(node)
    void node.play().catch(error => { if (error.name !== 'AbortError') setFailed(true) })
  }

  function seek(value: number) {
    if (!duration) return
    audio.current!.currentTime = Math.max(0, Math.min(duration, value))
    setTime(audio.current!.currentTime)
    setEnded(false)
  }

  const tags = info?.tags ?? {}
  const size = info?.size || fallbackSize
  return <>
    <audio ref={audio} preload="metadata" loop={loop} muted={muted}
      onPlaying={() => { wave.setPlaying(true); setEnded(false); setFailed(false) }}
      onPause={() => wave.setPlaying(false)} onEnded={() => { wave.setPlaying(false); setEnded(true) }}
      onError={() => { wave.setPlaying(false); setFailed(true) }}
      onDurationChange={e => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
      onTimeUpdate={e => setTime(e.currentTarget.currentTime)} />
    <div className="fa-track">
      <AudioLines aria-hidden className="size-6 shrink-0 text-primary" />
      <div className="min-w-0">
        <h2 className="truncate text-base font-semibold" title={tags.title || name}>{tags.title || name}</h2>
        <p className="truncate text-xs text-muted-foreground">{[tags.artist, tags.album, format].filter(Boolean).join(' · ')}</p>
      </div>
    </div>
    <div className="fa-monitor">
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{t(wave.unavailable ? '波形不可用' : '实时波形')}</span>
        {!failed && <span>{t(wave.playing ? '播放中' : ended ? '已结束' : time ? '已暂停' : '待播放')}</span>}
      </div>
      <canvas ref={wave.canvas} width={1200} height={240} aria-hidden="true" />
    </div>
    {failed && <p role="alert" className="text-sm text-destructive">{t('无法播放，请检查文件或浏览器对该格式的支持。')}</p>}
    <div>
      <Slider thumbProps={{ 'aria-label': t('播放进度'), 'aria-valuetext': clock(time) }} min={0} max={duration || 1} step={0.1}
        disabled={!duration} value={[Math.min(time, duration)]} onValueChange={([value]) => seek(value)} />
      <div className="mt-1 flex justify-between text-xs tabular-nums text-muted-foreground"><span>{clock(time)}</span><span>{duration ? clock(duration) : '–:––'}</span></div>
    </div>
    <div className="fa-controls">
      <Button variant={loop ? 'secondary' : 'ghost'} size="icon" aria-label={t('单曲循环')} title={t('单曲循环')} aria-pressed={loop} onClick={() => setLoop(!loop)}><Repeat1 /></Button>
      <Button variant="ghost" size="icon" disabled={!duration} aria-label={t('后退 10 秒')} title={t('后退 10 秒')} onClick={() => seek(time - 10)}><RotateCcw /></Button>
      <Button size="icon" className="size-11 rounded-full" aria-label={t(wave.playing ? '暂停' : '播放')} onClick={toggle}>{wave.playing ? <Pause /> : <Play />}</Button>
      <Button variant="ghost" size="icon" disabled={!duration} aria-label={t('前进 10 秒')} title={t('前进 10 秒')} onClick={() => seek(time + 10)}><RotateCw /></Button>
      <Button className="fa-rate" variant="ghost" size="sm" aria-label={`${t('播放速度')} ${rate}×`} title={t('播放速度')} onClick={() => {
        const next = rates[(rates.indexOf(rate) + 1) % rates.length]
        audio.current!.playbackRate = next
        setRate(next)
      }}>{rate}×</Button>
    </div>
    <div className="flex items-center gap-3">
      <Button variant="ghost" size="icon" aria-label={t(muted ? '取消静音' : '静音')} onClick={() => setMuted(!muted)}>{muted || !volume ? <VolumeX /> : <Volume2 />}</Button>
      <Slider thumbProps={{ 'aria-label': t('音量') }} max={1} step={0.01} value={[muted ? 0 : volume]} onValueChange={([value]) => {
        audio.current!.volume = value
        setMuted(false)
        setVolume(value)
      }} />
      <span className="text-xs tabular-nums text-muted-foreground">{muted ? 0 : Math.round(volume * 100)}%</span>
    </div>
    <TrackDetails path={path} local={local} duration={duration} size={size} tags={tags} t={t} />
  </>
}

export function AudioView({ params, t }: {
  params?: Record<string, string | number | boolean>
  t: Translate
}) {
  const picker = React.useRef<HTMLInputElement>(null)
  const [file, setFile] = React.useState<File>()
  const [localUrl, setLocalUrl] = React.useState('')
  const embedded = typeof params?.fileUrl === 'string' || typeof params?.path === 'string'
  const url = embedded ? String(params?.fileUrl ?? '') : localUrl
  const path = embedded ? String(params?.path ?? '') : file?.name ?? ''
  React.useEffect(() => {
    if (!file) return
    const owned = URL.createObjectURL(file)
    setLocalUrl(owned)
    return () => URL.revokeObjectURL(owned)
  }, [file])
  return <div className="fizz-audio h-full overflow-auto text-foreground">
    <div className="fa-body">
      {url.startsWith('blob:') ? <Track key={url} url={url} path={path} local={!embedded} fallbackSize={file?.size} t={t} /> : embedded ?
        <p role="alert" className="text-sm text-destructive">{t('无法播放，请检查文件或浏览器对该格式的支持。')}</p> :
        <div className="fa-empty"><AudioLines aria-hidden className="size-12 text-primary" /><h2 className="text-base font-semibold">{t('音频播放器')}</h2>
          <p className="text-sm text-muted-foreground">{t('音频仅在本机播放，不会上传。')}</p></div>}
      {!embedded && <>
        <Input ref={picker} type="file" variant="muted" className="hidden" accept="audio/*,.opus,.weba,.flac,.oga" aria-label={t('选择本机音频')} onChange={e => {
          const next = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (next) setFile(next)
        }} />
        <Button variant={file ? 'secondary' : 'default'} onClick={() => picker.current?.click()}><FolderOpen />{t(file ? '更换文件' : '选择本机音频')}</Button>
      </>}
    </div>
  </div>
}
