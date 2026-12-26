/**
 * 防回归：浅色主题的 `contrast` 档（顶栏返回键 / 快捷菜单 / 输入框语音钮）必须是一块
 * 看得出的液态玻璃——半透明白玻璃 + 冷色透光带，不是石板灰实底、也不是白底上只有一圈描边。
 * 同时保留此前明确要求：浅色描边 `border-foreground/15`、暗色 `dark:border-white/20`。
 * 与 `apps/mobile/src/ui/liquid-glass.test.ts` 对齐（公共版 / 手机版 / 扩展快照共用同一份材质）。
 * 用 `?raw` 读源码而不是 `node:fs`：本包不该碰 Node 全局。
 */
import { describe, expect, it } from 'vitest'
import source from './liquid-glass.tsx?raw'

describe('液态玻璃 contrast 档', () => {
  it('浅色玻璃底保持半透明白 + 冷色透光带，不退回石板灰', () => {
    const tint = source.match(/const GLASS_TINT_CONTRAST =[\s\S]*?`?([\s\S]*?)\r?\n\r?\n/)?.[0] ?? ''
    expect(tint).toContain('linear-gradient(140deg')
    expect(tint).toContain('rgba(255,255,255,0.68)')
    expect(tint).not.toContain('100,116,139')
    // 不能收成不透明色块
    expect(tint).not.toContain('rgba(255,255,255,1)')
  })

  it('保留浅 / 暗描边并带顶部镜面与底部折射暗边的厚度', () => {
    expect(source).toContain('border border-foreground/15 dark:border-white/20')
    expect(source).toMatch(/const GLASS_SHADOW_CONTRAST =[\s\S]*inset_0_1px_0/)
    expect(source).toMatch(/const GLASS_SHADOW_CONTRAST =[\s\S]*inset_0_-2px_5px/)
  })

  it('按钮与表面都铺高斯模糊 + 斜向高光，且 contrast 不再减淡高光', () => {
    expect(source).toContain('backdrop-blur-[32px] backdrop-saturate-[180%]')
    expect(source).not.toContain('GLASS_SHEEN_SOFT')
    expect(source.match(/linear-gradient\(132deg/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })

  it('常驻面板（输入卡片）用可透底的 surface 档，不钉死实色 popover', () => {
    expect(source).toContain('export const GLASS_SURFACE_PANEL_CLASS = `isolate bg-surface-2 ${GLASS_RIM_CONTRAST}`')
  })

  it('按钮的磨砂挂在外层 button 上，淡入淡出不会把玻璃变成透明', () => {
    const button = source.slice(
      source.indexOf('export function LiquidGlassButton'),
      source.indexOf('export function LiquidGlassSurface')
    )
    const outer = button.slice(0, button.indexOf('-z-10 absolute inset-0 overflow-hidden'))
    expect(outer).toContain('frosted && GLASS_BLUR')
    expect(outer).toContain('WebkitBackdropFilter')
    // 内层材质只负责 tint / 高光，不再自行挂 backdrop-filter
    const inner = button.slice(button.indexOf('-z-10 absolute inset-0 overflow-hidden'))
    expect(inner.slice(0, inner.indexOf('>'))).not.toContain('GLASS_BLUR')
    expect(inner.slice(0, inner.indexOf('>'))).not.toContain('WebkitBackdropFilter')
  })
})
