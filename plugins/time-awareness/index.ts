/**
 * 时间感知：宿主提供步骤测量，本插件把时间与临近上限的预算合成同一段尾部上下文。
 * 不改系统提示词、不改工具结果。关闭插件只取消提示，不取消宿主的步数硬限制。
 * 作用于内置 Agent（含容器运行时）；ACP 外部 Agent 没有 step:context 钩子。
 */
interface StepContextInput {
  usedSteps: number
  maxSteps: number
  elapsedMs: number
  previousStep?: {
    durationMs: number
    tools: Array<{ toolCallId: string; toolName: string; durationMs: number; failed: boolean }>
  }
}

/** 延续原预算阈值：总量 15%，夹进 [3, 8]。续跑始终传整轮总量。 */
export function renderStepContext(info: StepContextInput): string {
  const seconds = (ms: number): string => `${(Math.max(0, ms) / 1000).toFixed(1)} s`
  const lines: string[] = []
  if (info.previousStep) {
    lines.push(
      `Previous completed step: ${seconds(info.previousStep.durationMs)}. Turn elapsed: ${seconds(info.elapsedMs)}.`,
      'Wall-clock durations include waiting, not pure model reasoning or CPU time. Parallel tool durations must not be summed.'
    )
    for (const tool of info.previousStep.tools) {
      lines.push(`- ${tool.toolName} [${tool.toolCallId}]: ${seconds(tool.durationMs)}${tool.failed ? ' (failed)' : ''}`)
    }
  }
  const remaining = info.maxSteps - info.usedSteps
  const warnAt = Math.max(3, Math.min(8, Math.ceil(info.maxSteps * 0.15)))
  if (remaining <= warnAt) {
    lines.push(remaining <= 1
      ? `Step budget: This is the **last step** of this turn (${info.usedSteps} / ${info.maxSteps} used). Do not call any more tools — reply in text now: what you finished, what is still open, and what you would do next.`
      : `Step budget: ${info.usedSteps} / ${info.maxSteps} steps used, ${remaining} left. Stop opening new threads: finish what is in hand and land the answer (done / left / next). Do not skip necessary verification. If you cannot finish, say so and let the user decide whether to continue.`)
  }
  return lines.join('\n')
}

/** 与其它磁盘插件一样，不依赖运行时能解析 @fizz/*。 */
interface PluginCtx {
  inject(deps: string[], cb: (ctx: PluginCtx) => void): unknown
  hooks: {
    on(name: string, listener: (info: StepContextInput, next: () => string) => string): unknown
  }
}

export default {
  name: 'time-awareness',
  inject: [],
  apply(ctx: PluginCtx) {
    ctx.inject(['hooks'], (c) => {
      c.hooks.on('step:context', (info, next) => {
        return [next(), renderStepContext(info)].filter(Boolean).join('\n\n')
      })
    })
  }
}
