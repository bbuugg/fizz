import HostMonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import type { ComponentProps } from 'react'
export const MONACO_LANGUAGES = [
  'plaintext', 'json', 'javascript', 'typescript', 'html', 'css', 'xml', 'markdown', 'yaml', 'ini', 'shell', 'sql', 'python', 'go', 'rust', 'java', 'cpp',
].map(value => ({ value, label: value === 'plaintext' ? 'Plain Text' : value.toUpperCase() }))
type Props = ComponentProps<typeof HostMonacoEditor> & { height?: string | number }
/** 复用宿主实例和本地 Monaco 资源，不安装第二套编辑器或主题管理器。 */
export default function MonacoEditor({ height = '400px', ...props }: Props) {
  return <div style={{ height }} className="min-h-0 min-w-0"><HostMonacoEditor {...props} /></div>
}
