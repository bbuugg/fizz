/**
 * 会话状态钩子的**全局分发**。
 *
 * ## 为什么直接分发到全局插件运行时
 *
 * 插件运行时现在是**每个插件全局一份**（`plugin-runtime.ts`），`hooks` 服务就挂在它上面：
 * 插件 `ctx.inject(['hooks'], …)` 注册的监听器跨轮次、跨后端长驻。以前按工作区另建宿主
 * 只是为了让会话钩子不依赖 turn context；全局 runtime 已经满足这一点，再建一份宿主只会
 * 重复加载插件（隔离插件会多占进程）。
 *
 * ## 事件从哪来
 *
 * 订阅全局 `eventBus` 的 `'event'`（`emitServerEvent` 是 chat-turn / ACP / 容器的共同出口）。
 *
 * ## 三个必须处理的细节
 *
 * 1. **同步事件、异步分发**：事件先入队，按工作区分发队列串行执行；
 * 2. **同一工作区串行**：保证 `started → confirm → resolved → finished` 的顺序；
 * 3. **监听器抛错隔离**：走 `emitSafe`，一个通知插件写坏不能影响别的插件。
 */
import { withPluginCallContext, type PluginCallContext } from '@fizz/plugin'
import { appLog } from '@fizz/workspace'
import type { ServerEvent } from '@fizz/agent/event-types'
import {
  conversationHookDispatch,
  type ConversationHookWorkspace
} from './conversation-hook-events'
import { activates, discoverServerPlugins } from './plugin-roots'
import { getPluginRuntime, invalidatePluginRuntime } from './plugin-runtime'
import { domain, eventBus } from './state'

interface QueuedHook {
  hook: string
  payload: unknown
  workspaceName?: string
  workspacePath?: string
}

interface Lane {
  events: QueuedHook[]
  task: Promise<void> | null
}

interface Registry {
  started: boolean
  listener?: (event: ServerEvent) => void
  /** key = workspaceId（'' = 没有工作区的会话） */
  lanes: Map<string, Lane>
}

const GLOBAL_KEY = '__FIZZ_CONVERSATION_HOOKS__'

/** 宿主注册表挂 globalThis：与 `state.ts` 同一理由（跨加载器只能有一份） */
function registry(): Registry {
  const holder = globalThis as Record<string, unknown>
  const existing = holder[GLOBAL_KEY] as Registry | undefined
  if (existing) return existing
  const state: Registry = { started: false, lanes: new Map() }
  holder[GLOBAL_KEY] = state
  return state
}

function workspaceFor(event: ServerEvent): ConversationHookWorkspace | undefined {
  if (!('conversationId' in event)) return undefined
  const conversation = domain.getConversation(event.conversationId)
  if (!conversation) return undefined
  const workspace = domain.getWorkspace(conversation.workspaceId)
  if (!workspace) return undefined
  return {
    id: workspace.id,
    name: workspace.name,
    ...(!workspace.remote && workspace.path ? { path: workspace.path } : {})
  }
}

function callContextOf(item: QueuedHook): PluginCallContext {
  const language = domain.getLanguage() === 'en' ? 'en' : 'zh'
  if (!item.workspacePath && !item.workspaceName) return { language }
  return {
    language,
    workspace: {
      path: item.workspacePath ?? '',
      ...(item.workspaceName ? { name: item.workspaceName } : {})
    }
  }
}

async function drain(key: string, lane: Lane): Promise<void> {
  while (lane.events.length) {
    const batch = lane.events.splice(0)
    let descriptors
    try {
      descriptors = (await discoverServerPlugins()).filter((item) => activates(item, 'onConversation'))
    } catch (err) {
      appLog.warn(
        'plugin',
        `会话钩子发现插件失败，丢弃 ${batch.length} 个事件`,
        [key ? `工作区：${key}` : '没有工作区', err instanceof Error ? err.message : String(err)].join('\n')
      )
      continue
    }
    for (const item of batch) {
      await withPluginCallContext(callContextOf(item), async () => {
        for (const descriptor of descriptors) {
          try {
            const runtime = await getPluginRuntime(descriptor)
            if (runtime.fork.ctx.disposed) continue
            // emitSafe：单个监听器抛错只记日志，不影响同批的其它插件
            runtime.hooks.emitSafe(item.hook, item.payload)
          } catch (err) {
            appLog.warn(
              'plugin',
              `会话钩子插件分发失败（已跳过）：${descriptor.id}`,
              err instanceof Error ? err.stack ?? err.message : String(err)
            )
          }
        }
      })
    }
  }
}

function enqueue(dispatch: ReturnType<typeof conversationHookDispatch>): void {
  if (!dispatch) return
  const state = registry()
  const key = dispatch.workspaceId
  let lane = state.lanes.get(key)
  if (!lane) {
    lane = { events: [], task: null }
    state.lanes.set(key, lane)
  }
  const payloadName =
    dispatch.payload && typeof dispatch.payload === 'object' && 'workspaceName' in dispatch.payload
      ? (dispatch.payload as { workspaceName?: string }).workspaceName
      : undefined
  lane.events.push({
    hook: dispatch.hook,
    payload: dispatch.payload,
    ...(payloadName ? { workspaceName: payloadName } : {}),
    ...(dispatch.workspacePath ? { workspacePath: dispatch.workspacePath } : {})
  })
  if (!lane.task) {
    lane.task = drain(key, lane).finally(() => {
      lane.task = null
      if (!lane.events.length && state.lanes.get(key) === lane) state.lanes.delete(key)
    })
  }
}

/** 启动：订阅全局事件总线（幂等）。由 `background.ts` 在服务启动时调。 */
export function startConversationHooks(): void {
  const state = registry()
  if (state.started) return
  state.started = true
  const listener = (event: ServerEvent): void => {
    try {
      const workspace = workspaceFor(event)
      enqueue(conversationHookDispatch(event, workspace))
    } catch (err) {
      appLog.warn(
        'plugin',
        '会话事件分发失败（本次跳过）',
        err instanceof Error ? err.stack ?? err.message : String(err)
      )
    }
  }
  state.listener = listener
  eventBus.on('event', listener)
}

/** 停止：退订并清空分发队列（退出 / 桌面端停后端时调，幂等）。 */
export async function stopConversationHooks(): Promise<void> {
  const state = registry()
  if (state.listener) {
    eventBus.off('event', state.listener)
    state.listener = undefined
  }
  state.started = false
  state.lanes.clear()
}

/**
 * 作废插件运行时（保留旧签名：参数已无意义，插件不再按工作区区分）。
 *
 * 安装 / 卸载 / 启停 / 保存设置后主动调一下，让监听器随全局 runtime 一起重建。
 */
export async function invalidateConversationHooks(_workspaceId?: string): Promise<void> {
  await invalidatePluginRuntime()
}
