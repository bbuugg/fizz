/**
 * 内置插件：往每轮对话的系统提示词里注入上下文。
 *
 * 三类内容，各自独立开关：
 *
 * 1. **自己的长期约定**（`prompt`）：回复语言、代码风格、默认工作方式这类，
 *    不必每开一个会话都重新说一遍。正文在 设置 →「插件」→「上下文注入」里填；
 * 2. **项目规则文档**（`projectDoc`，默认开）：工作区根与全局配置目录里的 `AGENTS.md` /
 *    `CLAUDE.md`，含 `@导入` 展开、按章节截断、子目录规则按需加载。**读取与渲染全在
 *    本目录的 `project-doc.ts`**（它不依赖任何 `@fizz/*` 包：插件由 jiti 现场跑源码）。
 *
 * 3. **全局和项目记忆索引**：各自只加载 MEMORY.md，正文由 memory 工具按需读取。
 *
 * ## 为什么用 `ctx.prompt.section` 而不是 `prompt:render` 钩子
 *
 * `prompt:render` 拿到的是已经拼好的整段正文，插件得自己找位置插入 / 甚至整体改写，
 * 很容易把内置提示词或别的插件段落挤掉。`ctx.prompt.section` 是注册表自己的入口：
 * 只追加一段，渲染顺序由 `priority` 决定，也不会影响其他 section。
 *
 * priority：项目规则用 1（紧跟内置提示词，排在工具提示 5 / 项目工具提示 10 之前），
 * 用户约定用 1000（远高于其它段，读起来是「在默认规则之上再加一层」）。
 *
 * ## 子目录规则为什么要挂在 `tool:result` 上
 *
 * 根文档整段注入，子目录规则只在模型**真的读到那个目录**时才追加（提前收进来只会稀释
 * 上下文）。钩子是异步 waterfall，所以这里可以现读盘；`input` 给出本次调用的路径。
 * 去重集合按轮保存在插件 fiber 里（fiber 每轮重建），同一轮不会重复注入同一份文档。
 *
 * ## 生效时机
 *
 * 提示词挂在**每轮对话的 turn context** 上，所以改完设置从**下一轮**开始生效；
 * 已经在跑的那一轮不会中途变（系统提示词本身也是每轮定稿的）。规则文档每轮现读：
 * 改完 `AGENTS.md` 下一轮就生效。
 *
 * 只影响 Fizz 自己的对话（ACP 外部 agent 不注入系统提示词）。容器项目由宿主现挂本插件、
 * 把渲染结果带给容器（见 `apps/server/.../container-projects/prompt.ts`）。
 *
 * ## 默认开着，但空内容 = 不注入
 *
 * 三个开关默认都开：填完正文 / 有对应文件就自动生效，不用再去找开关。正文为空时
 * `PromptService.render()` 会跳过空段、没有规则时段落返回空串，所以出厂状态对系统提示词
 * **逐字节无影响**。
 */
import {
  buildProjectDocSection,
  readNestedProjectDocs,
  readProjectDoc
} from './project-doc'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { DEFAULT_MEMORY_CHARS, GLOBAL_MEMORY_CHARS, renderMemoryIndex } from './memory-index'
import { isMemoryMutation, memoryTool } from './memory-tool'

const ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#0ea5e9" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M5 4h14v13H8l-3 3z"/>' +
    '<path d="M8 8h8"/>' +
    '<path d="M8 11h6"/>' +
    '</svg>'
)}`

/** 只有把文件内容读进上下文的工具才值得追加子目录规则 */
const NESTED_DOC_TOOLS = new Set(['read'])

interface ContextInjectConfig {
  /** 旧字段名（原「系统提示词」插件）：关掉只停自定义正文，不影响项目规则 */
  enabled?: boolean
  prompt?: string
  /** 注入工作区 / 全局的 `AGENTS.md`（默认开） */
  projectDoc?: boolean
  /** 全局规则目录（读其中的 AGENTS.md / CLAUDE.md）；留空走 XDG / ~/.config/fizz */
  globalConfigDir?: string
  memoryIndex?: boolean
  memoryMaxChars?: number
  globalMemoryIndex?: boolean
  globalMemoryMaxChars?: number
  allowGlobalWrite?: boolean
}

/**
 * 插件 ctx 的最小结构化类型（不 import `@fizz/plugin`）：插件目录的解析规则不该依赖
 * workspace 包能解析到，类型只写用得到的那几项（与 rtk 的写法一致）。
 */
interface PluginCtx {
  get(name: 'locale'): { language: 'zh' | 'en' } | undefined
  inject(deps: string[], cb: (c: PluginCtx) => void | (() => void)): unknown
  ui: { icon(uri: string): unknown; setting(item: unknown): unknown }
  tools: { register(name: string, tool: unknown, options: unknown): unknown }
  prompt: {
    section(
      id: string,
      text: string | (() => string | Promise<string>),
      opts?: { priority?: number }
    ): unknown
  }
  workspace: { path: string; label: string; remote: boolean; resolve(input: string): string }
  hooks: {
    on(
      name: string,
      listener: (
        toolName: string,
        output: unknown,
        input: unknown,
        next: () => Promise<unknown>
      ) => unknown
    ): unknown
  }
}

/** 取本次工具调用里的路径入参（`read` 用 `file_path`） */
function pathOf(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const value = (input as { file_path?: unknown }).file_path
  return typeof value === 'string' ? value.trim() : ''
}

export default {
  name: 'context-injection',
  /**
   * 顶层不声明依赖 = 任何 context 都 apply：设置项必须在设置页那次 inspect 里被收集，
   * 而那里没有 prompt / workspace 能力；两半各自用 `ctx.inject` 声明依赖
   * （同 oss / rtk 的写法）。
   */
  inject: [],

  apply(ctx: PluginCtx, config?: ContextInjectConfig) {
    // `default` 只是界面初值、不会进 config，所以「没配过」要按默认开处理。
    const enabled = config?.enabled !== false
    const text = typeof config?.prompt === 'string' ? config.prompt.trim() : ''
    const projectDoc = config?.projectDoc !== false
    const globalConfigDir =
      typeof config?.globalConfigDir === 'string' ? config.globalConfigDir.trim() : ''

    ctx.inject(['ui'], (c) => {
      c.ui.icon(ICON)
      c.ui.setting({
        id: 'enabled',
        title: '启用自己的提示词',
        type: 'boolean',
        default: true,
        description: '关掉后正文保留但不注入；从下一轮对话开始生效'
      })
      c.ui.setting({
        id: 'prompt',
        title: '提示词正文',
        type: 'string',
        multiline: true,
        placeholder: '例如：始终用中文回答；修改代码前先读相关文件；不要主动提交 git。',
        description:
          '每轮对话追加在系统提示词末尾。留空 = 不注入；改完从下一轮开始生效。'
      })
      c.ui.setting({
        id: 'projectDoc',
        title: '注入项目规则（AGENTS.md）',
        type: 'boolean',
        default: true,
        description:
          '把工作区根的 AGENTS.md / CLAUDE.md（含全局配置目录那份）注入系统提示词；子目录规则仍按需加载'
      })
      c.ui.setting({
        id: 'globalConfigDir',
        title: '全局规则目录 / Global rules directory',
        type: 'string',
        placeholder: '~/.config/fizz',
        description:
          '读取其中的 AGENTS.md / CLAUDE.md；留空使用 $XDG_CONFIG_HOME/fizz 或 ~/.config/fizz。Directory for global rules; leave empty for the default.'
      })
      c.ui.setting({
        id: 'globalMemoryIndex',
        title: '注入全局记忆索引 / Global memory index',
        type: 'boolean',
        default: true,
        description: '跨项目共享 ~/.fizz/memory/MEMORY.md。Share this index across projects.'
      })
      c.ui.setting({
        id: 'globalMemoryMaxChars',
        title: '全局索引最大字符数 / Global index characters',
        type: 'number',
        default: GLOBAL_MEMORY_CHARS,
        description: '1–32000，默认 2000 / Default 2000'
      })
      c.ui.setting({
        id: 'allowGlobalWrite',
        title: '允许写入全局记忆 / Allow global memory writes',
        type: 'boolean',
        default: true,
        description: '关闭后 memory 工具只能读取全局记忆。Global notes become read-only for the memory tool.'
      })
      c.ui.setting({
        id: 'memoryIndex',
        title: '注入项目记忆索引 / Project memory index',
        type: 'boolean',
        default: true,
        description: '每轮加载 .fizz/memory/MEMORY.md，正文按需读取。Load the index each turn and read details on demand.'
      })
      c.ui.setting({
        id: 'memoryMaxChars',
        title: '项目索引最大字符数 / Project index characters',
        type: 'number',
        default: DEFAULT_MEMORY_CHARS,
        description: '1–32000，默认 4000 / Default 4000'
      })
    })

    if (enabled && text) {
      ctx.inject(['prompt'], (c) => {
        c.prompt.section('user-conventions', text, { priority: 1000 })
      })
    }

    const home = homedir()
    // 工作区恰好为用户主目录时，两种作用域会指向同一个文件夹，只开放全局作用域。
    const projectRoot = (c: PluginCtx) =>
      c.workspace.remote || resolve(c.workspace.path) === resolve(home) ? undefined : c.workspace.path
    ctx.inject(['tools', 'workspace'], c => {
      c.tools.register('memory', memoryTool(home, projectRoot(c), config?.allowGlobalWrite !== false), {
        source: 'context-injection',
        mutating: isMemoryMutation
      })
    })
    if (config?.globalMemoryIndex !== false) {
      ctx.inject(['prompt', 'workspace'], c => {
        c.prompt.section(
          'global-memory-index',
          () => renderMemoryIndex(home, config?.globalMemoryMaxChars, c.get('locale')?.language, 'global'),
          { priority: 890 }
        )
      })
    }
    if (config?.memoryIndex !== false) {
      ctx.inject(['prompt', 'workspace'], (c) => {
        const project = projectRoot(c)
        if (!project) return
        c.prompt.section(
          'memory-index',
          () => renderMemoryIndex(project, config?.memoryMaxChars, c.get('locale')?.language),
          { priority: 900 }
        )
      })
    }

    if (!projectDoc) return

    /**
     * 根文档：正文到渲染时才读（函数段），因为 `apply` 是同步的、读盘是异步的。
     * 远端工作区不读：`path` 是远端主机的路径，本地 `fs` 读不到（还会误撞同名目录）。
     */
    ctx.inject(['prompt', 'workspace'], (c) => {
      if (c.workspace.remote) return
      c.prompt.section(
        'project-doc',
        async () => {
          const doc = await readProjectDoc(c.workspace.path, globalConfigDir)
          return doc ? buildProjectDocSection(doc) : ''
        },
        { priority: 1 }
      )
    })

    /**
     * 子目录规则：`read` 返回后现读目标目录链上的 `AGENTS.md`，追加到结果末尾。
     * `loaded` 是这一轮的去重集合（fiber 每轮重建），同一份文档只进一次上下文。
     */
    ctx.inject(['hooks', 'workspace'], (c) => {
      if (c.workspace.remote) return
      const loaded = new Set<string>()
      const appendNestedDocs = async (
        toolName: string,
        output: unknown,
        input: unknown,
        next: () => Promise<unknown>
      ): Promise<unknown> => {
        const result = await next()
        if (!NESTED_DOC_TOOLS.has(toolName) || typeof result !== 'string') return result
        const target = pathOf(input)
        if (!target) return result
        const extra = await readNestedProjectDocs(
          c.workspace.path,
          c.workspace.resolve(target),
          loaded,
          false
        ).catch(() => null)
        return extra ? `${result}\n\n${extra}` : result
      }
      c.hooks.on('tool:result', appendNestedDocs)
    })
  }
}
