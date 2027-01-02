/**
 * 扩展的入口：**外壳整棵复用手机版**（`@` 指向 `apps/mobile/src`），这里只做启动。
 *
 * 启动顺序与手机版逐条对齐（照抄是有意的 —— 这几处先后颠倒都踩过坑）：
 *
 * 1. `./bootstrap` 必须**第一个 import**：宿主注入与服务端地址都要早于 agent-kit store
 *    的模块求值；
 * 2. `setSingleTabMode(true)` 在任何 `openTab` 之前：侧栏就 400px 宽，多标签在这里
 *    没有意义。一个会话 / 工具 = 当前视图，开新的就把旧的换掉（与手机版同一语义）；
 * 3. 语言 / 配色主题在 render 前落上：`bootstrapColorTheme` 只挂在设置页里，没有它首屏
 *    是默认配色，进设置才「跳」一下。
 *
 * 与手机版 `main.tsx` 的区别：扩展**不**调 `setPluginViewStackMode(true)`（没有内容屏
 * 返回链路），并显式关掉终端虚拟快捷键盘。
 */
import './bootstrap'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { bootstrapLanguage, hydrateConnection } from '@fizz/agent-kit'
import { setSingleTabMode } from '@fizz/agent-kit/shared/lib/panel-store'
import { setVirtualKeyBar } from '@fizz/agent-kit/shared/hooks/useVirtualKeyBar'
import { bootstrapColorTheme } from '@fizz/agent-kit/shared/hooks/useColorTheme'
import { App } from '@/app/App'
import './index.css'

/**
 * 手机版外壳是**单标签**（见 `apps/mobile/src/main.tsx`）：侧栏的宽度也不适合并排摆标签。
 * 必须在任何 `openTab` 之前定下语义，否则第一帧会先按多标签建出旧标签。
 */
setSingleTabMode(true)

/**
 * 终端底部那条虚拟快捷键盘（Esc / Ctrl / Tab / 方向键）**在扩展里一律不要**。
 *
 * 那条键条补的是「软键盘没有修饰键与功能键」，而扩展跑在**桌面 Chrome** 上、有实体键盘。
 * 自动判据（`useVirtualKeyBar` 的输入能力媒体查询）本来就能判定它是精确指针，这里显式关掉是
 * 为了兜住「扩展跑在触屏笔记本上」那种机器 —— 那台机器仍然有实体键盘，不该给终端塞一条
 * 手机键条。与 `setSingleTabMode` 同样在首帧前定下（模块级开关，见该 hook 文件头）。
 */
setVirtualKeyBar(false)

const container = document.getElementById('root')
if (!container) throw new Error('找不到 #root 容器')

hydrateConnection()
bootstrapLanguage()
bootstrapColorTheme()

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
