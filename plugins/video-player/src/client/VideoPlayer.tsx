import React, { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@fizz/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { RefreshCw } from 'lucide-react'
import { attachPlayback } from './playback'
import { formatTime, liveEdge, type VideoSource } from '../shared/source'

type Translate = (key: string) => string

/** 文件预览与独立页面共用同一播放器；基础控制保留浏览器原生键盘、触屏及全屏支持。 */
export function VideoPlayer({ source, tr }: { source: VideoSource; tr: Translate }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [retry, setRetry] = useState(0)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('ready')
  const [live, setLive] = useState(false)
  const [duration, setDuration] = useState(NaN)
  const [position, setPosition] = useState(0)
  const [rate, setRate] = useState('1')
  const [canSeek, setCanSeek] = useState(false)
  const rateId = useId()

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    setError('')
    setStatus('ready')
    setLive(false)
    setDuration(NaN)
    setPosition(0)
    setCanSeek(false)
    setRate('1')
    video.playbackRate = 1
    return attachPlayback(video, source, {
      error: (key) => { video.pause(); setError(key); setStatus('failed') },
      live: setLive
    })
  }, [source, retry])

  const sync = () => {
    const video = videoRef.current
    if (!video) return
    setDuration(video.duration)
    setPosition(video.currentTime)
    setCanSeek(video.seekable.length > 0)
    if (source.format === 'native' || (source.format === 'hls' && video.canPlayType('application/vnd.apple.mpegurl'))) {
      setLive(video.duration === Infinity)
    }
  }

  return <div className="flex h-full min-h-0 flex-col gap-2">
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md bg-black">
      <video
        ref={videoRef}
        controls
        playsInline
        preload="metadata"
        width={1280}
        height={720}
        aria-label={source.name || tr('title')}
        className="h-full max-h-full w-full object-contain"
        onLoadedMetadata={sync}
        onDurationChange={sync}
        onTimeUpdate={sync}
        onProgress={sync}
        onWaiting={() => setStatus('buffering')}
        onPlaying={() => setStatus('playing')}
        onPause={() => setStatus('paused')}
        onEnded={() => setStatus('ended')}
      />
    </div>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-0 flex-1 truncate text-foreground">{source.name}</span>
      <span className="text-muted-foreground">{source.format.toUpperCase()} · {tr(error ? 'failed' : status)}</span>
      {live ? <Button size="sm" variant="secondary" disabled={!canSeek || !!error} onClick={() => {
        const video = videoRef.current
        if (!video) return
        const target = liveEdge(video.seekable)
        if (target !== null) video.currentTime = target
        void video.play().catch(() => setError('playRejected'))
      }}>{tr('liveEdge')}</Button> : <span className="text-muted-foreground">{formatTime(position)} / {formatTime(duration)}</span>}
      <label htmlFor={rateId} className="text-muted-foreground">{tr('speed')}</label>
      <Select value={rate} onValueChange={(value) => {
        setRate(value)
        if (videoRef.current) videoRef.current.playbackRate = Number(value)
      }}>
        <SelectTrigger id={rateId} variant="muted" className="w-24"><SelectValue /></SelectTrigger>
        <SelectContent>{['0.5', '0.75', '1', '1.25', '1.5', '2'].map((value) => <SelectItem key={value} value={value}>{value}×</SelectItem>)}</SelectContent>
      </Select>
      <Button size="sm" variant="ghost" onClick={() => setRetry((n) => n + 1)}><RefreshCw className="size-4" aria-hidden="true" />{tr('retry')}</Button>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{tr(error)}</p>}
  </div>
}
