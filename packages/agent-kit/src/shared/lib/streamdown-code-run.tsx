"use client";

/**
 * Streamdown 代码块的「运行」按钮（命令类围栏）。
 *
 * 对话里用 `StreamdownCodeRunProvider` 注入工作区快捷功能同一套执行通道
 * （`runQuickCommand`：在工作区目录**新开一条**终端跑命令，不占用已有终端）。
 * 只有命令类语言（bash / sh / zsh / powershell / cmd …）的围栏代码块会多出这颗按钮；
 * 其他语言、行内代码、mermaid / 自定义 renderer 原样交给 `defaultComponents.code`，
 * 不复制也不改变 Streamdown 的默认行为。文件预览 / 技能预览不在 Provider 里，不受影响。
 *
 * 为什么覆盖 `components.code` 而不是在 `pre` 上叠一颗按钮：
 * Streamdown 的复制 / 下载按钮在 CodeBlock 内部的 actions 容器里（`top-2 right-2`），
 * 从外面叠一颗会盖住复制按钮或对不齐。Streamdown 导出了 `CodeBlock` /
 * `CodeBlockCopyButton` / `CodeBlockDownloadButton`，可以直接沿用同一套容器、高亮与
 * 控件开关，把运行按钮排在它们左边。
 */
import {
  createContext,
  isValidElement,
  useContext,
  useState,
  type ComponentProps,
  type ComponentType,
  type ReactNode
} from 'react'
import {
  CodeBlock,
  CodeBlockCopyButton,
  CodeBlockDownloadButton,
  StreamdownContext,
  defaultComponents,
  useIsCodeFenceIncomplete,
  type StreamdownContextType
} from 'streamdown'
import { Loader2, Play } from 'lucide-react'
import { toast } from 'sonner'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/** 在终端里执行一段命令；`null` = 当前场景不支持运行（按钮不出现） */
export const StreamdownCodeRunContext = createContext<((command: string) => Promise<void>) | null>(null)

export function StreamdownCodeRunProvider({
  onRunCommand,
  children
}: {
  onRunCommand: ((command: string) => Promise<void>) | null
  children: ReactNode
}) {
  return (
    <StreamdownCodeRunContext.Provider value={onRunCommand}>
      {children}
    </StreamdownCodeRunContext.Provider>
  )
}

/**
 * 可以直接丢进终端执行的围栏语言。
 * 只收 shell 系（含 Windows 两种）；`console` / `terminal` 常见于带提示符或输出的示例，
 * 但聊天里贴出的这类代码块大多就是整段命令，统一按命令处理。
 */
const COMMAND_LANGUAGES = new Set([
  'bash',
  'sh',
  'shell',
  'shellscript',
  'zsh',
  'fish',
  'ksh',
  'csh',
  'tcsh',
  'ash',
  'dash',
  'powershell',
  'pwsh',
  'ps1',
  'cmd',
  'bat',
  'batch',
  'console',
  'terminal'
])

function isCommandLanguage(language: string): boolean {
  return COMMAND_LANGUAGES.has(language.toLowerCase())
}

type CodeElementProps = {
  node?: { properties?: { metastring?: unknown } }
  className?: string
  children?: ReactNode
  'data-block'?: unknown
  [key: string]: unknown
}

const DefaultCode = defaultComponents.code as unknown as ComponentType<CodeElementProps>

/** 从 code 元素的 children 里取纯文本（字符串 / 元素 / 数组三种形态都认） */
function codeText(children: ReactNode): string {
  if (typeof children === 'string') return children
  if (typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(codeText).join('')
  if (isValidElement(children)) {
    return codeText((children.props as { children?: ReactNode }).children)
  }
  return ''
}

/** 与 Streamdown 内部的 `_o` 同口径：controls 可以是 boolean，也可以按 code 分项 */
function codeControlEnabled(
  controls: StreamdownContextType['controls'],
  key: 'copy' | 'download'
): boolean {
  if (typeof controls === 'boolean') return controls
  const code = controls.code
  if (code === false) return false
  if (code === true || code === undefined) return true
  return code[key] !== false
}

function RunCommandButton({
  command,
  onRun
}: {
  command: string
  onRun: (command: string) => Promise<void>
}) {
  const tr = useT()
  const [running, setRunning] = useState(false)
  const run = async (): Promise<void> => {
    if (running) return
    setRunning(true)
    try {
      await onRun(command)
    } catch (error) {
      toast.error(
        tr('运行命令失败：{error}', {
          error: error instanceof Error ? error.message : String(error)
        })
      )
    } finally {
      setRunning(false)
    }
  }
  const label = tr('在终端执行')
  return (
    <button
      aria-label={label}
      className="cursor-pointer p-1 text-muted-foreground transition-all hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
      data-streamdown="code-block-run-button"
      disabled={running}
      onClick={() => void run()}
      title={label}
      type="button"
    >
      {running ? (
        <Loader2 aria-hidden="true" className="animate-spin" size={14} />
      ) : (
        <Play aria-hidden="true" size={14} />
      )}
    </button>
  )
}

export function StreamdownCodeBlock(props: CodeElementProps) {
  const runCommand = useContext(StreamdownCodeRunContext)
  const { controls, lineNumbers } = useContext(StreamdownContext)
  const isIncomplete = useIsCodeFenceIncomplete()
  const className = typeof props.className === 'string' ? props.className : undefined
  const language = className?.match(/language-([^\s]+)/)?.[1] ?? ''
  const code = codeText(props.children)
  const isFenced = 'data-block' in props

  // 行内代码 / 非命令语言 / 没有注入执行通道：保持 Streamdown 默认渲染
  if (!runCommand || !isFenced || !isCommandLanguage(language) || !code.trim()) {
    return <DefaultCode {...props} />
  }

  // 末尾换行在 `toTerminalInput` 里会多敲一次空回车；展示与复制仍用原始 code
  const command = code.replace(/[\r\n]+$/, '')
  const metastring =
    typeof props.node?.properties?.metastring === 'string'
      ? props.node.properties.metastring
      : undefined
  const startLineMatch = metastring?.match(/startLine=(\d+)/)
  const startLine = startLineMatch ? Number.parseInt(startLineMatch[1], 10) : undefined
  const showLineNumbers = !(metastring && /\bnoLineNumbers\b/.test(metastring)) && lineNumbers !== false
  const showCopy = codeControlEnabled(controls, 'copy')
  const showDownload = codeControlEnabled(controls, 'download')
  const copyConfig =
    typeof controls === 'object' &&
    controls !== null &&
    typeof controls.code === 'object' &&
    controls.code !== null
      ? controls.code.copy
      : undefined
  // Streamdown 的 `onError(error)` 与按钮原生 `onError(event)` 同名相冲，其类型是交集；
  // 运行时只取 copy 配置里的两个回调，这里桥接一下类型。
  const copyProps = (
    typeof copyConfig === 'object' && copyConfig !== null ? copyConfig : {}
  ) as unknown as ComponentProps<typeof CodeBlockCopyButton>

  return (
    <CodeBlock
      className={className}
      code={code}
      isIncomplete={isIncomplete}
      language={language}
      lineNumbers={showLineNumbers}
      startLine={startLine}
    >
      <RunCommandButton command={command} onRun={runCommand} />
      {showDownload ? <CodeBlockDownloadButton code={code} language={language} /> : null}
      {showCopy ? <CodeBlockCopyButton {...copyProps} /> : null}
    </CodeBlock>
  )
}
