/** Web / 手机共用非对话动作详情，避免给命令任务显示不存在的模型配置。 */
import type { TaskTrigger } from '@fizz/workspace/trigger-types'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function TriggerActionDetails({ trigger }: { trigger: TaskTrigger }) {
  const t = useT()
  const action = trigger.action
  if (!action || action.type === 'conversation') return null
  return <div className="space-y-3">
    <h3 className="text-sm font-medium">{action.type === 'command' ? t('执行命令') : t('执行脚本')}</h3>
    <pre className="max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-xs whitespace-pre-wrap break-all">
      {action.type === 'command' ? action.command : `${action.interpreter}\n${action.path}\n${JSON.stringify(action.args)}`}
    </pre>
    <p className="text-xs text-muted-foreground">{t('超时（秒）')}：{action.timeoutMs / 1000}</p>
    <p className="text-xs leading-5 text-muted-foreground">{t('命令在 Fizz 服务所在机器执行，不在手机或浏览器中执行。使用宿主默认 Shell，以完全访问权限运行，不受工作区写入沙箱限制；上一轮未结束时跳过下一轮。')}</p>
    <p className="text-xs leading-5 text-muted-foreground">{t('运行状态和取消操作见「后台任务」；永久输出与错误日志见下方「运行记录」。删除任务不会删除工作区内的历史。')}</p>
    {trigger.lastBackgroundTaskId && <p className="break-all font-mono text-xs text-muted-foreground">{trigger.lastBackgroundTaskId}</p>}
  </div>
}
