// 每条消息独立导航，复用缩略图已鉴权加载的 object URL，不重复下载、也不延长其生命周期。
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AgentMessagePart } from '@fizz/workspace/message-types'
import { ImageViewer } from '@fizz/ui/image-viewer'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { copyImageToClipboard } from '@fizz/agent-kit/shared/lib/image-clipboard'

type ImagePart = Extract<AgentMessagePart, { type: 'file' }>
type Loaded = { src: string; download: () => void }
type Gallery = {
  register: (url: string, image: Loaded) => () => void
  urls: Set<string>
  open: (url: string) => void
}
const GalleryContext = createContext<Gallery | null>(null)

export function useMessageImage(url: string, src: string, download: () => void) {
  const context = useContext(GalleryContext)
  const gallery = context?.urls.has(url) ? context : null
  useEffect(() => {
    if (gallery && src) return gallery.register(url, { src, download })
  }, [gallery, url, src, download])
  return gallery
}

export function MessageImageGallery({ parts, children }: { parts: AgentMessagePart[]; children: ReactNode }) {
  const t = useT()
  const [selected, select] = useState<string>()
  const [loaded, setLoaded] = useState(() => new Map<string, Loaded>())
  const images = useMemo(() => parts.filter((p): p is ImagePart => p.type === 'file' && p.mediaType.startsWith('image/')), [parts])
  const urls = useMemo(() => new Set(images.map(p => p.url)), [images])
  const gallery = useMemo<Gallery>(() => ({
    urls, open: select,
    register(url, image) {
      setLoaded(prev => new Map(prev).set(url, image))
      return () => setLoaded(prev => {
        if (prev.get(url) !== image) return prev
        const next = new Map(prev)
        next.delete(url)
        return next
      })
    }
  }), [urls])
  const available = selected ? [...urls].filter(url => loaded.has(url)) : []
  const index = selected ? available.indexOf(selected) : -1
  const current = selected ? loaded.get(selected) : undefined
  const step = (by: number) => select(available[(index + by + available.length) % available.length])
  return <GalleryContext.Provider value={urls.size > 1 ? gallery : null}>
    {children}
    {current && index >= 0 && <ImageViewer
      src={current.src} alt={images.find(p => p.url === selected)?.name ?? ''} open
      onOpenChange={open => { if (!open) select(undefined) }}
      onDownload={current.download} onCopy={() => copyImageToClipboard(current.src)}
      navigation={available.length > 1 ? {
        previous: () => step(-1), next: () => step(1),
        previousLabel: t('上一张图片'), nextLabel: t('下一张图片'),
        position: `${index + 1} / ${available.length}`
      } : undefined}
    />}
  </GalleryContext.Provider>
}
