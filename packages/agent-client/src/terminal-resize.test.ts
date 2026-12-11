/**
 * 防回归：WS 就绪前那次 resize 不能丢。
 *
 * ## 防的是什么
 *
 * 第一次打开终端面板时，布局在 WS 握手完成前就定型了：`FitAddon` 把 xterm 的网格 fit 到
 * 真实行列并调 `resize`，而 socket 还是 CONNECTING —— 那一帧发不出去。丢掉之后 PTY 停在
 * 连接时那个偏小的尺寸，表现就是「跑 htop 只占半屏，拖一下面板宽度才恢复」（用户报过）。
 *
 * 这里钉住暂存的三条语义：只认最后一次、取走即清空、没有就返回 null。
 */
import { describe, expect, it } from 'vitest'
import { createPendingResize } from './terminal-resize'

describe('createPendingResize', () => {
  it('只保留最后一次请求，连接就绪时取走一次', () => {
    const pending = createPendingResize()
    expect(pending.take()).toBeNull()

    pending.remember({ cols: 80, rows: 24 })
    pending.remember({ cols: 132, rows: 40 })

    expect(pending.take()).toEqual({ cols: 132, rows: 40 })
    expect(pending.take()).toBeNull()
  })
})
