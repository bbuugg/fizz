/** 图片复制的业务策略：宿主取字节、转 PNG、提交剪贴板；UI 原语只调用回调。 */
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { fetchImageBlob } from './media-url'

async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('canvas unavailable')
    ctx.drawImage(bitmap, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((png) => png ? resolve(png) : reject(new Error('toBlob failed')), 'image/png')
    })
  } finally {
    bitmap.close()
  }
}

export async function copyImageToClipboard(src: string, preloaded?: Blob): Promise<void> {
  const host = getAgentHostOrNull()
  // 先判能力再取图：否则提前抛错时，取图 / 解码 Promise 的拒绝会无人消费。
  if (!host?.copyImageToClipboard &&
    (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined')) {
    throw new Error('clipboard unavailable')
  }
  const png = (preloaded ? Promise.resolve(preloaded) : fetchImageBlob(src)).then(toPng)

  /**
   * desktop：Electron 渲染进程的 `navigator.clipboard.write` 写 image/png 不可靠
   * （复制消息的 text/html 能用、图却进不去）——系统剪贴板交给主进程原生通道。
   * 异步取图 / 解码在这里先 await 完没关系：主进程写图不依赖浏览器的用户激活。
   * 判据是「宿主实现了写图通道」，不看平台字符串。
   */
  if (host?.copyImageToClipboard) {
    const blob = await png
    const result = await host.copyImageToClipboard(new Uint8Array(await blob.arrayBuffer()))
    if (!result.ok) throw new Error(result.error ?? 'clipboard unavailable')
    return
  }

  // web / mobile：点击手势里先同步提交 Promise，不要等取图 / 解码完成才调用 write，
  // 否则 Chrome 121+ 会因丢失用户激活而拒绝（保留浏览器端的成功路径）。
  // write 被同步拒绝时，异步取图的失败也必须有消费者。
  void png.catch(() => undefined)
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}
