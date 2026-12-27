/**
 * 客户端偏好的**服务端权威表**：哪些 key 要跨端一致、各自怎么归一化。
 *
 * ## 为什么需要这张表
 *
 * 这批偏好原本是各模块自己 `localStorage.setItem`，于是有三个坑：
 * 1. 桌面端设置页是独立窗口（另一个渲染进程 = 另一份 store 单例），改完主窗口不生效；
 * 2. 手机 / 另一台机器打开看到的是自己那份，永远对不齐；
 * 3. 最要命的一条：`maxRetries` / `maxSteps` / `toolCallConcurrency` / `toolIntent` 是
 *    **服务端 agent 循环真正读取的值**，存在浏览器里意味着**定时任务**（`scheduler.ts`
 *    直接 `startTurn`，不经过任何渲染端）永远只能拿到 `runAgent` 的缺省值 ——
 *    用户在设置页填的数字对无人值守的任务完全不生效。
 *
 * 现在改成：服务端存一份（`CoreData.prefs`），写入走**一个通用 patch 接口**
 * `POST /api/prefs`（提交几个 key 就改几个，不按 key 开接口），变更经 `state-ws` 的
 * `prefs` 域推给所有端；各端只把 localStorage 当**首帧缓存**（避免默认值闪一下、离线可用）。
 *
 * ## 值一律是字符串
 *
 * localStorage 里本来全是字符串，服务端沿用同形就能直接镜像：前端 `writePref` 原样上行、
 * 下行原样写回，不用两套序列化，也不会因为「服务端存数字、本地存字符串」而反复判等失败。
 * 归一化只在这一层做一次，服务端只落合法值。
 *
 * ## 谁**不**在这张表里
 *
 * - `fizz.language`：已有专属字段 `CoreData.language` + `/api/system/language`（服务端构建
 *   系统提示词也要用），再存一份就是双真源；
 * - `fizz.web.colorThemes`：自定义主题含背景图 **data URL**（单张上限 1.6MB），本来就在
 *   localStorage 配额边缘，不适合塞进每次全量推送的快照（要同步得走对象存储）；
 * - 设备形态相关的：`terminalFontSize` / `shortcuts` / `keepScreenAwake` /
 *   监控轮询间隔 / 面板宽度 —— 手机与桌面的诉求相反（字号、键位、亮屏、屏宽、
 *   1 秒轮询在手机上就是耗电耗流量），同步过去是**负体验**；它们继续留在本地
 *   （跨窗口由 `prefs-sync` 的本地总线管）。
 *
 * 「通知开关」曾经也在这份名单里，现在挪进来了：它是**用户的意愿**（"别打扰我"），
 * 不随设备变；而真正的差异是**系统授权**，那是每台设备各问一次的，不该由偏好表代管
 * （偏好开着但没授权的端会自己退到应用内 toast，见 `notify.ts`）。
 */

/** 服务端同步的偏好 key（与 localStorage 的 key 完全相同，一处改两处都要认） */
export const PREF_KEYS = [
  // ---- A：服务端执行语义（agent 循环读数；改完立刻影响下一轮，不用重启） ----
  /** 权限档：full / confirm / readonly */
  'fizz.web.permissionMode',
  /** 命令沙箱：off（默认）/ workspace-write（Linux bwrap / macOS sandbox-exec） */
  'fizz.web.sandboxMode',
  /** 审批超时（**分钟**，0 = 一直等）；前端存分钟，服务端用时再换成毫秒 */
  'fizz.web.confirmTimeout',
  /** 超时转后台的命令硬上限（**分钟**，默认 30）；到点杀整棵进程树 */
  'fizz.web.backgroundHardTimeout',
  /** 模型请求自动重试次数（0..50） */
  'fizz.web.maxRetries',
  /** 新建内置会话使用的执行引擎。 */
  'fizz.web.builtinEngine',
  /** 一轮最多跑多少步（1..500） */
  'fizz.web.maxSteps',
  'fizz.web.loopGuard',
  /** 同一批 tool-call 的并发上限（1..16） */
  'fizz.web.toolCallConcurrency',
  /** 上下文压缩阈值：窗口占用百分比（50..95，默认 80） */
  'fizz.web.compactionThreshold',
  /** 压缩后完整上下文目标占窗口比例（20..80，默认 65） */
  'fizz.web.compactionTarget',
  /** 摘要最大生成 token 数（256..8192，默认 2048） */
  'fizz.web.compactionMaxOutputTokens',
  /** 本地 token 估算安全余量（0..10000，默认 1024） */
  'fizz.web.compactionSafetyMargin',
  /** 子智能体空闲看门狗（**秒**，0 = 关闭，默认 120） */
  'fizz.web.subagentIdleTimeout',
  /** 插件 RPC 调用超时（**秒**，默认 60） */
  'fizz.web.pluginRpcTimeout',
  /** 容器型项目冷启动等待 agent 就绪的超时（**秒**，默认 60） */
  'fizz.web.containerWakeTimeout',
  /** 各运行环境自定义镜像 tag（JSON 对象：`{ node?: 'tag', ... }`） */
  'fizz.web.containerImages',
  /** 登录 JWT 有效期（**分钟**，默认 30） */
  'fizz.web.tokenTtl',
  /** 登录是否要求滑块验证码（'1' / '0'，默认开） */
  'fizz.web.authCaptcha',
  /** 登录是否启用滑动窗口限流（'1' / '0'，默认开） */
  'fizz.web.loginRateLimit',
  /** 登录限流窗口内最大尝试次数（默认 10） */
  'fizz.web.loginRateMax',
  /** 登录限流窗口长度（**秒**，默认 60） */
  'fizz.web.loginRateWindowSec',

  // ---- B：与设备形态无关的用户偏好 ----
  /** 浏览器收藏夹：全局共享（JSON 数组，只存 http(s) 的 origin + pathname） */
  'fizz.web.browserBookmarks',
  /** 各会话右侧浏览器面板现场（JSON 对象，按会话 id 存；跨浏览器 / 无痕窗口恢复用） */
  'fizz.web.browserPanels',
  'fizz.web.modelFavorites',
  /** 默认 shell 的 id（**服务端机器**上的 shell，所以要跟着服务端走；空串 = 自动探测） */
  'fizz.agent.terminalShell',
  'fizz.agent.worktreeRoot',
  /** 默认项目根目录（新建项目时的默认落点；空串 = `<数据目录>/projects`） */
  'fizz.agent.projectsRoot',
  'fizz.web.terminalCopyOnSelect',
  'fizz.web.terminalPasteOnRightClick',
  'fizz.web.terminalCommandPrediction',
  'fizz.web.terminalCommandHistory',
  /** 滚动缓冲行数（只允许 1000 / 5000 / 10000 / 50000，防止几个 G 的 cell 缓冲） */
  'fizz.web.terminalScrollback',
  'fizz.web.gitTreeView',
  'fizz.web.fsShowIgnored',
  /** 'on' / 'off'（Monaco 的 wordWrap 取值，不是 1/0） */
  'fizz.web.editorWordWrap',
  'fizz.web.fileOpenerDefaults',
  'fizz.web.editorLineNumbers',
  /** 'list' / 'grid' */
  'fizz.file-manager.view',
  'fizz.file-manager.show-hidden',
  /** 通知总闸门（'1' / '0'）：系统授权是每台设备各问一次的，不在这一层 */
  'fizz.web.notify',
  'fizz.web.notifySound',
  'fizz.web.notifyStyle',
  'fizz.web.notifyTiming',
  'fizz.web.notifyVolume',
  'fizz.web.notifyDone',
  'fizz.web.notifyWait',
  'fizz.web.notifyError',
  /** 语音输入连续静音超时（**秒**，0 = 不自动停；合法区间 [0, 3600]） */
  'fizz.web.voiceSilenceTimeout',
  /** 语音识别语言：`auto` 或 ISO 639-1 代码（`zh` / `en` …） */
  'fizz.web.voiceLanguage',

  // ---- C：语音服务（跟着服务端走：插件 provider 跑在服务端） ----
  /** 当前用的识别服务：`auto` / `browser` / `plugin:<pluginId>:<id>` */
  'fizz.agent.speechProvider',
  /** 自动朗读 AI 新消息：'1' 开启 / '0' 关闭 */
  'fizz.agent.ttsAutoPlay',
  'fizz.agent.ttsProvider',
  /** 自动朗读预取段数（0..5，0 = 不预取，默认 1；仅服务端插件合成预取） */
  'fizz.agent.ttsPrefetchCount',
  /** 单次语音合成超时（**秒**，默认 120；合法区间 [10, 3600]） */
  'fizz.agent.ttsTimeout'
] as const

export type PrefKey = (typeof PREF_KEYS)[number]

/** 上下文压缩参数的缺省值：设置页、服务端归一化与 agent 运行时共用一份 */
export const DEFAULT_COMPACTION_THRESHOLD = 80
export const DEFAULT_COMPACTION_TARGET = 65
export const DEFAULT_COMPACTION_MAX_OUTPUT_TOKENS = 2048
export const DEFAULT_COMPACTION_SAFETY_MARGIN = 1024
/** 阈值下限/上限：太低会频繁花一次模型请求去压缩，太高则压缩来不及生效 */
export const MIN_COMPACTION_THRESHOLD = 50
export const MAX_COMPACTION_THRESHOLD = 95
export const MIN_COMPACTION_TARGET = 20
export const MAX_COMPACTION_TARGET = 80
export const MIN_COMPACTION_MAX_OUTPUT_TOKENS = 256
export const MAX_COMPACTION_MAX_OUTPUT_TOKENS = 8192
export const MIN_COMPACTION_SAFETY_MARGIN = 0
export const MAX_COMPACTION_SAFETY_MARGIN = 10000
/** 超时转后台后的任务硬上限（分钟）：默认 30 分钟，最长 1 年；设置页 / 归一化 / 运行时共用一份 */
export const DEFAULT_BACKGROUND_HARD_TIMEOUT_MIN = 30
export const MIN_BACKGROUND_HARD_TIMEOUT_MIN = 1
export const MAX_BACKGROUND_HARD_TIMEOUT_MIN = 365 * 24 * 60
/** 子智能体空闲看门狗（秒）：默认 2 分钟，0 = 关闭 */
export const DEFAULT_SUBAGENT_IDLE_TIMEOUT_SEC = 120
export const MAX_SUBAGENT_IDLE_TIMEOUT_SEC = 24 * 60 * 60
/** 插件 RPC 调用超时（秒） */
export const DEFAULT_PLUGIN_RPC_TIMEOUT_SEC = 60
export const MAX_PLUGIN_RPC_TIMEOUT_SEC = 3600
/** 容器冷启动等待 agent 就绪超时（秒） */
export const DEFAULT_CONTAINER_WAKE_TIMEOUT_SEC = 60
export const MAX_CONTAINER_WAKE_TIMEOUT_SEC = 3600
/** 登录 JWT 有效期（分钟） */
export const DEFAULT_TOKEN_TTL_MIN = 30
export const MAX_TOKEN_TTL_MIN = 365 * 24 * 60
/** 登录限流：窗口内最大次数与窗口长度（秒） */
export const DEFAULT_LOGIN_RATE_MAX = 10
export const MAX_LOGIN_RATE_MAX = 10000
export const DEFAULT_LOGIN_RATE_WINDOW_SEC = 60
export const MAX_LOGIN_RATE_WINDOW_SEC = 86400
/** 自动朗读预取段数：默认提前 1 段，最多提前 5 段（避免并发请求打满厂商限流） */
export const DEFAULT_TTS_PREFETCH_COUNT = 1
export const MIN_TTS_PREFETCH_COUNT = 0
export const MAX_TTS_PREFETCH_COUNT = 5
/** 单次语音合成超时（秒）：本地推理比云端慢，默认给 120 秒 */
export const DEFAULT_TTS_TIMEOUT_SEC = 120
export const MIN_TTS_TIMEOUT_SEC = 10
export const MAX_TTS_TIMEOUT_SEC = 3600
/** 可被自定义镜像 tag 覆盖的运行环境 id（与 `CONTAINER_ENV_IMAGES` 一致） */
export const CONTAINER_IMAGE_OVERRIDE_ENVS = ['node', 'php', 'golang', 'vite', 'nextjs'] as const
export type ContainerImageOverrideEnv = (typeof CONTAINER_IMAGE_OVERRIDE_ENVS)[number]
export type ContainerImageOverrides = Partial<Record<ContainerImageOverrideEnv, string>>

/** 一份完整的偏好（服务端 `CoreData.prefs` 与 `prefs` 快照域的形状） */
export type PrefsSnapshot = Record<PrefKey, string>

/** 只提交改动项（`POST /api/prefs` 的 body）；缺的 key = 保留原值 */
export type PrefsPatch = Partial<PrefsSnapshot>

/** `GET/POST /api/prefs` 的应答：服务端归一化后的**全量**一份 */
export interface PrefsResult {
  prefs: PrefsSnapshot
  /** 服务端按当前数据目录解析，留空使用此路径。 */
  defaultWorktreeRoot?: string
  /** 默认项目根目录（`fizz.agent.projectsRoot` 留空时使用的路径） */
  defaultProjectsRoot?: string
}

/**
 * 数值上下限**直接用 agent-api 的常量**，不在这里重写一遍：
 * 两边一旦漂移，就会出现「服务端允许 10、prefs 卡在 16」或反之，夹紧逻辑互相打架。
 */
import {
  MAX_MAX_STEPS,
  MAX_TOOL_CALL_CONCURRENCY,
  MIN_MAX_STEPS,
  MIN_TOOL_CALL_CONCURRENCY
} from './agent-api'

/** 归一化器：返回 `null` = 这个值不合法，**不要**用它覆盖已有配置 */
type PrefCodec = (raw: unknown) => string | null

function intInRange(min: number, max: number): PrefCodec {
  return (raw) => {
    if (typeof raw !== 'number' && typeof raw !== 'string') return null
    const text = typeof raw === 'string' ? raw.trim() : raw
    if (text === '') return null
    const value = Number(text)
    if (!Number.isFinite(value)) return null
    return String(Math.min(max, Math.max(min, Math.round(value))))
  }
}

/**
 * 只夹上界、下界外一律判非法（= 保留原值）。
 *
 * 与 `intInRange` 的区别不是风格，是**各自对齐旧的读侧**：`maxSteps` 老实现会把
 * -3 夹成 1（所以这里也夹），而语音静音超时的老实现把负数当「没存过」回落默认 ——
 * 负数一旦被夹成 0，语义就从「60 秒后自动停」变成「永远不停、麦克风一直开」。
 */
function intAtLeast(min: number, max: number): PrefCodec {
  return (raw) => {
    if (typeof raw !== 'number' && typeof raw !== 'string') return null
    const text = typeof raw === 'string' ? raw.trim() : raw
    if (text === '') return null
    const value = Number(text)
    if (!Number.isFinite(value) || value < min) return null
    return String(Math.min(max, Math.round(value)))
  }
}

function oneOf(values: readonly string[]): PrefCodec {
  return (raw) => (typeof raw === 'string' && values.includes(raw) ? raw : null)
}

export const NOTIFY_STYLES = ['glass', 'drop', 'wood', 'digital', 'minimal', 'custom'] as const
export const NOTIFY_TIMINGS = ['unseen', 'always', 'background'] as const

/** 浏览器收藏夹上限：与面板的地址栏历史一致，避免偏好快照无限膨胀 */
export const MAX_BROWSER_BOOKMARKS = 60

/**
 * 收藏夹网址归一化：只留 http(s) 的 `origin + pathname`。
 *
 * 与 `historyUrl` 同口径：不保存查询参数、片段与凭据（它们可能带 token），
 * 也挡住 `javascript:` / `file:` 之类的协议。非法地址返回空串。
 */
export function normalizeBookmarkUrl(value: string): string {
  try {
    const url = new URL(value.trim())
    return /^https?:$/.test(url.protocol) ? url.origin + url.pathname : ''
  } catch {
    return ''
  }
}

const bool = oneOf(['0', '1'])

/** 同一份偏好提交两个阈值，避免跨端同步中途出现提醒晚于停止。 */
export const MIN_LOOP_WARN = 2
export const MAX_LOOP_STOP = 100
export const DEFAULT_LOOP_GUARD = { enabled: true, warn: 5, stop: 8, cycles: true, text: true }
export type LoopGuardSettings = typeof DEFAULT_LOOP_GUARD

function loopGuardCodec(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const { enabled, warn, stop, cycles, text } = JSON.parse(raw)
    if (![enabled, cycles, text].every(v => typeof v === 'boolean') ||
        !Number.isInteger(warn) || !Number.isInteger(stop) || warn < MIN_LOOP_WARN || stop > MAX_LOOP_STOP || warn >= stop) return null
    return JSON.stringify({ enabled, warn, stop, cycles, text })
  } catch { return null }
}

export function readLoopGuard(raw: unknown): LoopGuardSettings {
  const value = loopGuardCodec(raw)
  return value ? JSON.parse(value) : { ...DEFAULT_LOOP_GUARD }
}

/** 浏览器收藏夹：JSON 字符串数组；去重、归一化并限制条数，含非法项整体判非法。 */
const browserBookmarks: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  try {
    const items: unknown = JSON.parse(raw)
    if (!Array.isArray(items)) return null
    const result: string[] = []
    const seen = new Set<string>()
    for (const item of items) {
      if (typeof item !== 'string') return null
      const url = normalizeBookmarkUrl(item)
      if (!url) return null
      if (seen.has(url)) continue
      seen.add(url)
      result.push(url)
      if (result.length >= MAX_BROWSER_BOOKMARKS) break
    }
    return JSON.stringify(result)
  } catch {
    return null
  }
}

/** 浏览器侧栏面板现场上限：避免每个会话的标签镜像把偏好快照撑爆 */
export const MAX_BROWSER_PANEL_SESSIONS = 40
const MAX_BROWSER_PANEL_TABS = 16
const MAX_BROWSER_PANEL_ID = 64
const MAX_BROWSER_PANEL_TITLE = 200
const MAX_BROWSER_PANEL_URL = 2048
const MAX_BROWSER_PANEL_FIELD = 512
const BROWSER_TAB_PREFIX = 'browser:'

/**
 * 会话侧栏浏览器面板现场：JSON 对象 `{ [conversationId]: { browserTabs, sideTab, ... } }`。
 *
 * 只存**真实会话 id**（草稿 `chat:<n>` 不跨浏览器同步，避免不同端的临时 key 相撞）；
 * 坏字段逐项丢弃、会话与标签数量封顶，宁愿少恢复也不把整份偏好判成脏数据。
 */
const browserPanels: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const out: Record<string, unknown> = {}
    let sessionCount = 0
    for (const [sessionId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (sessionCount >= MAX_BROWSER_PANEL_SESSIONS) break
      if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 128) continue
      if (sessionId.startsWith('chat:')) continue
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const source = value as Record<string, unknown>
      if (!Array.isArray(source.browserTabs)) continue
      const browserTabs: Array<{
        id: string
        engineTabId: number | null
        title: string
        url: string
      }> = []
      const seenIds = new Set<string>()
      for (const item of source.browserTabs) {
        if (browserTabs.length >= MAX_BROWSER_PANEL_TABS) break
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue
        const tab = item as Record<string, unknown>
        if (typeof tab.id !== 'string' || !tab.id || tab.id.length > MAX_BROWSER_PANEL_ID) continue
        if (seenIds.has(tab.id)) continue
        const engineTabId = tab.engineTabId
        if (
          engineTabId !== null &&
          !(typeof engineTabId === 'number' && Number.isInteger(engineTabId) && engineTabId >= 0)
        ) {
          continue
        }
        seenIds.add(tab.id)
        browserTabs.push({
          id: tab.id,
          engineTabId,
          title: typeof tab.title === 'string' ? tab.title.slice(0, MAX_BROWSER_PANEL_TITLE) : '',
          url: typeof tab.url === 'string' ? tab.url.slice(0, MAX_BROWSER_PANEL_URL) : ''
        })
      }
      if (browserTabs.length === 0) continue
      const tabKeys = new Set(browserTabs.map((tab) => `${BROWSER_TAB_PREFIX}${tab.id}`))
      const pickBrowserKey = (candidate: unknown): string | null =>
        typeof candidate === 'string' && tabKeys.has(candidate) ? candidate : null
      const tabOrder: string[] = []
      if (Array.isArray(source.tabOrder)) {
        for (const item of source.tabOrder) {
          if (typeof item !== 'string' || !tabKeys.has(item) || tabOrder.includes(item)) continue
          tabOrder.push(item)
        }
      }
      for (const tabKey of tabKeys) {
        if (!tabOrder.includes(tabKey)) tabOrder.push(tabKey)
      }
      out[sessionId] = {
        workspaceId:
          typeof source.workspaceId === 'string' ? source.workspaceId.slice(0, MAX_BROWSER_PANEL_FIELD) : '',
        cwd:
          typeof source.cwd === 'string'
            ? source.cwd.slice(0, MAX_BROWSER_PANEL_FIELD)
            : null,
        sideTab: pickBrowserKey(source.sideTab),
        lastSideTab: pickBrowserKey(source.lastSideTab),
        tabOrder,
        browserTabs
      }
      sessionCount += 1
    }
    return JSON.stringify(out)
  } catch {
    return null
  }
}

/** 与模型选择器共用身份格式，保留暂时不可用的模型。 */
const modelFavorites: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  try {
    const keys: unknown = JSON.parse(raw)
    if (!Array.isArray(keys)) return null
    const result = new Set<string>()
    for (const key of keys) {
      if (typeof key !== 'string') return null
      const tuple: unknown = JSON.parse(key)
      if (!Array.isArray(tuple) || tuple.length !== 3) return null
      const [backend, config, model] = tuple
      if (backend !== 'builtin' && backend !== 'acp') return null
      if (typeof config !== 'string' || !config || (model !== null && typeof model !== 'string')) return null
      result.add(JSON.stringify(tuple))
    }
    return JSON.stringify([...result])
  } catch {
    return null
  }
}

/** shell id 只认 `pwsh` / `wsl` / `gitbash` / 绝对路径这类：挡住换行与控制字符 */
const shellId: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (value === '') return '' // 空 = 自动探测，是合法值
  return /^[\w.:\\/\- ]{1,260}$/.test(value) ? value : null
}

/** 服务端路径文本：允许空串（= 用默认目录），否则只挡控制字符 */
const serverPath: PrefCodec = (raw) =>
  typeof raw === 'string' && !/[\x00-\x1f]/.test(raw) ? raw.trim() : null

/** 镜像 tag：允许字母数字与 `._/-:`，挡住空白与控制字符 */
const IMAGE_TAG_RE = /^[\w./:-]{1,200}$/

/** 各运行环境自定义镜像 tag：JSON 对象，只保留认识的环境 id 与合法 tag */
const containerImages: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const source = parsed as Record<string, unknown>
    const out: ContainerImageOverrides = {}
    for (const id of CONTAINER_IMAGE_OVERRIDE_ENVS) {
      const value = source[id]
      if (typeof value !== 'string') continue
      const tag = value.trim()
      if (!tag) continue
      if (!IMAGE_TAG_RE.test(tag)) return null
      out[id] = tag
    }
    return JSON.stringify(out)
  } catch {
    return null
  }
}

/** 读归一化后的镜像 tag 覆盖表（服务端 image.ts 用）；非法值回落空表 */
export function containerImageOverrides(raw: unknown): ContainerImageOverrides {
  try {
    return JSON.parse(normalizePref('fizz.web.containerImages', raw)) as ContainerImageOverrides
  } catch {
    return {}
  }
}

/**
 * 语音语言：`auto` 或 ISO 639-1 主标签（可带区域，如 `zh-CN`）。
 *
 * 这个值会进模型的解码参数，别放任意串下去 —— 白名单式正则比「非空就行」稳。
 */
const speechLanguage: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (value === '' || value === 'auto') return 'auto'
  return /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(value) ? value : null
}

/**
 * 语音识别服务 id：`auto` / `none` / `browser` / `plugin:<pluginId>:<插件内 id>`。
 *
 * 只放行这几种形状：值会进 WS `start` 帧与设置页回显，别让任意串流下去。
 * `none` = 显式关闭语音输入（输入框不显示麦克风入口）。
 */
const speechProvider: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (value === '' || value === 'auto') return 'auto'
  if (value === 'none') return 'none'
  if (value === 'browser') return 'browser'
  return /^plugin:[A-Za-z0-9][A-Za-z0-9._-]{0,63}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)
    ? value
    : null
}

/** 语音合成服务 id：`auto` / `none` / `browser` / `plugin:<pluginId>:<插件内 id>` */
const ttsProvider: PrefCodec = (raw) => {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (value === '' || value === 'auto') return 'auto'
  if (value === 'none') return 'none'
  if (value === 'browser') return 'browser'
  return /^plugin:[A-Za-z0-9][A-Za-z0-9._-]{0,63}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value)
    ? value
    : null
}

/**
 * 每个 key 的归一化器。
 *
 * ⚠️ 顺序与 `PREF_KEYS` 无关（是 Record），但**加 key 时必须两处都加**：`PREF_KEYS` 决定
 * 服务端收不收、推不推，这里决定收下之后存成什么。
 */
export interface FileOpenerPreference { pluginId: string; id: string }

/** 用户显式设置的扩展名映射；不接受原型键或任意嵌套数据。 */
export function normalizeFileOpenerDefaults(raw: unknown): Record<string, FileOpenerPreference> {
  const out: Record<string, FileOpenerPreference> = {}
  try {
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out
    for (const [ext, value] of Object.entries(parsed).slice(0, 256)) {
      if (!/^[a-z0-9][a-z0-9_+-]{0,31}$/.test(ext) || !value || typeof value !== 'object') continue
      const item = value as Record<string, unknown>
      if (typeof item.pluginId !== 'string' || !item.pluginId || item.pluginId.length > 1024 ||
          typeof item.id !== 'string' || !item.id || item.id.length > 128) continue
      out[ext] = { pluginId: item.pluginId, id: item.id }
    }
  } catch { /* 损坏配置按空映射处理。 */ }
  return out
}

function fileOpenerDefaultsCodec(raw: unknown): string | null {
  try {
    const value: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return JSON.stringify(normalizeFileOpenerDefaults(value))
  } catch { return null }
}

const CODECS: Record<PrefKey, PrefCodec> = {
  'fizz.web.permissionMode': oneOf(['full', 'confirm', 'readonly']),
  // 沙箱是**显式开启**的能力：默认 off，且没有可用后端的平台保持 off（见 CommandSandboxMode）
  'fizz.web.sandboxMode': oneOf(['off', 'workspace-write']),
  // 上限刻意放宽：设置页是自由输入（只有 `min={0}`），用户填 7 天 / 100 次这种也该原样生效，
  // 这里的区间只用来挡 `Infinity` / 负数 / 天文数字，不做体验上的「替用户决定」
  'fizz.web.confirmTimeout': intInRange(0, 365 * 24 * 60),
  'fizz.web.backgroundHardTimeout': intInRange(
    MIN_BACKGROUND_HARD_TIMEOUT_MIN,
    MAX_BACKGROUND_HARD_TIMEOUT_MIN
  ),
  'fizz.web.maxRetries': intInRange(0, 1000),
  'fizz.web.builtinEngine': oneOf(['native', 'pi']),
  'fizz.web.maxSteps': intInRange(MIN_MAX_STEPS, MAX_MAX_STEPS),
  'fizz.web.loopGuard': loopGuardCodec,
  'fizz.web.toolCallConcurrency': intInRange(MIN_TOOL_CALL_CONCURRENCY, MAX_TOOL_CALL_CONCURRENCY),
  'fizz.web.compactionThreshold': intInRange(MIN_COMPACTION_THRESHOLD, MAX_COMPACTION_THRESHOLD),
  'fizz.web.compactionTarget': intInRange(MIN_COMPACTION_TARGET, MAX_COMPACTION_TARGET),
  'fizz.web.compactionMaxOutputTokens': intInRange(MIN_COMPACTION_MAX_OUTPUT_TOKENS, MAX_COMPACTION_MAX_OUTPUT_TOKENS),
  'fizz.web.compactionSafetyMargin': intInRange(MIN_COMPACTION_SAFETY_MARGIN, MAX_COMPACTION_SAFETY_MARGIN),
  'fizz.web.subagentIdleTimeout': intInRange(0, MAX_SUBAGENT_IDLE_TIMEOUT_SEC),
  'fizz.web.pluginRpcTimeout': intInRange(1, MAX_PLUGIN_RPC_TIMEOUT_SEC),
  'fizz.web.containerWakeTimeout': intInRange(1, MAX_CONTAINER_WAKE_TIMEOUT_SEC),
  'fizz.web.containerImages': containerImages,
  'fizz.web.tokenTtl': intInRange(1, MAX_TOKEN_TTL_MIN),
  'fizz.web.authCaptcha': bool,
  'fizz.web.loginRateLimit': bool,
  'fizz.web.loginRateMax': intInRange(1, MAX_LOGIN_RATE_MAX),
  'fizz.web.loginRateWindowSec': intInRange(1, MAX_LOGIN_RATE_WINDOW_SEC),

  'fizz.web.browserBookmarks': browserBookmarks,
  'fizz.web.browserPanels': browserPanels,
  'fizz.web.modelFavorites': modelFavorites,
  'fizz.agent.terminalShell': shellId,
  'fizz.agent.worktreeRoot': serverPath,
  'fizz.agent.projectsRoot': serverPath,
  'fizz.web.terminalCopyOnSelect': bool,
  'fizz.web.terminalPasteOnRightClick': bool,
  'fizz.web.terminalCommandPrediction': bool,
  'fizz.web.terminalCommandHistory': bool,
  'fizz.web.terminalScrollback': oneOf(['1000', '5000', '10000', '50000']),
  'fizz.web.gitTreeView': bool,
  'fizz.web.fsShowIgnored': bool,
  'fizz.web.editorWordWrap': oneOf(['on', 'off']),
  'fizz.web.fileOpenerDefaults': fileOpenerDefaultsCodec,
  'fizz.web.editorLineNumbers': bool,
  'fizz.file-manager.view': oneOf(['list', 'grid']),
  'fizz.file-manager.show-hidden': bool,
  'fizz.web.notify': bool,
  'fizz.web.notifySound': bool,
  'fizz.web.notifyStyle': oneOf(NOTIFY_STYLES),
  'fizz.web.notifyTiming': oneOf(NOTIFY_TIMINGS),
  'fizz.web.notifyVolume': intInRange(0, 100),
  'fizz.web.notifyDone': bool,
  'fizz.web.notifyWait': bool,
  'fizz.web.notifyError': bool,
  'fizz.web.voiceSilenceTimeout': intAtLeast(0, 3600),
  'fizz.web.voiceLanguage': speechLanguage,

  'fizz.agent.speechProvider': speechProvider,
  'fizz.agent.ttsAutoPlay': bool,
  'fizz.agent.ttsProvider': ttsProvider,
  'fizz.agent.ttsPrefetchCount': intInRange(MIN_TTS_PREFETCH_COUNT, MAX_TTS_PREFETCH_COUNT),
  'fizz.agent.ttsTimeout': intInRange(MIN_TTS_TIMEOUT_SEC, MAX_TTS_TIMEOUT_SEC)
}

/**
 * 缺省值。与各模块原来的读侧回落**必须一一对齐**（否则没设置过的用户升级后行为会变）：
 * 尤其 `gitTreeView` 是「`!== '0'` 即树状」、`terminalScrollback` 是 5000、`wordWrap` 是 on。
 */
export const DEFAULT_PREFS: PrefsSnapshot = {
  'fizz.web.permissionMode': 'confirm',
  'fizz.web.sandboxMode': 'off',
  'fizz.web.confirmTimeout': '10',
  'fizz.web.backgroundHardTimeout': String(DEFAULT_BACKGROUND_HARD_TIMEOUT_MIN),
  'fizz.web.maxRetries': '2',
  'fizz.web.builtinEngine': 'native',
  'fizz.web.maxSteps': '80',
  'fizz.web.loopGuard': JSON.stringify(DEFAULT_LOOP_GUARD),
  'fizz.web.toolCallConcurrency': '3',
  'fizz.web.compactionThreshold': String(DEFAULT_COMPACTION_THRESHOLD),
  'fizz.web.compactionTarget': String(DEFAULT_COMPACTION_TARGET),
  'fizz.web.compactionMaxOutputTokens': String(DEFAULT_COMPACTION_MAX_OUTPUT_TOKENS),
  'fizz.web.compactionSafetyMargin': String(DEFAULT_COMPACTION_SAFETY_MARGIN),
  'fizz.web.subagentIdleTimeout': String(DEFAULT_SUBAGENT_IDLE_TIMEOUT_SEC),
  'fizz.web.pluginRpcTimeout': String(DEFAULT_PLUGIN_RPC_TIMEOUT_SEC),
  'fizz.web.containerWakeTimeout': String(DEFAULT_CONTAINER_WAKE_TIMEOUT_SEC),
  'fizz.web.containerImages': '{}',
  'fizz.web.tokenTtl': String(DEFAULT_TOKEN_TTL_MIN),
  'fizz.web.authCaptcha': '1',
  'fizz.web.loginRateLimit': '1',
  'fizz.web.loginRateMax': String(DEFAULT_LOGIN_RATE_MAX),
  'fizz.web.loginRateWindowSec': String(DEFAULT_LOGIN_RATE_WINDOW_SEC),

  'fizz.web.browserBookmarks': '[]',
  'fizz.web.browserPanels': '{}',
  'fizz.web.modelFavorites': '[]',
  'fizz.agent.terminalShell': '',
  'fizz.agent.worktreeRoot': '',
  'fizz.agent.projectsRoot': '',
  'fizz.web.terminalCopyOnSelect': '1',
  'fizz.web.terminalPasteOnRightClick': '1',
  'fizz.web.terminalCommandPrediction': '1',
  'fizz.web.terminalCommandHistory': '1',
  'fizz.web.terminalScrollback': '5000',
  'fizz.web.gitTreeView': '1',
  'fizz.web.fsShowIgnored': '0',
  'fizz.web.editorWordWrap': 'on',
  'fizz.web.fileOpenerDefaults': '{}',
  'fizz.web.editorLineNumbers': '1',
  'fizz.file-manager.view': 'grid',
  'fizz.file-manager.show-hidden': '0',
  // 老读侧是 `getItem() !== '0'` → 没存过 = 开
  'fizz.web.notify': '1',
  'fizz.web.notifySound': '1',
  'fizz.web.notifyStyle': 'glass',
  'fizz.web.notifyTiming': 'unseen',
  'fizz.web.notifyVolume': '50',
  'fizz.web.notifyDone': '1',
  'fizz.web.notifyWait': '1',
  'fizz.web.notifyError': '1',
  'fizz.web.voiceSilenceTimeout': '60',
  'fizz.web.voiceLanguage': 'auto',

  // 自动：有已配置的服务端 provider 就用它，否则用浏览器识别
  'fizz.agent.speechProvider': 'auto',
  // 自动朗读默认关闭，避免升级后突然播放声音
  'fizz.agent.ttsAutoPlay': '0',
  // 自动：用第一个已配置的服务端语音合成 provider
  'fizz.agent.ttsProvider': 'auto',
  'fizz.agent.ttsPrefetchCount': String(DEFAULT_TTS_PREFETCH_COUNT),
  'fizz.agent.ttsTimeout': String(DEFAULT_TTS_TIMEOUT_SEC)
}

/** 读自动朗读预取段数（缺失 / 脏值回落默认，越界夹紧） */
export function ttsPrefetchCountFromPref(raw: unknown): number {
  return Number(normalizePref('fizz.agent.ttsPrefetchCount', raw))
}

/** 读单次语音合成超时（秒；缺失 / 脏值回落默认，越界夹紧） */
export function ttsTimeoutSecFromPref(raw: unknown): number {
  return Number(normalizePref('fizz.agent.ttsTimeout', raw))
}

const PREF_KEY_SET: ReadonlySet<string> = new Set(PREF_KEYS)

/** 这个 key 要不要同步到服务端（前端 `writePref` 据此决定推不推） */
export function isPrefKey(key: string): key is PrefKey {
  return PREF_KEY_SET.has(key)
}

/** 读侧归一化：缺失 / 非法一律回落默认值（`store.load` 与前端收到快照时都用它） */
export function normalizePref(key: PrefKey, raw: unknown): string {
  return CODECS[key](raw) ?? DEFAULT_PREFS[key]
}

/** 读侧全量：老数据文件 / 脏快照都补成一份完整、合法的偏好 */
export function normalizePrefs(input: unknown): PrefsSnapshot {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const result = {} as PrefsSnapshot
  for (const key of PREF_KEYS) result[key] = normalizePref(key, source[key])
  return result
}

/**
 * 写侧：只保留**认识且合法**的 key。
 *
 * 非法值直接丢弃（不是回落成默认值）——「设置页手滑传了 `maxRetries: NaN`」不该把用户
 * 原来的 5 冲成 2；前端只提交用户真正改过的 key，丢掉一项不影响其它项。
 */
export function normalizePrefsPatch(input: unknown): PrefsPatch {
  const source = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const patch: PrefsPatch = {}
  for (const key of PREF_KEYS) {
    if (!(key in source)) continue
    const value = CODECS[key](source[key])
    if (value !== null) patch[key] = value
  }
  return patch
}
