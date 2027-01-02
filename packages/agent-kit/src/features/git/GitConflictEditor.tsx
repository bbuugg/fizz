/** 三方输入只读，合并结果用可编辑的 Monaco DiffEditor（对比当前侧或传入侧）；带指纹校验后保存并暂存，绝不自动继续合并。 */
import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { GitConflictContent, GitWorkbenchAction } from '@fizz/workspace/git'
import { Alert, AlertDescription } from '@fizz/ui/alert'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@fizz/ui/collapsible'
import { Field, FieldLabel } from '@fizz/ui/field'
import { Label } from '@fizz/ui/label'
import { Spinner } from '@fizz/ui/spinner'
import MonacoEditor, { monacoLanguageOf } from '@fizz/agent-kit/features/files/MonacoEditor'
import { ReadOnlyFileText } from '@fizz/agent-kit/features/files/ReadOnlyFileText'
import MonacoDiffEditor, { type DiffCodeLensItem } from '@fizz/agent-kit/features/files/MonacoDiffEditor'
import { applyConflictChoice, parseConflictBlocks, type ConflictChoice } from '@fizz/agent-kit/features/git/conflict-markers'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { usesCoarsePointer } from '@fizz/agent-kit/shared/lib/supports-touch'

function sameConflict(a: GitConflictContent, b: GitConflictContent): boolean {
  return a.path === b.path && a.base === b.base && a.ours === b.ours && a.theirs === b.theirs &&
    a.result === b.result && a.fingerprint === b.fingerprint && a.binary === b.binary &&
    a.oursDeleted === b.oursDeleted && a.theirsDeleted === b.theirsDeleted
}

export function GitConflictEditor({ api, workspaceId, repo, path, busy, execute, refreshed, onInsertSnippet }: {
  api: NonNullable<AgentApp['api']>; workspaceId: string; repo?: string; path: string; busy: boolean
  execute: (action: GitWorkbenchAction, description: string) => void; refreshed: number
  /** diff / 冲突内容选区气泡「添加到会话」 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
}) {
  const t = useT()
  const language = monacoLanguageOf(path)
  const coarsePointer = usesCoarsePointer()
  // `app.api` 每次父渲染都是新对象，不能直接进 effect 依赖（会随父重渲反复拉冲突内容）
  const apiRef = useRef(api)
  apiRef.current = api
  const apiReady = Boolean(api)
  const [data, setData] = useState<GitConflictContent>()
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const [resolved, setResolved] = useState(false)
  const [remove, setRemove] = useState(false)
  /** 合并结果 diff 的只读基准：当前侧（stage 2）或传入侧（stage 3） */
  const [diffBase, setDiffBase] = useState<'ours' | 'theirs'>('ours')
  /** 当前内容属于哪个仓库 / 文件：只有它变了才回到「读取冲突内容…」并重置编辑框 */
  const identityRef = useRef('')
  const loadedIdentityRef = useRef('')
  const dataRef = useRef(data)
  dataRef.current = data
  const resultRef = useRef(result)
  resultRef.current = result
  /**
   * CodeLens 的某个冲突块操作：按当前文本重新解析定位（action 带起始行号，位置对不上
   * ——文本刚被改过、镜头还没刷新——就忽略，绝不按旧索引改到别的冲突块）。
   */
  const applyConflictLens = (action: string): void => {
    const [lineText, choice] = action.split(':')
    const line = Number(lineText)
    const current = resultRef.current
    const block = parseConflictBlocks(current).find(item => item.startLine === line)
    if (!block || (choice !== 'ours' && choice !== 'theirs' && choice !== 'both')) return
    const next = applyConflictChoice(current, block, choice as ConflictChoice)
    resultRef.current = next
    setResult(next)
    setRemove(false)
  }
  const conflictLenses = (text: string): DiffCodeLensItem[] =>
    parseConflictBlocks(text).flatMap(block => ([
      { title: t('采用当前侧'), line: block.startLine, action: `${block.startLine}:ours` },
      { title: t('采用传入侧'), line: block.startLine, action: `${block.startLine}:theirs` },
      { title: t('采用两者'), line: block.startLine, action: `${block.startLine}:both` }
    ]))
  useEffect(() => {
    if (!apiReady) return
    const api = apiRef.current
    if (!api) return
    let disposed = false
    const identity = `${workspaceId}\0${repo ?? '.'}\0${path}`
    const identityChanged = identityRef.current !== identity
    if (identityChanged) {
      identityRef.current = identity
      setData(undefined)
      setResult('')
      setResolved(false)
      setRemove(false)
      setDiffBase('ours')
      setError('')
    }
    void api.gitWorkbench(workspaceId, { view: 'conflict', path }, repo).then(value => {
      if (disposed) return
      setError('')
      if (!value.conflict) { setResolved(true); return }
      setResolved(false)
      const conflict = value.conflict
      const sameLoaded = loadedIdentityRef.current === identity
      loadedIdentityRef.current = identity
      // 同一文件的静默刷新保留用户正在编辑的结果与删除勾选，只更新三方内容 / 指纹
      setData(prev => sameLoaded && prev && sameConflict(prev, conflict) ? prev : conflict)
      if (!sameLoaded) {
        setResult(conflict.result)
        setRemove(false)
      }
    }).catch(err => {
      if (disposed) return
      // 静默刷新失败且已有内容时保留当前编辑界面，首次加载才显示错误
      if (identityChanged || !dataRef.current) setError(String(err))
    })
    return () => { disposed = true }
  }, [apiReady, workspaceId, repo, path, refreshed])
  if (error) return <Alert variant="destructive" className="m-3 w-auto"><AlertDescription>{error}</AlertDescription></Alert>
  if (resolved) return <p role="status" className="p-3 text-sm text-muted-foreground">{t('此文件已不再冲突，请刷新。')}</p>
  if (!data) return <div role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground"><Spinner className="size-3.5" aria-hidden="true" />{t('读取冲突内容…')}</div>
  if (data.binary) return <p className="p-3 text-sm text-muted-foreground">{t('二进制、符号链接或过大文件请在外部解决，然后刷新。')}</p>
  const unresolved = /^(<{7}|={7}|>{7}|\|{7})(?: |$)/m.test(result)
  return <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-2">
    <p className="break-all text-sm font-medium">{path}</p>
    <p className="text-xs text-muted-foreground">{t('左侧为 index stage 2，右侧为 stage 3；Rebase 时两者语义与普通 Merge 不同。')}</p>
    <div className="grid grid-cols-1 gap-2 @2xl/git:grid-cols-2">
      {([['ours', '当前侧（stage 2）', data.ours, data.oursDeleted], ['theirs', '传入侧（stage 3）', data.theirs, data.theirsDeleted]] as const).map(([key, label, text, deleted]) => <Field key={key} className="min-w-0 gap-1">
        <div className="flex items-center justify-between gap-1"><FieldLabel className="text-xs font-normal">{t(label)}</FieldLabel><Button size="xs" variant="outline" disabled={busy} onClick={() => { setResult(text); setRemove(deleted) }}>{t('使用此侧')}</Button></div>
        <div role="group" aria-label={t(label)} className="h-56 overflow-hidden rounded-md border">
          {coarsePointer ? (
            <ReadOnlyFileText value={deleted ? t('此侧已删除文件') : text} fileName={path} path={path} wordWrap="on" lineNumbers={false} onInsertSnippet={onInsertSnippet} />
          ) : (
            <MonacoEditor value={deleted ? t('此侧已删除文件') : text} language={language} readOnly showHeader={false} path={path} onInsertSnippet={onInsertSnippet} />
          )}
        </div>
      </Field>)}
    </div>
    <Collapsible>
      <CollapsibleTrigger asChild><Button type="button" variant="bare" size="xs" className="group h-auto font-normal"><ChevronRight className="size-3 transition-transform group-data-panel-open:rotate-90" />{t('共同祖先（stage 1）')}</Button></CollapsibleTrigger>
      <CollapsibleContent><div role="group" aria-label={t('共同祖先（stage 1）')} className="mt-1 h-40 overflow-hidden rounded-md border">{coarsePointer ? <ReadOnlyFileText value={data.base} fileName={path} path={path} wordWrap="on" lineNumbers={false} onInsertSnippet={onInsertSnippet} /> : <MonacoEditor value={data.base} language={language} readOnly showHeader={false} path={path} onInsertSnippet={onInsertSnippet} />}</div></CollapsibleContent>
    </Collapsible>
    <Field className="min-h-0 flex-1 gap-1">
      <div className="flex items-center justify-between gap-1">
        <FieldLabel className="text-xs font-normal">{t('合并结果')}</FieldLabel>
        <div role="group" aria-label={t('差异对比基准')} className="flex items-center gap-1">
          <Button type="button" size="xs" variant={diffBase === 'ours' ? 'secondary' : 'ghost'} onClick={() => setDiffBase('ours')}>{t('对比当前侧')}</Button>
          <Button type="button" size="xs" variant={diffBase === 'theirs' ? 'secondary' : 'ghost'} onClick={() => setDiffBase('theirs')}>{t('对比传入侧')}</Button>
        </div>
      </div>
      <div role="group" aria-label={t('合并结果')} className="min-h-48 flex-1 overflow-hidden rounded-md border">
        <MonacoDiffEditor
          original={diffBase === 'ours' ? (data.oursDeleted ? '' : data.ours) : (data.theirsDeleted ? '' : data.theirs)}
          value={result}
          onChange={value => { setResult(value); setRemove(false) }}
          language={language}
          path={path}
          onInsertSnippet={onInsertSnippet}
          codeLenses={conflictLenses}
          onCodeLensAction={applyConflictLens}
        />
      </div>
    </Field>
    <Label className="text-xs font-normal"><Checkbox checked={remove} onCheckedChange={checked => setRemove(checked === true)} />{t('将结果标记为删除文件')}</Label>
    <Button disabled={busy || (!remove && unresolved)} onClick={() => execute({ action: 'resolve-conflict', path, content: remove ? '' : result, fingerprint: data.fingerprint, delete: remove }, t('保存结果并标记冲突已解决'))}>{t('保存结果并标记冲突已解决')}</Button>
  </div>
}
