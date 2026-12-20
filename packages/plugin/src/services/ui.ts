/**
 * 插件 UI 声明表：`ctx.ui` 的实体。**插件往界面里塞东西的唯一入口（轻服务）。**
 *
 * 三件事：
 * 1. **设置项** `setting()` —— 设置 →「插件」里的可编辑表单；
 * 2. **图标** `icon()` —— 「插件」侧栏里这一行的图标（`plugin.json` 的 `icon` 优先）；
 * 3. **自定义界面** —— 不走这里：插件界面只有**前端半**一条路（`plugin.json` 的
 *    `client.entry` + `client.surfaces`，见 `skills/create-fizz-plugin/SKILL.md`）。
 *
 * 早先的「服务端 `render()` 返回块（`UiBlock`）」已整体移除；老插件调用 `ctx.ui.view`
 * 会在这里拿到一条明确的迁移报错，而不是 `is not a function`。
 *
 * ## 设置项的值（`value`）住在宿主，不在插件
 *
 * 插件声明 schema，**值由设置页填、服务端存**，挂载时作为 `apply(ctx, config)` 的第二个
 * 参数交给插件：
 *
 * ```ts
 * ctx.ui.setting({ id: 'token', title: 'API 令牌', type: 'string', secret: true })
 * // apply 里：
 * const token = config?.token ?? process.env.MY_TOKEN
 * ```
 *
 * 约定：**设置项的 `id` 就是 config 里的键名**。生效优先级
 * = `plugins.yml` 的 config < 设置页里存的值（界面上显式改过的更新）；
 * 环境变量仍在插件自己手里兜底（容器 / 无界面部署用得上）。
 *
 * 密钥项（`secret: true`）：值**不回传浏览器**（GET 只给 `hasValue`，与模型配置的
 * `hasApiKey` 同款），落盘经 `SecretBox` 加密 —— 明文只在进程内存里存在。
 */
import { Service } from '../service'
import type { Context } from '../context'
import type { Dispose } from '../types'

export type UiSettingType = 'boolean' | 'string' | 'number' | 'select'

export interface UiSettingItem {
  /** 设置项 id —— **同时是 config 里的键名**（插件用 `config[id]` 读它） */
  id: string
  title: string
  description?: string
  type: UiSettingType
  default?: unknown
  /** `type === 'select'` 时的候选 */
  options?: { label: string; value: string }[]
  /** 密钥项：值不回传浏览器、落盘加密（见文件头） */
  secret?: boolean
  /** 输入框占位提示（`string` / `number` 用） */
  placeholder?: string
  /**
   * `type === 'number'` 的取值范围与整数约束：设置页失焦时与保存接口都会校验，
   * 不合法当场报错，不等到插件运行时才炸（如任务预算非法）。
   */
  min?: number
  max?: number
  integer?: boolean
  /**
   * 多行文本（仅 `type === 'string'`）：前端渲染成 textarea，回车是换行、失焦才提交。
   * 系统提示词 / 模板这类整段文本用它；普通短串（URL / token）不要开。
   */
  multiline?: boolean
}

/**
 * 插件图标允许的形状：**`data:image/*` 的 data URI**。
 *
 * 为什么只收 data URI：
 * - **不收远程 URL** —— 渲染端可能跑在 file:// / 自定义协议下（桌面端），外链图片要靠 CSP
 *   放行，而且列表一打开就往外发请求（隐私 + 离线不可用）；
 * - **不收裸 SVG 源码** —— 本仓库的硬规矩是「SVG 一律经 `<img>` 渲染，绝不注入 DOM」，
 *   收源码就等于给插件一个往界面注入标记的口子。包成 data URI 后前端只当图片源用。
 */
const ICON_RE = /^data:image\/[a-z0-9.+-]+[;,]/i
/** 图标大小上限（data URI 形态）：够放一个 96×96 的 PNG，又不至于让列表拖成几兆 */
const MAX_ICON_CHARS = 96 * 1024

/**
 * 一个插件声明的 UI 汇总（按插件 id 归集，见 loader 的 `inspectPluginUi`）。
 *
 * 这里只有 schema，没有「当前值」—— 值住在宿主的存储里，发往前端时由服务端把
 * 当前值挂上去（见 `PluginUiView`）。
 */
export interface PluginUiDeclaration {
  settings: UiSettingItem[]
  /** 插件图标（`data:image/*` data URI）；没声明 = 列表里不出图标 */
  icon?: string
}

/**
 * 发给前端的一个设置项：schema + 当前值。
 *
 * - 非密钥项：`value` 是已保存的值（没设过就没有这个字段，前端回落到 `default` / 占位提示）；
 * - 密钥项：**只给 `hasValue`**，明文绝不出网（同模型配置的 `hasApiKey`）。
 */
export interface PluginSettingView extends UiSettingItem {
  value?: string | number | boolean
  hasValue?: boolean
}

/** 发给前端的插件 UI：schema + 当前值（**不含任何函数**） */
export interface PluginUiView {
  settings: PluginSettingView[]
  icon?: string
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
  values: Record<string, string | number | boolean | null>
}

const SETTING_TYPES = new Set<UiSettingType>(['boolean', 'string', 'number', 'select'])

export class UiService extends Service {
  private readonly _settings = new Map<string, UiSettingItem>()
  private _icon?: string

  constructor(ctx: Context) {
    super(ctx)
  }

  get name(): string {
    return 'ui'
  }

  /**
   * 声明插件图标（列表里显示在名字前面）。
   *
   * 必须是 **`data:image/*` 的 data URI**（为什么只收这个形状见 `ICON_RE` 的说明）；
   * 形状不对 / 太大**当场抛错**（错误显示在插件列表顶部），免得界面上出现一个破图。
   *
   * ```ts
   * ctx.ui.icon('data:image/png;base64,iVBORw0KGgo…')
   * ```
   */
  icon(dataUri: string): Dispose {
    if (typeof dataUri !== 'string' || !ICON_RE.test(dataUri)) {
      throw new Error(
        'ctx.ui.icon 只接受 data:image/* 的 data URI（不收远程 URL，也不收裸 SVG 源码）'
      )
    }
    if (dataUri.length > MAX_ICON_CHARS) {
      throw new Error(
        `ctx.ui.icon 太大了（${Math.round(dataUri.length / 1024)}KB > ${MAX_ICON_CHARS / 1024}KB）：` +
          '先缩一下图（列表里最大也就 32px 展示）'
      )
    }
    this._icon = dataUri
    return this.bind(() => {
      if (this._icon === dataUri) this._icon = undefined
    })
  }

  /** 声明的图标（没声明 = undefined） */
  get iconValue(): string | undefined {
    return this._icon
  }

  /**
   * 声明一个设置项。形状不对**当场抛错**（装配期大声报错，好过用户对着一个空白的设置项
   * 猜）：缺 id / type 不认识 / select 没给候选都会在这里被拦下，错误会显示在插件列表顶部。
   */
  setting(item: UiSettingItem): Dispose {
    if (!item?.id || typeof item.id !== 'string' || /\s/.test(item.id)) {
      throw new Error('ctx.ui.setting 需要一个非空、不含空白的 id（它同时是 config 里的键名）')
    }
    if (!SETTING_TYPES.has(item.type)) {
      throw new Error(
        `设置项「${item.id}」的 type 不认识：${String(item.type)}（只能是 boolean / string / number / select）`
      )
    }
    if (item.type === 'select' && (!Array.isArray(item.options) || item.options.length === 0)) {
      throw new Error(`设置项「${item.id}」是 select，但没有给 options`)
    }
    if (item.type === 'number') {
      if (item.min !== undefined && !Number.isFinite(item.min)) {
        throw new Error(`设置项「${item.id}」的 min 必须是有限数字`)
      }
      if (item.max !== undefined && !Number.isFinite(item.max)) {
        throw new Error(`设置项「${item.id}」的 max 必须是有限数字`)
      }
      if (item.min !== undefined && item.max !== undefined && item.min > item.max) {
        throw new Error(`设置项「${item.id}」的 min 不能大于 max`)
      }
    }
    this._settings.set(item.id, item)
    return this.bind(() => {
      if (this._settings.get(item.id) === item) this._settings.delete(item.id)
    })
  }

  settings(): UiSettingItem[] {
    return [...this._settings.values()]
  }

  /**
   * 早先的服务端 blocks 界面已整体移除。保留这个方法只为给老插件一条清楚的迁移报错：
   * 插件界面请改用 `plugin.json` 的 `client.entry` + `client.surfaces`（前端半）。
   */
  view(): never {
    throw new Error(
      'ctx.ui.view 已移除：插件界面改为在 plugin.json 里声明 client.entry / client.surfaces，' +
        '用前端 bundle 渲染（见 skills/create-fizz-plugin/SKILL.md 的「自带前端半」）'
    )
  }

  /** 同 `view()`，早先的只读面板声明也已移除 */
  panel(): never {
    throw new Error(
      'ctx.ui.panel 已移除：插件不再声明只读面板，界面请用前端 bundle（plugin.json 的 client）'
    )
  }
}
