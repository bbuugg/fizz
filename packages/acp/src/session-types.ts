/** ACP 会话状态快照类型：上下文占用、模式、思考档与通用配置项。 */

/** ACP agent 上报的上下文占用快照（`session/update` 的 `usage_update`：used / size） */
export interface AcpContextUsage {
  /** 当前躺在上下文里的 tokens */
  used: number
  /** 该 agent 的上下文窗口大小 */
  size: number
  /**
   * `used` 里消息之外的固定开销：系统提示词 + 工具 schema 的估算。
   * 只有内置 agent（内置）会带 —— 外部 ACP agent 的提示词在我们这儿算不出来。
   */
  base?: number
}

/** ACP configOptions 的 mode 候选，名字和语义由 agent 定义。 */
export interface AcpModeOption {
  id: string
  name?: string
  description?: string
}

/**
 * ACP 会话的「模式」快照（落会话配置，见 `AgentConversation.acpModes`）。
 *
 * - 选项语义由 Agent 定义，界面统一叫「模式」，不与客户端权限答复混用；
 * - 只取 `configOptions` 中 `category: 'mode'` 的选择器；
 * - `current` 记的是**用户意图**（用户选的档）而非 agent 的运行时状态 —— 每轮发送前按它下发。
 */
export interface AcpModesState {
  available: AcpModeOption[]
  /** 当前档；null = agent 没给 / 未知 */
  current: string | null
  /** agent 给这个选择器的名字，界面按原名展示。 */
  name?: string
  /** `session/set_config_option` 使用的配置项 id。 */
  configId: string
}

/** ACP configOptions 里的一个下拉项（thought_level 的候选用） */
export interface AcpSelectOption {
  value: string
  name: string
  description?: string
}

/**
 * ACP 会话的思考档（`thought_level` configOption）快照。
 *
 * 下发走 `session/set_config_option`。`current` 同样是**用户意图**。
 */
export interface AcpThoughtLevelState {
  /** 承载它的 config 选项 id（下发时回传） */
  configId: string
  /** agent 给这个选择器的名字（如 "Reasoning effort"）；界面按它显示，不翻译 */
  name?: string
  current: string | null
  options: AcpSelectOption[]
}

/**
 * ACP configOptions 里的一个**通用**配置项（`permission_mode` / `sandbox` / `multitask`
 * 这类语义由 agent 自己定义的项）。
 *
 * 与 `AcpModesState` / `AcpThoughtLevelState` 分开：那两类有固定的界面位置（模式 pill、
 * 思考强度面板）；这里的项只按 agent 给的名字原样列进模型选择器的「选项」列 ——
 * 客户端不猜语义、不替 agent 起中文名，只负责显示与回传。
 *
 * 下发同样走 `session/set_config_option`，`configId` 就是 agent 广告的选项 id。
 */
export interface AcpConfigOptionState {
  /** 承载它的 config 选项 id（下发时回传） */
  configId: string
  /** agent 给的名字（原样展示，不翻译） */
  name: string
  description?: string
  /** select = 下拉；boolean = 开关 */
  kind: 'select' | 'boolean'
  /** 当前值：select 是候选项的 value，boolean 是布尔；null = agent 没给 / 值已失效 */
  current: string | boolean | null
  /** select 的候选；boolean 为空数组 */
  options: AcpSelectOption[]
}

/** ACP 会话的通用配置项快照（见 `AgentConversation.acpOptions`） */
export interface AcpConfigOptionsState {
  options: AcpConfigOptionState[]
}

/**
 * ACP 会话的**权限答复策略**（会话级设置，与内置 agent 的三档 `AiPermissionMode` 分开）。
 *
 * - `confirm`（缺省）：agent 每次发 `session/request_permission` 都转给用户挑（确认卡）；
 * - `allow`：仅自动答复 `allow_once`，没有此选项仍弹确认卡；不自动让 Agent 记住授权。
 *
 * ⚠️ 只在 agent 真的发问时生效：agent 自己的策略若是 `deny`，它根本不发这个请求，
 * 应用层无从放宽。
 */
export type AcpPermissionMode = 'confirm' | 'allow'
