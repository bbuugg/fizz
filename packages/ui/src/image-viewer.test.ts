/**
 * 防回归：图片预览底部玻璃工具条「先透明、再变玻璃」。
 *
 * 根因是 `backdrop-filter` 的 backdrop root 规则 —— 透明度小于 1 的祖先会成为新的
 * backdrop root，玻璃只能采样到那个透明组，磨砂在整段出现动画里都不生效，动画走完
 * 才「啪」地变成液态玻璃（引用浮层 / 终端悬浮球都踩过同一个坑）。
 *
 * 所以两条约束不能破：
 * 1. 遮罩的黑底是**单独一层**（`data-image-viewer-backdrop`）做淡入，容器自身不动 opacity；
 * 2. 工具条出现方向只上浮，`initial` 的 opacity 必须是 1（淡出只留在退场）。
 *
 * 仓库没有 jsdom（也渲染不了 portal），这里只扫源码做静态约束，不当成浏览器像素验证。
 * 用 `?raw` 读源码而不是 `node:fs`：本包不该碰 Node 全局。
 */
import { describe, expect, it } from 'vitest'
import source from './image-viewer.tsx?raw'

describe('图片预览工具条的出现动画不破坏玻璃磨砂', () => {
  it('遮罩黑底是单独一层，容器自身不做透明度动画', () => {
    expect(source).toContain('data-image-viewer-backdrop')
    // 容器上只留 pointer / touch 约束，不再挂淡入淡出的 opacity 动画
    const overlay = source.match(/ref=\{overlayRef\}[\s\S]*?className="fixed inset-0[^"]*"/)?.[0] ?? ''
    expect(overlay).not.toBe('')
    expect(overlay).not.toContain('opacity: 0')
  })

  it('工具条出现只上浮，初始透明度必须是 1', () => {
    const toolbar =
      source.match(/data-image-viewer-toolbar[\s\S]{0,600}?transition=\{\{[^}]*\}\}/)?.[0] ?? ''
    expect(toolbar).not.toBe('')
    expect(toolbar).toContain('initial={{ opacity: 1, y: 12 }}')
    expect(toolbar).not.toContain('initial={{ opacity: 0')
  })
})

/**
 * 防回归：右键菜单里的「复制图片 / 下载图片」点了没反应、反而把预览关了。
 *
 * 根因：菜单 Popup 虽然 DOM portal 到 body，但在 **React 树**里仍是 overlay 的后代。
 * 左键点菜单项时 pointerdown 沿 React 树冒泡到 overlay 的 `onPointerDown`，那里
 * `el.setPointerCapture()` 把指针抢走 —— 菜单项收不到 click（复制 / 下载不触发），
 * click 反而落到 overlay 遮罩上，`onClickOverlay` 把预览关了。
 *
 * 底部工具条能用，正是因为它有 `closest('[data-image-viewer-toolbar]')` 提前 return。
 * 修法：pointerdown 里先用 DOM 包含判断（`overlay.contains(target)`）把 portal 出去的
 * 浮层排除掉 —— 菜单项 DOM 不在 overlay 子树里，不参与手势、也就不抢捕获。
 *
 * 无 jsdom，沿用上面的静态源码约束，不当成像素验证。
 */
describe('右键菜单的点击不被遮罩手势抢走', () => {
  it('pointerdown 里用 DOM 包含判断排除 portal 出去的浮层', () => {
    const pointerDown = source.match(/const onPointerDown = [\s\S]*?\n  \}/)?.[0] ?? ''
    expect(pointerDown).not.toBe('')
    expect(pointerDown).toMatch(/contains\(/)
  })

  it('复制 / 下载完成后不关闭预览（只有「关闭」项才调 onOpenChange(false)）', () => {
    const copyImage = source.match(/const copyImage = useCallback\([\s\S]*?\n  \}, \[/)?.[0] ?? ''
    expect(copyImage).not.toBe('')
    expect(copyImage).not.toMatch(/onOpenChange/)
    // 菜单里的下载项直接接 onDownload，不夹带关闭
    const downloadItem =
      source.match(/onDownload && \([\s\S]*?<\/ContextMenuItem>[\s\S]*?\)/)?.[0] ?? ''
    expect(downloadItem).not.toBe('')
    expect(downloadItem).not.toMatch(/onOpenChange/)
  })
})
