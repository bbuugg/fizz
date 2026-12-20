/**
 * 手机版会话列表「进行中」项目图标的流光边框。
 *
 * 不复用桌面的 `border-beam`：那颗在 48px 的小圆上只有一条很细的暗边，列表里几乎看不出来。
 * 这里自己画两圈——一条 3px 的旋转彩色环 + 一圈在背后呼吸的模糊光晕，贴着项目图标外缘，
 * 不裁切角标。减少动态效果时只保留一圈静态细边。
 */
export function MobileRunningAvatarRing({ reducedMotion }: { reducedMotion: boolean }) {
  if (reducedMotion) {
    return (
      <span
        aria-hidden
        className="absolute -inset-[3px] rounded-full border-2 border-primary/75"
      />
    )
  }
  return (
    <>
      <span aria-hidden className="mobile-running-ring-glow" />
      <span aria-hidden className="mobile-running-ring" />
    </>
  )
}
