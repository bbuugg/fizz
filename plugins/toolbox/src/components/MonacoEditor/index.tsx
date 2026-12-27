import HostMonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import type { ComponentProps } from 'react'
export const MONACO_LANGUAGES = [
  'plaintext', 'json', 'javascript', 'typescript', 'html', 'css', 'xml', 'markdown', 'yaml', 'ini', 'shell', 'sql', 'python', 'go', 'rust', 'java', 'cpp',
].map(value => ({ value, label: value === 'plaintext' ? 'Plain Text' : value.toUpperCase() }))
type Props = ComponentProps<typeof HostMonacoEditor> & { height?: string | number }
/** 复用宿主实例与资源；工具箱统一在此补齐外框，与双栏工具的输出占位保持一致。 */
export default function MonacoEditor({ height = '400px', ...props }: Props) {
  return <div style={{ height }} className="box-border min-h-0 min-w-0 overflow-hidden rounded-lg border border-border bg-card"><HostMonacoEditor {...props} /></div>
}
