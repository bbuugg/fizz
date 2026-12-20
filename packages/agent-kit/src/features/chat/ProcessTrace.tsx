import type { ReactNode } from 'react'
import { ArrowUpRight, Check, CircleDashed, FileCode, FlaskConical, Globe, Layers, Terminal, X } from 'lucide-react'
import { openExternal } from '@fizz/agent-client/web-host'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '@fizz/ui/trace'
import { CodeBlock, CodeBlockContent } from '@fizz/ui/code-block'
import { useConversationOptional } from '@fizz/agent-kit/shared/ai-elements/conversation'
import { useWorkspaceFileOpener } from '@fizz/agent-kit/features/files/open-file'
import { workspaceRelativePath } from '@fizz/agent-kit/shared/lib/workspace-path'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { stripAnsi } from '@fizz/agent-kit/shared/lib/terminal/display'
import { stackTraceOf, testResultsOf, type ProcessSource, type TestCaseResult } from '@fizz/agent-kit/shared/lib/process-adapters'

function Row({ icon, title, failed, children, expanded = failed }: {
  icon: ReactNode
  title: string
  failed?: boolean
  children?: ReactNode
  expanded?: boolean
}) {
  const conversation = useConversationOptional()
  const line = <TraceLine status={failed ? 'error' : undefined}>
    <TraceIcon>{icon}</TraceIcon>
    <TraceTitle title={title}>{title}</TraceTitle>
  </TraceLine>
  if (!children) return line
  return (
    <TraceCollapsible defaultOpen={expanded} onOpenChange={() => conversation?.holdScroll()}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent><Trace>{children}</Trace></TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

export function Sources({ sources }: { sources: ProcessSource[] }) {
  const tr = useT()
  return (
    <Trace>
      <Row icon={<Globe />} title={tr('已查阅 {count} 个来源', { count: sources.length })}>
        {sources.map(({ url, title }) => (
          <button key={url} type="button" className="min-h-6" title={url} onClick={() => void openExternal(url)}>
            <TraceLine>
              <TraceTitle>{title}<span className="sr-only"> {tr('在浏览器中打开')} {url}</span></TraceTitle>
              <TraceIcon><ArrowUpRight /></TraceIcon>
            </TraceLine>
          </button>
        ))}
      </Row>
    </Trace>
  )
}

export function StackTrace({ text }: { text: string }) {
  const tr = useT()
  const opener = useWorkspaceFileOpener()
  const stack = stackTraceOf(text)
  if (!stack) return null
  return (
    <Row failed icon={<Terminal />} title={stack.error || tr('调用栈')}>
      {stack.appFrames.map(({ file, line }, index) => {
        const path = file.replace(/^file:\/\/\/?(?=[A-Za-z]:)/, '').replace(/^file:\/\//, '')
        const label = <TraceLine><TraceIcon><FileCode /></TraceIcon><TraceTitle title={line}>{line}</TraceTitle></TraceLine>
        return opener && !path.includes('://') && workspaceRelativePath(path, opener.root)
          ? <button type="button" key={index} onClick={() => opener.open(path)}>{label}</button>
          : <span key={index}>{label}</span>
      })}
      {stack.internalFrames.length > 0 && (
        <Row icon={<Layers />} title={tr('{count} 个框架调用', { count: stack.internalFrames.length })}>
          <ol className="max-h-64 overflow-auto rounded-md bg-muted p-3 font-mono text-xs">
            {stack.internalFrames.map(({ line }, i) => <li key={i} className="whitespace-nowrap">{line}</li>)}
          </ol>
        </Row>
      )}
    </Row>
  )
}

export function TestResults({ output }: { output: unknown }) {
  const tr = useT()
  const report = testResultsOf(output)
  if (!report) return null
  const counts = (tests: TestCaseResult[]) => tr('{total} 项测试，{failed} 项失败，{skipped} 项跳过', {
    total: tests.length, failed: tests.filter(t => t.status === 'failed').length,
    skipped: tests.filter(t => t.status === 'skipped').length
  })
  const failed = report.suites.some(s => s.counts?.includes('failed') || s.tests.some(t => t.status === 'failed')) || report.summary?.includes('failed')
  const summary = report.summary ?? (report.suites.some(s => s.counts) ? tr('测试结果') : counts(report.suites.flatMap(s => s.tests)))
  return (
    <Row icon={<FlaskConical />} title={summary} failed={failed}>
      {report.suites.length ? report.suites.map(({ name, tests, counts: total }, i) => (
        <Row key={i} icon={<FileCode />} title={`${name} · ${total ?? counts(tests)}`}
          failed={tests.some(t => t.status === 'failed') || total?.includes('failed')}>
          {tests.length ? tests.map((test, j) => (
            <Row key={j} failed={test.status === 'failed'}
              icon={test.status === 'failed' ? <X /> : test.status === 'skipped' ? <CircleDashed /> : <Check />}
              title={`${tr(test.status === 'failed' ? '失败' : test.status === 'skipped' ? '已跳过' : '已通过')} · ${test.name}`}>
              {test.error && <TerminalOutput text={test.error} failed />}
            </Row>
          )) : null}
        </Row>
      )) : null}
    </Row>
  )
}

export function TerminalOutput({ text: raw, failed, command }: { text: string; failed?: boolean; command?: string }) {
  const text = stripAnsi(raw)
  return (
    <Trace>
      <StackTrace text={text} />
      <CodeBlock size="sm" variant={failed ? 'destructive' : 'default'}>
        <CodeBlockContent wrap className="max-h-64">{command ? `$ ${command}\n${text}` : text}</CodeBlockContent>
      </CodeBlock>
    </Trace>
  )
}
