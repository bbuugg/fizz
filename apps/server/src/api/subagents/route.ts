/**
 * 子任务（subagent）路由：用户启停设置 + 内置覆盖 + 子任务模型。**默认全关**
 * （见 contracts 的 SubagentSettings）。
 *
 * 与 skills 路由的关系：技能内容是磁盘上的 SKILL.md，这里只是「用户选了哪几个」——
 * 内置 subagent 的**定义**（工具白名单 / 指令 / 步数）在 `packages/agent/src/subagents.ts`，
 * 磁盘上存 enabled 清单、可选的模型偏好，以及用户对内置项的覆盖（`overrides`）。
 *
 * 内置定义的真源在 `@fizz/agent`，渲染端不能依赖它，所以这里把「内置规格 + 用户覆盖」
 * 合成 `builtin` 视图随响应下发（设置页直接渲染 / 编辑）。
 *
 * 启用了并不意味着一定派活：父模型得自己判断「这活该派出去」。所以这里只做幂等读写，
 * 不做「本轮是否派过」的状态机。
 */
import { domain } from '@/lib/server/state'
import { parseJsonBody } from '@/app/api/_lib/auth'
import { SUBAGENT_SPECS } from '@fizz/agent'
import {
  BUILTIN_SUBAGENT_IDS,
  SUBAGENT_TOOL_KEYS,
  normalizeSubagentSettings,
  type BuiltinSubagentView,
  type SubagentDefinition,
  type SubagentId,
  type SubagentModelRef,
  type SubagentSettings
} from '@fizz/contracts/types'

/**
 * 内置子智能体的生效视图：规格默认值 + 用户覆盖。
 *
 * 工具列表是**生效值**：没覆盖时是规格默认白名单，覆盖后严格按覆盖来（允许为空）。
 */
function builtinViews(settings: SubagentSettings): BuiltinSubagentView[] {
  return BUILTIN_SUBAGENT_IDS.map((id) => {
    const spec = SUBAGENT_SPECS[id]
    const override = settings.overrides?.[id]
    const instructions = override?.instructions ?? spec.instructions
    const tools = override ? override.tools : spec.includeTools
    const picked = new Set(tools)
    return {
      id,
      name: override?.name ?? spec.name,
      description: override?.description ?? spec.description,
      ...(instructions ? { instructions } : {}),
      tools: SUBAGENT_TOOL_KEYS.filter((key) => picked.has(key)),
      overridden: override !== undefined
    }
  })
}

export async function GET() {
  const subagents = domain.getSubagentSettings()
  return Response.json({ subagents, builtin: builtinViews(subagents) })
}

export async function POST(request: Request) {
  const body = await parseJsonBody<{
    enabled?: SubagentId[]
    /** 自定义子智能体：**整份替换**（增删改都由前端算好新数组再传） */
    definitions?: SubagentDefinition[]
    /** 内置子智能体覆盖：**整份替换**（`{}` = 全部恢复系统默认） */
    overrides?: Partial<Record<SubagentId, SubagentDefinition>>
    modelConfigId?: string | null
    modelId?: string | null
    /** 每个子智能体自己的模型：**整份替换**（缺 id = 该子任务回到兜底模型） */
    models?: Partial<Record<SubagentId, SubagentModelRef>>
    maxSteps?: Partial<Record<SubagentId, number>>
  }>(request)
  // 归一化在这里也过一次：HTTP 请求体是不可信输入，非法 id / 空串 / 越界步数直接收敛。
  // ⚠️ 缺字段 = 保留 —— 启停开关只传 enabled，不能顺手把已选的模型清掉。
  const normalized = normalizeSubagentSettings(body ?? {})
  const patch = {
    ...(body?.enabled !== undefined ? { enabled: normalized.enabled } : {}),
    ...('modelConfigId' in (body ?? {}) ? { modelConfigId: normalized.modelConfigId ?? null } : {}),
    ...('modelId' in (body ?? {}) ? { modelId: normalized.modelId ?? null } : {}),
    // 步数**整体替换**（与 enabled 同口径）：传 `{}` 就是全部回到默认值。
    // 这里给原值而不是 normalized：`{}` 经归一化会变成 undefined，会被下游当成「保留」。
    // 每个子智能体的模型同样整份替换（同上：给原值，`{}` 才能清空）
    ...(body?.models !== undefined ? { models: body.models } : {}),
    ...(body?.maxSteps !== undefined ? { maxSteps: body.maxSteps } : {}),
    // 定义同样整份替换；归一化里的 id / 工具 / 长度校验不通过时那一条会被丢掉
    ...(body?.definitions !== undefined ? { definitions: body.definitions } : {}),
    // 内置覆盖同样整份替换：`{}` 就是全部恢复系统默认（归一化负责丢掉非法 id / 坏条目）
    ...(body?.overrides !== undefined ? { overrides: body.overrides } : {})
  }
  const subagents = domain.saveSubagentSettings(patch)
  return Response.json({ subagents, builtin: builtinViews(subagents) })
}
