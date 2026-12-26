/**
 * 待办清单插件的前端半：工具卡渲染扩展（`tools.todowrite`）。
 *
 * 模型每改写一次清单，就多一张独立的计划快照卡（`standalone: true`，不进过程分组），
 * 用户能看到计划随执行推进而演变。宿主只提供折叠外壳与头部，清单内容、摘要与标题
 * 都归本插件 —— 宿主不再认识 `todowrite` 这个工具名。
 *
 * 在仓库根目录跑 `node scripts/build-plugin-client.mjs plugins/todowrite` 生成 `client.js`。
 */
import { Circle, CircleCheck, CircleDot, CircleX } from 'lucide-react'
import {
  Trace,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle
} from '@fizz/ui/trace'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

export const messages = {
  zh: {
    '执行计划': '执行计划',
    '（待办清单已清空）': '（待办清单已清空）',
    '高优先级': '高优先级',
    '中优先级': '中优先级',
    '低优先级': '低优先级',
    '待办': '待办',
    '进行中': '进行中',
    '已完成': '已完成',
    '已取消': '已取消'
  },
  en: {
    '执行计划': 'Plan',
    '（待办清单已清空）': '(Todo list cleared)',
    '高优先级': 'High priority',
    '中优先级': 'Medium priority',
    '低优先级': 'Low priority',
    '待办': 'Pending',
    '进行中': 'In progress',
    '已完成': 'Done',
    '已取消': 'Canceled'
  }
} as const

interface ToolViewI18n {
  language: 'zh' | 'en'
  t: (key: string, vars?: Record<string, string | number>) => string
}

interface ToolViewContext {
  pluginId: string
  toolName: string
  input: unknown
  output: unknown
  isError: boolean
  live: boolean
  turnDone: boolean
  i18n: ToolViewI18n
}

interface TodoItem {
  content: string
  status: string
  priority?: string
}

/** 与工具服务端返回一致：优先用结果数组，还在跑时退回入参里的 todos */
function todoItemsOf(input: unknown, output: unknown): TodoItem[] {
  const fromInput = (input as { todos?: unknown } | null | undefined)?.todos
  const src = Array.isArray(output) ? output : fromInput
  if (!Array.isArray(src)) return []
  return src.flatMap((raw): TodoItem[] => {
    if (!raw || typeof raw !== 'object') return []
    const item = raw as { content?: unknown; status?: unknown; priority?: unknown }
    if (typeof item.content !== 'string') return []
    return [
      {
        content: item.content,
        status: typeof item.status === 'string' ? item.status : 'pending',
        ...(typeof item.priority === 'string' ? { priority: item.priority } : {})
      }
    ]
  })
}

function todoProgress(items: readonly TodoItem[]) {
  return {
    total: items.length,
    completed: items.filter((item) => item.status === 'completed').length,
    inProgress: items.filter((item) => item.status === 'in_progress').length
  }
}

/** 无需 hooks 的纯渲染：条目 / 进度 / 语言都由宿主当前上下文传入 */
function PlanSteps({ items, live, i18n }: { items: TodoItem[]; live: boolean; i18n: ToolViewI18n }) {
  const t = i18n.t
  const priority: Record<string, string> = {
    high: t('高优先级'),
    medium: t('中优先级'),
    low: t('低优先级')
  }
  const labels: Record<string, string> = {
    pending: t('待办'),
    in_progress: t('进行中'),
    completed: t('已完成'),
    cancelled: t('已取消')
  }
  if (!items.length) {
    return (
      <div className="mt-2 rounded-md bg-muted px-2 py-1.5 text-xs text-muted-foreground">
        {t('（待办清单已清空）')}
      </div>
    )
  }
  return (
    <Trace role="list" className="mt-2">
      {items.map(({ content, status, priority: level }, i) => {
        const Icon =
          status === 'completed'
            ? CircleCheck
            : status === 'in_progress'
              ? CircleDot
              : status === 'cancelled'
                ? CircleX
                : Circle
        return (
          <TraceLine
            role="listitem"
            key={i}
            className="items-start"
            status={status === 'pending' ? 'pending' : live && status === 'in_progress' ? 'running' : undefined}
          >
            <TraceIcon className="mt-0.5">
              <Icon />
            </TraceIcon>
            <span className="sr-only">{labels[status] ?? status} </span>
            <TraceTitle
              className={cn(
                'whitespace-normal break-words',
                status === 'cancelled' && 'line-through'
              )}
            >
              {content}
            </TraceTitle>
            {level && <TraceDescription className="text-xs">{priority[level] ?? level}</TraceDescription>}
          </TraceLine>
        )
      })}
    </Trace>
  )
}

export const tools = {
  todowrite: {
    /** 每次写入都是当时的计划快照：独立展示，不折进过程分组（历史快照也不播动画） */
    standalone: true,
    title: (ctx: ToolViewContext) => ctx.i18n.t('执行计划'),
    summary: (ctx: ToolViewContext) => {
      const items = todoItemsOf(ctx.input, ctx.output)
      if (!items.length) return undefined
      return `${todoProgress(items).completed}/${items.length} tasks`
    },
    render: (ctx: ToolViewContext) => {
      const items = todoItemsOf(ctx.input, ctx.output)
      return <PlanSteps items={items} live={ctx.live} i18n={ctx.i18n} />
    }
  }
}

/** 无自定义界面面：满足宿主 bundle 契约的占位 render */
export function render() {
  return null
}
