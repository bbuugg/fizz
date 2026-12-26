/**
 * 定时任务的创建逻辑 —— **唯一真源**。
 *
 * 写库之后必须 `syncTriggers()`(`./scheduler`):调度器内存里的 at 定时器是定时任务记录的
 * **投影**,库里改了就要立刻对齐 —— 15 秒一次的 tick 也会对账,这里只是让改动即时生效。
 */
import { randomUUID } from 'node:crypto'
import { CronExpressionParser } from 'cron-parser'
import { isRemoteWorkspace, type AgentWorkspace, type TaskTrigger, type TaskTriggerInput } from '@fizz/contracts/types'
import { triggerDomain, domain } from './state'
import { syncTriggers } from './scheduler'
import { validateTriggerAction } from './trigger-actions'

/**
 * cron 校验:交给 cron-parser(与调度器用的是同一套语法)真解析一遍,
 * 表达式非法(字段越界 / 语法不认识)当场打回,而不是等到调度器 tick 时才炸。
 */
export function isValidCron(expr: string): boolean {
  try {
    CronExpressionParser.parse(expr)
    return true
  } catch {
    return false
  }
}

/**
 * 定时任务绑的工作区必须「记录还在 + **目录还在**」。
 *
 * 与新建会话(`POST /api/conversations`)同一套判据 —— 工作区只在 `addWorkspace` 那一刻
 * stat 过磁盘,之后目录被删 / 被移走,登记记录照旧在(`workspace-health` 的巡检只给界面
 * 打 `dirMissing` 红标,**不拦任何写入**)。会话是用户在面前手动建的,那边一拦就有人看见;
 * 定时任务无人值守,建的时候不拦,就只能在到点那一刻于调度器深处炸掉 —— 用户看到的只是
 * 「这条任务从此不动,也不知道为什么」。
 *
 * 保存和触发时都要求有效的工作区绑定。
 */
export async function requireUsableTriggerWorkspace(workspaceId: string): Promise<AgentWorkspace> {
  const ws = domain.getWorkspace(workspaceId)
  if (!ws) throw new Error(`项目不存在:${workspaceId}`)
  // 远端工作区首期不支持定时 / 触发（与调度器同一判据，错误必须在保存时就看得见）
  if (isRemoteWorkspace(ws)) {
    throw new Error('远端工作区首期不支持定时任务，请改用本机工作区')
  }
  // `path` 为空的虚拟工作区(「任务」)没有目录概念,跳过
  if (ws.path && !(await domain.isWorkspaceDirAvailable(ws.path))) {
    throw new Error(
      `工作区目录不存在:${ws.path}(可能已被删除或移动),请重新选择工作区`
    )
  }
  return ws
}

/**
 * 按入参算出要落库的记录。`existing` 有值 = 更新那一条,保留它的 id / createdAt
 * 与调度器写的回执(lastTriggeredAt / lastConversationId …)。
 */
export function buildTriggerRecord(body: TaskTriggerInput, existing?: TaskTrigger): TaskTrigger {
  // 工作区必填：在落库前拒绝缺少归属的任务，避免到触发时才失败。
  if (!body.workspaceId) throw new Error('请选择一个项目：定时任务必须绑定工作区')
  const action = validateTriggerAction(body.action)
  // 非对话动作没有模型权限档，避免残留旧模板在详情中制造假配置。
  const template = action && action.type !== 'conversation'
    ? { permissionMode: 'full' as const }
    : body.template ?? { prompt: '' }
  return {
    id: existing?.id ?? randomUUID(),
    workspaceId: body.workspaceId,
    name: body.name.trim(),
    ...(body.cron ? { cron: body.cron.trim() } : {}),
    ...(body.at !== undefined ? { at: body.at } : {}),
    // 模板原样存:权限档也在里面(缺省由调度器回落到 full,见 TaskTriggerTemplate)
    template,
    ...(action ? { action } : {}),
    // 已触发过的一次性任务不给「重新启用」机会(否则改一下就再跑一遍),其余按入参来,默认启用
    enabled:
      existing?.at !== undefined && existing.lastTriggeredAt !== undefined
        ? false
        : (body.enabled ?? true),
    createdAt: existing?.createdAt ?? Date.now(),
    ...(existing?.lastTriggeredAt !== undefined
      ? { lastTriggeredAt: existing.lastTriggeredAt }
      : {}),
    ...(existing?.lastConversationId !== undefined
      ? { lastConversationId: existing.lastConversationId }
      : {}),
    // ⚠️ 历史会话 id 必须原样带走：编辑一条任务（改名 / 换时间表 / 改需求）不该把
    // 「它跑过哪些会话」这份索引清空 —— 那正是管理页里唯一能回看历史的入口。
    ...(existing?.conversationIds?.length
      ? { conversationIds: existing.conversationIds }
      : {}),
    ...(existing?.lastTaskId !== undefined ? { lastTaskId: existing.lastTaskId } : {}),
    ...(existing?.lastBackgroundTaskId ? { lastBackgroundTaskId: existing.lastBackgroundTaskId } : {})
  }
}

/** 落库 + 让调度器投影立刻对齐,返回存下来的那条 */
export function saveTriggerAndSync(trigger: TaskTrigger): TaskTrigger {
  const saved = triggerDomain.saveTrigger(trigger)
  syncTriggers()
  return saved
}
