/**
 * 英文文案字典：key = 中文原文（中文本身就是默认文案，不另起 key）。
 *
 * 为什么用原文当 key：
 * - 新增文案时只写 `t('中文')`，不用先在字典里编一个 key、也不会出现 key 与文案漂移；
 * - 还没翻译的条目自动回落到中文，界面不会出现空白或 `missing.key`。
 *
 * 按模块拆分在 `./dict/*`：新增文案先找到对应模块文件，再往里面加。
 * 占位符用 `{name}`，由 `t()` 统一替换。
 */
import { COMMON } from './dict/common'
import { SETTINGS } from './dict/settings'
import { AGENT } from './dict/agent'
import { CHAT } from './dict/chat'
import { HOSTS } from './dict/hosts'
import { WORKSPACE } from './dict/workspace'

export const EN: Record<string, string> = {
  '执行动作': 'Action',
  '开启 AI 对话': 'Start an AI conversation',
  '执行命令': 'Run a command',
  '执行脚本': 'Run a script',
  '脚本路径（工作区内）': 'Script path (inside the workspace)',
  '解释器': 'Interpreter',
  '参数（JSON 字符串数组）': 'Arguments (JSON string array)',
  '超时（秒）': 'Timeout (seconds)',
  '我授权按此时间表执行上述命令 / 脚本': 'I authorize running this command / script on this schedule',
  '请填写执行内容、有效超时，并明确授权执行': 'Enter the command or script and a valid timeout, then explicitly authorize execution',
  '命令 / 脚本只支持本机真实目录工作区': 'Commands / scripts require a local directory workspace',
  '脚本参数必须是 JSON 字符串数组': 'Script arguments must be a JSON array of strings',
  '按时间表开启对话、执行命令或脚本': 'Schedule conversations, commands, or scripts',
  '命令在 Fizz 服务所在机器执行，不在手机或浏览器中执行。使用宿主默认 Shell，以完全访问权限运行，不受工作区写入沙箱限制；上一轮未结束时跳过下一轮。': 'Runs on the Fizz server, not in your phone or browser. Uses the host default shell with full access, outside the workspace write sandbox. Overlapping runs are skipped.',
  '运行状态、输出和取消操作见「后台任务」。日志仅保留当前进程最近的任务，重启后不保留。': 'View status, output, and cancellation in Background tasks. Only recent tasks in this process are retained; logs do not survive a restart.',
  ...COMMON,
  ...SETTINGS,
  ...AGENT,
  ...CHAT,
  ...HOSTS,
  ...WORKSPACE,
}
