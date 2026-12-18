/**
 * Monaco DiffEditor 封装：左侧只读基准、右侧可编辑结果（冲突合并页用）。
 *
 * 几点和 `MonacoEditor` 不同的地方：
 * - `@monaco-editor/react` 的 `DiffEditor` **没有 `onChange` prop**，结果侧改动的通知只能
 *   在 `onMount` 里订阅 `getModifiedEditor().onDidChangeModelContent` 自己接。父层仍按
 *   `value` + `onChange` 受控使用：`modified` prop 回来时组件内部发现值相同就跳过 aborted
 *   写入，不会把光标顶回开头。
 * - 两个模型都**不传 URI**（不传 `originalModelPath` / `modifiedModelPath`）：传了同一条
 *   路径会撞到同一个 model，diff 就成了「自己和自己比」；不传时 Monaco 各自建匿名 model。
 * - 窄容器下交给 `useInlineViewWhenSpaceIsLimited` 自动退回内联 diff，不会硬把左右
 *   两栏挤成两条窄缝。
 * - 主题、字体、右键「添加到会话」都与 `MonacoEditor` 走同一套（共用这份模块导出的
 *   主题定义 / worker 壳替换 / 字号订阅）。
 */
import { DiffEditor, type DiffOnMount, type Monaco, type MonacoDiffEditor as MonacoDiffEditorInstance } from '@monaco-editor/react'
import type { editor as MonacoEditorNs } from 'monaco-editor'
import './monaco-editor.css'
import { useEffect, useRef, useState } from 'react'
import { Spinner } from '@fizz/ui/spinner'
import {
  defineFizzThemes,
  installCspSafeWorkerShim,
  MONO_FALLBACK,
  themeMonoFamily,
  useIsDarkTheme
} from '@fizz/agent-kit/features/files/MonacoEditor'
import { loadCodeFontSize, subscribeCodeFontSize } from '@fizz/agent-kit/shared/lib/code-font'
import { useThemeRevision } from '@fizz/agent-kit/shared/lib/code-theme'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { configureMonacoLoader } from '@fizz/agent-kit/shared/lib/monaco-loader'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'

// 与 MonacoEditor 同一份 vs 路径配置（幂等）
configureMonacoLoader()

/** 结果区某一行上方的 CodeLens 按钮（冲突合并的逐块「采用」操作用） */
export interface DiffCodeLensItem {
  title: string
  /** 1-based 行号 */
  line: number
  /** 点击后原样回传给 `onCodeLensAction` 的标识 */
  action: string
}

export interface MonacoDiffEditorProps {
  /** 只读基准（并排时左侧，内联时被删的那一侧） */
  original: string
  /** 可编辑结果（并排时右侧） */
  value: string
  onChange?: (value: string) => void
  language?: string
  readOnly?: boolean
  /** 工作区相对路径：右键「添加文本 / 选区到会话」要带出处 */
  path?: string
  /** 右键「添加文本 / 选区到会话」的落点 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /**
   * 根据当前结果文本生成逐行 CodeLens（只在可编辑侧生效）。
   * 内容变化时 Monaco 会用最新文本重新调用；不要从父层闭包里读旧值。
   */
  codeLenses?: (text: string) => DiffCodeLensItem[]
  onCodeLensAction?: (action: string) => void
}

/** 每个 DiffEditor 实例一个独立的命令 id：CodeLens 的 command 走全局注册表，不能共用 */
let lensCommandSequence = 0

const MonacoDiffEditor = ({
  original,
  value,
  onChange,
  language = 'plaintext',
  readOnly = false,
  path,
  onInsertSnippet,
  codeLenses,
  onCodeLensAction
}: MonacoDiffEditorProps) => {
  const tr = useT()
  /** 切语言后右键菜单文案要跟着换：`addAction` 的 label 是注册时定的，得重注册 */
  const uiLanguage = useLanguage()
  const isDark = useIsDarkTheme()
  /** 配色主题的 revision：换主题 / 改代码色时重新 define 主题 */
  const revision = useThemeRevision()
  const [editorFontSize, setEditorFontSize] = useState<number>(() => loadCodeFontSize())
  useEffect(() => subscribeCodeFontSize(setEditorFontSize), [])
  const [mounted, setMounted] = useState(false)

  /** 编辑器所在容器：等宽字体跟随主题（同 MonacoEditor 的 `--fizz-font-mono` 口径） */
  const containerRef = useRef<HTMLDivElement | null>(null)
  const diffRef = useRef<MonacoDiffEditorInstance | null>(null)
  const monacoRef = useRef<Monaco | null>(null)
  /** 回调走 ref：调用方每次渲染都是新函数，不该触发重新订阅 / 重新注册菜单 */
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const onInsertSnippetRef = useRef(onInsertSnippet)
  onInsertSnippetRef.current = onInsertSnippet
  const codeLensesRef = useRef(codeLenses)
  codeLensesRef.current = codeLenses
  const onCodeLensActionRef = useRef(onCodeLensAction)
  onCodeLensActionRef.current = onCodeLensAction
  const [lensCommandId] = useState(() => `fizz.diff.lens.${++lensCommandSequence}`)
  const hasCodeLenses = typeof codeLenses === 'function'

  const handleMount: DiffOnMount = (editor) => {
    diffRef.current = editor
    // codeLens 选项默认开着，这里显式打开一次，避免 DiffEditor 没把它转发给可编辑侧
    editor.getModifiedEditor().updateOptions({ codeLens: true })
    setMounted(true)
  }

  /** DiffEditor 没有 onChange prop：监听可编辑侧的内容变化自己回调（卸载 / 重建时释放订阅） */
  useEffect(() => {
    const editor = diffRef.current
    if (!mounted || !editor) return
    const modified = editor.getModifiedEditor()
    const subscription = modified.onDidChangeModelContent(() => {
      onChangeRef.current?.(modified.getValue())
    })
    return () => subscription.dispose()
  }, [mounted])

  /**
   * 主题 / 字号变化：重新 define 主题 + setTheme，并把字体同步给两侧编辑器。
   * `defineTheme` 只影响之后创建的实例，所以已挂载的实例必须显式 `setTheme`。
   */
  useEffect(() => {
    const monaco = monacoRef.current
    if (!monaco) return
    defineFizzThemes(monaco)
    monaco.editor.setTheme(isDark ? 'fizz-dark' : 'fizz-light')
    const editor = diffRef.current
    if (!editor) return
    const fontFamily = themeMonoFamily(containerRef.current)
    editor.getOriginalEditor().updateOptions({ fontFamily, fontSize: editorFontSize })
    editor.getModifiedEditor().updateOptions({ fontFamily, fontSize: editorFontSize })
  }, [revision, isDark, mounted, editorFontSize])

  /**
   * 结果侧的 CodeLens（冲突块按钮）：Monaco 独立版自带 codelens 贡献，`codeLens`
   * 默认就开着；这里只按当前语言注册 provider，并用已挂载的可编辑侧 model 做过滤，
   * 避免同语言的其他编辑器也冒出冲突按钮。命令回调经 ref 取最新闭包。
   */
  useEffect(() => {
    const monaco = monacoRef.current
    const editor = diffRef.current
    if (!mounted || !monaco || !editor || !hasCodeLenses) return
    const command = monaco.editor.registerCommand(lensCommandId, (_accessor: unknown, action: unknown) => {
      onCodeLensActionRef.current?.(String(action))
    })
    const provider = monaco.languages.registerCodeLensProvider(language, {
      provideCodeLenses(model: MonacoEditorNs.ITextModel) {
        const modified = diffRef.current?.getModifiedEditor()
        if (!modified || modified.getModel() !== model) return { lenses: [] }
        const items = codeLensesRef.current?.(model.getValue()) ?? []
        return {
          lenses: items.map((item, index) => ({
            id: `${lensCommandId}:${index}`,
            range: { startLineNumber: item.line, startColumn: 1, endLineNumber: item.line, endColumn: 1 },
            command: { id: lensCommandId, title: item.title, arguments: [item.action] }
          }))
        }
      }
    })
    return () => {
      provider.dispose()
      command.dispose()
    }
  }, [mounted, language, hasCodeLenses, lensCommandId])

  /** 右键菜单：与 MonacoEditor 的「添加文本 / 选区到会话」一致，挂在可编辑结果侧 */
  const canInsertSnippet = typeof onInsertSnippet === 'function'
  useEffect(() => {
    const editor = diffRef.current
    if (!mounted || !editor || !canInsertSnippet || !path) return
    const modified = editor.getModifiedEditor()
    const actions = [
      modified.addAction({
        id: 'fizz.diff.addTextToConversation',
        label: tr('添加文本到会话'),
        contextMenuGroupId: '1_modification',
        contextMenuOrder: 1.1,
        run: (target) => {
          const model = target.getModel()
          if (!model) return
          onInsertSnippetRef.current?.({ path, text: model.getValue(), language })
        }
      }),
      modified.addAction({
        id: 'fizz.diff.addSelectionToConversation',
        label: tr('添加选区到会话'),
        precondition: 'editorHasSelection',
        contextMenuGroupId: '1_modification',
        contextMenuOrder: 1.2,
        run: (target) => {
          const model = target.getModel()
          const selection = target.getSelection()
          if (!model || !selection) return
          const text = model.getValueInRange(selection)
          if (!text) return
          onInsertSnippetRef.current?.({
            path,
            text,
            startLine: selection.startLineNumber,
            endLine: selection.endLineNumber,
            language
          })
        }
      })
    ]
    return () => {
      for (const action of actions) action.dispose()
    }
  }, [mounted, canInsertSnippet, uiLanguage, language, path, tr])

  return (
    <div ref={containerRef} className="fizz-monaco h-full bg-background">
      <DiffEditor
        height="100%"
        language={language}
        theme={isDark ? 'fizz-dark' : 'fizz-light'}
        original={original}
        modified={value}
        loading={
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            {tr('加载中…')}
          </span>
        }
        beforeMount={(monaco) => {
          // 先装 worker 壳替换再定义主题：替换只做一次，装晚了第一个 worker 就走 blob 被 CSP 拦
          installCspSafeWorkerShim()
          monacoRef.current = monaco
          defineFizzThemes(monaco)
        }}
        onMount={handleMount}
        options={{
          originalEditable: false,
          readOnly,
          codeLens: true,
          renderSideBySide: true,
          useInlineViewWhenSpaceIsLimited: true,
          minimap: { enabled: false },
          // 冲突文件不展示诊断标记，避免缺少项目上下文时满屏误报
          renderValidationDecorations: 'off',
          wordWrap: 'on',
          automaticLayout: true,
          scrollBeyondLastLine: false,
          fontSize: editorFontSize,
          fontFamily: MONO_FALLBACK
        }}
      />
    </div>
  )
}

export default MonacoDiffEditor
