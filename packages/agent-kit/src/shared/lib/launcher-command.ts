/**
 * 桌面悬浮命令面板（`--fizz-launcher`）→ 主窗口的**动作转发协议**。
 *
 * 悬浮窗是独立的渲染进程（自己的 store / 连接），只负责展示和搜索；所有会改动主窗口
 * 现场的动作（打开会话 / 开主机终端 / 新建工作区 / 运行脚本 / 插件命令）都带着参数
 * 转发给主窗口执行 —— 主窗口才是标签、面板与弹窗的唯一宿主。
 *
 * 这里只放纯类型与模块级分发（主窗口渲染进程注册 handler，AppShell 挂 onLauncherCommand）。
 */
import type { HostConfig } from '@fizz/workspace/host-types'
import type { PaletteResultItem, PluginPaletteProviderView } from '@fizz/plugin/plugin-palette'

export type LauncherCommand =
  /** 打开一条会话（带 workspaceId 时先切工作区） */
  | { type: 'open-conversation'; conversationId: string; workspaceId?: string }
  /** 打开一台主机（SSH / 本机终端配置）对应的终端标签 */
  | { type: 'open-host'; host: HostConfig }
  /** 工作区新建流程里走宿主弹窗的动作（Git 导入 / 容器型项目等） */
  | { type: 'workspace-action'; value: string }
  /** 目录已在面板里选好：登记成本地工作区 */
  | { type: 'workspace-add-dir'; path: string }
  /** 远端目录选好：登记成远端工作区 */
  | { type: 'workspace-add-remote'; hostId: string; path: string }
  /** 打开「运行脚本」对话框 */
  | { type: 'run-script'; scriptId?: string }
  /** 执行插件命令面板条目（surface 开标签 / rpc 走审批与 toast） */
  | { type: 'plugin-item'; view: PluginPaletteProviderView; item: PaletteResultItem }
  /** 打开某个插件的设置详情页（桌面挂件右上角设置按钮经主进程转发） */
  | { type: 'open-plugin-settings'; pluginId: string; title: string }

export type LauncherCommandHandler = (command: LauncherCommand) => void | Promise<void>

let handler: LauncherCommandHandler | null = null
/** handler 还没注册时（主窗口启动瞬间）先攒着，挂上后补发（最多 8 条） */
const pending: LauncherCommand[] = []

function run(execute: LauncherCommandHandler, command: LauncherCommand): void {
  try {
    void Promise.resolve(execute(command)).catch((error: unknown) => {
      console.error('[launcher] 执行命令失败', error)
    })
  } catch (error) {
    console.error('[launcher] 执行命令失败', error)
  }
}

/** 主窗口外壳注册命令执行器；传 null 注销 */
export function setLauncherCommandHandler(next: LauncherCommandHandler | null): void {
  handler = next
  if (!next || pending.length === 0) return
  const queued = pending.splice(0)
  for (const command of queued) run(next, command)
}

/** 主窗口收到主进程转发的命令后调它 */
export function dispatchLauncherCommand(command: LauncherCommand): void {
  if (!handler) {
    pending.push(command)
    if (pending.length > 8) pending.shift()
    return
  }
  run(handler, command)
}
