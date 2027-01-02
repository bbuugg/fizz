/**
 * 内置浏览器运行时状态接口的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用。
 */
import type { BrowserRuntime } from '@fizz/workspace/browser-types'
import type { BackgroundTaskView } from '@fizz/agent'

/**
 * 浏览器运行时接口返回：安装状态 + 最近一次安装任务。
 *
 * `task` 为 null = 从没装过也没卸过（或者服务端重启过，后台任务清单不落盘）。
 * 判断「正在安装」看 `runtime.downloading`，不要看 `task`（agent 工具的首次使用
 * 也会触发同一次下载，那条路径没有任务）。
 */
export interface BrowserRuntimeResult {
  runtime: BrowserRuntime;
  task: BackgroundTaskView | null;
}
