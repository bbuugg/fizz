/** Magpie 插件的服务端 / 客户端共享契约。 */

export interface MagpieSettings {
  enabled?: boolean
  port?: number
  webPort?: number
  webUi?: boolean
  webKey?: string
  binaryPath?: string
}

export type InstallPhase = 'downloading' | 'verifying' | 'installing' | 'done' | 'canceled' | 'error'

export interface InstallProgress {
  phase: InstallPhase
  version: string
  asset: string
  bytes: number
  total: number
  message?: string
}

export interface UpdateInfo {
  currentVersion: string | null
  latestVersion: string
  asset: string | null
  downloadUrl: string | null
  releaseUrl: string
  targetDir: string
  updateAvailable: boolean
}

export interface StatusInfo {
  binaryPath: string | null
  binarySource: 'setting' | 'data' | 'path' | null
  version: string | null
  running: boolean
  pid: number | null
  port: number
  baseURL: string
  webUi: boolean
  /** 托管 Web 管理界面地址；未开启 webUi 时为 null */
  webURL: string | null
  /** 仅返回配置状态，绝不回传明文或带密钥的登录链接 */
  webKeyConfigured: boolean
  managed: boolean
  modelCount: number
  models: string[]
  installing: boolean
  installProgress: InstallProgress | null
  lastError: string | null
}

export interface Methods {
  status: { input: void; output: StatusInfo }
  checkUpdate: { input: void; output: UpdateInfo }
  install: { input: { id: string }; output: { started: boolean } }
  cancelInstall: { input: void; output: { canceled: boolean } }
  start: { input: void; output: StatusInfo }
  stop: { input: void; output: StatusInfo }
  restart: { input: void; output: StatusInfo }
  refreshModels: { input: void; output: StatusInfo }
}
