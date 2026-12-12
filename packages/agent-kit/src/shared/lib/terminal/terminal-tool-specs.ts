/**
 * 终端工具的**声明**（模型看到的名字 / 描述 / JSON Schema）。
 *
 * 执行在 `terminal-mcp.ts`，展示口径在 `display.ts`：三处工具名必须一一对应。
 * 描述就是模型读到的使用说明，「默认值 / 上限 / 什么时候别调」这类会直接影响它怎么用
 * 工具的约束必须写进去，别只写「目标终端 id」这种名字级别的废话。
 */
import type { ClientToolSpec } from '@fizz/contracts/agent-api'

/**
 * 顺序 = 模型先看到清单再动手（`list_terminal_sessions` 排最前）。
 *
 * 这里刻意不提供 `sessionId`：本轮助手只操作**发起请求的那条终端**，不允许模型切目标。
 */
export const TERMINAL_TOOL_SPECS: readonly ClientToolSpec[] = [
  {
    name: 'list_terminal_sessions',
    description: '列出当前打开的所有终端会话（本机终端与 SSH 主机终端）。只读，不会切换本轮操作目标。',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'run_in_terminal',
    description:
      '在本轮绑定的终端里执行一条命令（等同于用户在键盘上输入并回车），返回本次命令的新增输出（不含历史内容）。**输出一停下来就返回**（安静约 0.6 秒即认为停了；命令跑过 5 秒后按 2 秒算，避免长任务一顿一顿的日志被误判成结束），最多等 waitMs（默认 10 秒）—— 所以快命令很快返回，长命令会在跑完的那一刻返回。同一条终端上的调用按到达顺序串行执行，输出不会与其它调用交错。⚠️ 「安静」不等于「跑完」：返回的输出末尾若有 shell 提示符说明命令已执行完；若没有，说明命令可能仍在运行（或中途停顿了一下）或进入了交互式程序（如 vim / top / less）—— 不要据此继续输入新命令；要等长任务跑完，用 read_terminal_output 一次等一段（它会自己等，**不要连续快速调用**），交互式程序用 send_keys 退出。',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '要执行的命令，无需附加换行符' },
        waitMs: {
          type: 'number',
          description:
            '**等待上限**毫秒数，默认 10000（不是固定等待：输出安静下来会提前返回）。已知是长耗时命令（构建 / 安装 / 测试）可以加大，最大 45000'
        }
      },
      required: ['command']
    },
    mutating: true
  },
  {
    name: 'read_terminal_output',
    description:
      '读取本轮绑定终端的输出。**它会等**：先等新输出出现（最多 8 秒），有新输出就继续等它安静下来，然后把这一段增量返回（最多 waitMs，默认 20 秒）。命令还在跑时用它「等下一段」，**一次调用就够，不要连续快速调用**（每次调用本身就会等）。只想立刻看一眼当前屏幕（确认提示符 / 交互式程序状态）时传 waitMs: 0。',
    inputSchema: {
      type: 'object',
      properties: {
        maxChars: {
          type: 'number',
          description: '最多返回字符数，默认 4000（waitMs: 0 时看当前屏幕用），最大 12000'
        },
        waitMs: {
          type: 'number',
          description: '等待上限毫秒数，默认 20000；0 = 立刻返回当前屏幕（不等新输出）；最大 45000'
        }
      }
    }
  },
  {
    name: 'send_keys',
    description:
      '向本轮绑定的终端发送按键或控制序列（不会自动回车）。主要用于退出交互式 / 前台程序：发送 "q" 退出 htop/less/man，发送 "C-c" 发送 Ctrl-C，发送 "C-d" 发送 Ctrl-D。',
    inputSchema: {
      type: 'object',
      properties: {
        keys: {
          type: 'string',
          description:
            "要发送的按键序列。普通字符直接写（如 'q'、'exit'）；控制键写法 'C-c'、'C-d'、'Escape'；回车用 'Enter'。"
        }
      },
      required: ['keys']
    },
    mutating: true
  }
]
