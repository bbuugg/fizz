/** 自动化动作的输入边界；HTTP、工具入口和触发时都使用这一份校验。 */
import type { TaskTriggerAction } from '@fizz/workspace/trigger-types'

export function validateTriggerAction(value: unknown): TaskTriggerAction | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('执行动作不合法')
  const a = value as Record<string, unknown>
  if (a.type === 'conversation') return { type: 'conversation' }
  if (a.type !== 'command' && a.type !== 'script') throw new Error('不支持的执行动作')
  if (a.authorized !== true) throw new Error('请明确授权命令 / 脚本以完全访问权限执行')
  if (!Number.isSafeInteger(a.timeoutMs) || (a.timeoutMs as number) < 1000 || (a.timeoutMs as number) > 86400000) {
    throw new Error('超时需为 1 秒到 24 小时')
  }
  const base = { timeoutMs: a.timeoutMs as number, authorized: true as const }
  const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && !v.includes('\0')
  if (a.type === 'command') {
    if (!text(a.command) || a.command.length > 32000) throw new Error('请填写命令（最多 32000 字符）')
    return { type: 'command', command: a.command, ...base }
  }
  if (!text(a.path) || a.path.length > 4096) throw new Error('请填写工作区内的脚本路径')
  if (!['bash', 'python', 'node', 'powershell'].includes(a.interpreter as string)) throw new Error('不支持的脚本解释器')
  if (!Array.isArray(a.args) || a.args.length > 100 || a.args.some(v => typeof v !== 'string' || v.includes('\0') || v.length > 4096)) {
    throw new Error('脚本参数必须为字符串数组（最多 100 项）')
  }
  return { type: 'script', path: a.path, interpreter: a.interpreter as 'bash' | 'python' | 'node' | 'powershell', args: a.args.slice(), ...base }
}

/** 参数逐项引用，不能让脚本文件名 / 参数变成外层 shell 语法。 */
export function scriptCommand(interpreter: string, path: string, args: string[], powershell: boolean): string {
  const quote = (s: string): string => powershell ? `'${s.replaceAll("'", "''")}'` : `'${s.replaceAll("'", "'\\''")}'`
  const argv = interpreter === 'powershell'
    ? ['pwsh', '-NoProfile', '-NonInteractive', '-File', path, ...args]
    : [interpreter, ...(interpreter === 'node' ? ['--'] : []), path, ...args]
  return `${powershell ? '& ' : ''}${argv.map(quote).join(' ')}${powershell ? '; exit $LASTEXITCODE' : ''}`
}
