import React, { useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import { Button, Collapsible, CollapsibleContent, CollapsibleTrigger, Input, Slider } from '@fizz/ui'
import { AudioLines, ChevronDown, FolderOpen, Pause, Play, Repeat1, RotateCcw, RotateCw, Volume2, VolumeX } from 'lucide-react'
import { inspect } from './metadata'
import { useWaveform } from './waveform'
import './player.css'

const en = {
  '音频播放器': 'Audio player', '选择本机音频': 'Choose local audio', '更换文件': 'Change file',
  '音频仅在本机播放，不会上传。': 'Audio stays on this device. No uploads.',
  '播放': 'Play', '暂停': 'Pause', '后退 10 秒': 'Back 10 seconds', '前进 10 秒': 'Forward 10 seconds',
  '单曲循环': 'Loop track', '播放速度': 'Playback speed', '播放进度': 'Playback position',
  '音量': 'Volume', '静音': 'Mute', '取消静音': 'Unmute', '实时波形': 'Live waveform',
  '波形不可用': 'Waveform unavailable', '播放中': 'Playing', '已暂停': 'Paused', '已结束': 'Ended', '待播放': 'Ready',
  '无法播放，请检查文件或浏览器对该格式的支持。': 'Cannot play audio. Check the file and browser codec support.',
  '音频详情': 'Audio details', '来源': 'Source', '本机文件': 'Local file', '文件预览': 'File preview',
  '文件': 'File', '格式': 'Format', '大小': 'Size', '时长': 'Duration', '平均码率（估算）': 'Estimated bitrate',
  '采样率': 'Sample rate', '声道': 'Channels', '位深': 'Bit depth', '专辑': 'Album', '艺术家': 'Artist'
}
export const messages = { zh: Object.fromEntries(Object.keys(en).map(key => [key, key])), en }
type Translate = (key: keyof typeof en) => string
const clock = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}`
const rates = [1, 1.25, 1.5, 2, 0.5, 0.75]

function Track({ url, path, local, t }: { url: string; path: string; local: boolean; t: Translate }) {
  const audio = useRef<HTMLAudioElement>(null)
  const wave = useWaveform()
  const [info, setInfo] = useState<Awaited<ReturnType<typeof inspect>>>()
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [loop, setLoop] = useState(false)
  const [rate, setRate] = useState(1)
  const [failed, setFailed] = useState(false)
  const [ended, setEnded] = useState(false)
  const name = path.split(/[\\/]/).pop() || t('音频播放器')
  const format = name.match(/\.([a-z0-9]+)$/i)?.[1].toUpperCase()
  const { tags = {}, size = 0 } = info ?? {}

  useEffect(() => {
    const node = audio.current!
    const controller = new AbortController()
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
  const details = [
    [t('来源'), t(local ? '本机文件' : '文件预览')], [t('文件'), path], [t('艺术家'), tags.artist], [t('专辑'), tags.album],
    [t('格式'), format], [t('时长'), duration ? clock(duration) : null],
    [t('大小'), size ? size < 1048576 ? `${(size / 1024).toFixed(1)} KiB` : `${(size / 1048576).toFixed(2)} MiB` : null],
    [t('平均码率（估算）'), size && duration ? `${Math.round(size * 8 / duration / 1000)} kbps` : null],
    [t('采样率'), tags.sampleRate ? `${tags.sampleRate / 1000} kHz` : null],
    [t('声道'), tags.channels], [t('位深'), tags.bits ? `${tags.bits} bit` : null]
  ] as const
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
    <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen} className="border-t pt-3 text-sm">
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" className="fa-details-trigger w-full justify-start gap-2">
          <ChevronDown aria-hidden className={`size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${detailsOpen ? '' : '-rotate-90'}`} />
          {t('音频详情')}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl>{details.map(([label, value]) => value ? <div key={label}><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div> : null)}</dl>
      </CollapsibleContent>
    </Collapsible>
  </>
}

function Player({ ctx }: { ctx: PluginClientRenderContext }) {
  const t = ctx.i18n.t
  const picker = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File>()
  const [localUrl, setLocalUrl] = useState('')
  const embedded = typeof ctx.params?.fileUrl === 'string' || typeof ctx.params?.path === 'string'
  const url = embedded ? String(ctx.params?.fileUrl ?? '') : localUrl
  const path = embedded ? String(ctx.params?.path ?? '') : file?.name ?? ''
  useEffect(() => {
    if (!file) return
    const owned = URL.createObjectURL(file)
    setLocalUrl(owned)
    return () => URL.revokeObjectURL(owned)
  }, [file])
  return <div className="fizz-audio h-full overflow-auto text-foreground">
    <div className="fa-body">
      {url.startsWith('blob:') ? <Track key={url} url={url} path={path} local={!embedded} t={t} /> : embedded ?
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

export function render(id: string, ctx: PluginClientRenderContext) {
  return id === 'player' ? <Player ctx={ctx} /> : null
}
