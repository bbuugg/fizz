/**
 * 服务器性能监控的偏好：前后端共用的纯契约（渲染端设置页 + 服务端采样器都读它）。
 *
 * 与 `browser.ts` 同款约束：**不牵任何 Node 代码**，渲染端可从根入口安全引入
 * （否则 import 一次 contracts 就会把 node:os / node:fs 拖进浏览器产物）。
 *
 * ## 为什么这个开关必须落服务端
 *
 * 状态栏右侧那条监控是「服务开着就在采」的：采样器每 ~2s 用 Node 内置 API（`node:os`）
 * 采一帧（`apps/server/src/server/services/system-monitor.ts`）。光在前端把徽标藏起来只能
 * 省掉渲染与请求，**采样本身照旧在跑**。所以这个偏好必须能被服务端读到 —— 关掉时连采样
 * 一起停。
 *
 * 全局一份（落 `CoreData.systemMonitorSettings`，desktop / web 共享）：监控采的是
 * **server 所在机器**的资源，与具体项目无关。
 */
export interface SystemMonitorSettings {
  /** 总闸门：关掉后服务端不采样、状态栏也不显示监控条 */
  enabled: boolean
  /** 状态栏与进程面板的自动刷新间隔（毫秒） */
  refreshIntervalMs: 1_000 | 2_000 | 3_000 | 5_000 | 10_000
}

export const SYSTEM_MONITOR_REFRESH_INTERVALS = [1_000, 2_000, 3_000, 5_000, 10_000] as const

/** 默认开且 3 秒刷新 —— 与旧的任务面板节奏一致 */
export const DEFAULT_SYSTEM_MONITOR_SETTINGS: SystemMonitorSettings = {
  enabled: true,
  refreshIntervalMs: 3_000
}

/** 收敛：手改坏的数据文件 / 老版本缺字段都不该让读接口抛错（同 `normalizeBrowserSettings`）。 */
export function normalizeSystemMonitorSettings(value: unknown): SystemMonitorSettings {
  const raw = value as Partial<SystemMonitorSettings> | undefined
  return {
    enabled:
      typeof raw?.enabled === 'boolean'
        ? raw.enabled
        : DEFAULT_SYSTEM_MONITOR_SETTINGS.enabled,
    refreshIntervalMs: SYSTEM_MONITOR_REFRESH_INTERVALS.includes(
      raw?.refreshIntervalMs as (typeof SYSTEM_MONITOR_REFRESH_INTERVALS)[number]
    )
      ? (raw!.refreshIntervalMs as SystemMonitorSettings['refreshIntervalMs'])
      : DEFAULT_SYSTEM_MONITOR_SETTINGS.refreshIntervalMs
  }
}
