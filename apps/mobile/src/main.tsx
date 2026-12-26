// 宿主注册必须**最先**执行：store 在 agent-kit 模块求值时就建好了，`connection` 初值当场
// 读取（见 `bootstrap.ts` 头注释）—— 放在 main.tsx 模块体里会晚于 import 求值，
// hosted `/m` 同源页会从浏览器兜底读到 web 的 `fizz.web.connection`（看似已登录，
// 而终端/工作台走宿主读 `fizz.mobile.*`，全部抛「未连接服务端」—— 实测 2026-10）。
import './bootstrap'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { bootstrapLanguage, hydrateConnection } from '@fizz/agent-kit'
import { setSingleTabMode } from '@fizz/agent-kit/shared/lib/panel-store'
import { setPluginViewStackMode } from '@fizz/agent-kit/shared/lib/plugin-view-stack'
import { bootstrapColorTheme } from '@fizz/agent-kit/shared/hooks/useColorTheme'
import { ClientRoot } from './app/client-root'
import './index.css'

/**
 * 手机版**不支持多标签**：打开一个会话 / 工具就是把它换成当前视图，旧标签连同它的
 * 终端 / 流式订阅一起收起（行为与 web / desktop 不同 —— 它们有标签条与标签列表）。
 *
 * ⚠️ 必须在**任何** `openTab` 之前：第一次写入前就要定下语义，否则启动那一帧会先
 * 按多标签建出旧标签。放在模块体里就行（import 求值完、首次渲染前）。
 */
setSingleTabMode(true)

/**
 * 手机版插件页内多级视图：插件调 `ctx.openView` 时在当前插件标签内压栈，返回逐级
 * pop，到栈底才离开内容屏并关闭插件标签（见 plugin-view-stack.ts）。
 * 扩展虽然也是单标签，但没有内容屏返回链路，不打开这个开关。
 */
setPluginViewStackMode(true)

const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 容器')

// 环境和服务端地址已由 bootstrap 在 store 求值前确定；本机地址由 RuntimeGate 接原生桥。
// 现场恢复兼防回归：store 创建时（bootstrap 已注入宿主）已按 `fizz.mobile.*` 读过一次；
// 这里再同步一遍是防线 —— 若哪天宿主注入又晚于 store 初值，一律以宿主为准（见 agent-store.ts）
hydrateConnection()

/**
 * 配色主题：`useColorTheme` 只挂在设置 → 外观里，首屏得在这里先落上（否则启动瞬间是默认配色）。
 * `storage` 那条监听在壳里同样有用（多标签页 / 平板上同时开两个页面时）。
 */
bootstrapLanguage()
bootstrapColorTheme()

createRoot(container).render(
  <StrictMode>
    <ClientRoot />
  </StrictMode>
)
