import type { Plugin } from 'vite'

export interface MonacoAssetsOptions {
  /**
   * 是否在构建产物里写出 `monaco-editor/`。默认 true；
   * 只有像 mobile hosted（`base=/m/`、运行时实际请求根路径 `/monaco-editor/vs`）
   * 由同源 server 的 web 产物托管时才传 false。
   */
  emit?: boolean
}

export function monacoAssets(options?: MonacoAssetsOptions): Plugin
