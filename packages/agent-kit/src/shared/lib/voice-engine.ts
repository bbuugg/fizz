/**
 * 语音引擎选择（纯函数）。
 *
 * 抽成独立模块而不是塞在 `useVoiceCapture` 里，是为了能在 node 环境直接单测
 * （仓库没有 jsdom，见 AGENTS.md；hook 文件一 import 就会把 zustand store 一起拖进来）。
 *
 * 三条规则：
 * 1. 用户显式指定优先（`browser` / `local`），不可用就是 `none` —— **不偷偷换**；
 * 2. `auto` + 后端在本机 → 本机（Electron 里浏览器识别是死的，这是唯一能工作的路）；
 * 3. `auto` + 后端在远端 → 浏览器识别优先（音频不出本机、延迟最低）；
 *    浏览器也没有才用本机（远端服务器上跑模型，音频要上传）。
 */
export type VoiceEngine = 'local' | 'browser' | 'none'

export function resolveEngine(
  backendPref: string,
  localSupported: boolean,
  browserSupported: boolean,
  localServer: boolean
): VoiceEngine {
  if (backendPref === 'browser') return browserSupported ? 'browser' : 'none'
  if (backendPref === 'local') return localSupported ? 'local' : 'none'
  if (localSupported && localServer) return 'local'
  if (browserSupported) return 'browser'
  return localSupported ? 'local' : 'none'
}
