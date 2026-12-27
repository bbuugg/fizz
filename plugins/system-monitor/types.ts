// ---------------------------------------------------------------------------
// 服务器性能监控（只用 Node 内置 API 采集，跨 Windows / Linux）
// ---------------------------------------------------------------------------

/**
 * 一块磁盘分区的占用。
 *
 * Windows 上没有「挂载点」的概念，`mount` 就是盘符（`C:`）；Linux 是挂载点（`/`）。
 * `usedPercent` 由服务端算好（0–100），前端不必再除一遍。
 */
export interface SystemDiskUsage {
  /** 挂载点 / 盘符（Linux: `/`，Windows: `C:`） */
  mount: string;
  /** 文件系统类型，读不到为空串 */
  fsType: string;
  /** 总容量（字节） */
  size: number;
  /** 已用（字节） */
  used: number;
  /** 已用占比 0–100 */
  usedPercent: number;
}

/** 操作系统与机器信息（静态，进程启动时采一次） */
export interface SystemOsInfo {
  platform: string;
  /** 发行版（Linux: `Ubuntu 22.04`，Windows: `Microsoft Windows 11 Pro`） */
  distro: string;
  /** 内核 / 版本号 */
  release: string;
  arch: string;
  hostname: string;
}

/** 运行 fizz 的这个 Node 进程自身占用 */
export interface SystemNodeProcess {
  nodeVersion: string;
  /** 常驻内存 RSS（字节） */
  rss: number;
  /** V8 堆已用（字节） */
  heapUsed: number;
  /** V8 堆总量（字节） */
  heapTotal: number;
  /** 进程已运行秒数 */
  uptimeSeconds: number;
}

/**
 * 性能监控快照：当前时刻的全部指标。
 *
 * 采集策略（见 `server/system-monitor.ts`）：
 * - **轻量字段**（CPU 负载 / 内存 / 网速 / OS / fizz 自身进程）由常驻采样器用
 *   `node:os` 与可用的系统计数器算好，接口直接用；
 * - **磁盘**（`disks`）只在 `?detail=1` 时用 `fs.statfs` 现采，平时为空数组。
 *
 * 指标采集不启动子进程，不使用 `systeminformation` 或 `ps`。
 */
export interface SystemSnapshot {
  /** 采样时间（Date.now()） */
  at: number;

  // ---- CPU ----
  /** CPU 总占用百分比 0–100（自上一采样窗口的平均） */
  cpuLoad: number;
  /** 每核占用百分比（数组序即核序；首帧无基准为空数组） */
  cpuLoadPerCore: number[];
  /** 当前主频（GHz），读不到为 null */
  cpuSpeedGHz: number | null;
  /** 逻辑核心数（静态） */
  cpuCores: number;
  /** CPU 型号（静态，启动时采一次） */
  cpuBrand: string;

  // ---- 内存 ----
  memTotal: number;
  memUsed: number;
  memAvailable: number;
  /** 内存已用百分比 0–100 */
  memUsedPercent: number;

  // ---- 磁盘（仅 detail=1 填充）----
  /** 各磁盘分区占用；非 detail 为空数组 */
  disks: SystemDiskUsage[];
  /** 网卡速率（Linux 可用时）；其它平台或容器不提供时为 null */
  net: SystemTaskNet | null;

  // ---- 系统 / 进程（静态或廉价）----
  os: SystemOsInfo;
  process: SystemNodeProcess;
}

/**
 * 历史曲线上的一个点，CPU、内存和网速使用同一采样时间。
 * 服务端在环形缓冲里保留最近约 6 分钟（180 个点 × 2s）。
 */
export interface SystemSample {
  at: number;
  cpuLoad: number;
  memUsedPercent: number;
  /** 下行、上行速率（字节/秒）。仅 detail=1 且有相邻两帧网卡计数时提供。 */
  rxPerSec?: number;
  txPerSec?: number;
}

/** `metrics` 的应答体 */
export interface SystemMetrics {
  /** 当前快照 */
  snapshot: SystemSnapshot;
  /** 近期采样点（升序，旧的在前），用于画曲线 */
  history: SystemSample[];
  /** 采样间隔（毫秒），前端轮询与曲线 x 轴对齐用 */
  sampleIntervalMs: number;
}

// ---------------------------------------------------------------------------
// 系统监控 + 任务管理器（进程清单 / 结束进程）
// ---------------------------------------------------------------------------
//
// 与上面那套 `SystemSnapshot` **刻意分成两组类型**，理由和「本机 vs SSH 主机」那组一样：
// - 采集通路不同：`SystemSnapshot` 来自常驻采样器（`node:os`，零子进程，每 2s 一帧，
//   服务状态栏那颗徽标）；这里来自**按需**的进程表读取（POSIX 走一次 `ps`，Windows 走
//   一次 PowerShell + CIM 查询），只在任务管理器标签打开时才有请求；
// - 字段不同：进程表要 pid / ppid / 命令行 / 累计 CPU 时间这些「采样器不采也采不到」的
//   东西；而采样器那份的每核占用、磁盘、fizz 自身进程这里也不必再重复一份（面板自己去读
//   `metrics`）。
// 硬凑成一套的话，两边都会拖着一堆恒为 null 的字段，读的人分不清「没采到」和「这个概念
// 在对面不存在」。

/**
 * 进程状态的**归一档**。
 *
 * 各平台的原始状态码完全不可移植（Linux `Ssl` / `R` / `D` / `Z`，Windows 的
 * `Running` / `Not Responding` / `Unknown`），所以服务端先压成这几档，界面只认这几档
 * 上色。原始码另给一份（`rawState`）放悬停提示 —— 想深究的人还能看到。
 */
export type SystemTaskState = 'running' | 'sleeping' | 'stopped' | 'zombie' | 'unknown'

/** 进程表里的一行 */
export interface SystemTaskProcess {
  pid: number;
  /**
   * 父进程 pid。
   *
   * Windows 从 `Win32_Process.ParentProcessId` 取，POSIX 从 `ps` 的 `ppid` 列取 —— 两边
   * 都是实的。唯一的例外是 Windows 的**降级模式**（PowerShell 起不来，退到 `tasklist`），
   * 那时恒为 0。
   */
  ppid: number;
  /** 进程名（POSIX 取命令行首段的 basename；Windows 是 `Win32_Process.Name`，带 `.exe`） */
  name: string;
  /** 完整命令行（Windows 走 CIM 时也有；降级模式下为空串） */
  cmdline: string;
  /**
   * 运行这个进程的用户名。
   *
   * ⚠️ **Windows 上恒为空串**：`Win32_Process` 没有这个属性，只能逐进程调
   * `GetOwner()`（几百次 WMI 来回，比整个采集慢一个量级），不值当。界面遇到空串显示 `—`。
   */
  user: string;
  /**
   * 瞬时 CPU 占用，**单核 100% 为满**（与 `top` / 任务管理器同口径）。
   *
   * 一个开满 8 线程的进程可以显示 700%+ —— 这是刻意的：归一成 0–100 会让「一个进程吃满
   * 所有核」和「8 个进程各吃满一个核」看起来一样。
   * 首帧没有基准时为 0（此时 `SystemTaskList.windowMs === 0`）。
   */
  cpuPercent: number;
  /** 常驻内存（字节） */
  rss: number;
  /** 占物理内存百分比 0–100 */
  memPercent: number;
  /** 累计 CPU 时间（秒，进程整个生命周期的和） */
  cpuSeconds: number;
  state: SystemTaskState;
  /** 平台原始状态码（悬停提示用） */
  rawState: string;
  /**
   * 是不是**承载界面的 fizz 自己这个进程**。
   *
   * 界面要标记它，并且**不允许**从这里结束它 —— 那等于把用户脚下的地板锯掉：界面立刻
   * 失联，得回命令行手动重启。服务端也会再挡一次。
   */
  self: boolean;
}

/** 网卡合计速率（只有 Linux 读得到，见 `SystemTaskList.net`） */
export interface SystemTaskNet {
  /** 下行字节/秒（自上次采样以来） */
  rxPerSec: number;
  /** 上行字节/秒 */
  txPerSec: number;
  /** 累计收到字节 */
  rxTotal: number;
  /** 累计发出字节 */
  txTotal: number;
}

/** `tasks` 的应答 */
export interface SystemTaskList {
  /** 采样时间（Date.now()） */
  at: number;
  /**
   * 采集后端（诊断用）：`ps`（Linux / macOS）、`cim`（Windows，PowerShell + WMI）、
   * `tasklist`（Windows 降级：PowerShell 不可用时）。
   *
   * 放进应答而不是只写日志：不同后端能给的字段不一样（见各字段的 ⚠️），出了问题第一句话
   * 就是「你这台机器走的是哪条路」。
   */
  source: string;
  /**
   * 这次 `cpuPercent` 的统计窗口（毫秒）。**0 = 没有基准**（首次采样还没有第二帧），
   * 此时所有 `cpuPercent` 都是 0，界面该显示「—」而不是一片 0.0% 冒充真值。
   */
  windowMs: number;
  /** 物理内存总量（字节）——`memPercent` 的分母，界面也要显示 */
  memTotal: number;
  /** 逻辑核心数（`cpuPercent` 的上限 = `cores × 100`） */
  cores: number;
  /** 进程总数（可能大于 `processes.length`，见 `truncated`） */
  total: number;
  /** 条目太多只回了前 N 条（上限见服务端 `MAX_PROCESSES`） */
  truncated: boolean;
  /**
   * 进程清单，**已按 CPU 降序**（服务端排的）。
   *
   * 服务端排序是为了「就算前端只是原样渲染，最该看的也在最上面」；界面换排序方式
   * （内存 / pid / 名称）是在这上面**再排一次**，不回头问服务端 —— 一次几百条，重排是
   * 内存操作，没必要多一个请求。
   */
  processes: SystemTaskProcess[];
  /** 网卡合计速率；当前平台读不到为 null（非 Linux 一律 null，见服务端说明） */
  net: SystemTaskNet | null;
  /** 降级 / 平台限制说明（一句话，界面在工具栏旁灰字显示），无则省略 */
  note?: string;
}

/** `kill` 的请求体 */
export interface SystemTaskKillInput {
  pid: number;
  /**
   * `term`（缺省）= 请它自己退（POSIX `SIGTERM`，Windows `taskkill` 不加 `/F`）；
   * `kill` = 强杀（`SIGKILL` / `taskkill /F`）。
   *
   * 默认走 `term`：给进程一个收尾（落盘、关连接）的机会。Windows 上的控制台程序往往
   * 不理 `taskkill` 的软请求，那时界面会提示「改成强制结束」。
   */
  mode?: 'term' | 'kill';
  /** 连子进程一起（POSIX 按 ppid 递归、由深到浅；Windows 交给 `taskkill /T`） */
  tree?: boolean;
}

/** `kill` 的应答（**业务失败也是 200**，原因见 `error`） */
export interface SystemTaskKillResult {
  pid: number;
  /** 信号是否真的下出去了（进程已退出 / 没权限 / 被保护 = false） */
  ok: boolean;
  /** 实际下了信号的 pid 列表（`tree: true` 时是整棵子树，由深到浅） */
  killed: number[];
  /** 失败原因（人能读懂的一句话） */
  error?: string;
}
