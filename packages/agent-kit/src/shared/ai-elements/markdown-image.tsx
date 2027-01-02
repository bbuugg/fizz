/**
 * Markdown 正文里 `<img>` 的替换渲染：**点击开全屏查看器** + 悬浮下载按钮。
 *
 * Streamdown 2.x 自带的图片控件只有「下载」，没有点击放大（见 lib/streamdown.ts），所以这里
 * 用 `components.img` 接管渲染。放大 / 缩放 / 旋转 / 平移交给共享的 `ImageViewer`（底部悬浮
 * 工具条，见 shared/ui/image-viewer）—— 与文件面板里的图片预览是同一个组件。
 *
 * 与本项目相关的几处取舍：
 * - **加载点阵**：聊天里的图大量是外链（有时几百 KB），不占位的话正文会先贴上去、
 *   图再「啪」地冒出来把下面一段话顶走。加载中先用 4:3 占位框，`onLoad` 拿到固有尺寸后
 *   按真实比例收缩（CSS `aspect-ratio` 可插值，过渡而不是硬跳），最终不留空白。
 *   顺带处理 `onError`：显示失败占位 + 原地重试（自增 nonce 强制 `<img>` 重挂）。
 * - 下载按钮放在图片外层（`absolute` 右下角），点它不会触发查看器打开（查看器由 img 自己的
 *   onClick 打开，按钮不是 img 的一部分）。
 * - 点图开查看器用的是受控 `ImageViewer`，它 portal 到 body，不受消息列表滚动容器与 z-index
 *   牵扯（原来那套包里也踩过「幽灵图」定位锚点的坑，自建后没有了）。
 */
import { useContext, useEffect, useState, type ComponentProps, type CSSProperties } from 'react'
import { Download, ImageOff, RotateCw } from 'lucide-react'
import { ImageLoadingGrid } from '@fizz/agent-kit/shared/ai-elements/image-loading-grid'
import { ImageViewer } from '@fizz/ui/image-viewer'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { openExternal } from '@fizz/agent-client/web-host'
import { fitMessageImageSize } from '@fizz/agent-kit/shared/lib/message-image-size'
import { saveImageLocally } from '@fizz/agent-kit/shared/lib/image-download'
import { copyImageToClipboard } from '@fizz/agent-kit/shared/lib/image-clipboard'
import { fetchMarkdownBlob, needsMarkdownBlob, resolveServerMediaUrl } from '@fizz/agent-kit/shared/lib/media-url'
import {
  MarkdownImageSourceContext,
  parseWorkspaceImageSrc,
  resolveMarkdownImagePath
} from '@fizz/agent-kit/features/files/markdown-image-source'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import './message-image-grid.css'

/**
 * 下载图片：blob 往返由 `saveImageLocally` 统一做（与消息附件的下载同一份实现）。
 *
 * 拉不到时退化成**打开原图**（消息里的图大量是外链，跨域限制下这条路至少还能让用户
 * 右键另存）。桌面端截图那份字节已经预取好了，不走兜底 —— 那时打开 `blob:` 也没有意义。
 */
async function downloadImage(src: string, alt: string | undefined, screenshot?: Blob): Promise<void> {
  try {
    await saveImageLocally(src, { name: alt, blob: screenshot })
  } catch {
    if (!screenshot) void openExternal(src)
  }
}

export function MarkdownImage({ src, alt, className }: ComponentProps<'img'>) {
  const tr = useT()
  const imageSource = useContext(MarkdownImageSourceContext)
  const source = typeof src === 'string' ? src : ''
  const useBlob = needsMarkdownBlob(source)
  /**
   * 工作区 markdown 预览里的相对引用（`./images/a.png` / `images/a.png`）：`harden` 之前
   * 的插件已按 markdown 所在目录解析并编码成 `fizz-workspace:` 中间协议（没经过插件的
   * 场合再按 `baseDir` 现算兜底），这里解码成工作区相对路径，经 `mediaUrl` 带鉴权取字节
   * 显示 —— 直接交给 `<img>` 会在两端都失败。
   * 聊天正文没有 provider，`imageSource` 为 null，行为与以前一致。
   */
  const workspacePath = imageSource
    ? parseWorkspaceImageSrc(source) ?? resolveMarkdownImagePath(imageSource.baseDir, source)
    : null
  // 下载中去抖：blob 往返期间禁掉按钮，免得连点叠出多个下载
  const [downloading, setDownloading] = useState(false)
  /** 全屏查看器开关：点图打开 */
  const [zoomOpen, setZoomOpen] = useState(false)
  /**
   * 加载态。`src` 一起存进来：图片流式渲染时 src 会被补全/换掉（同一节点复用），
   * 按 React 官方推荐的做法在**渲染期**比对并重置，而不是写 effect 去同步状态。
   * 固有尺寸一并存下 —— 预览框按真实比例收缩要用它。
   */
  const [load, setLoad] = useState<{
    src: string
    nonce: number
    status: 'loading' | 'loaded' | 'error'
    width: number
    height: number
  }>({ src: '', nonce: 0, status: 'loading', width: 0, height: 0 })
  /** 强制重新请求的钥匙（失败后点「重试」自增 → <img> 重挂，浏览器重新发一次请求） */
  const [nonce, setNonce] = useState(0)
  const [screenshot, setScreenshot] = useState<{
    src: string
    nonce: number
    url: string
    blob: Blob
  } | null>(null)
  /** 工作区相对图片解析后的显示地址（通常是 mediaUrl 造的 blob:） */
  const [workspaceImage, setWorkspaceImage] = useState<{
    src: string
    nonce: number
    url: string
  } | null>(null)

  useEffect(() => {
    setScreenshot(null)
    setWorkspaceImage(null)
    const fail = (): void => {
      setLoad({ src: source, nonce, status: 'error', width: 0, height: 0 })
    }
    if (workspacePath && imageSource) {
      let alive = true
      let objectUrl = ''
      void imageSource
        .mediaUrl(workspacePath)
        .then((url) => {
          if (!url) throw new Error('媒体加载失败')
          if (!alive) {
            if (url.startsWith('blob:')) URL.revokeObjectURL(url)
            return
          }
          if (url.startsWith('blob:')) objectUrl = url
          setWorkspaceImage({ src: source, nonce, url })
        })
        .catch(() => {
          if (alive) fail()
        })
      return () => {
        alive = false
        if (objectUrl) URL.revokeObjectURL(objectUrl)
      }
    }
    if (!useBlob) return
    let alive = true
    let objectUrl = ''
    void fetchMarkdownBlob(source)
      .then((blob) => {
        if (!alive) return
        objectUrl = URL.createObjectURL(blob)
        setScreenshot({ src: source, nonce, url: objectUrl, blob })
      })
      .catch(() => {
        if (alive) fail()
      })
    return () => {
      alive = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [source, nonce, useBlob, workspacePath, imageSource])

  // React 的 img src 是可选的；没有源就什么都不渲染（Streamdown 默认会渲染一个坏图占位）
  if (!source) return null
  if (load.src !== source || load.nonce !== nonce) {
    setLoad({ src: source, nonce, status: 'loading', width: 0, height: 0 })
  }
  const status = load.src === source && load.nonce === nonce ? load.status : 'loading'
  const currentScreenshot = screenshot?.src === source && screenshot.nonce === nonce ? screenshot : null
  const currentWorkspace =
    workspaceImage?.src === source && workspaceImage.nonce === nonce ? workspaceImage : null
  const mediaUrl = resolveServerMediaUrl(source)
  const displayedSrc = workspacePath
    ? currentWorkspace?.url
    : useBlob
      ? currentScreenshot?.url
      : mediaUrl
  const box = status === 'loaded' ? fitMessageImageSize(load.width, load.height) : null
  const boxStyle = {
    '--img-width': box ? `${box.width}px` : undefined,
    '--img-ratio': box ? `${box.ratio}` : undefined
  } as CSSProperties
  const retry = (): void => {
    setLoad({ src: source, nonce: nonce + 1, status: 'loading', width: 0, height: 0 })
    setNonce((n) => n + 1)
  }
  /** 工作区相对图片还没解析出可显示地址（blob: 未就绪） */
  const workspacePending = !!workspacePath && !currentWorkspace
  const downloadSrc = currentWorkspace?.url ?? mediaUrl
  const download = (): void => {
    if (workspacePending || (useBlob && !currentScreenshot)) return
    setDownloading(true)
    void downloadImage(downloadSrc, alt, currentScreenshot?.blob).finally(() => setDownloading(false))
  }

  return (
    // 外壳：group 给下载按钮做悬浮显隐，relative 是包里「幽灵图」的定位锚点
    // （它的 top/left 取自图片的 offsetTop/offsetLeft，两者必须落在同一个定位祖先上）。
    // inline-block 让点击热区贴着图片本身 —— 早先用 block 包裹，整段文字宽度都成了可点区。
    // 尺寸走 `--img-width` / `--img-ratio`：加载中 4:3 占位，onLoad 后过渡到真实比例。
    <span
      data-message-image=""
      data-image-error={status === 'error' ? '' : undefined}
      style={boxStyle}
      className="group relative my-1 align-top"
    >
      {/* 点阵覆盖占位框；图片仍留在 DOM 中完成加载。 */}
      {status === 'loading' && <ImageLoadingGrid />}

      {status === 'error' && (
        // 失败不留一块空白：说清是外链挂了，给一个原地重试
        <span className="flex flex-col items-center justify-center gap-1 px-3 py-3 text-[0.6875rem] text-muted-foreground">
          <span className="flex items-center gap-1">
            <ImageOff className="size-3.5" />
            {tr('图片加载失败')}
          </span>
          <span className="max-w-full truncate">{source}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              retry()
            }}
            className="flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[0.6875rem] text-foreground hover:bg-foreground/5"
          >
            <RotateCw className="size-3" />
            {tr('重试')}
          </button>
        </span>
      )}

      <img
        key={nonce}
        referrerPolicy="no-referrer"
        src={displayedSrc}
        alt={alt ?? ''}
        loading="lazy"
        onClick={() => setZoomOpen(true)}
        onLoad={(e) => {
          if (e.currentTarget.getAttribute('src') === displayedSrc) {
            setLoad({
              src: source,
              nonce,
              status: 'loaded',
              width: e.currentTarget.naturalWidth,
              height: e.currentTarget.naturalHeight
            })
          }
        }}
        onError={(e) => {
          if (e.currentTarget.getAttribute('src') === displayedSrc) {
            setLoad({ src: source, nonce, status: 'error', width: 0, height: 0 })
          }
        }}
        className={cn(
          className,
          'absolute inset-0 block size-full rounded-lg object-contain',
          // 图片始终留在预览框内，加载 / 失败时只隐藏绘制。
          status === 'loaded'
            ? 'cursor-zoom-in opacity-100'
            : 'pointer-events-none opacity-0'
        )}
      />

      {/* 下载按钮：贴着 Streamdown 自带图片控件的样式与位置（右下角 h-8 药丸），
          data 属性给 globals.css 里「触屏没有 hover → 常驻显示」那条规则做锚点。 */}
      {status !== 'error' && (
        <button
          type="button"
          data-md-img-download=""
          title={tr('下载图片')}
          aria-label={tr('下载图片')}
          disabled={downloading || workspacePending || (useBlob && !currentScreenshot)}
          onClick={(e) => {
            e.stopPropagation()
            download()
          }}
          className="absolute right-2 bottom-2 flex size-8 cursor-pointer items-center justify-center rounded-md border border-border bg-background/90 opacity-0 shadow-sm backdrop-blur-sm transition-opacity duration-200 hover:bg-background focus-visible:opacity-100 group-hover:opacity-100 disabled:cursor-default"
        >
          <Download size={14} />
        </button>
      )}

      {/* 全屏查看器（portal 到 body）：图片本体只负责显示，缩放 / 旋转 / 平移全在工具条里 */}
      <ImageViewer
        src={displayedSrc ?? ''}
        alt={alt}
        open={zoomOpen}
        onOpenChange={setZoomOpen}
        onDownload={download}
        onCopy={() => copyImageToClipboard(downloadSrc, currentScreenshot?.blob)}
      />
    </span>
  )
}
