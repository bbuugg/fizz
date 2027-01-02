/** Fizz 工具的业务声明。参数直接是 Pi 使用的 JSON Schema；Zod 只用于作者侧校验与转换。
 * 宿主执行壳负责权限、插件 hooks 与工作区路由，Pi 负责工具调度与协议。
 */
import { z } from 'zod'
import type { Message } from '@earendil-works/pi-ai'
import type { TSchema } from 'typebox'

/** 参数 schema 直接使用 Pi / TypeBox 的 TSchema（JSON Schema 对象），不再另立一套形状。 */
export type ToolParameters = TSchema
export interface ToolExecutionOptions {
  toolCallId: string
  abortSignal?: AbortSignal
  messages: Message[]
  context?: unknown
}
/** 与 Pi `ToolAnnotations` 同形（不引入 Pi agent 运行时依赖）。 */
export interface ToolAnnotations {
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}
export interface ToolDeclaration {
  /** 工具卡 / Pi 里的可读标签；缺省用工具名 */
  label?: string
  description?: string | ((options: { context?: unknown }) => string)
  parameters: ToolParameters
  /** 对齐 Pi `ToolDefinition` 的提示词字段；Fizz 提示词拼装可按需消费 */
  promptSnippet?: string
  promptGuidelines?: string[]
  annotations?: ToolAnnotations
  executionMode?: 'sequential' | 'parallel'
  metadata?: Record<string, unknown>
  deferLoading?: boolean
}
export interface WorkspaceTool<I = any> extends ToolDeclaration {
  execute?: (input: I, options: ToolExecutionOptions) => unknown | Promise<unknown>
}
export type ToolSet = Record<string, WorkspaceTool>

export function defineTool<S extends z.ZodType>(definition: Omit<ToolDeclaration, 'parameters'> & {
  parameters: S
  execute: (input: z.output<S>, options: ToolExecutionOptions) => unknown | Promise<unknown>
}): WorkspaceTool<z.output<S>>
export function defineTool<I = Record<string, unknown>>(definition: Omit<ToolDeclaration, 'parameters'> & {
  parameters: ToolParameters
  execute: (input: I, options: ToolExecutionOptions) => unknown | Promise<unknown>
}): WorkspaceTool<I>
export function defineTool(definition: Omit<ToolDeclaration, 'parameters'> & {
  parameters: z.ZodType | ToolParameters
  execute: (input: any, options: ToolExecutionOptions) => unknown | Promise<unknown>
}): WorkspaceTool
export function defineTool(definition: Omit<ToolDeclaration, 'parameters'> & {
  parameters: z.ZodType | ToolParameters
  execute: (input: any, options: ToolExecutionOptions) => unknown | Promise<unknown>
}): WorkspaceTool {
  const { parameters, execute, ...rest } = definition
  if (parameters instanceof z.ZodType) {
    // 作者侧 Zod 仍是权威：JSON Schema 给 Pi 校验/调度，宿主执行前再 parse 一次保留
    // 默认值、转换与 JSON Schema 表达不了的细化校验。
    return { ...rest, parameters: z.toJSONSchema(parameters, { io: 'input', unrepresentable: 'any' }) as unknown as TSchema,
      execute: async (input, options) => execute(parameters.parse(input), options) }
  }
  return { ...rest, parameters: parameters as TSchema, execute }
}
