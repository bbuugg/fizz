/** 面板只接收非敏感视图；认证 Token 不属于 RPC 契约。 */
export const ROLES = ['frpc', 'frps'] as const
export type Role = typeof ROLES[number]
export type ProxyType = 'tcp' | 'udp' | 'http' | 'https'
export interface ProxyRule {
  name: string
  type: ProxyType
  localIP: string
  localPort: number
  remotePort?: number
  customDomains?: string[]
}
export interface FrpSettings {
  /** 1.0 配置只供兼容读取，新设置不再选择运行模式。 */
  role?: Role
  frpcAutoStart?: boolean
  frpsAutoStart?: boolean
  frpcBinaryPath?: string
  frpsBinaryPath?: string
  frpcToken?: string
  frpsToken?: string
  autoStart?: boolean
  binaryPath?: string
  token?: string
  serverAddr?: string
  serverPort?: number
  bindAddr?: string
  bindPort?: number
  vhostHTTPPort?: number
  vhostHTTPSPort?: number
  proxies?: string
}
export interface InstallProgress {
  phase: 'downloading' | 'verifying' | 'installing' | 'done' | 'canceled' | 'error'
  bytes: number
  total: number
  message?: string
}
export interface RoleStatus {
  role: Role
  autoStart: boolean
  running: boolean
  pid: number | null
  binaryPath: string | null
  binarySource: 'setting' | 'data' | 'path' | null
  endpoint: string
  hasToken: boolean
  proxies: ProxyRule[]
  lastError: string | null
}
export interface StatusInfo {
  frpc: RoleStatus
  frps: RoleStatus
  hasLegacySettings: boolean
  installing: boolean
  installProgress: InstallProgress | null
}
export interface UpdateInfo {
  currentVersions: Record<Role, string | null>
  latestVersion: string
  asset: string | null
  updateAvailable: boolean
}
export interface Methods {
  status: { input: void; output: StatusInfo }
  logs: { input: void; output: string[] }
  checkUpdate: { input: void; output: UpdateInfo }
  install: { input: { id: string }; output: { started: boolean } }
  cancelInstall: { input: void; output: { canceled: boolean } }
  start: { input: { role: Role }; output: RoleStatus }
  stop: { input: { role: Role }; output: RoleStatus }
  restart: { input: { role: Role }; output: RoleStatus }
}
