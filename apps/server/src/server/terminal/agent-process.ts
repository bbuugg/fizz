/**
 * 终端前台进程识别：读本机进程表，找出 PTY 里当前跑着的 CLI agent。
 *
 * 这是「终端里手动输入 claude / codex 也能被接管」的兜底通道：
 * - POSIX 用 `ps` 一次快照 + 进程树（按 ppid 找 shell 的后代），不依赖 hook；
 * - Windows 用 PowerShell `Win32_Process` 取同样的 pid/ppid/命令行（拿不到 pid 时直接跳过，
 *   交给标题 / OSC 7501 / hook 通道识别）；
 * - 共享快照带短 TTL，多个终端同时轮询时不会各自起进程。
 */
import { execFile } from 'node:child_process'
import { agentDisplayName, recognizeAgentFromCommandLine } from './agent-detect'

export interface ProcessTableRow {
  pid: number
  ppid: number
  stat: string
  command: string
}

export interface DetectedProcessAgent {
  agentId: string
  agentName: string
  pid: number
}

const ROW_RE = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/
const SNAPSHOT_TTL_MS = process.platform === 'win32' ? 2500 : 800

export function parseProcessTable(stdout: string): ProcessTableRow[] {
  const rows: ProcessTableRow[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const match = ROW_RE.exec(line)
    if (!match) continue
    const pid = Number(match[1])
    const ppid = Number(match[2])
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue
    rows.push({ pid, ppid, stat: match[3] ?? '', command: match[4] ?? '' })
  }
  return rows
}

function isLive(row: ProcessTableRow): boolean {
  // Z = zombie / X = dead；其余（含前台 '+'、停止 T）都算还在
  return !row.stat.includes('Z') && !row.stat.includes('X')
}

/**
 * 在进程树里选 agent：优先 shell 自身（Fizz 直接以 agent 为主进程启动时），
 * 否则取离 shell 最近的已识别后代（外层 agent 优先，不被它的子 helper 抢走身份）。
 */
export function findAgentInProcessTree(
  rows: readonly ProcessTableRow[],
  rootPid: number
): DetectedProcessAgent | null {
  if (!Number.isFinite(rootPid) || rootPid <= 0) return null
  const byPid = new Map<number, ProcessTableRow>()
  const children = new Map<number, ProcessTableRow[]>()
  for (const row of rows) {
    if (!isLive(row)) continue
    byPid.set(row.pid, row)
    const siblings = children.get(row.ppid)
    if (siblings) siblings.push(row)
    else children.set(row.ppid, [row])
  }
  const root = byPid.get(rootPid)
  if (!root) return null
  const selfAgent = recognizeAgentFromCommandLine(root.command)
  if (selfAgent) return { agentId: selfAgent, agentName: agentDisplayName(selfAgent), pid: rootPid }

  // BFS：同层里先出现的都行，但不同 agent 同时出现在一层（并列子进程）时不可信
  const queue: ProcessTableRow[] = [...(children.get(rootPid) ?? [])]
  while (queue.length > 0) {
    const level = queue.splice(0, queue.length)
    const found = new Map<number, DetectedProcessAgent>()
    for (const row of level) {
      const agentId = recognizeAgentFromCommandLine(row.command)
      if (agentId && !found.has(row.pid)) {
        found.set(row.pid, { agentId, agentName: agentDisplayName(agentId), pid: row.pid })
      }
      const next = children.get(row.pid)
      if (next) queue.push(...next)
    }
    if (found.size > 0) {
      const agents = new Set([...found.values()].map((entry) => entry.agentId))
      // 同层出现多个不同 agent（比如并行跑的兄弟任务）不猜，继续往下层找也没有意义
      if (agents.size > 1) return null
      return [...found.values()][0] ?? null
    }
  }
  return null
}

let snapshot: { at: number; rows: ProcessTableRow[] } | null = null
let inflight: Promise<ProcessTableRow[] | null> | null = null

function runPs(args: string[]): Promise<ProcessTableRow[] | null> {
  return new Promise((resolve) => {
    execFile(
      'ps',
      args,
      { windowsHide: true, timeout: 1500, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve(null)
          return
        }
        resolve(parseProcessTable(String(stdout)))
      }
    )
  })
}

const WINDOWS_PROCESS_TABLE_SCRIPT =
  '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;' +
  'ConvertTo-Json -InputObject @(Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine) -Compress'

function runWindowsProcessTable(): Promise<ProcessTableRow[] | null> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROCESS_TABLE_SCRIPT],
      { windowsHide: true, timeout: 2500, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          resolve(null)
          return
        }
        try {
          const parsed = JSON.parse(String(stdout).trim() || '[]') as unknown
          const list = Array.isArray(parsed) ? parsed : [parsed]
          const rows: ProcessTableRow[] = []
          for (const item of list) {
            if (!item || typeof item !== 'object') continue
            const record = item as Record<string, unknown>
            const pid = Number(record.ProcessId)
            const ppid = Number(record.ParentProcessId)
            if (!Number.isFinite(pid) || !Number.isFinite(ppid)) continue
            const name = typeof record.Name === 'string' ? record.Name : ''
            const commandLine = typeof record.CommandLine === 'string' ? record.CommandLine : ''
            rows.push({ pid, ppid, stat: '', command: commandLine || name })
          }
          resolve(rows)
        } catch {
          resolve(null)
        }
      }
    )
  })
}

/** 读一份进程表快照；短 TTL 缓存 + 在途复用。读取失败返回 null（不据此判断 agent 退出） */
export async function readProcessTable(): Promise<ProcessTableRow[] | null> {
  const now = Date.now()
  if (snapshot && now - snapshot.at < SNAPSHOT_TTL_MS) return snapshot.rows
  if (inflight) return inflight
  inflight = (async () => {
    const rows =
      process.platform === 'win32'
        ? await runWindowsProcessTable()
        : // `-ww` 防止非 tty 下截断命令行；部分 BSD 不认组合写法，失败时退回基础参数
          (await runPs(['-Awwo', 'pid=,ppid=,stat=,args='])) ?? (await runPs(['-Ao', 'pid=,ppid=,stat=,args=']))
    if (rows) snapshot = { at: Date.now(), rows }
    return rows
  })().finally(() => {
    inflight = null
  })
  return inflight
}

/**
 * 返回 undefined = 进程表不可用（如拿不到稳定 pid / 命令超时，不能当成 agent 退出）；
 * null = 进程表可读但 shell 树下没有 agent。
 */
export async function detectTerminalAgent(rootPid: number): Promise<DetectedProcessAgent | null | undefined> {
  if (!Number.isFinite(rootPid) || rootPid <= 0) return undefined
  const rows = await readProcessTable()
  if (!rows) return undefined
  return findAgentInProcessTree(rows, rootPid)
}

/** 仅供测试重置缓存 */
export function resetProcessTableCache(): void {
  snapshot = null
  inflight = null
}
