/**
 * 只接受直接父窗口交接的私有端口。file:// 的 location.origin 与 MessageEvent.origin
 * 在 Chromium 中可能分别为 file:// 和 null；不能把不透明来源的字符串当作窗口身份。
 * 每个 iframe 额外绑定随机令牌，Web 来源仍严格匹配，不泛化放行 null。
 */
export function acceptsOfficeConnection(
  event: { source: unknown; origin: string; data: unknown; ports: readonly unknown[] },
  expectedParent: unknown,
  parentOrigin: string,
  token: string
): boolean {
  if (event.source !== expectedParent || !token || !event.ports[0]) return false
  const data = event.data as { type?: unknown; token?: unknown } | null
  if (data?.type !== 'office:connect' || data.token !== token) return false
  if (parentOrigin === 'file://' || parentOrigin === 'null') {
    return event.origin === 'null' || (parentOrigin === 'file://' && event.origin === 'file://')
  }
  return event.origin === parentOrigin
}
