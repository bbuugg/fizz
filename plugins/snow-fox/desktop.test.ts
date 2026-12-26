/** 防止多显示器负原点选错工作区，以及桌面挂件透明四角挡住桌面点击。 */
import { describe, expect, it } from 'vitest'
import { inPetShape, pickDisplay } from './desktop'

describe('桌面小麦的窗口几何', () => {
  it('按最大重叠选显示器，跨屏时支持负原点并退化到最近的一块', () => {
    const left = { x: -1920, y: 0, width: 1920, height: 1080 }
    const main = { x: 0, y: 0, width: 1920, height: 1040 }
    expect(pickDisplay({ x: 1700, y: 100, width: 280, height: 360 }, [main, left])).toBe(main)
    expect(pickDisplay({ x: -800, y: 100, width: 280, height: 360 }, [main, left])).toBe(left)
    expect(pickDisplay({ x: 5000, y: 0, width: 280, height: 360 }, [main, left])).toBe(main)
    expect(pickDisplay({ x: 0, y: 0, width: 10, height: 10 }, [])).toBeNull()
  })

  it('只认小麦的椭圆轮廓与工具栏，透明四角不拦截点击', () => {
    const stage = { left: 32, top: 51, width: 216, height: 225 }
    const cx = stage.left + stage.width / 2
    const cy = stage.top + stage.height * .48
    expect(inPetShape(cx, cy, stage)).toBe(true)
    expect(inPetShape(stage.left + 2, stage.top + 2, stage)).toBe(false)
    expect(inPetShape(stage.left + stage.width - 2, stage.top + stage.height - 2, stage)).toBe(false)
  })
})
