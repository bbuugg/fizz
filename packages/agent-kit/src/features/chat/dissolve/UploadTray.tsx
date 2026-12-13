/**
 * 附件瓦片行的 React 外壳（效果见 `upload-tile.ts` / `dissolve-engine.ts`）。
 *
 * 控制器是命令式的：挂载时建一次，之后的进度 / 状态变化只走 `update`，不重建 DOM。
 * 这层只管三件 React 擅长的事：文件 id 变化时换实例、把可显示缩略图地址解析好、
 * 有新附件时把行滚到最右。
 *
 * 图片上传完成后点瓦片打开 `ImageViewer`（与消息里的图片、文件面板图片预览同一个组件）；
 * 查看器挂在这一行上，附件被移除 / 发送清空时自动关掉。
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { ChatAttachment } from '@fizz/agent-kit/shared/lib/attachments'
import { loadMediaObjectUrl } from '@fizz/agent-kit/shared/lib/media-url'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { ImageViewer } from '@fizz/ui/image-viewer'
import { copyImageToClipboard } from '@fizz/agent-kit/shared/lib/image-clipboard'
import { prefersReducedMotion } from '@fizz/agent-kit/features/chat/dissolve/dissolve-engine'
import {
  TILE_OPEN_MS,
  createDissolveTile,
  type DissolveTileProps
} from '@fizz/agent-kit/features/chat/dissolve/upload-tile'

/** 颜色全部映射到 Fizz 的设计令牌：瓦片跟着亮 / 暗与各套主题一起变 */
const DISSOLVE_TOKENS = {
  '--dissolve-surface-2': 'var(--muted)',
  '--dissolve-foreground': 'var(--foreground)',
  '--dissolve-muted': 'var(--muted-foreground)',
  '--dissolve-border': 'var(--border)',
  '--dissolve-primary': 'var(--primary)',
  '--dissolve-primary-foreground': 'var(--primary-foreground)',
  '--dissolve-danger': 'var(--destructive)',
  '--dissolve-accent': 'var(--ring)'
} as CSSProperties

/**
 * 缩略图地址：data: / blob: / http(s) 直接可用；服务端相对地址在 desktop 下要经 IPC
 * 转成 objectURL（见 `loadMediaObjectUrl`）。首帧就能拿到的不绕异步，避免图标闪一下。
 */
function useDisplayUrl(att: ChatAttachment): string {
  // PDF / 其它文件没有缩略图：别把它们的服务端地址塞给 <img>（会白白下载一次再失败）
  const source = att.mediaType.startsWith('image/')
    ? (att.previewUrl ?? (att.uploaded ? att.url : ''))
    : ''
  const immediate = !source || /^(data:|blob:|https?:)/i.test(source) ? source : ''
  const [resolved, setResolved] = useState(immediate)
  useEffect(() => {
    if (!source) {
      setResolved('')
      return
    }
    if (immediate) return
    let alive = true
    loadMediaObjectUrl(source).then(
      (url) => {
        if (alive) setResolved(url)
      },
      () => {
        if (alive) setResolved('')
      }
    )
    return () => {
      alive = false
    }
  }, [source, immediate])
  return immediate || resolved
}

function DissolveTileView({
  att,
  onRemove,
  onCancel,
  onLeave,
  onOpenPreview
}: {
  att: ChatAttachment
  onRemove: () => void
  onCancel: () => void
  onLeave: () => void
  /** 完成态的图片被点击：交给这一行统一开的 `ImageViewer` */
  onOpenPreview: (uri: string, name: string) => void
}) {
  const tr = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<ReturnType<typeof createDissolveTile> | null>(null)
  const uri = useDisplayUrl(att)
  const previewable = att.uploaded && !att.error && att.mediaType.startsWith('image/') && !!uri
  const props: DissolveTileProps = {
    file: { id: att.id, name: att.name, size: att.size, uri },
    status: att.uploaded ? 'done' : att.error ? 'failed' : 'uploading',
    progress: att.progress / 100,
    spacing: 6,
    previewable,
    ...(previewable ? { onPreview: () => onOpenPreview(uri, att.name) } : {}),
    labels: {
      remove: tr('移除 {name}', { name: att.name }),
      uploading: tr('正在上传 {name}，点击取消', { name: att.name }),
      failed: tr('{name} 上传失败', { name: att.name }),
      preview: tr('预览 · {name}', { name: att.name })
    },
    onRemove,
    onCancel,
    onLeave
  }
  const propsRef = useRef(props)
  propsRef.current = props

  useEffect(() => {
    const instance = createDissolveTile(hostRef.current!, propsRef.current)
    controllerRef.current = instance
    return () => {
      instance.destroy()
      controllerRef.current = null
    }
    // 一个文件一个实例；回调与状态变化走下面的 update
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [att.id])
  useEffect(() => {
    controllerRef.current?.update(propsRef.current)
  })

  return <div ref={hostRef} />
}

/**
 * 待发送附件的瓦片行：渲染在输入卡片 header 的最上方。
 *
 * 单行横向滚动（与参考实现一致）：瓦片固定 72px，多了就横滑，不换行把输入框顶高。
 * 没有 `onAdd` 那颗虚线加号 —— 本仓的添加入口是左侧回形针，再摆一颗只会出现两个入口。
 *
 * 手动移除最后一张时，`onLeave` 启动高度折叠，颗粒散完才由 `onRemove` 删除条目。
 * 发送、入队或换会话时直接清空列表，空行必须当帧释放高度。
 */
type CollapsePhase = 'idle' | 'pinned' | 'closing'

export function DissolveAttachmentRow({
  attachments,
  onRemove,
  onCancelUpload
}: {
  attachments: ChatAttachment[]
  onRemove: (id: string) => void
  /** 上传中点击瓦片 = 取消：先断网络，散开动画结束后再删条目 */
  onCancelUpload?: (id: string) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
  const seenRef = useRef<Set<string>>(new Set())
  const tr = useT()
  /** 点开大图的图片（带 id 是为了「附件被移除 / 发送清空」时自动关掉查看器） */
  const [preview, setPreview] = useState<{ id: string; src: string; name: string } | null>(null)
  const idsKey = attachments.map((att) => att.id).join('|')
  const hasItems = attachments.length > 0
  const lastHeightRef = useRef(0)
  const [phase, setPhase] = useState<CollapsePhase>('idle')

  // 折叠过程中追加或替换附件，新瓦片不能继承上一张的零高度。
  useLayoutEffect(() => {
    setPhase('idle')
  }, [idsKey])

  /** 钉住一帧之后再把高度补间到 0（同一帧从 auto 改 0 不会过渡） */
  useEffect(() => {
    if (phase !== 'pinned') return
    let inner = 0
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setPhase('closing'))
    })
    return () => {
      cancelAnimationFrame(outer)
      cancelAnimationFrame(inner)
    }
  }, [phase])

  /**
   * 新瓦片长出来的那一下（OPEN + 一小段余量）之后再滚，滚太早行宽还没变完。
   */
  useEffect(() => {
    const row = rowRef.current
    if (!row) return
    const ids = idsKey ? idsKey.split('|') : []
    const isNew = ids.some((id) => !seenRef.current.has(id))
    seenRef.current = new Set(ids)
    if (!isNew) return
    const timer = setTimeout(() => {
      row.scrollTo({
        left: row.scrollWidth,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth'
      })
    }, TILE_OPEN_MS + 60)
    return () => clearTimeout(timer)
  }, [idsKey])

  /**
   * 附件被移除（叉 / 发送成功清空 / 换会话）时把还开着的大图关掉：
   * 对象 URL 可能随之失效，留一层空图浮层比直接消失更怪。
   */
  useEffect(() => {
    if (preview && !attachments.some((att) => att.id === preview.id)) setPreview(null)
  }, [attachments, preview])

  if (!hasItems) return null
  return (
    <>
      <div
        ref={wrapRef}
        aria-hidden={phase !== 'idle' || undefined}
        className="overflow-hidden"
        style={{
          height:
            phase === 'idle' ? undefined : phase === 'pinned' ? lastHeightRef.current : 0,
          // 与瓦片自己的补间同一条曲线，收起时不抢戏
          transition: 'height 260ms cubic-bezier(0.32, 0.72, 0, 1)'
        }}
      >
        <div
          ref={rowRef}
          role="list"
          aria-label={tr('附件')}
          className="flex min-w-0 items-start overflow-x-auto px-2 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          style={DISSOLVE_TOKENS}
        >
          {attachments.map((att) => (
            <DissolveTileView
              key={att.id}
              att={att}
              onRemove={() => onRemove(att.id)}
              onCancel={() => onCancelUpload?.(att.id)}
              onOpenPreview={(src, name) => setPreview({ id: att.id, src, name })}
              onLeave={() => {
                // 最后一条开始散开：行高度与颗粒动画同时收起
                if (attachments.length === 1 && wrapRef.current) {
                  lastHeightRef.current = wrapRef.current.getBoundingClientRect().height
                  setPhase('pinned')
                }
              }}
            />
          ))}
        </div>
      </div>
      <ImageViewer
        src={preview?.src ?? ''}
        alt={preview?.name}
        open={preview !== null}
        onCopy={() => copyImageToClipboard(preview?.src ?? '')}
        onOpenChange={(open) => {
          if (!open) setPreview(null)
        }}
      />
    </>
  )
}
