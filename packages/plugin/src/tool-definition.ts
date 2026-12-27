/** Fizz 工具的业务声明。参数直接是 Pi 使用的 JSON Schema；Zod 只用于作者侧校验与转换。
 * 宿主执行壳负责权限、插件 hooks 与工作区路由，Pi 负责工具调度与协议。
 */
import { z } from 'zod'
import type { Message } from '@earendil-works/pi-ai'

export type ToolParameters = Record<string, unknown>
export interface ToolExecutionOptions {
  toolCallId: string
  abortSignal?: AbortSignal
  messages: Message[]
  context?: unknown
}
export interface WorkspaceTool<I = any> {
  description?: string | ((options: { context?: unknown }) => string)
  parameters: ToolParameters
  execute?: (input: I, options: ToolExecutionOptions) => unknown | Promise<unknown>
  metadata?: Record<string, unknown>
  deferLoading?: boolean
}
export type ToolSet = Record<string, WorkspaceTool>

export function defineTool<S extends z.ZodType>(definition: {
  description?: WorkspaceTool['description']
  parameters: S
  execute: (input: z.output<S>, options: ToolExecutionOptions) => unknown | Promise<unknown>
  metadata?: Record<string, unknown>
  deferLoading?: boolean
}): WorkspaceTool<z.output<S>>
export function defineTool<I = Record<string, unknown>>(definition: {
  description?: WorkspaceTool['description']
  parameters: ToolParameters
  execute: (input: I, options: ToolExecutionOptions) => unknown | Promise<unknown>
  metadata?: Record<string, unknown>
  deferLoading?: boolean
}): WorkspaceTool<I>
export function defineTool(definition: {
  description?: WorkspaceTool['description']
  parameters: z.ZodType | ToolParameters
  execute: (input: any, options: ToolExecutionOptions) => unknown | Promise<unknown>
  metadata?: Record<string, unknown>
  deferLoading?: boolean
}): WorkspaceTool
export function defineTool(definition: {
  description?: WorkspaceTool['description']
  parameters: z.ZodType | ToolParameters
  execute: (input: any, options: ToolExecutionOptions) => unknown | Promise<unknown>
  metadata?: Record<string, unknown>
  deferLoading?: boolean
}): WorkspaceTool {
  const { parameters, execute, ...rest } = definition
  if (parameters instanceof z.ZodType) {
    return { ...rest, parameters: z.toJSONSchema(parameters, { io: 'input', unrepresentable: 'any' }),
      execute: async (input, options) => execute(parameters.parse(input), options) }
  }
  return { ...rest, parameters, execute }
}
