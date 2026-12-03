// 防的是「点引用跳过去之后那一下高亮」被改坏：闪几下、亮暗过渡是否还带缓动、
// 停多久、什么时候收掉。用户明确要求过「两下就够，别太生硬」，这些数都被这条测试钉住。
// 同时防止闪烁档位与三端的高亮底色漂移，或退回太淡的 22% 主色。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  QUOTE_FLASH_FADE_OUT_MS,
  QUOTE_FLASH_GAP_MS,
  QUOTE_FLASH_HOLD_MS,
  QUOTE_FLASH_PULSE_COUNT,
  QUOTE_FLASH_PULSE_MS,
  QUOTE_FLASH_STEPS,
  QUOTE_FLASH_TOTAL_MS,
  quoteFlashAlphaAt,
  quoteFlashLevelOf
} from './quote-flash'

/** 第 index 道脉冲的起点 */
const pulseStart = (index: number): number => index * (QUOTE_FLASH_PULSE_MS + QUOTE_FLASH_GAP_MS)
/** 脉冲内的峰值时刻（「升」结束那一刻） */
const pulsePeak = (index: number): number => pulseStart(index) + QUOTE_FLASH_PULSE_MS * 0.4

describe('引用高亮可见度', () => {
  it('三端底色与闪烁档位同步使用更明显的 40% 主色', () => {
    const surface = readFileSync(new URL('../../features/chat/chat-surface.tsx', import.meta.url), 'utf8')
    expect(surface.match(/const QUOTE_FLASH_STRENGTH_PERCENT = (\d+)/)?.[1]).toBe('40')
    for (const path of ['apps/web/src/styles.css', 'apps/mobile/src/styles.css', 'apps/desktop/src/renderer/styles.css']) {
      const css = readFileSync(new URL(`../../../../../${path}`, import.meta.url), 'utf8')
      expect(css.match(/::highlight\(fizz-quote\)\s*\{([^}]+)\}/)?.[1]).toContain('var(--primary) 40%, transparent')
    }
  })
})

describe('quoteFlashAlphaAt', () => {
  it('从全暗起手、不是一上来就满亮', () => {
    expect(quoteFlashAlphaAt(0)).toBeCloseTo(0, 5)
    expect(quoteFlashAlphaAt(20)).toBeLessThan(0.1)
  })

  it('每一道脉冲都有一个满亮峰值，且相邻峰值之间会暗下去', () => {
    for (let index = 0; index < QUOTE_FLASH_PULSE_COUNT; index += 1) {
      expect(quoteFlashAlphaAt(pulsePeak(index))).toBeCloseTo(1, 5)
      // 缝里全暗：看不出「两下」就等于白闪
      if (index < QUOTE_FLASH_PULSE_COUNT - 1) {
        expect(quoteFlashAlphaAt(pulseStart(index) + QUOTE_FLASH_PULSE_MS + QUOTE_FLASH_GAP_MS / 2)).toBe(0)
      }
    }
  })

  it('脉冲数量就是两下：第三道脉冲的位置上已经进入停亮段', () => {
    expect(QUOTE_FLASH_PULSE_COUNT).toBe(2)
    const third = pulsePeak(2)
    // 第三道脉冲的峰值时刻早已越过脉冲区，落在「停在亮态」里
    const pulsesEnd = QUOTE_FLASH_PULSE_COUNT * QUOTE_FLASH_PULSE_MS + (QUOTE_FLASH_PULSE_COUNT - 1) * QUOTE_FLASH_GAP_MS
    expect(third).toBeGreaterThan(pulsesEnd)
    expect(quoteFlashAlphaAt(pulsesEnd + QUOTE_FLASH_HOLD_MS / 2)).toBe(1)
  })

  it('停亮之后淡出，结束时回到全暗', () => {
    const fadeStart =
      QUOTE_FLASH_PULSE_COUNT * QUOTE_FLASH_PULSE_MS + (QUOTE_FLASH_PULSE_COUNT - 1) * QUOTE_FLASH_GAP_MS + QUOTE_FLASH_HOLD_MS
    expect(quoteFlashAlphaAt(fadeStart + QUOTE_FLASH_FADE_OUT_MS / 2)).toBeGreaterThan(0)
    expect(quoteFlashAlphaAt(fadeStart + QUOTE_FLASH_FADE_OUT_MS / 2)).toBeLessThan(1)
    expect(quoteFlashAlphaAt(QUOTE_FLASH_TOTAL_MS)).toBeCloseTo(0, 5)
    expect(quoteFlashAlphaAt(QUOTE_FLASH_TOTAL_MS + 500)).toBeCloseTo(0, 5)
  })

  it('上升段是缓动而不是线性：两头慢、中段快', () => {
    const peak = pulsePeak(0)
    // 线性的话 1/4 处就是 0.25、3/4 处就是 0.75；smoothstep 两头都压得更低 / 更高
    expect(quoteFlashAlphaAt(peak / 4)).toBeLessThan(0.25)
    expect(quoteFlashAlphaAt(peak / 2)).toBeCloseTo(0.5, 5)
    expect(quoteFlashAlphaAt((peak / 4) * 3)).toBeGreaterThan(0.75)
  })

  it('总时长 = 脉冲区 + 停亮 + 淡出', () => {
    const pulses =
      QUOTE_FLASH_PULSE_COUNT * QUOTE_FLASH_PULSE_MS + (QUOTE_FLASH_PULSE_COUNT - 1) * QUOTE_FLASH_GAP_MS
    expect(QUOTE_FLASH_TOTAL_MS).toBe(pulses + QUOTE_FLASH_HOLD_MS + QUOTE_FLASH_FADE_OUT_MS)
  })
})

describe('quoteFlashLevelOf', () => {
  it('几乎全暗时直接摘掉高亮，满亮时落在最大档', () => {
    expect(quoteFlashLevelOf(0)).toBe(0)
    expect(quoteFlashLevelOf(0.01)).toBe(0)
    expect(quoteFlashLevelOf(1)).toBe(QUOTE_FLASH_STEPS)
  })

  it('中间强度按档量化，不越界', () => {
    expect(quoteFlashLevelOf(0.5)).toBe(Math.round(QUOTE_FLASH_STEPS / 2))
    expect(quoteFlashLevelOf(0.04)).toBe(1)
    expect(quoteFlashLevelOf(2)).toBe(QUOTE_FLASH_STEPS)
  })
})
