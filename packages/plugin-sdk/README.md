# @fizz/plugin-sdk

Fizz 插件的构建工具和类型声明。使用 Node.js 24 和 npm；不需要克隆 Fizz。SDK 0.1 面向 `apiVersion: 1`，模板要求 Fizz `>=0.0.51`。宿主版本和 SDK 版本独立。

```sh
npm create @fizz/plugin@latest my-plugin
cd my-plugin
npm install
npm run typecheck
npm run build
```

在 Fizz 设置 → 插件 → 安装插件中选择项目目录。不要只复制 `client.js`：模板的 `index.ts` 还会加载 `src/server/index.ts`。发布到 Git 仓库时一并提交构建后的 `client.js`；`npm pack` 可以制作分发归档，新增图标等静态资源时同步更新 `package.json.files`。插件运行时（服务端）依赖放 `package.json` 的 `dependencies`，前端构建依赖与 SDK 等开发工具留在 `devDependencies`。

## 迁移已有插件

```sh
npm i -D @fizz/plugin-sdk vite@8 react@19 react-dom@19 @types/react@19 @types/react-dom@19 @types/node@24 typescript
```

将 `vite.config.mts` 的仓库相对引用换成：

```ts
import { defineConfig } from 'vite'
import { fizzPluginPreset } from '@fizz/plugin-sdk/vite'

export default defineConfig(() => fizzPluginPreset({ root: import.meta.dirname }))
```

默认从 `plugin.json` 读取 `id`，入口按 `client.tsx`、`client.ts`、`client.jsx` 查找。也可传 `id` 和自定义 `entry` 绝对路径。`.build/` 是临时目录，会被清空。运行 `vite build` 生成单文件 `client.js`，CSS 随模块注入。

TypeScript 使用 `moduleResolution: "bundler"`、`jsx: "react-jsx"`，在 `compilerOptions.types` 追加 `"@fizz/plugin-sdk/ui"`。移除指向 Fizz 仓库的 `extends`、`paths`。以下入口只提供类型，不要作运行时导入：

```ts
import type { PluginObject, Context } from '@fizz/plugin-sdk/server'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
```

直接从 `@fizz/ui` 或 `@fizz/ui/button` 等子路径导入组件，无需安装私有包。React、ReactDOM、Recharts、Lucide 图标和 UI 在运行时来自宿主。独立项目直接使用 `recharts` 或 `lucide-react` 时建议也声明为开发依赖，供编辑器解析。其他前端依赖按普通 Vite 项目打包。

## 窗口全屏绘制层

在 `plugin.json` 的 `client.surfaces` 中加入：

```json
{ "kind": "view", "id": "desk", "title": "悬浮工具", "placement": "overlay" }
```

启用时自动挂载在 Web、桌面和手机版的应用窗口内，不创建标签，也不调用系统全屏。禁用时卸载。根层覆盖整个窗口，默认穿透指针；装饰图形可直接用绝对定位的 SVG / Canvas。自定义交互仅给必要的局部元素设 `pointerEvents: 'auto'`，不要覆盖整个工作区。浮动控件直接用 `ctx.OverlayWidget`：

```tsx
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'

export function render(id: string, ctx: PluginClientRenderContext) {
  const Widget = ctx.OverlayWidget
  if (id !== 'desk' || !Widget) return null
  return (
    <Widget id="note" initial={{ x: 32, y: 96 }}>
      <div style={{ background: '#fde68a', color: '#422006', padding: 12, borderRadius: 8 }}>
        {ctx.i18n.language === 'en' ? 'Take a break' : '记得休息'}
      </div>
    </Widget>
  )
}
```

悬浮面可读 `ctx.agentStatus`（本窗口会话汇总：`idle`、`working`、`approval`，不含消息或会话标识）。自绘拖动区域可设 `hideHandle` 并传 `controllerRef`，自行处理指针和键盘移动。`controllerRef.current.bounds()` 返回安全区相对位置 `x/y`、最大坐标 `maxX/maxY` 和安全区在视口中的 `left/top`。`moveTo(x, y, remember = false)` 自动限制边界；建议仅在手动拖动结束时传 `true`，自动移动不写入存储。

`autoHideHandle` 可将拖动手柄叠放在组件左上角，鼠标悬停或键盘聚焦时显示，触屏常显。同一面可以放多个组件，`id` 要稳定且面内唯一。`initial` 只在没有位置记录时使用，单位为 CSS 像素，以安全区左上角为原点。拖动手柄移动、点击轮换角落、方向键移动（Shift 微调）。位置按插件 / 面 / 组件保存在本机，窗口或内容尺寸变化后自动限制在可见范围。组件放在绘制层根部，不要嵌入其他定位容器。

## 独立桌面挂件（desktop-widget）

仅 Electron 桌面端提供。与 `overlay` 不同，安装插件不会自动显示窗口；用户在「设置 → 插件 → 桌面挂件」开启。一个插件可以声明多个面，每个面最多 8 个实例（默认窗口及 7 份副本）。Web、移动端不创建这些窗口，也不回退成标签。不要在插件里直接调用 Electron。

在 `plugin.json` 的 `client.surfaces` 添加：

```json
{
  "kind": "view", "id": "timer", "title": "番茄时钟", "placement": "desktop-widget",
  "widget": {
    "defaultSize": { "width": 310, "height": 190 },
    "transparent": true, "draggable": true, "resizable": true,
    "alwaysOnTop": false, "clickThrough": "auto"
  }
}
```

`widget` 各项可省略。默认 280 × 180 DIP，宽高为 64–4096 的整数；透明、可拖动、可调整大小，默认不置顶、不穿透。窗口只加载插件已有的 `client.entry`，不接受 URL 或 Electron 选项。保持 `id` 稳定，否则旧布局无法匹配。

```tsx
import { useEffect } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'

type Widget = NonNullable<PluginClientRenderContext['widget']>
function Disc({ widget }: { widget: Widget }) {
  // 注册同步命中判断；返回清理函数，组件卸载时注销。
  useEffect(() => widget.setHitTest((x, y) =>
    Math.hypot(x - innerWidth / 2, y - innerHeight / 2) <= 40
  ), [widget])
  return <div style={{ display: 'grid', height: '100%', placeItems: 'center' }}>
    <div style={{ borderRadius: '50%', width: 80, height: 80, background: 'teal' }} />
  </div>
}
export function render(id: string, ctx: PluginClientRenderContext) {
  return id === 'timer' && ctx.widget ? <Disc widget={ctx.widget} /> : null
}
```

- `ctx.widget` 只在挂件里提供。`instanceId` 是跨重启稳定的不透明标识；业务数据按插件 ID + 实例 ID 分开存。窗口间不共享 React 状态。`ctx.agentStatus` 为 `idle` / `working` / `approval`。
- `getBounds()`、`getDisplays()` 异步返回当前窗口矩形、各显示器可用工作区矩形列表（`x,y,width,height`，DIP，可有负原点）。`setPosition(x,y)`、`setSize(width,height)` 受声明和工作区限制。`setAlwaysOnTop(boolean)`、`setClickThrough(mode)`、`close()` 只作用于当前实例。写操作不返回结果，系统窗口管理器可能限制定位、透明、缩放和置顶。
- `never` 接收点击；`always` 完全穿透，需在设置中切换回来；`auto` 默认按 DOM 命中。透明 Canvas 或 SVG 可用 `setHitTest` 提供窗口内 CSS 像素坐标的命中判断，不是宿主读取画布像素。右上角保留宿主拖动、关闭控件，避免在此放关键按钮。
- 关闭窗口保留布局；关闭副本后可在设置中删除。停用插件或清单暂缺只回收窗口，恢复清单后重新打开之前开启的实例。桌面端设置中卸载插件会清除宿主窗口偏好，不代替插件清理自己的业务存储。窗口异常退出时不会循环重启，可在设置中重试。
- 完整示例：仓库 `plugins/pomodoro-timer/`。在仓库根执行 `npm run build:plugins -- plugins/pomodoro-timer` 重新生成 `client.js`。

## 维护者：npm 发布

在 Fizz 仓库根运行 `npm ci`，然后 `npm run build -w @fizz/plugin-sdk` 生成本地声明。`prepack` 也会重新生成；React/Recharts 更新后提交 `src/host-exports.mjs`。每次发布先更新两个包各自的版本、脚手架里的 SDK 范围和 lockfile。确保拥有 npm `@fizz` 组织的公开发布权限。

```sh
npm login --registry=https://registry.npmjs.org/
npm publish -w @fizz/plugin-sdk --access public --registry=https://registry.npmjs.org/
npm publish -w @fizz/create-plugin --access public --registry=https://registry.npmjs.org/
```

首次发布后，可在两个 npm 包的 Trusted Publisher 中绑定 `bbuugg/fizz` 的 `plugin-sdk.yml` 和环境 `npm`。在 GitHub 设置该环境审批。默认分支手动运行 **Plugin SDK** 并勾选 `publish`，会先在仓库外构建示例，再通过 OIDC 发布这两个已验证的归档；两个版本都须未发布。只更新一个包时单独执行对应的 `npm publish`。PR 仅做检查。
