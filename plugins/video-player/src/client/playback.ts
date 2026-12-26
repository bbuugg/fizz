/** 媒体协议适配；返回同步清理函数，连异步 import 尚未完成时也能安全取消。 */
import type { VideoSource } from '../shared/source'

export type PlaybackError = 'unsupportedHls' | 'unsupportedFlv' | 'networkError' | 'mediaError'
export interface PlaybackEvents {
  error: (error: PlaybackError) => void
  live: (live: boolean) => void
}

export function attachPlayback(video: HTMLVideoElement, source: VideoSource, events: PlaybackEvents): () => void {
  let disposed = false
  let destroyEngine: (() => void) | undefined
  let start: (() => void) | undefined
  const error = (key: PlaybackError) => { if (!disposed) events.error(key) }
  const onMediaError = () => error(video.error?.code === 2 ? 'networkError' : 'mediaError')
  video.addEventListener('error', onMediaError)

  void (async () => {
    if (source.format === 'native' || (source.format === 'hls' && video.canPlayType('application/vnd.apple.mpegurl'))) {
      video.src = source.url
      video.load()
      return
    }
    if (source.format === 'hls') {
      const { default: Hls } = await import('hls.js')
      if (disposed) return
      if (!Hls.isSupported()) { error('unsupportedHls'); return }
      const hls = new Hls({ enableWorker: false, autoStartLoad: false, maxBufferLength: 30, backBufferLength: 30 })
      destroyEngine = () => hls.destroy()
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        hls.stopLoad()
        error(data.type === Hls.ErrorTypes.NETWORK_ERROR ? 'networkError' : 'mediaError')
      })
      hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => { if (!disposed) events.live(data.details.live) })
      let started = false
      start = () => { if (!started) { started = true; hls.startLoad() } }
      video.addEventListener('play', start)
      hls.loadSource(source.url)
      hls.attachMedia(video)
    } else {
      const { default: mpegts } = await import('mpegts.js')
      if (disposed) return
      if (!mpegts.isSupported()) { error('unsupportedFlv'); return }
      // 库的默认错误日志可能带有带签名的源地址；只向 UI 返回归一化错误，不打印源 URL。
      mpegts.LoggingControl.enableAll = false
      const live = source.network && source.live !== false
      const player = mpegts.createPlayer({ type: 'flv', url: source.url, isLive: live }, {
        enableWorker: false,
        autoCleanupSourceBuffer: true,
        autoCleanupMaxBackwardDuration: 60,
        autoCleanupMinBackwardDuration: 30,
        lazyLoad: true,
        lazyLoadMaxDuration: 60
      })
      destroyEngine = () => player.destroy()
      player.on(mpegts.Events.ERROR, (type: string) => {
        player.unload()
        error(type === mpegts.ErrorTypes.NETWORK_ERROR ? 'networkError' : 'mediaError')
      })
      events.live(live)
      player.attachMediaElement(video)
      let started = false
      start = () => { if (!started) { started = true; player.load() } }
      video.addEventListener('play', start)
    }
  })().catch(() => error('mediaError'))

  return () => {
    if (disposed) return
    disposed = true
    video.removeEventListener('error', onMediaError)
    if (start) video.removeEventListener('play', start)
    try { destroyEngine?.() } finally {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }
}
