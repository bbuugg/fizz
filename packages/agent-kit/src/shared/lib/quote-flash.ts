/**
 * 引用跳转高亮的**闪烁包络**（纯函数）。
 *
 * 抽在这里是因为两件事都只能靠算：`::highlight()` 只认 `color` / `background-color` /
 * `text-decoration` / `text-shadow`，而且**不吃 `transition` / `animation`**（浏览器动画
 * 支持还停在原型阶段）。所以「闪两下、别太生硬」只能由调用方逐帧问这里「此刻该多亮」，
 * 再把强度量化成 `QUOTE_FLASH_STEPS` 档颜色。
 *
 * 时间轴（毫秒，都从点击那一刻算）：
 *
 * ```
 * |— 脉冲 1 —|缝|— 脉冲 2 —|—— 停在亮态 ——|— 淡出 —|
 *   520      90    520         900          420
 * ```
 *
 * 每个脉冲内部再分「升 40% / 降 60%」，升降都过一遍 `smoothstep` —— 起手不满亮、收尾
 * 不留直角，这是「不生硬」的全部来源。
 */

/** 闪几下：两下就够（三下会像「出错在报警」） */
export const QUOTE_FLASH_PULSE_COUNT = 2
/** 一次「亮起来 → 暗下去」的时长（ms） */
export const QUOTE_FLASH_PULSE_MS = 520
/** 两次脉冲之间留一口气（ms）：完全不留会连成一片亮，看不出是「两下」 */
export const QUOTE_FLASH_GAP_MS = 90
/** 闪完停在亮态的时长（ms）：那段原文「在哪儿」还要看得见一会儿 */
export const QUOTE_FLASH_HOLD_MS = 900
/** 最后淡出（ms）：整块收掉也从亮滑到暗，不要啪一下消失 */
export const QUOTE_FLASH_FADE_OUT_MS = 420
/** 强度量化成几档：一档 ≈ 20ms（60fps 下每档一两帧），肉眼读成连续渐变 */
export const QUOTE_FLASH_STEPS = 12

/** 脉冲内部「升」占的比例，剩下的都用来「降」（暗下去慢一点更像呼吸） */
const QUOTE_FLASH_RAMP_UP_RATIO = 0.4

/** 脉冲区总长（两次脉冲 + 中间那道缝） */
const PULSES_MS =
  QUOTE_FLASH_PULSE_COUNT * QUOTE_FLASH_PULSE_MS + (QUOTE_FLASH_PULSE_COUNT - 1) * QUOTE_FLASH_GAP_MS

/** 整段动画的总长：走完这么久就该把高亮摘掉 */
export const QUOTE_FLASH_TOTAL_MS = PULSES_MS + QUOTE_FLASH_HOLD_MS + QUOTE_FLASH_FADE_OUT_MS

/** smoothstep：两头都收得住，才不会有「起手就满亮」的突兀感 */
export function smoothstep(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/** 时刻 → 高亮强度（0 = 全暗，1 = 稳态亮度） */
export function quoteFlashAlphaAt(elapsedMs: number): number {
  if (elapsedMs < PULSES_MS) {
    const cycle = QUOTE_FLASH_PULSE_MS + QUOTE_FLASH_GAP_MS
    const index = Math.min(QUOTE_FLASH_PULSE_COUNT - 1, Math.floor(elapsedMs / cycle))
    const local = elapsedMs - index * cycle
    // 落在两道脉冲之间的缝里：全暗
    if (local >= QUOTE_FLASH_PULSE_MS) return 0
    const rampUp = QUOTE_FLASH_PULSE_MS * QUOTE_FLASH_RAMP_UP_RATIO
    return local < rampUp
      ? smoothstep(local / rampUp)
      : smoothstep(1 - (local - rampUp) / (QUOTE_FLASH_PULSE_MS - rampUp))
  }
  const sinceHold = elapsedMs - PULSES_MS
  if (sinceHold < QUOTE_FLASH_HOLD_MS) return 1
  return 1 - smoothstep((sinceHold - QUOTE_FLASH_HOLD_MS) / QUOTE_FLASH_FADE_OUT_MS)
}

/**
 * 强度 → 档位（0 = 摘掉高亮，`QUOTE_FLASH_STEPS` = 满档）。
 *
 * 最暗那一档（强度 ≤ 2%）直接给 0：铺一层 1% 的主色肉眼看不见，白白多换一次 registry。
 */
export function quoteFlashLevelOf(alpha: number): number {
  if (alpha <= 0.02) return 0
  return Math.min(QUOTE_FLASH_STEPS, Math.max(1, Math.round(alpha * QUOTE_FLASH_STEPS)))
}
