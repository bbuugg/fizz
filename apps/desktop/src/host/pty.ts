/**
 * 桌面主进程的本机 PTY 终端会话表。
 *
 * 桌面端终端是「本机 shell」，只有主进程能碰 node-pty；渲染端经 IPC 桥
 * （`./transport-ipc`）转发输入 / 尺寸 / 关闭，输出与退出由这里回调推回去。
 *
 * 与 `apps/server/src/terminal/pty.ts` 是两份刻意独立的实现：
 * 那边给 web 端的「服务端终端」（WS 转发），这边给桌面端的「本机终端」（IPC 直推），
 * 依赖方向与生命周期都不同，不值得为省十几行强行抽公共包。
 * 唯一共用的是「这台机器上有哪些 shell」的判定（`@fizz/workspace/shells`）——
 * 那件事两边必须给出同一个答案，各写一份只会漂。
 *
 * **日志转录**（`@fizz/workspace` 的 `startTerminalTranscript`）也共用：桌面端 server 是
 * 进程内装配的（`./manager.ts` 的 `startBackgroundServices`），主进程与 server 拿到的是
 * **同一个 `appLog` 单例**，所以这里记的终端日志在日志面板（`GET /api/app-log`）里读得到。
 * 它只是「把文本回填进一条日志」，不碰会话生命周期，不违反上面「两份独立实现」的取舍。
 */
import { randomBytes } from 'node:crypto'
import { statSync } from 'node:fs'
import { homedir } from 'node:os'
import * as pty from 'node-pty'
import { resolveShell } from '@fizz/workspace/shells'
import { appLog, killPtyTree, startTerminalTranscript, type TerminalTranscript } from '@fizz/workspace'
import type { PtyOpenRequest } from './channels'

/** 必须是 256 色终端，否则 htop / lazygit 这类 ncurses 程序会渲染成黑白 */
const TERM_TYPE = 'xterm-256color'

interface PtyHandlers {
  onData: (data: Buffer) => void
  onExit: (exitCode: number) => void
}

export interface PtySessionHandle {
  /** `Uint8Array` 是 ZMODEM 之类的二进制键入：node-pty 的 write 收 Buffer，逐字节保真 */
  write(data: string | Uint8Array): void
  resize(cols: number, rows: number): void
  kill(): void
}

/** cwd 不存在 / 不是目录时退回主目录（工作区目录可能刚被删） */
function safeCwd(cwd: string): string {
  try {
    if (cwd && statSync(cwd).isDirectory()) return cwd
  } catch {
    // 落到主目录
  }
  return homedir()
}

/** 活跃会话表：id → pty 进程（write / resize / kill 用） */
const sessions = new Map<string, pty.IPty>()

/**
 * 日志转录表：id → 转录器。**不能挂在 `getPtySession` 返回的 handle 上** —— 那个 handle
 * 每次调用都新建一个，转录会被反复重置。`killed` 只为退出日志的文案服务（「已关闭」还是
 * 「已退出」），由 `kill()` / `killAllPtySessions()` 置位。
 */
const transcripts = new Map<string, { transcript: TerminalTranscript; killed: boolean }>()

export function openPtySession(input: PtyOpenRequest, handlers: PtyHandlers): string {
  const id = `pty-${randomBytes(8).toString('hex')}`
  // shell 由 id 解析（认不出来回落平台默认）；args 一起用上 —— Git Bash 要 `--login -i`
  const shell = resolveShell(input.shellId)
  // 额外启动参数接在 shell 自带 args 之后（用户自定义优先，不能把 `--login -i` 顶掉）
  const args = [...shell.args, ...(input.args ?? [])]
  const cwd = safeCwd(input.cwd)
  const cols = Math.max(2, Math.floor(input.cols))
  const rows = Math.max(2, Math.floor(input.rows))
  const proc = pty.spawn(shell.command, args, {
    name: TERM_TYPE,
    cols,
    rows,
    cwd,
    // encoding: null → onData 收原始 Buffer，ANSI 转义 / 中文多字节都按字节保真
    encoding: null,
    env: { ...process.env, TERM: TERM_TYPE, COLORTERM: 'truecolor' } as Record<string, string>
  })
  sessions.set(id, proc)
  // 日志（面板的「终端」Tab）：打开事件 + 整场输入输出 —— 转录持续回填到这一条上
  // （见 `@fizz/workspace` 的转录模块，与 `apps/server` 那两份终端同一套口径）
  const entry = {
    killed: false,
    transcript: startTerminalTranscript(
      'terminal',
      `打开终端 ${id}`,
      [
        `shell: ${shell.command}${args.length ? ` ${args.join(' ')}` : ''}`,
        `工作目录: ${cwd}`,
        `尺寸: ${cols}×${rows}`,
        ...(input.autoCommand ? [`自动执行: ${input.autoCommand}`] : [])
      ].join('\n'),
      // 会话 id：整场输入输出除了回填日志条目，还落一份 `<dataDir>/logs/terminal/<id>.log`
      id
    )
  }
  transcripts.set(id, entry)

  proc.onData((data) => {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as string)
    entry.transcript.output(buf)
    handlers.onData(buf)
  })
  proc.onExit(({ exitCode }) => {
    sessions.delete(id)
    clearAutoTimer()
    // 「程序跑完自己退了」与「用户关掉终端」都会到这里，后者 kill() 已把 killed 置位
    const how = entry.killed ? '已关闭' : '已退出'
    entry.transcript.finish(`[${how}（退出码 ${exitCode}）]`)
    transcripts.delete(id)
    appLog.info('terminal', `终端 ${id} ${how}（退出码 ${exitCode}）`)
    handlers.onExit(exitCode)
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
  if (input.autoCommand) {
    const command = input.autoCommand
    autoTimer = setTimeout(() => {
      autoTimer = undefined
      try {
        // 自动执行的命令也是「输入」，一并记进转录（它不走 `getPtySession` 的 write，会漏掉）
        entry.transcript.input(`${command}\r`)
        proc.write(`${command}\r`)
      } catch {
        // 进程可能刚退出：静默
      }
    }, 400)
  }
  return id
}

/**
 * 收掉**整棵进程树**（实现在 `@fizz/workspace` 的 `host-process.ts`）。
 *
 * ⚠️ 这里原来是 `proc.kill()` —— 只杀 shell 自己。用户报过「AI 跑了
 * `npx vite --port 30000`，我手动停止竟然停不下来」：node-pty 用 `forkpty` 起 shell，
 * 前台命令是它的子进程，shell 一死子进程不一定跟着死（Windows ConPTY 尤其如此），
 * 于是继续跑、继续占端口。现在与 `apps/server` 的终端共用同一份按树杀。
 */
const killTree = (proc: pty.IPty): void => killPtyTree(proc)

export function getPtySession(id: string): PtySessionHandle | undefined {
  const proc = sessions.get(id)
  if (!proc) return undefined
  return {
    write: (data) => {
      // 键入记进转录（`Uint8Array` 是 ZMODEM 二进制帧，`input()` 内部会跳过）
      transcripts.get(id)?.transcript.input(data)
      try {
        // 二进制不能过字符串（会按 UTF-8 重新编码、破坏字节）：直接给 Buffer
        proc.write(typeof data === 'string' ? data : Buffer.from(data))
      } catch {
        // 进程可能刚退出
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
      // 先置位：`onExit` 据此把日志文案记成「已关闭」而不是「已退出」
      const entry = transcripts.get(id)
      if (entry) entry.killed = true
      killTree(proc)
      sessions.delete(id)
    }
  }
}

/** 应用退出前收掉所有 shell 子进程（Windows 不显式 kill 会留孤儿） */
export function killAllPtySessions(): void {
  for (const [id, proc] of sessions) {
    // 同上：这批是「被关掉的」，不是自己跑完退出的
    const entry = transcripts.get(id)
    if (entry) entry.killed = true
    killTree(proc)
  }
  sessions.clear()
}
