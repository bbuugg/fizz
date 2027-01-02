/**
 * 定时任务的共用展示口径：触发方式 / 上次触发 / 模型名称等文案。
 *
 * 桌面面板（`TriggersPanel.tsx`）与手机版页面（`apps/mobile` 的 `MobileTriggersPage`）
 * 必须显示同一套话术，避免两边各写一份后漂开。
 */
import { CalendarClock, Clock, Timer, type LucideIcon } from 'lucide-react'
import type { AiModelEntry } from '@fizz/workspace/model-settings'
import type { TaskTrigger } from '@fizz/workspace/trigger-types'
import { t as translate } from '@fizz/i18n'
import { findModelEntry } from '@fizz/workspace/model-settings'
import { relativeTime } from '@fizz/agent-kit/shared/lib/relative-time'

/** 「刚触发过」的判定窗口：窗口内的行亮绿点（与侧栏看板同一口径） */
export const RECENT_MS = 60_000

/** 「已删除的项目」的兜底名：任务绑了工作区、而那个工作区后来被删了 */
export const ORPHAN_NAME = '（已删除的项目）'

/** 工作区绑定缺失时提示用户重新编辑选择。 */
export const UNBOUND_NAME = '（未绑定工作区）'

/** 触发方式对应的行首图标（cron / 一次性 / 老记录） */
export function triggerIcon(trigger: TaskTrigger): LucideIcon {
  if (trigger.cron) return CalendarClock
  if (trigger.at !== undefined) return Timer
  return Clock
}

/**
 * 运行记录里的短时间：今天只给 `HH:mm`，其余给 `MM-DD HH:mm`。
 *
 * 列表里一列 `2026/10/20 09:00:00` 会把这行挤成一坨；用户看的是「哪一轮更新」，
 * 精确到秒没有意义（真要精确定位就点进去看消息时间）。
 */
export function shortTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const sameDay = new Date().toDateString() === d.toDateString()
  return sameDay ? hm : `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`
}

/** 触发方式的一句话描述 */
export function scheduleText(trigger: TaskTrigger): string {
  if (trigger.cron) return translate('cron：{cron}', { cron: trigger.cron })
  if (trigger.at !== undefined)
    return translate('一次性：{at}', { at: new Date(trigger.at).toLocaleString() })
  return translate('未设置时间表')
}

/**
 * 模型那一行的人话：配置 / agent / 模型都按**现存清单**取名字；没选（或配置已被删）就写
 * 「未选择」—— 不显示裸 id，也没有「用第一份可用配置」这种兜底说法（调度器不回退了，
 * 没选目标的任务到点只会报错，见 `scheduler` 的 `resolveHeadlessTarget`）。
 *
 * 外部 Agent（`backend: 'acp'`）没有模型也是合法状态（= 跟随 agent 默认），所以那一档
 * 只写 agent 名（+ 模型名，选了才带）。
 */
export function modelTextOf(
  template: TaskTrigger['template'],
  models: { id: string; name: string; models?: AiModelEntry[] }[],
  acpAgents: { id: string; name: string; models?: { value: string; name: string }[] }[]
): string {
  const { configId, modelId } = template
  if (!configId) return translate('未选择')
  if (template.backend === 'acp') {
    const agent = acpAgents.find((a) => a.id === configId)
    if (!agent) return translate('未选择（外部 Agent 已删除）')
    if (!modelId) return translate('{name} · 跟随 agent 默认', { name: agent.name })
    const model = (agent.models ?? []).find((m) => m.value === modelId)
    return `${agent.name} · ${model?.name ?? modelId}`
  }
  if (!modelId) return translate('未选择')
  const config = models.find((m) => m.id === configId)
  return config
    ? `${config.name} · ${findModelEntry(config.models, modelId)?.name || modelId}`
    : translate('未选择（配置已删除）')
}

/** 「上次触发」那半句：没触发过 / 已停用各有各的说法 */
export function lastText(trigger: TaskTrigger, now: number): string {
  if (trigger.lastTriggeredAt !== undefined)
    return translate('上次触发：{time}', { time: relativeTime(trigger.lastTriggeredAt, now) })
  return trigger.enabled ? translate('还没触发过') : translate('已停用')
}
