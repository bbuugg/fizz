/** SSH / 本机终端主机、分组与隧道配置类型。 */

// ---------------------------------------------------------------------------
// SSH 终端主机
// ---------------------------------------------------------------------------

/** SSH 认证方式：密码 / 私钥（私钥可再带 passphrase） */
export type SshAuthType = 'password' | 'privateKey'

/**
 * 主机清单里一条目的类型：远端 `ssh` / 本机 `local`。
 *
 * 两种条目共用同一份清单（`/api/ssh/hosts`）与同一套 UI 入口，只在「怎么开标签」上分叉：
 * - `ssh`：连远端主机（`resolveSshHost` 解密凭据、跳板串联）；
 * - `local`：本机 shell（只记 shell / 启动参数 / 启动后自动执行的命令，无凭据）。
 *
 * ⚠️ 历史条目没有 `kind` 字段（早于本类型），一律按 `'ssh'` 解释。
 */
export type HostKind = 'ssh' | 'local'

/**
 * SSH 会话的终端字符集。中文 Windows 服务器（控制台代码页 936）上老程序输出 GBK、
 * 终端显示乱码时切到 `gbk`；缺省 `utf-8`（Linux 主机的标准情况）。
 */
export type SshCharset = 'utf-8' | 'gbk'

/**
 * 一台 SSH 主机的配置（存在服务端 `agent-core.json`）。
 *
 * ⚠️ 密码 / 私钥 / passphrase **不在这里回传**：读取列表时只带 `has*` 脱敏标记，
 * 明文只在服务端内部连接时解密使用（见 `@fizz/workspace` 的 `resolveSshHost`）。
 */
export interface SshHostConfig {
  id: string
  /** 条目类型；缺失 / `'ssh'` = 远端 SSH 主机 */
  kind?: 'ssh'
  /** 展示名（留空时服务端用 `user@host:port` 顶） */
  name: string
  /**
   * 所属分组（`HostGroup.id`）；undefined = 未分组。
   *
   * ⚠️ 只由 `arrangeHosts`（拖拽重排 / 移动到分组）改动 —— 普通的保存 / 编辑不要碰它，
   * 否则改个端口就会把主机从分组里踢出去（同 `ScriptEntry.groupId`）。
   */
  groupId?: string
  host: string
  port: number
  username: string
  authType: SshAuthType
  /** 是否已保存密码（脱敏展示用） */
  hasPassword?: boolean
  hasPrivateKey?: boolean
  hasPassphrase?: boolean
  /**
   * 跳板机（另一台 ssh 主机的 id）。连接时先连跳板，再经它 forwardOut 到目标；
   * 支持多级串联，循环由运行时检测并拒绝。
   */
  jumpHostId?: string
  /** 终端字符集；缺省 utf-8 */
  charset?: SshCharset
  /** SSH 保活间隔（秒）；缺省 30 */
  keepaliveInterval?: number
  createdAt: number
  updatedAt: number
}

/**
 * 一条**本机终端**配置（存在服务端清单里，与 SSH 主机同列）。
 *
 * 没有任何凭据：只是把「常用的本机终端」存下来，点一下就能按固定 shell / 参数开标签。
 */
export interface LocalHostConfig {
  id: string
  kind: 'local'
  /** 展示名（必填：本机终端没有 `user@host` 可顶） */
  name: string
  /** 所属分组（`HostGroup.id`）；undefined = 未分组。语义见 `SshHostConfig.groupId` */
  groupId?: string
  /** 用哪个 shell（`ShellProfile.id`）；不传 = 平台默认，认不出来回落默认 */
  shellId?: string
  /** 冗余存的 shell 展示名（清单里即便拿不到 shell 列表也能显示） */
  shellName?: string
  /** 追加到 shell 自身 args 之后的**额外启动参数** */
  args?: string[]
  /**
   * 打开时的工作目录（**主机自己的配置**，与任何项目 / 会话无关）。
   *
   * 缺省 = 主目录：本机终端是「主机与终端」这个独立功能的一部分，默认不该被当前项目
   * 牵着走（见 `LocalHostInput.cwd`）。要固定从某个目录起就在这里填绝对路径。
   */
  cwd?: string
  /** 启动后自动执行的一条命令（shell 起来后写进 PTY） */
  autoCommand?: string
  createdAt: number
  updatedAt: number
}

/** 主机清单里的一条：SSH 主机或本机终端。用 `kind === 'local'` 收窄 */
export type HostConfig = SshHostConfig | LocalHostConfig

/**
 * 保存 SSH 主机的入参（POST `/api/ssh/hosts`）：带 `id` 即更新、不带即新建。
 *
 * 明文凭据字段（`password` / `privateKey` / `passphrase`）只在**本次请求**里传一次，
 * 服务端加密落盘后不再回传。留空 / 不传 = 保留原值（改主机名这类编辑不该把密码抹掉），
 * 要清空得显式传空串。
 */
export interface SshHostInput {
  id?: string
  /** 条目类型；缺失 / `'ssh'` = 远端 SSH 主机 */
  kind?: 'ssh'
  name?: string
  host: string
  port?: number
  username: string
  authType?: SshAuthType
  password?: string
  privateKey?: string
  passphrase?: string
  jumpHostId?: string
  charset?: SshCharset
  keepaliveInterval?: number
  /**
   * 归属分组（`HostGroup.id`）。**只用于新建时指定**（分组行的「+」按钮）；
   * 更新时不传 = 保留原归属，改归属请走 `arrangeHosts`。
   */
  groupId?: string
}

/**
 * 保存**本机终端**配置的入参（POST `/api/ssh/hosts`）：带 `id` 即更新、不带即新建。
 */
export interface LocalHostInput {
  id?: string
  kind: 'local'
  name?: string
  /** 归属分组；语义同 `SshHostInput.groupId` */
  groupId?: string
  shellId?: string
  shellName?: string
  args?: string[]
  /**
   * 打开终端时的工作目录（绝对路径）。
   *
   * **空串 / 不传 = 主目录**（且会清掉原来的值）—— 这条终端属于「主机与终端」这个独立
   * 功能，默认不与任何项目绑定；要固定目录就由用户在这条配置里显式写。
   */
  cwd?: string
  autoCommand?: string
}

/** 保存一条主机清单条目的入参：SSH 主机或本机终端（按 `kind` 区分） */
export type HostInput = SshHostInput | LocalHostInput

// ---------- 主机分组（主机 / 终端的归类树）----------
//
// **多级树**（`parentId` 自引用）、只承担「归类 + 排序」。
// SSH 主机与本机终端**共用同一套分组** —— 它们本来就同列在侧栏，分两套只会让
// 「本机终端放不进任何分组」。

/**
 * 主机分组：侧栏里的分组节点，可任意层级嵌套。
 * 不设颜色 —— 主机分组只承担「归类 + 排序」。
 */
export interface HostGroup {
  id: string
  name: string
  /** 父分组 id；缺省 = 顶级分组 */
  parentId?: string
  createdAt: number
}

/** 新建 / 更新主机分组的入参：不传 id = 新增；`parentId` 缺省 = 顶级分组 */
export interface HostGroupInput {
  id?: string
  name: string
  parentId?: string
}

/**
 * 主机树的重排入参（拖拽落点算出来的目标顺序）。
 * - `groups`：全部分组按目标顺序列出（DFS 前序），`id` + 目标 `parentId`；
 * - `hosts`：主机 / 终端按目标顺序列出，`groupId` 为最终归属（undefined = 未分组）。
 */
export interface HostArrangeInput {
  groups: Array<{ id: string; parentId?: string }>
  hosts: Array<{ id: string; groupId?: string }>
}

/** 分组与主机同时变更时的返回（重排 / 删分组都会动两份数据） */
export interface HostGroupsAndHosts {
  groups: HostGroup[]
  hosts: HostConfig[]
}

// ---------- SSH 隧道（本地转发 -L / 远程转发 -R / SOCKS5 动态代理 -D） ----------

/** 隧道类型：`local` 本地转发（-L）；`remote` 远程转发（-R）；`dynamic` 动态 SOCKS5 代理（-D） */
export type SshTunnelType = 'local' | 'remote' | 'dynamic'

/**
 * 一条隧道配置（存在服务端 `agent-core.json`）。
 *
 * ⚠️ **监听端口绑在「跑 server 的那台机器」上**，不是浏览器那台：这就是 `ssh -L/-R/-D`
 * 的标准语义（监听端永远在 SSH 客户端侧），而本仓库里 SSH 客户端只有 server 一个 ——
 * 桌面端是把同一份 server 装进进程内跑，所以「服务端所在机器」正好是你本机；
 * VPS 上部署的 web 则是 VPS 自己。UI 文案一律写「服务端所在机器的端口」，
 * **不要写「本机端口」**（两种形态下含义不同）。
 */
export interface SshTunnel {
  id: string
  /** 承载连接的 SSH 主机（`SshHostConfig.id`）；凭据仍存在主机配置里，这里只存引用 */
  hostId: string
  type: SshTunnelType
  /** 监听侧地址：local / dynamic 在**服务端**监听（默认 `127.0.0.1`）；remote 在**远端主机**上监听 */
  bindHost: string
  /** 监听侧端口 */
  bindPort: number
  /** 目标侧地址：local 为远端可达的目标；remote 为**服务端可达**的目标（dynamic 不用） */
  targetHost?: string
  /** 目标侧端口（仅 local / remote） */
  targetPort?: number
  /** 备注（列表展示用） */
  label?: string
  /** 服务启动后自动拉起 */
  autoStart?: boolean
  createdAt: number
  updatedAt: number
}

export type SshTunnelStatus = 'stopped' | 'starting' | 'running' | 'error'

/** 隧道运行时状态（服务端推送；渲染端只读展示） */
export interface SshTunnelRuntime {
  id: string
  status: SshTunnelStatus
  /** 仅 error：最近一次失败的描述 */
  error?: string
  /** 当前活跃的转发连接数 */
  conns?: number
  startedAt?: number
}

/**
 * `GET /api/ssh/tunnels` 的响应，也是 state-ws 的 `sshTunnels` 快照域形状。
 *
 * 配置（`tunnels`）与运行态（`runtimes`）一起下发：前者落 store、后者只在内存，
 * 但渲染端总是同时要用（列表要显示状态徽标与连接数），分成两条通道反而要自己对齐。
 */
export interface SshTunnelsSnapshot {
  tunnels: SshTunnel[]
  runtimes: SshTunnelRuntime[]
}

/** 保存隧道的入参（POST `/api/ssh/tunnels`）：带 `id` 即更新、不带即新建 */
export interface SshTunnelInput {
  id?: string
  hostId: string
  type: SshTunnelType
  bindHost?: string
  bindPort: number
  targetHost?: string
  targetPort?: number
  label?: string
  autoStart?: boolean
}
