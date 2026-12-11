/**
 * 项目图标 data URL 的校验（PATCH /api/workspaces/:id 的 iconData）。
 *
 * 图标随工作区记录落盘、不写文件，所以不需要路径 / 越界校验；这里只保证：真的是 data URL、
 * mime 在白名单、base64 合法且体积可控 —— 避免把大图片塞进工作区状态推送。
 */
const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/x-icon',
  'image/svg+xml'
])
const MAX_ICON_BYTES = 256 * 1024

/** `null` / 空串 = 清除图标；其余返回规整后的 data URL */
export function normalizeIconData(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === '') return null
  if (typeof raw !== 'string') throw new Error('图标数据必须是字符串')
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(raw)
  if (!match) throw new Error('图标必须是 base64 编码的图片')
  const mime = match[1].toLowerCase()
  if (!mime.startsWith('image/') || !ALLOWED_MIME.has(mime)) {
    throw new Error('只支持 png / jpg / gif / webp / ico / svg 图片')
  }
  const base64 = match[2]
  if (base64.length % 4 !== 0) throw new Error('图标数据不是合法 base64')
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  const bytes = Math.floor((base64.length * 3) / 4) - padding
  if (bytes > MAX_ICON_BYTES) throw new Error('图标不能超过 256 KB')
  return `data:${mime};base64,${base64}`
}
