/**
 * WS 就绪前那次 resize 的暂存。
 *
 * ## 为什么需要
 *
 * 终端建好到 WS 握手完成之间，布局还会变（面板刚展开、字体刚量完），`FitAddon` 会算出
 * 真实行列并调 `resize` —— 那一刻 socket 还是 CONNECTING，帧发不出去。以前这里直接丢掉，
 * 于是 **PTY 停在连接时那个偏小的初始尺寸**：第一次打开终端跑 htop 只占半屏（xterm 的
 * 网格已经被 fit 大了，只有 PTY 还是旧行列），拖一下面板宽度才恢复 —— 因为那一下又触发了
 * 一次 `resize`，这次连上了。用户报过。
 *
 * 只留**最新一份**：尺寸是状态不是事件，中间那几帧被后一次覆盖才是对的（把 3 次接错的
 * 尺寸依次发给 shell 只会让它跟着抖三下）。
 *
 * 单独成模块与 `terminal-liveness.ts` 同一理由：纯逻辑，能在 Node 里直接单测。
 */
export interface TerminalSize {
  cols: number
  rows: number
}

export function createPendingResize() {
  let pending: TerminalSize | null = null
  return {
    /** 记下这次请求（覆盖上一份） */
    remember(size: TerminalSize): void {
      pending = size
    },
    /** 连接就绪：取走要补发的那一份并清空（没有就是 null） */
    take(): TerminalSize | null {
      const size = pending
      pending = null
      return size
    }
  }
}
