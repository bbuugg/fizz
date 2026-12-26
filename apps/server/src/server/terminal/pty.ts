/**
 * 三端会话终端共用的 PTY 进程层。连接管理、保活和屏幕快照由 persistent.ts 负责。
 */
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import type { CliLaunch } from './agent-resolver'
import { buildWindowsAgentLaunch } from './agent-windows'
import { sendAgentMessage, serializeAgentInput } from './agent-input'
import { homedir } from 'node:os'
import * as pty from 'node-pty'
import { appLog, killPtyTree, startTerminalTranscript } from '@fizz/workspace'
import { resolveShell } from '@fizz/shells'
import {
  applyTerminalHookEvent,
  getTerminalAgentStatus,
  feedTerminalOutput,
  finishTerminalAgentStatus,
  noteTerminalAgentInput,
  registerTerminalIdentity,
  unregisterTerminalIdentity
} from './agent-status'
import {
  installGlobalClaudeHook,
  installGlobalCodeBuddyHook,
  withCliAgentHooks
} from './agent-hooks'
import { startAgentProcessMonitor } from './agent-monitor'

/** 必须是 256 色终端，否则 htop / lazygit 这类 ncurses 程序会渲染成黑白（与根应用一致） */
const TERM_TYPE = 'xterm-256color'

export interface TerminalSession {
  id: string
  /**
   * 写入 PTY。
   *
   * `string` = 键盘 / 粘贴的常规文本；`Uint8Array` = **二进制键入** —— 只有 ZMODEM
   * （rz/sz 传输）会用到，必须逐字节保真（与 SSH 通道的 `session.write` 同一份约定，
   * 见 `ssh/session.ts`）。
   */
  write(data: string | Uint8Array): void
  resize(cols: number, rows: number): void
  kill(): void
}

interface TerminalHandlers {
  onData: (data: Buffer) => void
  onExit: (exitCode: number) => void
}

/**
 * 「这个终端开在容器里」的目标（容器型项目：宿主不碰那些文件，交互式 shell 要下沉进容器）。
 *
 * 命中时 spawn 的**命令 + 参数整组替换**为 `docker exec -i -t <name> <shellPath> -l`：
 * 宿主侧的 shell 清单（`shellId`）与额外 `args` 都**不适用**（那是给本机 shell 的，
 * 容器里是 Linux 的 `/bin/bash`）。`cwd` 同样无意义 —— 容器里已经挂了 `/workspace`。
 */
export interface TerminalContainerTarget {
  /** 容器名（容器型项目 = `fizz-proj-<slug>`，见 `container-projects/root.ts`） */
  name: string
  /** 容器内 shell；缺省 `/bin/bash` */
  shellPath?: string
}

/** cwd 不存在 / 不是目录时退回主目录（工作区路径在两次请求之间可能被删） */
function safeCwd(cwd: string): string {
  try {
    if (cwd && statSync(cwd).isDirectory()) return cwd
  } catch {
    // 落到主目录
  }
  return homedir()
}

/** 活跃会话表：id → pty 进程（kill / 收尾用） */
const sessions = new Map<string, pty.IPty>()
/** 全局 Claude hook 只装一次（写用户级 ~/.claude/settings.json，带环境门控） */
let globalClaudeHookReady = false

/**
 * 连**整棵进程树**一起收掉（实现在 `@fizz/workspace` 的 `host-process.ts`）。
 *
 * 这里曾经自己写了一份，而 desktop 的 `agent-host/pty.ts` 只调了 `IPty.kill()`（只杀 shell）
 * —— 于是 `npx vite --port 30000` 这类**前台子进程**在桌面上「停不下来」。两份实现合成
 * 一处之后，两边都按树杀：Windows `taskkill /T /F`、POSIX 先 SIGHUP 整组再升级 SIGKILL。
 */
const killProcessTree = killPtyTree

export function openTerminalSession(
  options: {
    cwd?: string
    cols: number
    rows: number
    shellId?: string
    /** 追加到 shell 自带 args **之后**的额外启动参数 */
    args?: string[]
    /** 启动后自动执行的一条命令（shell 起来后写进 PTY） */
    autoCommand?: string
    /**
     * 在**容器内**开这个终端（容器型项目）。命中时下面整组替换 spawn 的命令与参数，
     * `shellId` / `args` / `cwd` 都不再参与（见 `TerminalContainerTarget` 的说明）。
     */
    container?: TerminalContainerTarget
    /** 显式指定终端 id（保活会话的 tab id；不传自行生成） */
    terminalId?: string
    /** 终端身份：注入 FIZZ_* 环境变量，供 CLI agent hook / 编排层识别 */
    conversationId?: string
    workspaceId?: string
    /** 直接由 CLI agent 启动（目录 id / 显示名 / 首条 prompt） */
    agentId?: string
    agentName?: string
    prompt?: string
    launchedAgent?: boolean
    /** 直接把 CLI agent 当 PTY 主进程启动（不套 shell；退出 agent 即结束终端） */
    agentCommand?: CliLaunch
  },
  handlers: TerminalHandlers
): TerminalSession {
  if (!globalClaudeHookReady && !process.env.VITEST && process.env.FIZZ_DISABLE_GLOBAL_HOOKS !== '1') {
    globalClaudeHookReady = true
    try {
      installGlobalClaudeHook()
      installGlobalCodeBuddyHook()
    } catch (error) {
      appLog.warn('terminal', '全局 agent hook 安装失败', error instanceof Error ? error.message : String(error))
    }
  }
  const id = options.terminalId ?? `term-${randomBytes(8).toString('hex')}`
  // shell 由 id 解析（认不出来回落平台默认）；args 一起用上 —— Git Bash 要 `--login -i`
  const shell = resolveShell(options.shellId)
  // 额外启动参数接在 shell 自带 args 之后（用户自定义优先，不能把 `--login -i` 顶掉）
  const args = [...shell.args, ...(options.args ?? [])]
  const cwd = safeCwd(options.cwd ?? '')
  /**
   * 容器型项目：命令换成 `docker exec -i -t`，`-l` 让容器内 shell 按登录态起来
   * （读 profile、PATH 齐全）。`-i` 保 stdin、`-t` 要 TTY —— 少了 `-t` 交互式程序
   * （`htop` / `lazygit`）会渲染不出来。
   *
   * ⚠️ 两个待实测项（**刻意没做运行时验证**，等真实容器上验）：
   * 1. Windows 宿主机下 `-t` 能否通过 —— 不行就退成 `-i`（去掉 `-t`）；
   * 2. 关标签后容器内那条 shell 进程是否随 `docker exec` 客户端一起退出（SIGHUP）。
   *    若实测发现它继续活着，就在关闭时补一次容器内 kill（进程组 id 在建会话时
   *    `echo $$` 取一次记下）。
   */
  const containerTarget = options.container
  const launch = options.agentCommand
  let directAgent: { command: string; args: string[] } | undefined = launch
  // 交互式 CLI agent 干完一轮不会退出进程：启动时按 agent 类型接上完成 hook（claude / codex）
  if (directAgent && launch?.preset && ['auto', 'hook'].includes(launch.completionMode)) {
    try {
      const interpreter = /(?:^|[/\\])(?:node(?:js)?|bun|python3?)(?:\.exe)?$/i.test(directAgent.command)
      const script = interpreter && /\.(?:[cm]?js|py)$/i.test(directAgent.args[0] ?? '') ? directAgent.args.slice(0, 1) : []
      directAgent = withCliAgentHooks(launch.preset, { command: directAgent.command, args: directAgent.args.slice(script.length) })
      directAgent = { ...directAgent, args: [...script, ...directAgent.args] }
    } catch (error) {
      if (launch.completionMode === 'hook') throw error
      appLog.warn('terminal', `CLI agent hook 安装失败（${options.agentId}）`, error instanceof Error ? error.message : String(error))
    }
  }
  const windowsAgent =
    directAgent && process.platform === 'win32' ? buildWindowsAgentLaunch(directAgent) : undefined
  const command = windowsAgent
    ? windowsAgent.file
    : directAgent
      ? directAgent.command
      : containerTarget
        ? 'docker'
        : shell.command
  const spawnArgs = windowsAgent
    ? windowsAgent.args
    : directAgent
      ? directAgent.args
      : containerTarget
        ? ['exec', '-i', '-t', containerTarget.name, containerTarget.shellPath ?? '/bin/bash', '-l']
        : args
  const spawnCwd = containerTarget && !directAgent ? process.cwd() : cwd
  /** 已经主动 kill 过：`onExit` 据此区分「自己退的」与「被关掉的」（只为日志文案） */
  let killed = false
  const identityEnv = registerTerminalIdentity({
    terminalId: id,
    ...(options.conversationId ? { conversationId: options.conversationId } : {}),
    ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
    ...(options.agentId ? { agentId: options.agentId } : {}),
    ...(options.agentName ? { agentName: options.agentName } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(options.prompt && !launch?.terminalInput ? { prompt: options.prompt } : {}),
    completionMode: launch?.completionMode,
    initializing: !!launch?.terminalInput,
    ...(options.launchedAgent ? { launchedAgent: true } : {})
  })
  let proc: pty.IPty
  try {
    proc = pty.spawn(command, spawnArgs, {
      name: TERM_TYPE,
      cols: Math.max(2, Math.floor(options.cols)),
      rows: Math.max(2, Math.floor(options.rows)),
      cwd: spawnCwd,
      // encoding: null → onData 收原始 Buffer，ANSI 转义 / 中文多字节都按字节保真
      encoding: null,
      env: { ...process.env, ...launch?.env, TERM: TERM_TYPE, COLORTERM: 'truecolor', ...identityEnv } as Record<string, string>
    })
  } catch (error) {
    unregisterTerminalIdentity(id)
    throw error
  }
  sessions.set(id, proc)
  const initial = launch?.terminalInput
  let initialSubmitted = false
  if (initial) {
    // 先占住同终端发送队列，避免追问抢在首条指令之前；退出后绝不写入重用该 id 的 PTY。
    void serializeAgentInput(id, async () => {
      await new Promise(resolve => setTimeout(resolve, launch.inputDelayMs))
      const sent = await sendAgentMessage(chunk => {
        if (killed || sessions.get(id) !== proc) return false
        const status = getTerminalAgentStatus(id)
        if (!status || status.waitingForInput || status.active === false || status.state === 'error') return false
        if (chunk === '\r') applyTerminalHookEvent(id, { event: 'working', prompt: initial }, 'hook', { explicit: false })
        noteTerminalAgentInput(id, chunk)
        proc.write(chunk)
        return true
      }, initial)
      initialSubmitted = sent
      if (!sent && sessions.get(id) === proc && !killed) {
        applyTerminalHookEvent(id, { event: 'error', message: 'CLI 未就绪，未提交初始任务' })
      }
    }).catch(() => {
      if (sessions.get(id) === proc) killProcessTree(proc)
    })
  }
  // 前台进程识别：手动在终端里敲 claude / codex 也能认出身份（Windows / 容器内不走 ps）
  const agentMonitor = startAgentProcessMonitor(id, proc.pid, { unavailable: Boolean(containerTarget || launch) })
  // 记进应用日志（日志面板的「终端」Tab）：**打开事件 + 整场输入输出**（转录持续回填到
  // 这一条上，见 `transcript.ts` 的「一次会话一条日志」）。
  // 这里是全 App 唯一开出「本机 PTY」的地方（web 的服务端终端、桌面端的本机终端、
  // 输入框那条 agent 终端都走它），所以日志只在这一处打就够，别在 ws.ts 等调用方各打一份
  // （那样同一条终端会因为入口不同而重复 / 漏记）。
  const autoCommand = directAgent ? undefined : options.autoCommand
  const transcript = startTerminalTranscript(
    'terminal',
    `打开终端 ${id}`,
    [
      ...(directAgent
        ? [`agent: ${directAgent.command}${directAgent.args.length ? ` ${directAgent.args.join(' ')}` : ''}`, `工作目录: ${cwd}`]
        : [containerTarget
            ? `容器: ${containerTarget.name}（docker exec ${containerTarget.shellPath ?? '/bin/bash'}）`
            : `shell: ${shell.command}${args.length ? ` ${args.join(' ')}` : ''}`,
          containerTarget ? '工作目录: /workspace（容器内挂载点）' : `工作目录: ${cwd}`]),
      `尺寸: ${Math.floor(options.cols)}×${Math.floor(options.rows)}`,
      ...(autoCommand ? [`自动执行: ${autoCommand}`] : [])
    ].join('\n'),
    // 会话 id：整场输入输出除了回填日志条目，还落一份 `<dataDir>/logs/terminal/<id>.log`
    id
  )

  /** PTY 输出 → 转录 + 前端（抽成具名函数：从前台组探测要"扣住"输出那段历史留下的入口） */
  const dispatchData = (data: Buffer): void => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as string)
    const oscReply = feedTerminalOutput(id, buf)
    if (oscReply) {
      try {
        proc.write(oscReply)
      } catch {
        // 进程可能刚退出：应答写不进去不影响终端流
      }
    }
    transcript.output(buf)
    handlers.onData(buf)
    agentMonitor.poke()
  }
  proc.onData((data) => dispatchData(Buffer.isBuffer(data) ? data : Buffer.from(data as string)))
  proc.onExit(({ exitCode }) => {
    sessions.delete(id)
    clearAutoTimer()
    agentMonitor.stop()
    finishTerminalAgentStatus(id, exitCode)
    // 「程序跑完自己退了」与「用户关掉终端」都会到这里 —— 后者 kill() 已经把 killed 置位，
    // 两边都只记一条，不重复（`appLog` 是模块级单例，前端按 seq 覆盖同一条）。
    const how = killed ? '已关闭' : '已退出'
    // 先收尾转录（回填到「打开终端」那一条），再单独记一条退出事件：前者是过程，后者是结果
    transcript.finish(`[${how}（退出码 ${exitCode}）]`)
    appLog.info('terminal', `终端 ${id} ${how}（退出码 ${exitCode}）`)
    handlers.onExit(initial && !initialSubmitted && exitCode === 0 ? 1 : exitCode)
  })

  // 启动后自动执行：shell 起来后有一小段初始化（读 rc / 打 banner），立刻写会被吞掉，
  // 所以等一拍再送 —— 命令末尾的 `\r` 就是「回车」。
  let autoTimer: ReturnType<typeof setTimeout> | undefined
  const clearAutoTimer = (): void => {
    if (autoTimer) {
      clearTimeout(autoTimer)
      autoTimer = undefined
    }
  }
  if (autoCommand) {
    const command = autoCommand
    autoTimer = setTimeout(() => {
      autoTimer = undefined
      try {
        // 自动执行的命令也是「输入」，一并记进转录（它不走下面的 write，会漏掉）
        transcript.input(`${command}\r`)
        proc.write(`${command}\r`)
      } catch {
        // 进程可能刚退出：静默
      }
    }, 400)
  }

  return {
    id,
    write: (data) => {
      // 键入记进转录（`Uint8Array` 是 ZMODEM 二进制帧，`input()` 内部会跳过）
      transcript.input(data)
      // 有输入后接下来的输出才算「开始干活」，避免启动画面把刚打开的 agent 标成工作中
      noteTerminalAgentInput(id, data)
      try {
        // 二进制直通（ZMODEM 的协议帧 / 文件块）：node-pty 的 write 收 string 或 Buffer，
        // 逐字节保真。本机终端不做字符集转码，所以没有 SSH 那边「gbk 会话下 zmodem 不可用」
        // 的限制。
        proc.write(typeof data === 'string' ? data : Buffer.from(data))
      } catch {
        // 进程可能刚退出：静默（马上会收到 exit 帧）
      }
    },
    resize: (cols, rows) => {
      try {
        proc.resize(Math.max(2, cols), Math.max(2, rows))
      } catch {
        // 进程可能刚退出
      }
    },
    kill: () => {
      killed = true
      clearAutoTimer()
      agentMonitor.stop()
      killProcessTree(proc)
      sessions.delete(id)
    }
  }
}

/** 进程退出前收掉所有 shell 子进程（Windows 上不显式 kill 会留孤儿） */
export function killAllTerminalSessions(): void {
  for (const [, proc] of sessions) {
    killProcessTree(proc)
  }
  sessions.clear()
}
