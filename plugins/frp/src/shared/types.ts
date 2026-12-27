/** 面板只接收非敏感视图；认证 Token 不属于 RPC 契约。 */
export type Role = 'frpc' | 'frps'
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
  role?: Role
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
export interface StatusInfo {
  role: Role
  running: boolean
  pid: number | null
  binaryPath: string | null
  binarySource: 'setting' | 'data' | 'path' | null
  endpoint: string
  hasToken: boolean
  proxies: ProxyRule[]
  lastError: string | null
  installing: boolean
  installProgress: InstallProgress | null
}
export interface UpdateInfo {
  currentVersion: string | null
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
  start: { input: void; output: StatusInfo }
  stop: { input: void; output: StatusInfo }
  restart: { input: void; output: StatusInfo }
}
