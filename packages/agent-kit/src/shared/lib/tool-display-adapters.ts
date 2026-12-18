/**
 * Agent 工具展示适配器：把不同后端的工具名 / 入参折成 UI 可消费的语义。
 *
 * UI 不应从一个看似通用的字段名（例如 `read.file_path`）推断外部 Agent 的工具含义。
 * 每个适配器按来源明确声明语义；未注册 / 未知工具回到通用展示，保留原始 input/output。
 */
import type { AgentMessagePart } from '@fizz/contracts/types'

export type ToolDisplaySemantic =
  | 'command'
  | 'file-read'
  | 'file-write'
  | 'file-edit'
  | 'search'
  | 'url'
  | 'named'
  | 'task-wait'
  | 'task-cancel'
  | 'generic'

export type ToolDisplayPart = Extract<AgentMessagePart, { type: 'tool-call' }>

export interface ToolDisplayDescriptor {
  /** 已本地化的标题；缺省时由通用工具名映射提供标题。 */
  label?: string
  semantic: ToolDisplaySemantic
  /** 头部与步骤摘要使用的一行明细。 */
  detail?: string
  /** 主值保留原始值，UI 可按语义加命令前缀或渲染专用结果。 */
  value?: string
  /** 流式入参的明细前缀（例如 run_command 的 `$ `）。 */
  detailPrefix?: string
  /** 只有适配器确信字段表示当前工作区文件时才提供，避免误开外部路径。 */
  filePath?: string
  /** 流式 JSON 入参中可显示的明细字段，按适配器声明的顺序尝试。 */
  previewDetailFields?: readonly string[]
  /** 流式 JSON 入参中可直接预览的内容字段。 */
  previewTextFields?: readonly string[]
}

export interface ToolDisplayAdapter {
  /** `builtin`、`acp` 或 `acp:<agent-config-id>`。具体 agent 适配器优先于协议通用适配器。 */
  id: string
  resolve(part: ToolDisplayPart): ToolDisplayDescriptor
}

const adapters = new Map<string, ToolDisplayAdapter>()

/** 注册一个来源适配器；返回的 disposer 只会撤销本次注册。 */
export function registerToolDisplayAdapter(adapter: ToolDisplayAdapter): () => void {
  const previous = adapters.get(adapter.id)
  adapters.set(adapter.id, adapter)
  return () => {
    if (adapters.get(adapter.id) !== adapter) return
    if (previous) adapters.set(adapter.id, previous)
    else adapters.delete(adapter.id)
  }
}

function objectInput(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function firstString(input: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return undefined
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function builtin(part: ToolDisplayPart): ToolDisplayDescriptor {
  const input = objectInput(part.input)
  const name = part.toolName
  if (name === 'run_command') {
    const value = firstString(input, ['command', 'cmd'])
    return {
      semantic: 'command',
      ...(value ? { value, detail: oneLine(`$ ${value}`) } : {}),
      detailPrefix: '$ ',
      previewDetailFields: ['command', 'cmd']
    }
  }
  if (name === 'read' || name === 'write' || name === 'edit') {
    const field = 'file_path'
    const value = firstString(input, [field])
    return {
      semantic: name === 'read' ? 'file-read' : name === 'write' ? 'file-write' : 'file-edit',
      ...(value ? { value, detail: oneLine(value), filePath: value } : {}),
      previewDetailFields: [field],
      ...(name === 'write' ? { previewTextFields: ['content'] } : {}),
      ...(name === 'edit' ? { previewTextFields: ['new_string'] } : {})
    }
  }
  if (name === 'glob' || name === 'grep') {
    const fields = name === 'glob' ? ['pattern', 'query'] : ['pattern', 'query', 'keyword']
    const value = firstString(input, fields)
    return { semantic: 'search', ...(value ? { value, detail: oneLine(value) } : {}), previewDetailFields: fields }
  }
  if (name === 'web_fetch' || name === 'screenshot') {
    const value = firstString(input, ['url'])
    return { semantic: 'url', ...(value ? { value, detail: oneLine(value) } : {}), previewDetailFields: ['url'] }
  }
  if (name === 'skill') {
    const value = firstString(input, ['name', 'skill', 'path'])
    return { semantic: 'named', ...(value ? { value, detail: oneLine(value) } : {}), previewDetailFields: ['name', 'skill', 'path'] }
  }
  if (name === 'task_wait') {
    const ids = input.taskIds
    const listValue = Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === 'string').join('、')
      : undefined
    const value = listValue || firstString(input, ['taskId'])
    return { semantic: 'task-wait', ...(value ? { value, detail: oneLine(value) } : {}), previewDetailFields: ['taskIds', 'taskId'] }
  }
  if (name === 'task_cancel') {
    const ids = input.taskIds
    const value = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string').join('、') : undefined
    return { semantic: 'task-cancel', ...(value ? { value, detail: oneLine(value) } : {}), previewDetailFields: ['taskIds'] }
  }
  if (name === 'todowrite' || name === 'todo') {
    const todos = Array.isArray(input.todos) ? input.todos : []
    const done = todos.filter((item) => item && typeof item === 'object' &&
      (item as { status?: unknown }).status === 'completed').length
    return {
      semantic: 'generic',
      ...(todos.length ? { detail: `${done}/${todos.length} tasks` } : {})
    }
  }
  return { semantic: 'generic' }
}

/** ACP 通用兜底只依据协议 kind，不把某个 agent 的参数约定套到其他 agent 上。 */
function acp(part: ToolDisplayPart): ToolDisplayDescriptor {
  const kind = part.acpKind
  const input = objectInput(part.input)
  const legacyAcp = !part.toolAdapterId && (
    kind !== undefined || (part.acpContent?.length ?? 0) > 0 ||
    'filePath' in input || 'oldString' in input || 'newString' in input ||
    typeof part.title === 'string' && part.title.trim()
  )
  const fields = legacyAcp
    ? kind === 'execute'
      ? ['command', 'cmd']
      : kind === 'read' || kind === 'edit' || kind === 'delete' || kind === 'move'
        ? ['path', 'filePath', 'file_path']
        : kind === 'search'
          ? ['pattern', 'query', 'keyword']
          : part.toolName === 'read' || part.toolName === 'write' || part.toolName === 'edit'
            ? ['path', 'filePath', 'file_path']
            : []
    : []
  const value = firstString(input, fields)
  const title = typeof part.title === 'string' && part.title.trim() ? part.title : undefined
  let semantic: ToolDisplaySemantic = 'generic'
  if (kind === 'execute') semantic = 'command'
  else if (kind === 'read') semantic = 'file-read'
  else if (kind === 'edit' || kind === 'delete' || kind === 'move') semantic = 'file-edit'
  else if (kind === 'search') semantic = 'search'
  else if (legacyAcp && part.toolName === 'read') semantic = 'file-read'
  else if (legacyAcp && part.toolName === 'write') semantic = 'file-write'
  else if (legacyAcp && part.toolName === 'edit') semantic = 'file-edit'
  return {
    semantic,
    ...(value ? { value, detail: oneLine(semantic === 'command' ? `$ ${value}` : value) } : title ? { detail: oneLine(title) } : {}),
    ...(semantic === 'command' ? { detailPrefix: '$ ' } : {}),
    ...(fields.length ? { previewDetailFields: fields } : {})
  }
}

/**
 * Preset-specific streamed content fields. ACP kind establishes the operation;
 * the preset and exact tool name establish which provider input schema applies.
 * Calls that lack either piece keep the generic ACP preview.
 */
const ACP_PRESET_SCHEMAS: Record<string, {
  filePath: readonly string[]
  command: readonly string[]
  read: readonly string[]
  edit: readonly string[]
  write: readonly string[]
  execute: readonly string[]
  content: readonly string[]
  replacement: readonly string[]
}> = {
  open_code: {
    filePath: ['path', 'filePath'],
    command: ['command', 'cmd'],
    read: ['read'],
    edit: ['edit'],
    write: ['write'],
    execute: ['shell', 'bash'],
    content: ['content'],
    replacement: ['newString']
  },
  pi: {
    filePath: ['path'],
    command: ['command'],
    read: ['read'],
    edit: ['edit'],
    write: ['write'],
    execute: ['bash'],
    content: ['content'],
    replacement: ['newText']
  },
  claude_code: {
    filePath: ['file_path'],
    command: ['command'],
    read: ['read'],
    edit: ['edit'],
    write: ['write'],
    execute: ['bash'],
    content: ['content'],
    replacement: ['new_string']
  },
  /**
   * CodeBuddy（`codebuddy --acp`）：工具名与 Claude Code 同源（`Read` / `Edit` / `Write` /
   * `MultiEdit` / `Bash` / `PowerShell`），参数字段用 `file_path`；`acpPreset` 会先把工具名
   * 转小写，所以这里都写小写。少了这条 profile，ACP 通用适配器只拿得到 `title`：
   * 卡片上文件路径不可点（没有 `filePath`）、也不能按文件面板打开。
   */
  code_buddy: {
    filePath: ['file_path'],
    command: ['command'],
    read: ['read'],
    edit: ['edit', 'multiedit'],
    write: ['write'],
    execute: ['bash', 'powershell'],
    content: ['content'],
    replacement: ['new_string']
  }
}

function acpPreset(profile: string): ToolDisplayAdapter['resolve'] {
  const schema = ACP_PRESET_SCHEMAS[profile]

  return (part) => {
    const display = acp(part)
    if (!schema) return display
    // pi-acp 不填 name：文件类的 title 就是工具名，execute 的 title 则是完整命令。
    // 仅在 Pi profile 内采用这个约定，不能把任意 agent 的自然语言标题猜成参数。
    const piTitle = profile === 'pi' && typeof part.title === 'string' ? part.title : undefined
    const name = (piTitle && part.toolName === 'tool' ? piTitle : part.toolName).toLowerCase()
    if (piTitle?.trim() && piTitle !== 'bash' && part.acpKind === 'execute') {
      const value = firstString(objectInput(part.input), schema.command) ?? piTitle
      return { ...display, value, detail: oneLine(`$ ${value}`), detailPrefix: '$ ', previewDetailFields: schema.command }
    }
    const isRead = part.acpKind === 'read' && schema.read.includes(name)
    const isWrite = part.acpKind === 'edit' && schema.write.includes(name)
    const isEdit = part.acpKind === 'edit' && schema.edit.includes(name)
    const isExecute = part.acpKind === 'execute' && schema.execute.includes(name)
    if (!isRead && !isWrite && !isEdit && !isExecute) return display
    const input = objectInput(part.input)
    const fields = isExecute ? schema.command : schema.filePath
    const value = firstString(input, fields)
    const title = typeof part.title === 'string' && part.title.trim() ? oneLine(part.title) : undefined
    const base = { ...display }
    delete base.value
    delete base.detail
    return {
      ...base,
      ...(value ? {
        value,
        detail: oneLine(isExecute ? `$ ${value}` : value),
        ...(isExecute ? { detailPrefix: '$ ' } : { filePath: value })
      } : title ? { detail: title } : {}),
      previewDetailFields: fields,
      ...(isWrite ? { previewTextFields: schema.content } :
        isEdit && name !== 'multiedit' ? { previewTextFields: schema.replacement } : {})
    }
  }
}

registerToolDisplayAdapter({ id: 'builtin', resolve: builtin })
registerToolDisplayAdapter({ id: 'acp', resolve: acp })
registerToolDisplayAdapter({ id: 'generic', resolve: () => ({ semantic: 'generic' }) })
for (const profile of ['open_code', 'pi', 'claude_code', 'code_buddy']) {
  registerToolDisplayAdapter({ id: `acp-profile:${profile}`, resolve: acpPreset(profile) })
}

function sourceOf(part: ToolDisplayPart): string {
  if (part.toolAdapterId) return part.toolAdapterId
  if (part.acpKind || (part.acpContent?.length ?? 0) > 0) return 'acp'

  // 旧历史可能没有来源字段，但外部适配器已经把参数合并成 ACP 常见形状。
  // 这里只处理与内置 schema 明确冲突的字段；带 ACP title 也是旧 ACP 卡片的标志。
  // 不能把任意 `read` / `edit` 同名工具猜成 ACP；新事件始终由服务端写入显式
  // toolAdapterId。
  const input = objectInput(part.input)
  if (
    (part.toolName === 'read' || part.toolName === 'write' || part.toolName === 'edit') &&
    ('filePath' in input || 'oldString' in input || 'newString' in input ||
      typeof part.title === 'string' && part.title.trim())
  ) return 'acp'

  return 'builtin'
}

/** `renderAcpDirect` 等 ACP 专属视图的来源判定；未知命名空间不冒充 ACP。 */
export function isAcpToolDisplaySource(part: ToolDisplayPart): boolean {
  const id = sourceOf(part)
  return id === 'acp' || id.startsWith('acp:')
}

function adapterFor(id: string, profile?: string): ToolDisplayAdapter {
  const exact = adapters.get(id)
  if (exact) return exact
  const profileAdapter = id.startsWith('acp:') && profile
    ? adapters.get(`acp-profile:${profile}`)
    : undefined
  if (profileAdapter) return profileAdapter
  // Explicit ACP instances use the protocol adapter unless a more specific
  // adapter was registered for that config id. Unknown adapter namespaces stay
  // generic; they must never inherit Fizz's builtin input schema.
  if (id.startsWith('acp:')) return adapters.get('acp')!
  return adapters.get('generic')!
}

/** 按工具事件来源解析展示语义；历史消息没有 adapter id 时兼容旧 ACP 标记。 */
export function toolDisplayOf(part: ToolDisplayPart): ToolDisplayDescriptor {
  return adapterFor(sourceOf(part), part.toolAdapterProfile).resolve(part)
}

/** 当前适配器来源 id，供头部、图标和专属直显逻辑保持一致。 */
export function toolDisplayAdapterIdOf(part: ToolDisplayPart): string {
  return sourceOf(part)
}
