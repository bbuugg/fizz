/**
 * 启动后在空闲时**预取 Monaco**（`vs/loader.js` → `vs/editor/editor.main` + 语言/CSS 等）。
 *
 * 为什么要预热：Monaco 的资源是本地静态文件，但要等第一次打开文件 / diff 才由
 * `@monaco-editor/react` 的 loader 去拉，下载 + 解析几 MB 全压在那一次点击上（「加载中…」
 * 转圈）。这里在首屏渲染完之后借 `requestIdleCallback` 提前拉好，第一次开编辑器就不用等。
 *
 * 三条约束：
 * - **幂等**：`loader.init()` 内部是单例，编辑器那边再调用的是同一个 promise，不会重复下载；
 * - **不抢首屏**：默认等浏览器空闲（带 5s 兜底），没有 `requestIdleCallback` 的浏览器退化成
 *   延时 3s；
 * - **失败静默**：预热失败不能影响应用启动，编辑器仍然走它自己的加载流程。
 */
import { useEffect } from 'react'
import { loader } from '@monaco-editor/react'
import { configureMonacoLoader } from '@fizz/agent-kit/shared/lib/monaco-loader'

/** 模块级只跑一次：两份 app-provider（web/desktop、mobile）都挂这个 hook 也不会重复 */
let started = false

/** 独立调度函数便于用 node 假时钟验证 effect 的 setup / cleanup 重入。 */
export function scheduleMonacoWarmup(): (() => void) | undefined {
  if (started) return
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  configureMonacoLoader()

  const run = (): void => {
    if (started) return
    started = true
    void loader.init().catch(() => undefined)
  }

  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(run, { timeout: 5000 })
    return () => window.cancelIdleCallback(id)
  }
  const timer = window.setTimeout(run, 3000)
  return () => window.clearTimeout(timer)
}

export function useMonacoWarmup(): void {
  useEffect(scheduleMonacoWarmup, [])
}
