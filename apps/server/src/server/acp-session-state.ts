/**
 * ACP 会话运行态（Session Modes / 思考档）的**刷新合并规则**。
 *
 * 会话里记的 `current` 是**用户意图**，不是 agent 的运行时状态：`session/new` 与
 * `session/load` 会带上 agent 侧的清单与它自己的当前值，直接覆盖会把用户选的档冲掉
 * （load 之后 agent 常被重置成默认档）。规则（见 spec 4.5.1）：
 *
 * - 未收到完整配置时的 `null` → 保留；完整配置明确缺项 → 清除旧档位；
 * - 清单 / 候选项用 agent 报的覆盖；
 * - `current` 仍是用户意图：它还在新清单里就保留，否则回落成 agent 报的当前值。
 */
import type {
  AcpConfigOptionState,
  AcpConfigOptionsState,
  AcpModesState,
  AcpThoughtLevelState,
} from '@fizz/contracts/types'
import { getAcpSessionSnapshot, setAcpSessionConfigListener } from '@fizz/acp'
import { domain } from '@/lib/server/state'

/** 合并 Session Modes 快照（保留用户选的档，见文件头规则） */
export function mergeAcpModes(
  prev: AcpModesState | undefined,
  incoming: AcpModesState | null,
  configOptionsKnown = false
): AcpModesState | undefined {
  // Session Modes 与 configOptions 是两条通道，完整配置只能明确移除后者。
  if (!incoming) return configOptionsKnown && prev?.configId ? undefined : prev
  const current =
    prev?.current && incoming.available.some((m) => m.id === prev.current)
      ? prev.current
      : incoming.current
  // configId 表示「这条模式走 configOptions 通道」（opencode），必须跟着 incoming 一起换；
  // name 同理（同一列里要显示 agent 的原名，不能沿用旧通道的名字）
  return {
    available: incoming.available,
    current,
    ...(incoming.configId ? { configId: incoming.configId } : {}),
    ...(incoming.name ? { name: incoming.name } : {})
  }
}

/** 合并思考档快照（同上） */
export function mergeAcpThoughtLevel(
  prev: AcpThoughtLevelState | undefined,
  incoming: AcpThoughtLevelState | null,
  configOptionsKnown = false
): AcpThoughtLevelState | undefined {
  if (!incoming) return configOptionsKnown ? undefined : prev
  const current =
    prev?.current && incoming.options.some((o) => o.value === prev.current)
      ? prev.current
      : incoming.current
  return {
    configId: incoming.configId,
    current,
    options: incoming.options,
    ...(incoming.name ? { name: incoming.name } : {})
  }
}

/**
 * 合并「其它 configOptions」快照（permission mode / sandbox / multitask 这类）。
 *
 * 规则与上面两条一致：清单用 agent 报的覆盖，`current` 保留用户意图 —— 同一个 configId
 * 上用户选过的值只要仍在新候选里就留下（agent 的默认值不能把用户的选择冲掉）；
 * 值失效（换了模型 / agent 更新过）才回落成 agent 报的当前值。
 */
export function mergeAcpOptions(
  prev: AcpConfigOptionsState | undefined,
  incoming: AcpConfigOptionState[] | null,
  configOptionsKnown = false
): AcpConfigOptionsState | undefined {
  if (!incoming || incoming.length === 0) return configOptionsKnown ? undefined : prev
  const prevByConfig = new Map((prev?.options ?? []).map((option) => [option.configId, option]))
  const options = incoming.map((option) => {
    const old = prevByConfig.get(option.configId)
    if (!old || old.kind !== option.kind) return option
    if (option.kind === 'boolean') {
      return typeof old.current === 'boolean' ? { ...option, current: old.current } : option
    }
    return typeof old.current === 'string' &&
      option.options.some((choice) => choice.value === old.current)
      ? { ...option, current: old.current }
      : option
  })
  return { options }
}

/**
 * 把当前 entry 的运行态刷新进会话配置（保留用户意图）。
 *
 * 用在两个时机：打开会话（`session/load` 回放后）与每轮 `session/new` / `session/load`
 * 之后。进程不在（没有 entry）时什么都不做 —— 会话里已有的值保持不变。
 * 标脏由 `domain` 的 `store.mutate` 自动完成（`STORE_KEYS` 含 `conversations`），无需手动。
 */
export function refreshAcpSessionState(conversationId: string, agentId: string): void {
  const snap = getAcpSessionSnapshot(agentId, conversationId)
  if (!snap) return
  const conversation = domain.getConversation(conversationId)
  if (conversation?.backend !== 'acp' || conversation.configId !== agentId) return
  setAcpSessionConfigListener(agentId, conversationId, () => refreshAcpSessionState(conversationId, agentId))
  const acpModes = mergeAcpModes(conversation.acpModes, snap.modes, snap.configOptionsKnown)
  const acpThoughtLevel = mergeAcpThoughtLevel(conversation.acpThoughtLevel, snap.thoughtLevel, snap.configOptionsKnown)
  const acpOptions = mergeAcpOptions(conversation.acpOptions, snap.options, snap.configOptionsKnown)
  domain.setAcpSessionState(conversationId, {
    ...(acpModes || conversation.acpModes ? { acpModes: acpModes ?? null } : {}),
    ...(acpThoughtLevel || conversation.acpThoughtLevel ? { acpThoughtLevel: acpThoughtLevel ?? null } : {}),
    ...(acpOptions || conversation.acpOptions ? { acpOptions: acpOptions ?? null } : {})
  })
}
