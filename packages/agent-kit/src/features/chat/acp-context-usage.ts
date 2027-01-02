import type { AcpContextUsage } from "@fizz/acp/session-types";

/** `used` / `size` 必须是正数：瞬时 0 或非法窗口不能拿来画圆环。 */
export function isUsableAcpContextUsage(
  usage: AcpContextUsage | null | undefined,
): usage is AcpContextUsage {
  return (
    !!usage &&
    Number.isFinite(usage.used) &&
    usage.used > 0 &&
    Number.isFinite(usage.size) &&
    usage.size > 0
  );
}

/**
 * 同一会话内遇到瞬时 0 / 非法值时沿用上一份有效值，避免圆环闪成 0；
 * 没有上一份有效值则返回 null（整个圆环不渲染，而不是画一个 0% 空环）。
 */
export function pickAcpContextUsage(
  raw: AcpContextUsage | null | undefined,
  previous: AcpContextUsage | null | undefined,
): AcpContextUsage | null {
  if (isUsableAcpContextUsage(raw)) return raw;
  return isUsableAcpContextUsage(previous) ? previous : null;
}
