/**
 * 插件设置项的 schema 定义与静态校验。
 *
 * 设置项**只在 `plugin.json` 的 `settings` 数组里静态声明**，不再通过运行时代码
 * （`ctx.ui.setting`）注册：宿主读取 `plugin.json` 就能渲染设置表单，不需要执行插件代码，
 * 停用 / 安全模式 / 源码不可读时也能展示。
 *
 * ## 设置项的值（`value`）住在宿主，不在插件
 *
 * 插件声明 schema，**值由设置页填、服务端存**，挂载时作为 `apply(ctx, config)` 的第二个
 * 参数交给插件：
 *
 * ```json
 * "settings": [{ "id": "token", "title": "API 令牌", "type": "string", "secret": true }]
 * ```
 * ```ts
 * // apply 里：
 * const token = config?.token
 * ```
 *
 * 约定：**设置项的 `id` 就是 config 里的键名**。生效优先级
 * = `plugins.yml` 的 config < 设置页里存的值（界面上显式改过的更新）；
 * 环境变量仍在插件自己手里兜底（容器 / 无界面部署用得上）。
 *
 * 密钥项（`secret: true`）：值**不回传浏览器**（GET 只给 `hasValue`，与模型配置的
 * `hasApiKey` 同款），落盘经 `SecretBox` 加密 —— 明文只在进程内存里存在。
 * `keyvalue` 也可标 `secret`：整张表按 JSON 加密，视图只回传键名（值留空表示保持原值）。
 */

export type UiSettingType =
  | 'boolean'
  | 'string'
  | 'number'
  | 'select'
  | 'multiselect'
  | 'range'
  | 'color'
  | 'path'
  | 'datetime'
  | 'json'
  | 'keyvalue'
  | 'action'

/**
 * 插件设置项的值（JSON 可表示）：既有标量，也支持 `multiselect` 的字符串数组、
 * `json` / `keyvalue` 的对象。
 *
 * 顶层 `null` 只出现在保存接口的补丁里（= 清空该项），落盘数据里不会出现。
 */
export type PluginSettingValue =
  | string
  | number
  | boolean
  | null
  | PluginSettingValue[]
  | { [key: string]: PluginSettingValue }

/** 判一个不可信的值是否是可落盘的 JSON 值（数字必须有限、对象必须是普通映射） */
export function isPluginSettingValue(value: unknown): value is PluginSettingValue {
  if (value === null) return true
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isPluginSettingValue)
  if (typeof value !== 'object') return false
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return false
  return Object.values(value as Record<string, unknown>).every(isPluginSettingValue)
}

/** 设置项联动显示规则：依赖项当前值与 `equals` 相同（省略 `equals` 时要求为真值）才显示 */
export interface UiSettingDependsOn {
  /** 同插件里另一个设置项的 id */
  id: string
  /** 期望值；省略 = 依赖项当前值为真值（非空字符串 / 非 0 数字 / true / 非空数组或对象） */
  equals?: PluginSettingValue
}

export interface UiSettingItem {
  /** 设置项 id —— **同时是 config 里的键名**（插件用 `config[id]` 读它） */
  id: string
  title: string
  description?: string
  type: UiSettingType
  default?: PluginSettingValue
  /** `type === 'select'` / `multiselect` 时的候选 */
  options?: { label: string; value: string }[]
  /** 密钥项：值不回传浏览器、落盘加密（见文件头）；仅 `string` / `select` / `keyvalue` 可用 */
  secret?: boolean
  /** 输入框占位提示（`string` / `number` / `range` / `path` / `json` / `keyvalue` 用） */
  placeholder?: string
  /**
   * `type === 'number'` / `range` 的取值范围与整数约束：设置页失焦时与保存接口都会校验，
   * 不合法当场报错，不等到插件运行时才炸（如任务预算非法）。`range` 必须同时给 `min` / `max`。
   */
  min?: number
  max?: number
  integer?: boolean
  /** `number` / `range` 的步长；不传时 `integer` 为 1，否则交给前端按 `any` 处理 */
  step?: number
  /**
   * 多行文本（仅 `type === 'string'`）：前端渲染成 textarea，回车是换行、失焦才提交。
   * 系统提示词 / 模板这类整段文本用它；普通短串（URL / token）不要开。
   */
  multiline?: boolean
  /** `type === 'path'` 的语义：`file`（默认）/ `directory`（桌面端可调系统目录选择框） */
  pathKind?: 'file' | 'directory'
  /** `type === 'action'` 要调用的插件 RPC 方法名（`ctx.rpc.handle` 注册的名字） */
  action?: string
  /** `type === 'action'` 按钮文案；缺省用 `title` */
  actionLabel?: string
  /** 联动显示规则：不满足时整行隐藏（依赖项值变化后实时更新） */
  dependsOn?: UiSettingDependsOn
  /**
   * 设置页里的分组标题（可选）。宿主会把同名的设置项收进同一张子页，根页只列
   * 「分组名 + 项数」；不写时归入「常规设置」。只影响界面分组，不影响值存储。
   */
  section?: string
}

/**
 * 一个插件声明的 UI 汇总（按插件 id 归集，见 loader 的 `inspectPluginUi`）。
 *
 * 这里只有 schema，没有「当前值」—— 值住在宿主的存储里，发往前端时由服务端把
 * 当前值挂上去（见 `PluginUiView`）。
 */
export interface PluginUiDeclaration {
  settings: UiSettingItem[]
}

/**
 * 发给前端的一个设置项：schema + 当前值。
 *
 * - 非密钥项：`value` 是已保存的值（没设过就没有这个字段，前端回落到 `default` / 占位提示）；
 * - 密钥项：**只给 `hasValue`**，明文绝不出网（同模型配置的 `hasApiKey`）。
 */
export interface PluginSettingView extends UiSettingItem {
  value?: PluginSettingValue
  hasValue?: boolean
}

/** 发给前端的插件 UI：schema + 当前值（**不含任何函数**） */
export interface PluginUiView {
  settings: PluginSettingView[]
}

/** `POST /api/plugins/config` 的请求体 */
export interface PluginConfigInput {
  /** 插件 id（= 入口文件绝对路径，与 `GET /api/plugins` 里的一致） */
  id: string
  /**
   * 要写的设置项（**增量**：只写这里出现的键）。
   *
   * `null` = 清空该项；密钥项传空串 = **不改**（界面上留空表示「保持原值」，因为明文
   * 根本不在浏览器手里，没法回传）。没声明过的键会被服务端丢掉。
   */
  values: Record<string, PluginSettingValue | null>
}

const SETTING_TYPES = new Set<UiSettingType>([
  'boolean',
  'string',
  'number',
  'select',
  'multiselect',
  'range',
  'color',
  'path',
  'datetime',
  'json',
  'keyvalue',
  'action'
])

/**
 * 校验一条静态设置声明；形状不对**当场抛错**（manifest 校验期大声报错，好过用户对着
 * 一个空白的设置项猜）：缺 id / type 不认识 / select 没给候选都会在这里被拦下。
 */
export function validateSettingItem(raw: unknown): UiSettingItem {
  const item = raw as Partial<UiSettingItem> | null | undefined
  if (!item || typeof item !== 'object' || !item.id || typeof item.id !== 'string' || /\s/.test(item.id)) {
    throw new Error('设置项需要一个非空、不含空白的 id（它同时是 config 里的键名）')
  }
  if (!SETTING_TYPES.has(item.type as UiSettingType)) {
    throw new Error(
      `设置项「${item.id}」的 type 不认识：${String(item.type)}（只能是 ${[...SETTING_TYPES].join(' / ')}）`
    )
  }
  if ((item.type === 'select' || item.type === 'multiselect') && (!Array.isArray(item.options) || item.options.length === 0)) {
    throw new Error(`设置项「${item.id}」是 ${item.type}，但没有给 options`)
  }
  if (item.secret && item.type !== 'string' && item.type !== 'select' && item.type !== 'keyvalue') {
    throw new Error(`设置项「${item.id}」的 secret 只支持 string / select / keyvalue（当前是 ${item.type}）`)
  }
  if (item.type === 'number' || item.type === 'range') {
    if (item.min !== undefined && !Number.isFinite(item.min)) {
      throw new Error(`设置项「${item.id}」的 min 必须是有限数字`)
    }
    if (item.max !== undefined && !Number.isFinite(item.max)) {
      throw new Error(`设置项「${item.id}」的 max 必须是有限数字`)
    }
    if (item.min !== undefined && item.max !== undefined && item.min > item.max) {
      throw new Error(`设置项「${item.id}」的 min 不能大于 max`)
    }
    if (item.step !== undefined && (!Number.isFinite(item.step) || item.step <= 0)) {
      throw new Error(`设置项「${item.id}」的 step 必须是大于 0 的有限数字`)
    }
    if (item.type === 'range' && (item.min === undefined || item.max === undefined)) {
      throw new Error(`设置项「${item.id}」是 range，必须同时给 min / max`)
    }
    if (item.type === 'range' && item.min === item.max) {
      throw new Error(`设置项「${item.id}」的 min 不能等于 max`)
    }
  }
  if (item.type === 'action' && (!item.action || typeof item.action !== 'string' || !item.action.trim())) {
    throw new Error(`设置项「${item.id}」是 action，但没有给 action（要调用的 RPC 方法名）`)
  }
  if (item.section !== undefined && (typeof item.section !== 'string' || !item.section.trim())) {
    throw new Error(`设置项「${item.id}」的 section 必须是非空字符串`)
  }
  if (item.dependsOn) {
    if (typeof item.dependsOn.id !== 'string' || !item.dependsOn.id || /\s/.test(item.dependsOn.id)) {
      throw new Error(`设置项「${item.id}」的 dependsOn.id 不合法`)
    }
    if (item.dependsOn.id === item.id) {
      throw new Error(`设置项「${item.id}」的 dependsOn 不能指向自己`)
    }
  }
  return item as UiSettingItem
}

/** 校验整份静态设置声明；重复 id 后者覆盖前者（与原先 Map 行为一致）。 */
export function validateSettingItems(items: readonly unknown[]): UiSettingItem[] {
  const byId = new Map<string, UiSettingItem>()
  for (const raw of items) {
    const item = validateSettingItem(raw)
    byId.set(item.id, item)
  }
  return [...byId.values()]
}
