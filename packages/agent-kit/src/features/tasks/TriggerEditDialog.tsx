/**
 * 「定时任务」编辑弹窗：**只放表单**（新建 / 修改一条定时任务）。
 *
 * ## 为什么从 `TriggerDialog` 里拆出来
 *
 * 原先新建 / 修改内嵌在清单弹窗的底部（清单 + 表单共用一张卡、共用一个滚动区）。
 * 现在两者分开：编辑弹窗只显示表单，**不重复显示清单** —— 清单在主区域的「定时任务」
 * 标签页里（`TriggersPanel`），那一页选中一条后点铅笔打开本弹窗。
 *
 * ## 表单项复用「新建会话」那一套
 *
 * 需求框、工作区、权限、模型、浏览器、MCP 本来就是会话上的概念，这里不再各写一份下拉，
 * 而是直接复用聊天输入区那几颗控件（`WorkspacePicker` / `PermissionPill` / `ModelPicker` /
 * `BrowserPicker` / `McpPicker`，样式与交互**只有一份实现**）。
 *
 * 模型那颗是**会话详情同一颗** `ModelPicker`（不是另写一层平铺清单）：分组（模型配置 /
 * 外部 Agent）、行尾设置齿轮、ACP 白名单、「跟随 agent 默认」全都一样 —— 定时任务跑的就是
 * 一个普通会话，手动会话能选什么它就该能选什么。区别只有数据来源：那边读 `chatTarget`，
 * 这边是表单自己的局部状态（`modelTarget`）。选完写进 `template.backend` / `configId` /
 * `modelId`，调度器照这一组建会话（见 `scheduler` 的 `resolveHeadlessTarget`）。
 * 外部 Agent 的权限是它自己发的请求，只有「完全访问」才自动放行，其余档会单独提示。
 *
 * 浏览器那颗在定时任务里**不是凑数**：`browser_*` 工具跑在**服务端**（用服务端那台机器的
 * Chromium / Edge / Chrome），不依赖用户面前的窗口 —— 无人值守的任务照样能开网页抓数据。
 *
 * ⚠️ 但**只在选内置模型时才有意义**：外部 Agent（ACP）自带工具、不读 `browserSettings` /
 * `mcpServerIds`，所以目标切到外部 Agent 时这一排换成与「开始新对话」页同一颗灰占位
 * （`ComposerToolbarPlaceholder`）—— 高度占住不抖，但点不动；保存时这两个字段也不写进
 * 模板（见 `submit`），否则任务详情会显示「浏览器：开启」这种用户从没设过的假事实。
 *
 * ⚠️ **布局也是抄的**，不是「摆得差不多」：需求这块必须与 `chat-surface.tsx` 的
 * `ChatComposer` 同构 —— 卡片上方工具条（MCP）、卡片内底部左权限右模型、卡片下方那条
 * 工作区窄条。第一版把这四样平铺进卡片的同一行，一眼就能看出不是同一个控件。
 *
 * ## 工作区是必填的
 *
 * 定时任务触发时会在绑定的工作区里起会话、改文件 —— 归属必须在保存时明确。
 * 没选就提示先选一个（服务端同样会以 400 拒）。
 *
 * `trigger = null` 即新建。Radix 的 `DialogContent` 在关闭时会卸载，所以每次打开都是
 * 一棵新树、表单天然干净 —— 不需要「在同一张弹窗里切换编辑对象」时才需要的 `key` 重挂载。
 */
import { useState } from 'react'
import { CalendarClock, Loader2, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import type { AiPermissionMode, AiReasoningEffort } from '@fizz/workspace/model-settings'
import type { TaskTrigger, TaskTriggerAction } from '@fizz/workspace/trigger-types'
import { isRemoteWorkspace } from '@fizz/workspace/workspace-types'
import { DEFAULT_BROWSER_SETTINGS, type BrowserSettings } from '@fizz/workspace/browser-types'
import type { AgentWorkspace } from '@fizz/workspace/workspace-types'
import type { AcpAgentView } from '@fizz/acp'
import type { ModelView } from '@fizz/workspace'
import type { McpServerConfig } from '@fizz/mcp/types'
import { Button } from '@fizz/ui/button'
import { DateTimePicker } from '@fizz/ui/date-time-picker'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Checkbox } from '@fizz/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { PermissionPill } from '@fizz/agent-kit/features/chat/composer'
import {
  ModelPicker,
  type ModelTarget
} from '@fizz/agent-kit/features/chat/ModelPicker'
import { ReasoningEffortPanel } from '@fizz/agent-kit/features/chat/ReasoningEffortPanel'
import { WorkspacePicker } from '@fizz/agent-kit/features/chat/WorkspacePicker'
import {
  ADD_REMOTE_ACTION,
  useWorkspaceAddActions
} from '@fizz/agent-kit/features/chat/workspace-add-actions'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { BrowserPicker } from '@fizz/agent-kit/features/chat/BrowserPicker'
import { McpPicker } from '@fizz/agent-kit/features/chat/McpPicker'
import { ComposerToolbarPlaceholder } from '@fizz/agent-kit/features/chat/ComposerToolbar'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { TriggersState } from '@fizz/agent-kit/shared/hooks/useTriggers'

/**
 * 表单的 DOM id：提交按钮在滚动区之外（footer 固定），靠 `<button form={id}>` 关联回表单。
 * 同一文档里唯一即可（此弹窗同时只会开一个）。
 */
const FORM_ID = 'trigger-form'

/** 触发方式：定时（cron）/ 定时（一次性） */
type Mode = 'cron' | 'at'

/** 常用 cron 的快捷选项：新手不该被迫先学一遍 cron 语法 */
const CRON_PRESETS: { label: string; expr: string }[] = [
  { label: '每小时', expr: '0 * * * *' },
  { label: '每天 9:00', expr: '0 9 * * *' },
  { label: '每天 18:00', expr: '0 18 * * *' },
  { label: '每周一 9:00', expr: '0 9 * * 1' },
  { label: '每月 1 号 9:00', expr: '0 9 1 * *' }
]

function triggerMode(trigger: TaskTrigger): Mode {
  return trigger.cron ? 'cron' : 'at'
}

export function TriggerEditDialog({
  app,
  triggers,
  workspaces,
  models,
  acpAgents,
  mcpServers,
  defaultPermissionMode,
  browserInstalled,
  defaultContextWindow,
  onOpenSettings,
  trigger,
  open,
  onOpenChange
}: {
  /**
   * 只为「工作区下拉里那四个添加入口」要它（选目录要 `addWorkspace`，目录浏览器也要
   * 同一个 app）。表单其余数据仍然一条条从 props 进 —— 别顺手改成从 `app` 里现取，
   * 那样这个弹窗就不再是「传什么显示什么」了。
   */
  app: AgentApp
  triggers: TriggersState
  /** 可绑的工作区 */
  workspaces: AgentWorkspace[]
  /** 设置 →「AI 模型」里的配置清单（内置 agent 用的那些） */
  models: ModelView[]
  /** 设置 →「外部 Agent」里配好的 ACP agent 清单（与模型配置同列在一个下拉里） */
  acpAgents: AcpAgentView[]
  /** 设置 → MCP 里配好的 server 清单（由调用方透传，避免弹窗再拉一次） */
  mcpServers: McpServerConfig[]
  /** 新建时权限档的预填值 = 当前全局权限档（与聊天输入框那颗 pill 同源） */
  defaultPermissionMode: AiPermissionMode
  /**
   * 内置浏览器（Playwright headless shell）装好了没有（`app.browserInstalled`）。
   *
   * 没装时这颗开关**不渲染** —— 与聊天工具条同一条判据。
   * 一个点了会在任务跑起来时拿到 `Executable doesn't exist` 的开关，不如不显示。
   */
  browserInstalled: boolean
  /**
   * 模型没单独配窗口时的兜底值（`app.defaultContextWindow`）：只用于模型下拉里那个
   * 参考数字，与「会话详情」那颗同源 —— 不传就按 `DEFAULT_CONTEXT_WINDOW`。
   */
  defaultContextWindow?: number
  /** 模型 / MCP 下拉行尾的设置齿轮；不传则不渲染齿轮 */
  onOpenSettings?: (tab: 'models' | 'acp' | 'mcp') => void
  /** 正在编辑的那条；`null` = 新建 */
  trigger: TaskTrigger | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* flex-col + overflow-hidden：把「滚动」收进中间那一段，header / footer 固定不动。
          不要用 `overflow-y-auto` 直接挂在 DialogContent 上 —— 那会让整块（标题、表单、按钮）
          共用一个滚动条，标题和底部按钮都跟着内容滚走（见 QuickActionsDialog 同款方案）。
          overflow-x-hidden + 各行的 min-w-0：长文本不再撑出横向滚动条 */}
      {/* 统一表单弹窗宽度；工具条和工作区在窄屏内截断，不用双列摊宽。 */}
      {/* 打开时**不自动聚焦**输入框：Radix 默认把焦点丢给第一个可聚焦元素，光标会直接跳进
          「名称」里 —— 想先扫一遍表单再决定填什么的人，会先看到一半文字已经被键盘输入吃掉。
          `preventDefault` 后焦点留在触发它的那颗按钮上，Tab 进来照样能填。 */}
      <DialogContent
        className="flex max-h-[85vh] flex-col gap-4 overflow-hidden sm:max-w-md"
        initialFocus={false}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{trigger ? t('编辑定时任务') : t('新建定时任务')}</DialogTitle>
          <DialogDescription>
            {t(
              '按 cron 表达式或指定时刻触发。'
            )}
          </DialogDescription>
        </DialogHeader>

        {/* 唯一的滚动区：表单字段（footer 在它外面，不滚）。
            `data-dialog-scroll`：滚动条贴弹窗右沿，且没条时右侧也留满 16px（见 styles.css）。 */}
        <div data-dialog-scroll="" className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          <TriggerForm
            app={app}
            triggers={triggers}
            workspaces={workspaces}
            models={models}
            acpAgents={acpAgents}
            mcpServers={mcpServers}
            defaultPermissionMode={defaultPermissionMode}
            browserInstalled={browserInstalled}
            defaultContextWindow={defaultContextWindow}
            onOpenSettings={onOpenSettings}
            editing={trigger}
            onDone={() => onOpenChange(false)}
          />
        </div>

        {/* 按钮落在滚动区之外：始终可见。提交按钮用 `form` 关联到表单（按钮不在 form 里，
            但同一文档内合法），回车提交也走同一条路。工作区是必填项，校验在 submit 里做 */}
        <DialogFooter className="shrink-0">
          <Button type="submit" form={FORM_ID} disabled={triggers.busy}>
            {triggers.busy && <Loader2 className="size-4 animate-spin" />}
            {trigger ? t('保存修改') : t('创建定时任务')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 定时任务表单（新建 / 编辑共用）。
 *
 * **刻意拆成独立组件**：状态全用 `useState` 的初始值表达，由父组件在打开时重挂载
 * （Radix 关闭即卸载 → 再打开就是干净表单）。`editing = null` 即新建。
 */
function TriggerForm({
  app,
  triggers,
  workspaces,
  models,
  acpAgents,
  mcpServers,
  defaultPermissionMode,
  browserInstalled,
  defaultContextWindow,
  onOpenSettings,
  editing,
  onDone
}: {
  app: AgentApp
  triggers: TriggersState
  workspaces: AgentWorkspace[]
  models: ModelView[]
  acpAgents: AcpAgentView[]
  mcpServers: McpServerConfig[]
  defaultPermissionMode: AiPermissionMode
  browserInstalled: boolean
  defaultContextWindow?: number
  onOpenSettings?: (tab: 'models' | 'acp' | 'mcp') => void
  /** null = 新建 */
  editing: TaskTrigger | null
  onDone: () => void
}) {
  const t = useT()
  /**
   * 绑定的工作区；`null` = 还没选（保存时会被拦下）。
   *
   * 新建默认不选：定时任务必须落在用户明确选的仓库里，不能替他挑一个，更不能把任务
   * 悄悄挂到正在用的项目上。
   *
   * 编辑时**绑的那个已经不在清单里**（项目被删 / 级联漏了）→ 退回「没选」：下拉里本来
   * 就选不中它，要是还把这个死 id 留着，一点保存就会被服务端以「工作区不存在」打回。
   */
  const [workspaceId, setWorkspaceId] = useState<string | null>(
    editing?.workspaceId && workspaces.some((w) => w.id === editing.workspaceId)
      ? editing.workspaceId
      : null
  )
  /**
   * 选中的工作区记录：目录被删 / 被移走时（服务端巡检标的 `dirMissing`）要**当场**提示。
   * 保存会被服务端以「工作区目录不存在」打回（定时任务无人值守，建的时候不拦就只能在到点
   * 那一刻炸），所以别让人填完一整张表单才发现。
   */
  const selectedWorkspace = workspaceId ? workspaces.find((w) => w.id === workspaceId) : undefined
  const [mode, setMode] = useState<Mode>(editing ? triggerMode(editing) : 'cron')
  const [name, setName] = useState(editing?.name ?? '')
  const [cron, setCron] = useState(editing?.cron ?? CRON_PRESETS[1].expr)
  /** 一次性触发的时刻（时间戳，本地时区；`null` = 还没选） */
  const [at, setAt] = useState<number | null>(editing?.at ?? null)
  const [prompt, setPrompt] = useState(editing?.template.prompt ?? '')
  const [actionType, setActionType] = useState<TaskTriggerAction['type']>(editing?.action?.type ?? 'conversation')
  const initialAction = editing?.action
  const [command, setCommand] = useState(initialAction?.type === 'command' ? initialAction.command : '')
  const [scriptPath, setScriptPath] = useState(initialAction?.type === 'script' ? initialAction.path : '')
  const [interpreter, setInterpreter] = useState<'bash' | 'python' | 'node' | 'powershell'>(initialAction?.type === 'script' ? initialAction.interpreter : 'bash')
  const [argsText, setArgsText] = useState(initialAction?.type === 'script' ? JSON.stringify(initialAction.args) : '[]')
  const [timeoutSeconds, setTimeoutSeconds] = useState(String(initialAction && initialAction.type !== 'conversation' ? initialAction.timeoutMs / 1000 : 600))
  // 编辑命令后必须重新授权，不能借一条旧授权悄悄替换执行内容。
  const [authorized, setAuthorized] = useState(false)
  const isConversation = actionType === 'conversation'
  /** 权限档：新建时预填全局那一档，缺省值本身仍是「完全访问」（调度器口径） */
  const [permissionMode, setPermissionMode] = useState<AiPermissionMode>(
    editing?.template.permissionMode ?? defaultPermissionMode
  )
  /**
   * 选中的目标（后端 / 配置 / 模型）；`null` = **还没选**。
   *
   * 形状与会话详情那颗 `ModelPicker` 的 `value` 完全一致（`chatTarget` 也是它），
   * 所以同一颗控件两边都能用，不需要编码成字符串再解回来。
   *
   * - `{ backend: 'builtin', configId, modelId }`：内置模型（模型必选）；
   * - `{ backend: 'acp', configId }`：外部 Agent，用它自己的默认模型；
   * - `{ backend: 'acp', configId, modelId }`：外部 Agent + 它广告的某个模型
   *   （值来自 `agent.models[].value`，与手动会话里选的是同一份）。
   *
   * 没有「不指定 / 用第一份可用配置」这种选项：定时任务没人值守，用哪个跑必须由
   * 用户明确选 —— 没选就是没选，服务端也不会替你挑（见 `scheduler` 的
   * `resolveHeadlessTarget`）。
   *
   * 编辑时**绑的配置 / 模型 / agent 已经删了**也退回「没选」：否则 pill 上会显示一串
   * 原文（下拉里没有这一项，找不到名字），保存时还会把这串死 id 写回去。
   */
  const [modelTarget, setModelTarget] = useState<ModelTarget | null>(() => {
    const template = editing?.template
    const configId = template?.configId
    if (!configId) return null
    if (template?.backend === 'acp') {
      const agent = acpAgents.find((a) => a.id === configId)
      if (!agent) return null
      const modelId = template.modelId
      // 模型值不在 agent 当前暴露的清单里 = 失效（agent 升级后常见）→ 退回「跟随默认」
      return modelId && (agent.models ?? []).some((m) => m.value === modelId)
        ? { backend: 'acp', configId, modelId }
        : { backend: 'acp', configId }
    }
    const modelId = template?.modelId
    if (!modelId) return null
    const config = models.find((m) => m.id === configId)
    const catalog = (config?.models ?? []).map((model) => model.id)
    return catalog.includes(modelId) ? { backend: 'builtin', configId, modelId } : null
  })
  /** 触发时会话要挂的 MCP server id；空 = 一个都不挂（触发会话可以没有 MCP） */
  const [mcpServerIds, setMcpServerIds] = useState<string[]>(
    editing?.template.mcpServerIds ?? []
  )
  /**
   * 浏览器工具偏好（开关）。
   *
   * 定时任务也能用：`browser_*` 工具跑在**服务端**，靠的是服务端那台机器上的浏览器运行时，
   * 与用户面前有没有开窗口无关 —— 无人值守反而更需要它（抓页面、核数据）。
   * 新建预填**常量默认**（关）：没有「全局默认」那一层了，别拿当前会话的偏好去预填 ——
   * 用户在某个开着浏览器的会话里点进来，不该让新建的定时任务默认也开着。
   */
  const [browserSettings, setBrowserSettings] = useState<BrowserSettings>(
    editing?.template.browserSettings ?? DEFAULT_BROWSER_SETTINGS
  )
  /**
   * 思考强度：与「新建对话」那颗滑块**同一份实现**（`ReasoningEffortPanel`）、同一套
   * 语义 —— 挂在模型下拉底部、选完模型不关面板、切到外部 Agent 时整块不出现。
   *
   * `null` = 未设置（不写进模板，按 Pi 的 off）：模板里没这个字段时，调度器建会话也不写，
   * 与手动会话「没调过」完全一样。
   */
  const [reasoningEffort, setReasoningEffort] = useState<AiReasoningEffort | null>(
    editing?.template.reasoningEffort ?? null
  )
  /**
   * 工作区下拉底部那几条添加入口与各自的弹窗，与命令面板的「新建工作区」页**同源**
   * （`useWorkspaceAddActions`）。加完就选中它 —— 用户刚建完的项目，下一步一定是想绑到这条任务上。
   *
   * **远端那条不给**：定时任务首期不支持远端工作区（下面有红字提示），而它现在只有命令面板
   * 一条路；面板建完不会回填本表单，摆在这儿只会让人点了之后什么也拿不到。
   */
  const { actions: workspaceActions, onAction: onWorkspaceAction, dialogs: workspaceDialogs } =
    useWorkspaceAddActions(app, (workspace) => setWorkspaceId(workspace.id))
  /** 下拉真正渲染的那几条（远端那条筛掉了，理由见上） */
  const pickerActions = workspaceActions.filter((action) => action.value !== ADD_REMOTE_ACTION)

  /**
   * 当前选的是外部 Agent（权限语义与内置模型那套不同，下面要单独提示）。
   * 清单本身由 `ModelPicker` 自己渲染 —— 这里不再另建一份平铺的 options 数组。
   */
  const isAcpTarget = modelTarget?.backend === 'acp'

  /**
   * 底部「思考强度」的显示条件，与 `ModelSelect` 逐字同源：内置目标且具体模型都定了，
   * 才有可作用的档位。ACP 的思考档由 agent 自己提供（见 `AcpOptionsPanel`），这里不出现
   * —— 表单里切到外部 Agent 时滑块会当场收起，不会留下一个点了没反应的控件。
   */
  const showReasoningEffort =
    !isAcpTarget && !!modelTarget?.configId && !!modelTarget.modelId

  /** 选中的工作区在远端主机上：定时任务首期不支持（服务端保存时也会拒），提前说清 */
  const workspaceIsRemote = isRemoteWorkspace(selectedWorkspace)

  async function submit(): Promise<void> {
    // 没选项目 = 不让存：定时任务必须知道去哪个目录里改东西
    if (!workspaceId) {
      toast.error(t('先选择一个项目：定时任务必须绑定工作区'))
      return
    }
    // 没选 = 不让存：触发时没人值守，存一条没有模型的任务只会变成「到点就报错」
    // （调度器不再回退到清单第一份，见 `scheduler` 的 `resolveHeadlessTarget`）
    // 校验失败统一 toast，弹窗里不再有内联错误区
    if (isConversation && !modelTarget?.configId) {
      toast.error(
        t('先选一个模型或外部 Agent：定时任务触发时没人值守，不会替你挑一份配置')
      )
      return
    }
    const { backend, configId, modelId } = modelTarget ?? { backend: 'builtin' as const, configId: '', modelId: '' }
    // 内置模型必须挑到具体模型；外部 Agent 允许「跟随 agent 默认」（modelId 为空）
    if (isConversation && backend === 'builtin' && !modelId) {
      toast.error(t('先选一个模型：定时任务触发时没人值守，不会替你挑一份配置'))
      return
    }
    // 一次性触发没选时刻 = 也不能存：那会变成一条「永远等不到」的任务（服务端同样会拒）
    if (mode === 'at' && at === null) {
      toast.error(t('选一个触发时刻：一次性任务必须知道「什么时候」跑'))
      return
    }
    // 只存**当前还存在**的 server id（设置里删掉的那些不必写进模板）
    const chosenMcpIds = mcpServerIds.filter((id) => mcpServers.some((s) => s.id === id))
    let action: TaskTriggerAction = { type: 'conversation' }
    if (!isConversation) {
      const timeoutMs = Number(timeoutSeconds) * 1000
      if (!authorized || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 86400000 || !(actionType === 'command' ? command.trim() : scriptPath.trim())) {
        toast.error(t('请填写执行内容、有效超时，并明确授权执行'))
        return
      }
      if (!selectedWorkspace?.path || selectedWorkspace.remote || selectedWorkspace.container) {
        toast.error(t('命令 / 脚本只支持本机真实目录工作区'))
        return
      }
      if (actionType === 'command') action = { type: 'command', command, timeoutMs, authorized: true }
      else {
        let args: unknown
        try { args = JSON.parse(argsText) } catch { toast.error(t('脚本参数必须是 JSON 字符串数组')); return }
        if (!Array.isArray(args) || args.some(a => typeof a !== 'string')) { toast.error(t('脚本参数必须是 JSON 字符串数组')); return }
        action = { type: 'script', path: scriptPath.trim(), interpreter, args, timeoutMs, authorized: true }
      }
    }
    const ok = await triggers.saveTrigger({
      ...(editing ? { id: editing.id } : {}),
      workspaceId,
      name: name.trim() || t('定时任务'),
      ...(mode === 'cron' ? { cron: cron.trim() } : {}),
      ...(mode === 'at' && at !== null ? { at } : {}),
      action,
      template: isConversation ? {
        prompt: prompt.trim(),
        permissionMode,
        backend,
        configId,
        // 外部 Agent 的「跟随默认」= 不写这个字段（省了就是 agent 自己的默认）
        ...(modelId ? { modelId } : {}),
        // 思考强度只对内置模型有意义：ACP 不读它，写进去只会让任务详情显示一个
        // agent 根本不会用的档位。`null`（未设置，按 Pi 的 off）也不写 —— 省了就是缺省语义。
        ...(!isAcpTarget && reasoningEffort ? { reasoningEffort } : {}),
        // 开关 + 来源**总是**带上（不能只在开启时写）：全局默认可能是开着的，
        // 用户在表单里明确关掉时得能把「关」这一状态存下来，否则触发时又按全局默认开回来。
        // 但**外部 Agent 那两个字段一律不写**：它自带工具、不读它们，写进去只会让任务详情
        // 显示「浏览器：开启」这种假事实（表单里这两颗对 ACP 是灰占位，用户根本没碰过）。
        ...(isAcpTarget
          ? {}
          : {
              browserSettings,
              ...(chosenMcpIds.length ? { mcpServerIds: chosenMcpIds } : {})
            })
      } : { permissionMode: 'full' },
      enabled: editing?.enabled ?? true
    })
    if (ok) onDone()
  }

  return (
    <form
      id={FORM_ID}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="trigger-name">{t('名称')}</Label>
        <Input
          variant="muted"
          id="trigger-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('每天巡检依赖')}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="trigger-action">{t('执行动作')}</Label>
        {/* Base UI 的弹层未挂载时需由 items 解析选中项标签，否则首帧会显示内部 value。 */}
        <Select items={{ conversation: t('开启 AI 对话'), command: t('执行命令'), script: t('执行脚本') }} value={actionType} onValueChange={value => { setActionType(value as TaskTriggerAction['type']); setAuthorized(false) }}>
          <SelectTrigger id="trigger-action" variant="muted"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="conversation">{t('开启 AI 对话')}</SelectItem>
            <SelectItem value="command">{t('执行命令')}</SelectItem>
            <SelectItem value="script">{t('执行脚本')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {!isConversation && <div className="space-y-3">
        {actionType === 'command' ? <div className="space-y-1.5">
          <Label htmlFor="trigger-command">{t('命令')}</Label>
          <Input id="trigger-command" variant="muted" value={command} required spellCheck={false} autoCapitalize="none" onChange={e => { setCommand(e.target.value); setAuthorized(false) }} />
        </div> : <>
          <div className="space-y-1.5"><Label htmlFor="trigger-script">{t('脚本路径（工作区内）')}</Label>
            <Input id="trigger-script" variant="muted" value={scriptPath} required spellCheck={false} autoCapitalize="none" onChange={e => { setScriptPath(e.target.value); setAuthorized(false) }} />
          </div>
          <div className="space-y-1.5"><Label htmlFor="trigger-interpreter">{t('解释器')}</Label>
            <Select items={{ bash: 'bash', python: 'python', node: 'node', powershell: 'PowerShell (pwsh)' }} value={interpreter} onValueChange={value => { setInterpreter(value as typeof interpreter); setAuthorized(false) }}>
              <SelectTrigger id="trigger-interpreter" variant="muted"><SelectValue /></SelectTrigger>
              <SelectContent>{(['bash', 'python', 'node', 'powershell'] as const).map(value => <SelectItem key={value} value={value}>{value === 'powershell' ? 'PowerShell (pwsh)' : value}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5"><Label htmlFor="trigger-args">{t('参数（JSON 字符串数组）')}</Label>
            <Input id="trigger-args" variant="muted" value={argsText} spellCheck={false} autoCapitalize="none" onChange={e => { setArgsText(e.target.value); setAuthorized(false) }} />
          </div>
        </>}
        <div className="space-y-1.5"><Label htmlFor="trigger-timeout">{t('超时（秒）')}</Label>
          <Input id="trigger-timeout" variant="muted" type="number" min={1} max={86400} required value={timeoutSeconds} onChange={e => { setTimeoutSeconds(e.target.value); setAuthorized(false) }} />
        </div>
        <WorkspacePicker value={workspaceId} workspaces={workspaces.filter(w => !!w.path && !w.remote && !w.container)} onChange={id => { setWorkspaceId(id); setAuthorized(false) }} placeholder={t('选择工作区')} />
        <p id="trigger-execution-help" className="text-xs leading-5 text-muted-foreground">{t('命令在 Fizz 服务所在机器执行，不在手机或浏览器中执行。使用宿主默认 Shell，以完全访问权限运行，不受工作区写入沙箱限制；上一轮未结束时跳过下一轮。')}</p>
        <div className="flex items-start gap-2">
          <Checkbox id="trigger-authorized" checked={authorized} onCheckedChange={value => setAuthorized(value === true)} aria-describedby="trigger-execution-help" />
          <Label htmlFor="trigger-authorized">{t('我授权按此时间表执行上述命令 / 脚本')}</Label>
        </div>
      </div>}

      {/*
        需求框：**逐像素照「开始新对话」页的输入卡片**（`chat-surface.tsx` 的
        `ChatComposer` 那一坨）。聊天里那块是四层叠出来的，这里一层都不能少 ——
        少一层就是「看着像另一个控件」（第一版把四样塞进卡片里的同一行，用户直接看出来了）：

        1. 卡片**上方**一条能力工具条：浏览器 + MCP（与聊天同一排、同一顺序）。
           一个 MCP server 都没配时那颗不渲染，但**这一行照渲**（地球那颗常在）；
        2. 卡片本体 `rounded-xl border border-border bg-card/70` + 无边框 textarea
           （尺寸、`field-sizing-content`、隐藏滚动条全照 `Composer` 的类名抄）；
        3. 卡片**内部**操作行 `justify-between`：左边权限、右边模型（聊天里右边还有
           语音 / 发送两颗圆钮，它们属于「发送」这个动作，表单的提交在弹窗外面的 footer，
           所以这里不复制 —— 复制会出现两个提交入口）；
        4. 卡片**下方**那条工作区窄条（`bg-sidebar/60` + `mx-3` + 圆下角），
           与聊天里「选择工作区」那条**同一个东西、同一个位置**。
      */}
      {isConversation && <div className="space-y-1.5">
        <Label htmlFor="trigger-prompt">{t('需求')}</Label>
        <div>
          {/* 与聊天工具条同一条判据：浏览器没装 → 那颗不出现；连 MCP 也没配 →
              整行不渲染（空行会把需求框往下推，看着像多了一段空白）。

              选的是**外部 Agent** 时这一排不生效：`browser_*` 工具与提示词里的浏览器说明
              只在**内置链路**注入，MCP 也是按会话勾给内置 agent 的；ACP 走外部 agent，
              它自带工具、也不读 template.browserSettings / mcpServerIds（见 scheduler 的
              建会话那一段）。所以与「开始新对话」页同一套处理 —— 画灰占位把高度占住
              （在这里当场把目标从内置切到外部 Agent 时需求框不会上下跳），不给能点的开关。 */}
          {isAcpTarget ? (
            (browserInstalled || mcpServers.length > 0) && (
              <div className="mb-2">
                <ComposerToolbarPlaceholder
                  browser={browserInstalled}
                  mcp={mcpServers.length > 0}
                />
              </div>
            )
          ) : (browserInstalled || mcpServers.length > 0) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {/* 浏览器工具跑在**服务端**，无人值守的任务一样能用（见 template.browserSettings） */}
              {browserInstalled && (
                <BrowserPicker
                  value={browserSettings}
                  onChange={(patch) =>
                    setBrowserSettings((prev) => ({ ...prev, ...patch }))
                  }
                />
              )}
              {mcpServers.length > 0 && (
                <McpPicker
                  servers={mcpServers}
                  value={mcpServerIds}
                  onChange={setMcpServerIds}
                  onOpenSettings={onOpenSettings}
                />
              )}
            </div>
          )}
          {/* 整卡吃 `bg-muted`（不再描边）：里面那颗 textarea 仍是 `bg-transparent`，
              靠卡片露底色 —— 这样弹窗里的需求框与其它灰底输入框同一个色值，
              底下那排权限 / 模型 pill 也落在同一块灰上（描边卡 + 透明框会和其余表单脱节） */}
          <div className="rounded-xl bg-muted transition-colors">
            <textarea
              id="trigger-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              placeholder={t('例：检查依赖有没有新版本，有就升级并提交')}
              className="block max-h-40 min-h-[72px] w-full resize-none bg-transparent px-3 py-2.5 text-sm leading-relaxed outline-none [scrollbar-width:none] placeholder:text-muted-foreground field-sizing-content [&::-webkit-scrollbar]:hidden"
            />
            {/* 操作行：左权限、右模型。`min-w-0` 两边都给 —— 窄屏时模型 pill 自己截断，
                而不是把这一行顶出卡片（与 `Composer` 同一条规矩，见那边的注释） */}
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <div className="flex min-w-0 items-center gap-1">
                <PermissionPill value={permissionMode} onChange={setPermissionMode} />
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <ModelPicker
                  models={models}
                  acpAgents={acpAgents}
                  value={modelTarget}
                  onChange={setModelTarget}
                  // 「配置 · 模型」：表单比聊天工具条宽，带上配置名少一次猜
                  showProvider
                  emptyLabel={t('选择 Agent')}
                  emptyTitle={t(
                    '触发时用什么跑：内置模型（配置 → 模型），或外部 Agent（ACP，可跟随它自己的默认模型）'
                  )}
                  defaultContextWindow={defaultContextWindow}
                  onOpenSettings={onOpenSettings}
                  // ACP 模型清单：首次进入某个 agent 时拉一次并落盘（刷新在标题行尾）
                  onLoadAcpModels={app.loadAcpModels}
                  // 与「新建对话」那颗同一条：选完模型不关面板，底部思考强度要能接着调
                  closeOnSelect={false}
                  {...(showReasoningEffort
                    ? {
                        footer: (
                          <ReasoningEffortPanel
                            value={reasoningEffort}
                            onChange={setReasoningEffort}
                          />
                        )
                      }
                    : {})}
                />
              </div>
            </div>
          </div>
          {/* 卡片下方那条工作区窄条：与聊天里同一处、同一套皮（贴着卡片、圆下角） */}
          <div className="mx-3 flex min-w-0 items-center gap-2 rounded-b-lg bg-sidebar/60 px-1">
            <WorkspacePicker
              value={workspaceId}
              workspaces={workspaces}
              onChange={setWorkspaceId}
              // 与同排的模型下拉一致向上弹（弹窗底部空间有限，向下会贴到按钮栏）
              side="top"
              placeholder={t('选择工作区')}
              title={t('工作区：Agent 只能读写这个目录里的东西。定时任务必须绑定一个项目')}
              // 与命令面板同一份动作（远端那条除外）：选择文件夹 / 从 Git 导入 / 新建容器型项目
              actions={pickerActions}
              onAction={onWorkspaceAction}
            />
          </div>
          {workspaceDialogs}
        </div>
        {selectedWorkspace?.dirMissing ? (
          <p className="flex items-start gap-1.5 text-xs leading-5 text-destructive">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            {t('这个工作区的目录已不存在（{path}），保存会被拒绝：请重新选择工作区。', {
              path: selectedWorkspace.path
            })}
          </p>
        ) : null}
        {/* 远端工作区仍可能被选到（已有任务、或者在命令面板里新建后回来改），但定时任务
            首期跑不了它：调度器与保存接口都会拒（`requireUsableTriggerWorkspace`）。
            在这儿先说清，别等点了保存才被 toast 打回 —— 表单里那两条警告是同一个口径 */}
        {workspaceIsRemote ? (
          <p className="flex items-start gap-1.5 text-xs leading-5 text-destructive">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            {t('远端工作区首期不支持定时任务（触发时够不到 SSH 主机上的目录）：请改选本机工作区。')}
          </p>
        ) : null}
        <p className="text-xs leading-5 text-muted-foreground">
          {workspaceId
            ? t('每次触发都跑在这个工作区。')
            : t('请先选择一个工作区：定时任务必须绑定项目。')}
          {isAcpTarget
            ? t('思考强度 / 浏览器 / MCP 只对内置模型生效。')
            : t('浏览器工具跑在服务端。')}
          {t('必须选一个目标，不会替你挑。')}
        </p>
      </div>}

      <div className="space-y-1.5">
        <Label>{t('触发方式')}</Label>
        {/* 触发方式用 shadcn Tabs（与 `QuickActionsDialog` 的「类型」同一套）：只有两项、
            且内容区（cron 输入 / 时刻选择）就在下面那两块，所以**不挂 `TabsContent`** ——
            这里只当选择器用。下拉那版要「点开 → 选 → 再往下看」，页签把「选哪种」和
            「填什么」连成一块。 */}
        <Tabs value={mode} onValueChange={(value) => setMode(value as Mode)}>
          {/* `w-full`：与下面那些输入框同宽；每个 trigger 自己 `flex-1`，两半均分 */}
          <TabsList className="w-full">
            <TabsTrigger value="cron">{t('按时间表（cron）')}</TabsTrigger>
            <TabsTrigger value="at">{t('一次性（指定时刻）')}</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {mode === 'cron' && (
        <div className="space-y-1.5">
          <Label htmlFor="trigger-cron">{t('cron 表达式')}</Label>
          <Input
            variant="muted"
            id="trigger-cron"
            value={cron}
            onChange={(e) => setCron(e.target.value)}
            className="font-mono text-xs"
            placeholder="0 9 * * *"
          />
          <div className="flex flex-wrap gap-1 pt-1">
            {CRON_PRESETS.map((preset) => (
              // 在 form 里，按钮默认是 submit —— 不写死 type 的话点预设会直接提交
              <Button
                key={preset.expr}
                type="button"
                variant="outline"
                size="sm"
                className="h-6 text-xs"
                onClick={() => setCron(preset.expr)}
              >
                {t(preset.label)}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {t('分 时 日 月 周（周日为 0）')}
          </p>
        </div>
      )}

      {mode === 'at' && (
        <div className="space-y-1.5">
          <Label htmlFor="trigger-at">{t('触发时刻')}</Label>
          {/* 日期 + 24 小时时间（`@fizz/ui/date-time-picker`）：不用原生 `datetime-local` ——
              它的面板由浏览器画、跟不了主题，各平台还长得完全不一样 */}
          <DateTimePicker
            id="trigger-at"
            // 受控：Date 每次渲染新建一个不影响（Popover 内部不比较引用），只读它取时分
            value={at !== null ? new Date(at) : null}
            onChange={(next) => setAt(next ? next.getTime() : null)}
          />
          <p className="text-xs text-muted-foreground">{t('到点触发一次，之后自动停用')}</p>
        </div>
      )}

      {/*
        ⚠️ confirm 档在无人值守下等于「写操作全被拒」——`guardWrite` 等不到答复会 fail-closed。
        这不是能靠提示糊过去的小字，所以在选中它时给一条醒目的警告。
      */}
      {isConversation && permissionMode === 'confirm' && (
        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-700 dark:text-amber-500">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t(
              '「确认模式」要先有人点「允许」才放行写操作，而定任务跑的时候旁边通常没人 —— 写文件 / 执行命令会被拒绝。无人值守请选「完全访问」；只想看不想改就选「只读模式」。'
            )}
          </span>
        </p>
      )}

      {/*
        外部 Agent 的权限是**它自己发的请求**（不是内置工具那套档位）：只有「完全访问」才会
        自动放行，其余档一律等用户答复 —— 无人值守时等于等超时再拒绝。这条必须显式说出来，
        否则用户会看到「任务跑了，但 agent 什么也没干」。
      */}
      {isConversation && isAcpTarget && permissionMode !== 'full' && (
        <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-amber-700 dark:text-amber-500">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {t(
              '外部 Agent 的权限请求只有「完全访问」才会自动放行；当前档位下这些请求会一直等不到人答复，超时后被拒绝 —— 需要它真的动手时请选「完全访问」。'
            )}
          </span>
        </p>
      )}

      {isConversation && <p className="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
        <CalendarClock className="mt-0.5 size-3.5 shrink-0" />
        {t(
          '触发的会话与手动新建的会话完全一样（侧栏可回看、可继续对话），区别只是「谁按的开始」。'
        )}
      </p>}
    </form>
  )
}
