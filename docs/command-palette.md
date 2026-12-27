# 命令面板：通用外壳与模块注册

命令面板没有独立路由，也不再维护会话 / 主机 / 脚本等业务页面的联合类型。新增内置能力只需实现模块并在装配点注册，不修改面板本体。

## 分层与位置

| 位置 | 职责 |
| --- | --- |
| `packages/agent-kit/src/shared/lib/palette-modules.ts` | 通用模块、命令、页面协议与注册表 |
| `packages/agent-kit/src/shell/CommandPalette.tsx` | 输入、键盘、页栈、选择 / 滚动恢复与通用结果展示 |
| `packages/agent-kit/src/shell/PaletteProviderResults.tsx` | 同步预览、异步防抖、分页、取消、错误隔离与结果缓存 |
| `packages/agent-kit/src/shared/lib/agent-palette.ts` | Agent 工作台上下文及默认注册表 |
| `packages/agent-kit/src/shell/AgentCommandPalette.tsx` | 三端共用装配点与最新上下文注入 |
| `features/chat/agent-palette.tsx` | 快捷操作组的新建 / 搜索会话入口；标题即时、正文异步的专用搜索页（根页不列会话） |
| `features/hosts/host-palette.tsx` | 主机入口、搜索、分组页（不含 SSH 隧道入口） |
| `features/scripts/script-palette.tsx` | 脚本入口、搜索、分组页与既有运行对话框入口 |
| `features/chat/workspace-palette.tsx` | 新建工作区、本地 / 远端目录选择流程 |
| `features/plugins/plugin-palette.ts` | 插件声明适配、动态上下文与插件动作安全校验 |

后三端壳层（web / desktop、mobile、extension）均渲染 `AgentCommandPalette`。普通设置页面、其他设置入口和主题快捷键不受影响；面板本身不注册设置组。

## 注册与注销

以下是可信宿主代码的示例，不是第三方插件 SDK：

```tsx
import { registerPaletteModule } from '@fizz/agent-kit/shared/lib/agent-palette'

const unregister = registerPaletteModule({
  id: 'example',
  resolve({ app, t, onOpenConversation }, actions) {
    const target = app.conversations[0]
    return {
      commands: target ? [{
        id: 'open-latest',
        title: t('打开'),
        group: t('会话'),
        keywords: [target.title],
        execute: () => actions.run(() => onOpenConversation(target.id, target.workspaceId)),
      }] : [],
    }
  },
})

// 同时移除该模块的所有命令、搜索源和页面。
unregister()
```

- 模块可声明 `order`（默认 `0`，升序，同值保持注册顺序）；插件适配模块为 `100`，内置数据源在插件前。根级先显示快捷命令，再显示数据源；匹配只决定是否显示，不用模糊分数打乱分组顺序。
- 在装配时注册一次，**不要在渲染或随 token 变化的 effect 中反复注册**。`resolve(context, actions)` 是纯函数，每次渲染读取最新业务状态和本地化文案；其中不要调用 hooks、发请求或注册其他模块。
- 同一注册表内重复 ID 会明确报错，避免悄悄覆盖另一个模块。注销函数幂等，不会误删之后登记的同名模块。
- 同名模块注销再登记会获得新身份，不能继承旧页面、旧回调或旧搜索缓存。
- 默认注册表也支持 `agentPaletteRegistry.unregister('agent')`，无需在外壳内增加功能开关。要恢复时重新注册原模块。
- 多个独立工作台可使用 `createPaletteRegistry<AgentPaletteContext>()`，在其中登记需要的模块，再传给 `AgentCommandPalette.registry`。独立注册表不自动加入默认模块，数据源身份也不会相撞。

## 三类贡献

### 命令 `commands`

声明稳定的 `id`、`title`、`group` 和 `execute`，按需提供图标、关键词、说明、快捷键及数量等辅助信息。`page: true` 只表示显示进入箭头，真正导航使用 `actions.push(pageId, params?, query?)`。

命令身份由模块登记身份与命令 ID 决定，不使用显示标题；标题或语言变化不会换掉同一条命令的身份。搜索只匹配标题与关键词，不搜索内部身份串。

- `actions.run(action)` 先关面板再执行，支持同步或异步动作，失败交给外壳的 `onError`。
- `actions.query` 是根级输入词；专用页面自己的输入词由 `PalettePageProps.query` 提供。
- 执行前会重新找当前模块、当前命令 / Provider。旧行不能执行已注销或被另一个工作台替换的模块。
- **业务权限仍由模块与原有宿主操作校验**，注册表不授予额外权限。异步审批后应重新检查目标、权限和上下文。

### 搜索源 `providers`

复用 `palette-data.ts` 的 `PaletteProvider`，不另建搜索系统：

- `definition`：已有的声明式命令树或 RPC 搜索定义。
- `preview(query)`：已同步数据的即时结果，例如会话标题。
- `load(query, signal)`：防抖后的加载，必须把 `signal` 传到可取消的后端调用中。
- `context` / `contextKey`：服务连接与工作区、插件修订等失效边界。这些边界变化会撤下旧数据源页面和缓存，旧结果行不能借用新上下文执行。不要拿每帧重建的整个 `app` 对象作上下文键。
- `execute(item)`：进入原有业务动作；不是直接获得任意宿主执行能力。

结果按路径去重，预览优先；异步结果不会再被 cmdk 按标题过滤。声明内容相同但对象重建，不会反复重启在飞搜索。加载仍走有界队列、每源串行与既有缓存上限。

注销会同步触发登记的生命周期信号，外壳将它接入加载器取消：防抖未完成时不再发起请求，在飞时取消真实加载，迟到响应不能回填缓存。会话搜索保留跨 desktop IPC 的显式后台任务取消协议。第三方插件的 RPC 查询仍受既有服务端截止时间约束，**不把本地取消误称为取消了不可中断的第三方代码**。

### 页面 `page(pageId, params)`

返回页面定义，未知或已失效的页面返回 `undefined`。定义包括 `title`、`description`、`render(props)`，以及可选的 `shouldFilter`、底栏和键位提示。

- `render` 返回 React 组件节点，不直接调用 hooks；真正需要 hooks 的逻辑放进组件。
- 页面通过 `props.actions.push/back/run` 导航或执行；输入绑定 `query/onQueryChange`，列表使用 `listRef`，返回按钮使用 `leading`。
- 修改搜索词（含 Esc 清空）会清除旧选中并将列表归顶；普通重渲染和异步结果补齐不强制归顶，返回上一层仍恢复该层现场。专用会话搜索使用工作区图标与紧随标题的工作区名；找不到工作区才回退会话图标，归档仅保留原文字标记。
- 异步页面应遵循 `props.active`，在关闭 / 离开时清理请求。`actions.signal` 表示模块生命周期，适用于系统目录选择器等跨越面板关闭的异步流程。
- 参数只在面板这次生命周期内存活，不进 URL 或持久化。远端目录源可作为参数保存，不需要往外壳增加 `remote-dir` 业务分支。
- 祖先页面失效会撤回其所有后代，并恢复最近可用父页的搜索词、选中项及滚动现场。没有有效父页则回根级。
- 外部指定入口使用 `requestCommandPalette({ moduleId: 'workspaces', pageId: 'add' })`；不再扩充业务字符串入口的 union。

## 插件信任边界

第三方插件继续使用 [`client.palette`](plugin-palette.md) 的 JSON 声明 / RPC 协议。它们共享展示与搜索调度，但**不能调用宿主内部的 React 页面注册接口**。

插件动作保留：本插件 surface 存在性检查、只读拒绝、确认审批、审批后的最新权限检查、会话 / 工作区 / 服务连接一致性检查，以及插件停用 / 修订 / 适配模块重注册检查。

## 验证边界

回归测试使用 Vitest 的纯函数与 hooks 重放，不引入 DOM 环境、不启动服务器或 Electron。静态检查和构建通过不代表 UI 焦点、系统目录选择器或实际搜索延迟已运行时实测。
