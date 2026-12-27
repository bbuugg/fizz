# @fizz/plugin-sdk

Fizz 插件的构建工具和类型声明。使用 Node.js 24 和 npm；不需要克隆 Fizz。SDK 0.1 面向 `apiVersion: 1`，模板要求 Fizz `>=0.0.52`。宿主版本和 SDK 版本独立。

```sh
npm create @fizz/plugin@latest my-plugin
cd my-plugin
npm install
npm run typecheck
npm run build
```

在 Fizz 设置 → 插件 → 安装插件中选择项目目录。不要只复制 `client.js`：模板的 `index.ts` 还会加载 `src/server/index.ts`。发布到 Git 仓库时一并提交构建后的 `client.js`；`npm pack` 可以制作分发归档，新增图标等静态资源时同步更新 `package.json.files`。插件运行时（服务端）依赖放 `package.json` 的 `dependencies`，前端构建依赖与 SDK 等开发工具留在 `devDependencies`。

## 命令面板数据源

通过 `plugin.json.client.palette` 注册静态多级工具树，或声明 `rpc` 动态提供列表和搜索结果。根级跨模块搜索，进入下级后仅搜索当前范围；独立于聊天 `/命令`，兼容 process 插件。声明、路径 / 分页协议、动作权限及本地化见[命令面板 Provider 接口](../../docs/plugin-palette.md)。服务端类型 `PaletteQuery`、`PaletteResult` 等从 `@fizz/plugin-sdk/server` 导入。

## 激活、调试与发布

新模板使用 `runtime: "process"`、`activationEvents: ["onRpc"]` 和 `requires: { "services": ["rpc"] }`。未声明 `activationEvents` 的老插件沿用原来的发现行为；`[]` 适合只有前端、服务端 `apply` 为空的插件。声明后要列全所需的入口：

| 场景 | 事件 |
| --- | --- |
| Agent 工具、提示词和对话轮内 hook | `onAgentTurn` |
| 会话事件、模型发现 | `onConversation`、`onModelDiscovery` |
| 语音识别、语音合成 | `onSpeech`、`onTts` |
| 启动即常驻（等价于 eager） | `onStartup` |
| 界面显式调用 | `onRpc`、`onWs` |

显式 RPC / WS 仍能按需挂载，并不受事件列表限制。`requires.services` 做兼容性校验，不是权限控制；`process` 隔离故障，不是安全沙箱。`tasks`、`turns`、`syncHooks`、`toolDecorators` 仅限 `host`。仅提供 RPC、无后台工作且可丢弃内存状态的 process 插件可配置 `idleTimeoutMs`（1000–2147483647），不要给长连接插件开启。

`src/shared/rpc.ts` 为两端共享的类型契约。例如：

```ts
import type { RpcClient, RpcHandlers } from '@fizz/plugin-sdk/rpc'
type Methods = { greet: { input: { name: string }; output: string } }
const handlers: RpcHandlers<Methods> = {
  greet(raw) {
    if (!raw || typeof raw !== 'object' || !('name' in raw) || typeof raw.name !== 'string') {
      throw new Error('缺少 name')
    }
    return `Hello ${raw.name}`
  }
}
// 服务端：ctx.rpc.handle('greet', handlers.greet)
// 前端：const call: RpcClient<Methods> = ctx.rpc; await call('greet', { name: 'Fizz' })
```

类型不代替输入校验。耗时操作应响应第二个参数的 `signal`。组件从 `@fizz/plugin-sdk/components` 导入，`cn` 从 `@fizz/plugin-sdk/utils` 导入，旧的 `@fizz/ui` 路径仍可用。

打开外部链接使用 `import { openExternal } from '@fizz/plugin-sdk/utils'`（返回 `Promise<{ ok: boolean; error?: string }>`）。构建器会将其映射到宿主的 `@fizz/agent-client/web-host` 实现，保留桌面系统浏览器与 web 兜底分发；不要把持有独立宿主注册表的 agent-client 副本打入插件。此能力需要包含该工具桥的新版 Fizz 宿主。

保存已在内存中的文件可用 `import { triggerBlobDownload } from '@fizz/plugin-sdk/utils'`，调用 `triggerBlobDownload(blob, fileName)`。它复用宿主公共下载实现，保留文件名并延后回收 Blob URL，避免 Safari 尚未读取数据就被回收；触发下载不等于确认用户已保存成功。

1. 在设置 → 插件详情刷新运行状态。按需插件首次调用前显示未激活是正常的。检查挂载耗时、RPC 失败数和进程内存；重启会断开该插件的连接并取消任务。
2. 安装失败查看后台任务日志；运行异常查看应用日志的 `plugin` 分类。不要记录密钥、请求头或完整用户输入。覆盖安装提交前如依赖安装或常驻挂载失败，会尝试还原旧目录；按需插件首次调用的业务异常不触发回滚，外部数据也不回滚。
3. 新模板执行 `npm run check:release`，检查类型、构建、版本一致性、npm 实际收包文件和前端注册 ID。`npm pack` 也会自动检查。重命名入口或移动共享文件时同步修改 `check-release.mjs` 和 `package.json.files`。使用新模板前应确保所用 SDK 版本已包含 `/rpc` 和 `/components` 导出。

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

默认从 `plugin.json` 读取 `id`，入口按 `client.tsx`、`client.ts`、`client.jsx` 查找。也可传 `id` 和自定义 `entry` 绝对路径。`.build/` 是临时目录，会被清空。默认运行 `vite build` 生成单文件 `client.js`，CSS 随模块注入。

### 可选前端分包

大型插件可显式启用分包；不启用时构建和加载协议保持兼容：

```ts
export default defineConfig(() => fizzPluginPreset({
  root: import.meta.dirname,
  splitting: true,
}))
```

源码继续使用标准 `import()` / `React.lazy()`，例如 `const Editor = lazy(() => import('./Editor'))`。输出为 `client.js`（注册入口与合并 CSS）、`client.manifest.json`（入口、静态依赖、体积与摘要）和 `client-chunks/*-<hash>.js`。同步依赖会随入口获取，动态依赖直到调用时才下载；只拆文件但不使用动态导入不会减少首载。

- **发布/安装必须包含上述三部分**。使用 `package.json.files` 时加入 `client.manifest.json` 和 `client-chunks/`；不要只分发 `client.js`。Git、插件库复制和 JSON+base64 上传沿用原安装链路，安装会校验 chunk 是否完整、摘要是否一致。
- 需要支持该协议的 Fizz 宿主。旧宿主加载分包入口会提示升级；旧单文件插件在新宿主继续可用。`plugin.json` 的 `client.entry` 仍是 `client.js`，不用改 manifest 协议。
- chunk 通过现有鉴权 JSON API / desktop IPC 获取，不使用独立静态端口、CDN、`<script src>` 或原生 URL 导入。缓存只作用于当前插件版本；同一 chunk 去重，每插件最多 4 个并发下载。下载失败不会永久缓存，可再次调用导入重试；`React.lazy` 会缓存拒绝结果，重试 UI 还需重建 lazy 实例。
- 更新/卸载之后，不执行旧版本尚未完成的加载；过期页面的延迟导入会提示刷新插件列表。不要原地编辑带 hash 的产物，修改源码后重新构建，并遵守插件版本递增规则。
- 每个 JS 文件仍限制 10 MiB，chunk 合计不超过 20 MiB、最多 512 个；原有上传包的 20 MiB / 400 文件限制不变。分包优化首载，不是绕过整体包体积限制。
- 当前仅拆 JavaScript，CSS 仍合并注入，图片、字体、WASM、Worker 等继续内联（Worker 可用 `?worker&inline`）。`import.meta.url` 为内存模块的 `fizz-plugin:` 虚拟身份，不是可请求的资源地址；不支持以它为基础下载旁路资源。运行时计算的导入也只能命中本次清单内的 chunk 或宿主 UI/图标模块。
- 每次成功构建会回收过期的 chunk；切回单文件模式会移除旧清单和 chunk 目录。这两个路径由 SDK 独占，请勿存放手写文件。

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

## 插件设置：声明式优先，按需自定义

设置值统一存在服务端：只有 `plugin.json` 顶层 `settings` 里声明过的键才会被 `POST /api/plugins/config` 接收。服务端按声明做类型收敛（`min`/`max`、`integer`、`options` 等），`secret: true` 的项用 SecretBox 加密落盘、只回传 `hasValue` 不回传明文；插件挂载时 `apply(ctx, config)` 的 `config` 里拿到的是解密后的值。**无论界面是否自定义，`settings` 声明都不要省。**

按复杂度选做法：

### 1. 默认声明式（零自定义代码，优先选）

只写 `plugin.json` 的 `settings`，宿主自动生成设置分组与表单。常用能力：

- `type: 'boolean' | 'string' | 'number' | 'range' | 'select' | 'multiselect' | 'color' | 'path' | 'datetime' | 'json' | 'keyvalue'`；
- `dependsOn: { id: 'mode', equals: 'custom' }`：按另一项的值联动显隐；
- `multiline: true`：`string` 渲染成多行文本（提示词、模板）；
- `secret: true` 配 `string` / `select` / `keyvalue`：加密存储；加密的 `keyvalue` 只回传键名，值留空表示保持原值；
- `type: 'action'`：渲染成按钮，点击调用 `action` 指定的插件 RPC 方法（配合服务端 `ctx.rpc.handle`），不落盘设置值。

列表结构简单时用 `keyvalue` / `json` 就够；如果是一大块需要增删改、测试连接的业务对象（例如多个中转站账号），适合做成普通 `placement: 'tab'` 的管理标签页，设置页只保留开关、超时等简单参数——不要为这块列表接管整个设置页。

### 2. 部分接管：`replacesSettings: ['字段id', ...]`（推荐混合方式）

`placement: 'settings'` 的面配 `replacesSettings` 数组时，只有列出的字段 id 从自动分组和分组子页里隐藏，**其余字段继续由宿主自动生成表单**。被接管的字段仍留在完整 `settings` 里参与其它字段的 `dependsOn` 解析。

适合「大部分字段用默认表单就够，只有一两个字段需要自定义 UI」的场景。自定义面内嵌在详情页上方，宿主自动表单里改动其它字段后，自定义面里用 `Field` 渲染的控件也会自动同步新值。

`replacesSettings: true` 仍是整页接管：自动分组列表完全隐藏，全部界面由这个自定义面负责。

### 3. 自定义设置面里复用原生控件：`ctx.pluginSettings.Field`

只有 `placement: 'settings'` 的面能拿到 `ctx.pluginSettings`：

- `load(): Promise<PluginSettingsBridgeItem[]>`：读声明 + 当前值（`secret` 项只有 `hasValue`，`keyvalue` 密钥只有键名）；
- `save(patch): Promise<void>`：增量保存，走服务端同一套校验、空串保持原值、`null` 清空与加密逻辑（`plugin.json` 未声明的键会被忽略）；
- `Field`：渲染指定 `id` 设置项的原生设置行——自动带上类型控件、说明、`min`/`max` 提示、密钥「已设置 / 留空不改 / 清除」交互、失焦或即时保存、保存失败回滚草稿与 toast、`dependsOn` 联动显隐，以及 `plugin.json` `manifest.i18n` 里的多语言标题/说明/选项。

`Field` 组件引用稳定，可以直接当 JSX 组件用；外层布局、分组卡片和多语言文案由插件自己写（文案放 `src/locales`）：

```tsx
import { SettingsGroup } from '@fizz/ui/settings-navigation'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'

function SettingsView({ ctx }: { ctx: PluginClientRenderContext }) {
  const bridge = ctx.pluginSettings
  if (!bridge) return null
  const { Field } = bridge
  return (
    <div className="space-y-4 p-4">
      {/* title 对应插件 src/locales 里的词条 */}
      <SettingsGroup title={ctx.t('section.connection')}>
        <Field id="baseUrl" />
        <Field id="apiKey" />
      </SettingsGroup>
      {/* 复杂列表（如多账号）由插件自己的组件渲染，通过 bridge.load() / bridge.save(patch) 读写 */}
    </div>
  )
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  return surfaceId === 'settings' ? <SettingsView ctx={ctx} /> : null
}
```

### 约束不要写两遍：直接 import `plugin.json`

需要自己画特殊控件（例如多账号卡片里的一个 `select`）时，构建期把清单 JSON 内联进来读 `min`/`max`/`options`/`placeholder`，不要在 tsx 里手抄一份常量（`tsconfig.json` 的 `compilerOptions` 需开启 `"resolveJsonModule": true`，脚手架默认已开启）：

```tsx
import manifest from '../plugin.json'

const relayModeOptions = manifest.settings.find((item) => item.id === 'relayMode')?.options ?? []
// 当前值与 hasValue 仍从 ctx.pluginSettings.load() 拿；保存走 ctx.pluginSettings.save(...)
```

`plugin.json` 的 `settings` 只是字段 schema，不含任何已保存的密钥，内联进 `client.js` 不会泄露用户数据。

## 维护者：npm 发布

在 Fizz 仓库根运行 `npm ci`，然后 `npm run build -w @fizz/plugin-sdk` 生成本地声明。`prepack` 也会重新生成；React/Recharts 更新后提交 `src/host-exports.mjs`。每次发布先更新两个包各自的版本、脚手架里的 SDK 范围和 lockfile。确保拥有 npm `@fizz` 组织的公开发布权限。

```sh
npm login --registry=https://registry.npmjs.org/
npm publish -w @fizz/plugin-sdk --access public --registry=https://registry.npmjs.org/
npm publish -w @fizz/create-plugin --access public --registry=https://registry.npmjs.org/
```

首次发布后，可在两个 npm 包的 Trusted Publisher 中绑定 `bbuugg/fizz` 的 `plugin-sdk.yml` 和环境 `npm`。在 GitHub 设置该环境审批。默认分支手动运行 **Plugin SDK** 并勾选 `publish`，会先在仓库外构建示例，再通过 OIDC 发布这两个已验证的归档；两个版本都须未发布。只更新一个包时单独执行对应的 `npm publish`。PR 仅做检查。
