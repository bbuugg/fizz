---
name: create-fizz-plugin
description: Create/modify Fizz plugins (in the user-level plugin dir or bundled plugins/ candidates) using plugin.json settings/icon, ctx.tools, ctx.prompt, ctx.hooks, ctx.rpc and client bundles. Use when asked to 创建/修改 Fizz 插件 or add a plugin tool/UI. Do not use for third-party skill installs.
---

# 创建 Fizz 插件

Fizz 插件 = 磁盘上的一个**目录**：目录里必须有 `plugin.json`（身份描述），入口文件由它指定。`@fizz/plugin`（Cordis 风格精简版）在**每一轮对话开始时**把插件挂到一个 turn context 上；**会话状态钩子**（`conversation:*`）则挂在按工作区长驻的宿主上（见 3.2）。插件通过 `ctx` 提供的服务给 Agent **加 / 覆盖工具、往系统提示词里插话、拦截工具调用、声明设置项、发通知**。

本 skill 讲「怎么在本仓库里写出一个能跑起来的插件」。动手前先读完下面的位置与生效规则。

## 1. 放哪、怎么生效

| 位置 | 说明 |
| --- | --- |
| `<仓库根>/plugins/<id>/`（随包分发，**要提交进 git**） | **离线插件库**：随安装包放进 `resources/plugins`，只用于「设置 → 插件 → 安装插件 → 从插件库安装」，不自动加载。只有列在 `plugins/builtin-plugins.json` 里的目录才算插件库成员，其余目录（如 git submodule 候选仓库）一律忽略。 |
| `~/.fizz/plugins/<id>/`（Windows 为 `%USERPROFILE%\.fizz\plugins`） | **用户级**插件，所有项目都会扫到 |

- **只认目录 + `plugin.json`**：根目录里的散装 `.ts` / `.js` 一律忽略（单文件插件不再支持）。扫描会跳过 `.` 开头的目录。
- 最小结构：

  ```text
  my-plugin/
    plugin.json
    index.ts
  ```

  `plugin.json` 的 `id` / `name` / `version` / `apiVersion` / `entry` **必填**，可选 `description` / `author`；未知字段会被拒绝。`id` 只能 `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`，`apiVersion` 目前只认 `1`，`entry` 是目录内的相对路径（`.ts` / `.js`，不能是绝对路径、不能带 `..`）。
- 已安装插件默认启用，在 **设置 → 插件** 统一管理，对所有项目生效。远端对话只加载启用且声明 `supportsRemote: true` 的插件。
- `standardPluginRoots` 只接收 `home`，只返回用户级安装目录。服务端单独定位插件库（`builtin-dirs.ts`）：环境变量 `FIZZ_BUILTIN_PLUGINS_DIR` → 打包态的 `resourcesPath` → 从 cwd 往上找，后两条要求插件库里有清单文件 `builtin-plugins.json`。
- **插件库成员由 `plugins/builtin-plugins.json` 白名单决定**：JSON 格式 `{ "plugins": ["<目录名>", ...] }`，只有列出的目录会被插件库扫描到，也只有它们会随桌面端打包（`scripts/stage-builtin-plugins.mjs` 按清单暂存到 `resources/plugins`；Docker 构建同样只把清单列出的插件放进镜像）；`plugins/` 下的其它目录（如以 git submodule 挂入的候选仓库）一律忽略。新增内置插件要把目录名加进清单，并保证目录里有合法的 `plugin.json`。
- 挂载发生在每轮对话开始：**新增**一个插件目录，下一轮即可见。
- **改已有插件支持热重载**：加载器按**整个目录**的源码指纹（递归相对路径 + mtime + size）判断有没有变（`packages/plugin/src/loader.ts` 的 `pluginSourceSignature` / `moduleCache`），变了就重新 import —— 存盘后**下一轮对话**即是新代码，不用重启服务端。
  - 新一轮生效的进度：正在跑的那一轮不受影响（每轮重建 turn context 并重新加载）。
  - 插件 import 的**相对依赖文件**（同目录里的 helper）改动也能读到新内容。
  - 走「安装 / 卸载」接口时服务端会**主动作废**缓存（`invalidatePluginModule`）。

### 安装与卸载（面板里就能做）

在设置 →「插件」中管理所有已安装的插件：

| 操作 | 行为 |
| --- | --- |
| **安装插件** | 从插件库、Git 公开仓库（HTTPS，默认分支根目录有 `plugin.json`）、本地文件夹或压缩包安装到 `~/.fizz/plugins/<manifest.id>`。 |
| **卸载**（卡片上的垃圾桶） | 把插件**整个目录**删掉（两步确认），并清掉它残留的**设置值**与**启停名单**里的记录 |

安装经 `POST /api/plugins/install-task` 发起后台任务，卸载走 `POST /api/plugins/uninstall`：

- **本地上传使用 JSON + base64**：desktop 的 IPC 桥 body 只支持字符串，multipart 过不去。
- **同 id 不覆盖**：如需重装，先卸载现有插件。
- **装完立刻体检**：`plugin.json` 校验 + apply 一遍，跑不起来 → **删掉刚写的目录并报错**，不留一个每次扫盘都报错的坏目录。
- 所有已安装插件均可卸载，卸载只删除安装副本，不改动插件库。
- 装 / 卸之后缓存作废，前端刷新已安装清单与插件库状态。

## 2. 最小插件

```ts
export default function myPlugin(ctx) {
  // 往系统提示词里插一段（priority 越大越靠后；空文本段会被跳过）
  ctx.prompt.section('my-hint', '回答前先读 AGENTS.md。', { priority: 10 })
}
```

三种导出形态都被接受（`packages/plugin/src/types.ts`）：

- **函数**：`export default (ctx, config) => { ... }`
- **类**：`export default class { constructor(ctx, config) {...} dispose() {...} }`
- **对象**：`export default { name, inject: ['tools'], apply(ctx, config) {...} }`

`apply` 的返回值（若有）是**卸载时要跑的清理函数**；也可以在里面用 `ctx.effect(fn)` 登记。

## 3. 常用服务（插件能力的入口）

| 服务 | 干什么 | 关键方法 |
| --- | --- | --- |
| `ctx.tools` | 加 / 覆盖 Agent 工具 | `register(name, tool, opts)`、`registerAll(tools, opts)`、`decorate(fn)`、`conflicts()` |
| `ctx.prompt` | 往系统提示词插段 | `section(id, text, { priority, source })`、`remove(id)` |
| `ctx.hooks` | 拦截 / 通知 Agent 行为 | `on(hookName, listener)` |
| `ctx.models` | 往**设置 →「模型」**里注册只读模型配置（网关 + 模型清单 + 每模型配置） | `register(config)`、`list()` |
| `ctx.workspace` | 当前调用绑定的**工作区根**（全局 runtime 下按调用期上下文现读） | `path`、`label`、`resolve(p)`、`contains(p)` |

⚠️ 插件运行时是**每个插件全局一份长驻 runtime**（不是每轮重新 `apply`）：`ctx.workspace` / `ctx.locale` 在工具 `execute`、提示词函数段、hook 调用时读取当前调用的值，不要在 `apply` 时把路径捕获进模块级闭包当固定工作区。工作区 / 目录相关的工具可写进 `ctx.inject(['tools', 'workspace'], …)` 单独注册。

设置项只写在 `plugin.json` 的静态 `settings`：图标写在 `plugin.json` 的 `icon`，都不需要在 `apply()` 里执行代码声明，停用后也能显示。历史回溯直接用宿主内置的历史工具 / `read_handoff_history`（`packages/tools/src/history.ts`），不要自己包证据服务。

**多轮长任务（仅 `runtime: "host"`）**：`ctx.inject(['tasks', 'rpc'], c => { ... })` 内调用 `c.tasks.define({ kind, limits, parse, prepare, decide })`，同插件的 `kind` 唯一。`parse` 校验 JSON 数据；`prepare(task, checkpoint, log)` 返回 `{ text, plugin? }`，本轮工具可 `await checkpoint(current => next)`；`decide(beforeData, task)` 返回 `{ status: 'continue' | 'paused' | 'waiting' | 'completed', reason?, data? }`。使用返回对象的 `start`、`get(conversationId)`、`control` 接 RPC；启动和恢复需用户明确授权。宿主按 `maxRounds`、`maxDurationMs`、`maxTokens` 控制续轮，保留 `tasks.json` 作为插件内各任务共享的检查点文件，重启只恢复为暂停。前端用 `composer` 槽位，订阅插件 `task` 事件按 `conversationId` 重读。示例见 `plugins/goal/src/server/index.ts`。普通一次性后台作业仍用 `ctx.tasks.start`。

另外：`ctx.on` / `ctx.emit`（Context 自带事件方法）、`ctx.logger`（`info` / `warn` / `error` / `extend`）、`ctx.get(name)`（读任意已提供的服务）。长驻插件运行时（`plugin-runtime`）还提供 `ctx.storage` / `ctx.rpc` / `ctx.stream` / `ctx.ws` / `ctx.tts` / `ctx.speech` 以及两个通用只读服务：`ctx.sessions`（工作区 / 会话摘要 / 单会话详情 / `listMessageFacts` 逐条消息用量事实，全返回 Promise，不做任何聚合）与 `ctx.trace`（`subscribe(listener, mode?)` 订阅诊断追踪批次、`sanitize(value, mode)` 脱敏清洗；插件卸载或子进程退出时自动退订）。被动采集类插件可在 `plugin.json` 声明 `"eager": true`，让宿主启动时提前挂载（不要写死等用户打开页面才采集）。详见 `docs/plugin-isolation.md`。 **日志一律走 `ctx.logger.info/warn/error`**（会进入该插件详情页的「日志与错误诊断 → 运行日志」以及应用日志的 `plugin` 分组）；不要直接写 `console.*`（打包后的桌面端没有控制台，process 插件 stdout 被忽略），`ctx.logger.debug` 只留在 console、不进界面日志。外部子进程的 stdout/stderr 需要自己转发给 `ctx.logger`，不要另起一套日志栏。

### 3.1 注册工具（`ctx.tools`）

工具参数直接使用 Pi 的 JSON Schema：`{ description, parameters, execute }`。作者侧可以用 `defineTool()` 把 Zod 转为 JSON Schema 并保留 refinements / transforms 的执行校验。

```ts
import { z } from 'zod'
import { defineTool as tool } from '@fizz/plugin/tool-definition'

export default function (ctx) {
  ctx.tools.register(
    'word_count',
    tool({
      description: '数一段文本的字符数',
      parameters: z.object({ text: z.string().describe('要数的文本') }),
      execute: async ({ text }) => `${text.length} 字`
    }),
    { source: 'word-count', mutating: false, label: '统计字数', icon: 'file-text' }
  )
}
```

`register` 的 opts：`priority`（缺省 0）、`origin`（`'plugin'` | `'builtin'`）、`source`（冲突报错里显示的名字）、`mutating`（是否改东西，审批闸门据此决定要不要确认）、`label`（消息列表工具卡的展示标题，不传时退回内置中文名表 / 原工具名）、`icon`（头部图标名，**任意 lucide 图标名**，kebab-case 如 `mail`、`file-text`、`shield-check`；常用图标同步显示，其余首次出现时按需加载，未知名称回退扳手）。

`label` / `icon` 随 `tool-call` 事件落盘到 `part.toolLabel` / `part.toolIcon`，刷新页面后仍能还原；模型写的步骤标题（`tool:annotate` 的 `label`）依旧优先于 `label`，此时 `label` 退到标题右侧的明细位。事件同时带 `toolPluginId`（插件运行时自动填成 `plugin.json.id`；容器内联挂载的内置插件在注册时显式传 `pluginId`）。

**工具卡内容归插件前端**：插件前端 bundle（`client.tsx`）除了 `render`，还可以导出按工具名索引的 `tools` 渲染扩展：`tools.todowrite = { standalone?: boolean, title?(ctx), summary?(ctx), render?(ctx) }`（`ctx = { pluginId, toolName, input, output, isError, live, turnDone, i18n }`；没有界面面 / 命令的插件只需在 `plugin.json` 写 `"client": { "entry": "client.js" }`）。`summary` 进工具卡头部与过程分组抬头，`render` 替换工具卡展开内容（宿主仍包统一折叠外壳，渲染抛错自动落回通用 JSON 卡），`standalone: true` 让卡片不进过程分组（如计划快照）。插件停用 / 旧历史没有 `toolPluginId` 时自动落回通用卡 —— 宿主不认识任何插件工具名。

**覆盖规则（信任模型，见 `packages/plugin/src/services/tools.ts`）**：同名工具 **priority 最高者胜出**；最高 priority **并列时加载期直接抛错**。内置工具以 priority 0 注册，所以插件想覆盖内置工具必须**显式把 priority 调到 > 0**，否则整轮装配就炸。

工具返回值一般是字符串（模型直接读）；出错就 `throw`，会变成一次 tool error（仓库价值观：不许静默失败）。

**要给所有工具统一加字段 / 改 schema**，用 `ctx.tools.decorate(fn)`（整表进、整表出，允许异步；装配期在套审批 / 钩子壳之前跑完，所以注入的字段会进模型请求与上下文估算）。范例见插件 `plugins/agent-enhancements/src/modules/tool-intent`。

**原生工具声明**：`parameters` 是普通 JSON Schema（无参也写 `{ type: 'object', properties: {} }`），不再使用 AI SDK 的 `inputSchema` / `jsonSchema` / `asSchema`。需要 Zod 时使用 `defineTool({ parameters: z.object(...), execute })`。工具必须有 `execute`，不能写成 `handler`；宿主负责权限与工作区，Pi 负责调度。

**工具会不会改动东西，要如实申报**：`ctx.tools.register(name, tool, { source, mutating })` 里的 `mutating: true` 表示「它会写盘 / 执行命令 / 改远端 / 把数据发出去」。宿主据此在装配期套审批闸门（`packages/agent/src/plugins.ts` 的 `wrapToolsWithApproval`）：

| 会话权限 | `mutating: true` | `mutating: false`（缺省） |
| --- | --- | --- |
| 只读模式 | 直接拒绝（不执行、也不弹确认） | 照常执行 |
| 确认模式 | **先问用户**，同意才执行 | 照常执行 |
| 完全访问 | 照常执行 | 照常执行 |

三个要点：确认模式下**没有确认通道**（无界面 / 未接审批）时**失败关闭**（拒绝执行）—— 插件工具是第三方代码，静默放行等于把用户选的确认模式降级；拒绝时返回的是一句**说明**（不是抛错），模型能看到原因并向用户解释；确认对话框里显示的是 `工具名(入参)（来自插件 xxx）`，且看到的是 `tool:call` 钩子**改写之后**的入参。内置工具与 MCP 工具不走这道闸（前者自己管自己的，后者不带 `mutating`）。验收：`node scripts/verify-plugin-tool-approval.mjs`。

### 3.2 拦截钩子（`ctx.hooks`）

钩子名固定在 `HOOKS`（`packages/plugin/src/hooks.ts`）：

| 钩子 | 形态 | 监听器签名 |
| --- | --- | --- |
| `'tool:call'` | waterfall | `(toolName, input, next) => unknown` |
| `'tool:result'` | waterfall | `(toolName, output, next) => unknown` |
| `'tool:annotate'` | waterfall | `(info, next) => ToolAnnotation`（`info = { toolCallId, toolName, inputText, phase }`；**必须同步**，入参流式生成时每帧都调；今天只有 `label` 会显示为工具卡标题） |
| `'prompt:render'` | waterfall | `(text, next) => unknown` |
| `'turn:start'` / `'turn:finish'` | emit | `(payload) => void` |
| `'conversation:started'` / `'conversation:finished'` | emit | `(payload) => void` |
| `'conversation:confirm'` / `'conversation:confirm-resolved'` | emit | `(payload) => void` |
| `'conversation:followup'` / `'conversation:followup-resolved'` | emit | `(payload) => void` |

waterfall（拦截改写）用 **around 范式**：先 `next()` 放行拿到下游结果，再加工返回；不调 `next()` 直接返回 = 中断链路。

```ts
export default function (ctx) {
  ctx.hooks.on('tool:call', (name, input, next) => {
    if (name === 'run_command') console.log('要跑命令了', input)
    return next() // around：放行后再返回；不调 next() 就直接返回自己的值 = 中断
  })
}
```

⚠️ `next(新值)` **不会**把新值传给链上的下一个监听器（框架恒以原始 args 调用下一个）。想串联改写一律用 around 范式，别想「按入参把新值往后推」。

**`turn:*` 与 `conversation:*` 的归属不同**：

- `turn:*` 是**单轮内部**的生命周期，只在内置 Agent 的 turn context 上触发；ACP / 容器型会话没有。
- `conversation:*` 是**产品层面**的会话状态，由服务端按工作区建的长驻宿主分发
  （`apps/server/src/server/conversation-hooks.ts`），三条后端都覆盖。payload 里的公共坐标是
  `{ conversationId, requestId, title, workspaceId?, workspaceName? }`，finished 还带
  `finishReason / excerpt / error / stopReason / steps`。

接会话钩子要写成**独立的 inject 半边**，不要写进顶层 `inject`（设置页的 inspect context 没有
hooks，写顶层会让插件被整体推迟、连设置表单都不出现）：

```ts
export default {
  inject: [],
  apply(ctx, config) {
    ctx.inject(['hooks'], (c) => {
      c.hooks.on('conversation:finished', (event) => {
        // 同步总线：不要 await 网络请求；通知类逻辑一律 fire-and-forget 并自己 catch
        void sendNotification(event).catch((err) => c.logger.warn('通知失败：', err))
      })
    })
  }
}
```

示例见插件库里的 `plugins/wecom-notify/`（完成 / 等待审批 / 等待回答三种通知、去重与节流）。

### 3.3 声明设置项（`plugin.json` 的 `settings`）

只做**静态声明**、不做渲染：在 `plugin.json` 里登记 schema，前端（设置 →「插件」）读同一份结构自行渲染成可编辑表单，
值由服务端存。宿主不会为收集设置执行插件代码；插件自定义界面不在这里声明 —— 界面只有前端半一条路（见 3.5 与 3.7）。

**设置项只写 `plugin.json` 的 `settings` 数组**：

```json
{
  "settings": [
    { "id": "strict", "title": "严格模式", "type": "boolean", "default": false },
    { "id": "level", "title": "档位", "type": "select", "options": [{ "label": "低", "value": "low" }, { "label": "高", "value": "high" }] },
    { "id": "token", "title": "API 令牌", "type": "string", "secret": true }
  ]
}
```

```ts
export default {
  apply(ctx, config) {
    // 读值：约定「设置项 id 就是 config 里的键名」
    const token = typeof config?.token === 'string' ? config.token : ''
  }
}
```

宿主只读取 `plugin.json` 的静态 `settings`，不执行 `apply()` 收集设置；`settings` 里的选项也是静态列表（需要动态候选时在插件自己的界面里处理）。

| 要点 | 说明 |
| --- | --- |
| **id = config 键名** | 设置值在挂载前合进 `config`（`plugins.yml` 的 config < 设置页里存的值），插件用 `config.<id>` 读；环境变量留在插件自己手里兜底（容器 / 无界面部署） |
| **`secret: true`** | 值落盘经 `SecretBox` 加密、**明文不回传浏览器**（GET 只给 `hasValue`，同模型配置的 `hasApiKey`）；界面留空 = 保持原值，清空要点「清除」。**密钥进 git 是红线**，所以别写进插件源码 |
| **类型与校验** | 基础：`boolean` / `string` / `number` / `select`（要给 `options`）；扩展：`multiselect`（`string[]`，要给 `options`）、`range`（数字滑条，必须给 `min`/`max`）、`color`（`#rrggbb`）、`path`（路径文本，`pathKind: 'directory'` 时桌面端可弹系统目录框）、`datetime`（ISO 时间串）、`json`（任意 JSON 值）、`keyvalue`（`Record<string,string>` 键值对编辑器）、`action`（无值按钮，给 `action` 为 `ctx.rpc.handle` 注册的方法名，点击时前端调它）；保存时服务端只收**你声明过的**键、按声明收敛类型 —— `id` 缺省、`type` 不认识、`select`/`multiselect` 没候选都会在 manifest 校验时**当场抛错** |
| **联动显隐** | 任意设置项都可加 `dependsOn: { id: '另一个设置项', equals: true }`（`equals` 省略 = 依赖项为真值）；不满足时整行隐藏，依赖项值保存后实时生效 |
| **动作按钮** | `type: 'action'` 的 `action` 填插件 `ctx.rpc.handle('method', fn)` 注册的方法名，按钮文案默认用 `title`（可用 `actionLabel` 覆盖）；返回字符串会作为成功 toast，抛错原文回显给用户 |
| **生效时机** | 保存后**立刻生效**：挂载缓存按「插件目录源码 + 设置值」判指纹，值一变就重新挂载（不必重启服务端） |
| **默认值** | `default` 只是**界面上的初值**，不会自动进 `config` —— 插件要自己处理「没配过」的情况 |
| **图标** | 写在 `plugin.json` 的 `icon`：可以是插件目录内的图片文件相对路径（如 `"icon": "icon.svg"`），也可以是 `data:image/*` 的 data URI。静态声明，不需要在 `apply()` 里调用任何 API，停用后图标也不会丢。**优先给矢量 SVG**（几百字节、任何尺寸都清晰、可 diff）；给位图就按 96×96 以上准备。非正方形（横版 logo）也能用，前端 `object-contain` 不拉伸 |


### 3.3.1 声明可导入导出的数据（`dataTransfer`）

插件可以在**自己的设置详情页**里提供数据导入 / 导出（宿主统一渲染组与弹窗）：

1. `plugin.json` 声明数据集（`title` / `description` 可用 i18n 键 `dataTransfer.<id>.title` / `.description` 覆盖）：

```json
{
  "dataTransfer": [
    { "id": "collections", "title": "请求集合", "description": "不含环境变量与密钥", "direction": "both" },
    { "id": "history", "title": "请求历史", "direction": "export" }
  ]
}
```

`id` 匹配 `[A-Za-z0-9][A-Za-z0-9._-]*`（最长 64，插件内唯一）；`direction` 缺省 `both`，可选 `export` / `import`。

2. 在 `apply(ctx)` 里按 id 注册处理器（长驻 runtime，`host` / `process` 两种运行方式都由宿主代调）：

```ts
ctx.dataTransfer.provide('collections', {
  export: async () => ({ data: { items: [] }, itemCount: 0, summary: '' }),
  import: async (data, context) => ({ added: 1, updated: 0, skipped: 0, message: '' })
})
```

- 只能注册声明过的 id，方向必须与声明一致；声明了却没注册时设置页会明确报错「没有注册导出/导入处理」。
- `export` 返回 `{ data, itemCount?, summary? }`，`data` 必须可 JSON 序列化；`import` 收到 `(data, { pluginId, datasetId, packageVersion, pluginVersion?, exportedAt })`，返回 `{ added?, updated?, skipped?, message? }`（可省略）。
- 宿主负责打包单文件 JSON 信封（`kind: "plugin-data"`，只属于当前插件）、预览、逐数据集结果与错误隔离；单包上限 8 MiB、单次处理器超时 30s。
- **不要导出凭据 / 密钥 / 本机绝对路径**：是否包含设置值由插件自己决定，宿主不自动打包 `ctx.storage`、设置值或密钥。
- 插件停用或安全模式下不能导入导出；导入时 `pluginId` 不一致或数据包结构不合法会直接拒绝。

对话附件由内置上传接口以 JSON + base64 接收，发往模型时内联字节；插件不提供附件上传源。
需要分享工作区产出物时，可以参考 `plugins/oss/index.ts`，用 `ctx.tools.register` 注册独立的
上传工具，并通过 `secret: true` 的设置项保存凭据。

### 3.4 注册模型配置（`ctx.models`）

插件可以往**设置 →「模型」**里加一份或多份**只读**模型配置 —— 和用户手建的完全同构：
网关（kind / baseURL / apiKey）+ 模型清单 + 每个模型自己的上下文窗口与进阶设置。

```ts
export default {
  name: 'my-gateway',
  apply(ctx, config) {
    // 假设 plugin.json settings 里已声明 id: 'token'
    const token = typeof config?.token === 'string' ? config.token : process.env.MY_TOKEN
    if (!token) return

    ctx.models.register({
      id: 'gateway',                       // 插件内唯一；宿主会拼成 plugin:<插件路径>:gateway
      name: '我的网关',
      kind: 'openai-compatible',
      baseURL: 'https://gateway.example.com/v1',
      apiKey: token,                       // 明文只进宿主内存；列表视图只给 hasApiKey
      models: [
        { id: 'fast', contextWindow: 128_000 },
        { id: 'smart', contextWindow: 200_000, settings: { imageInput: false, maxOutputTokens: 8_000 } }
      ],
      // temperature / maxTokens / contextMessages / apiStyle 也都能给
    })
  }
}
```

要点：

1. **只读、不落盘**：真源是插件。设置页里这份配置标「插件」并隐藏编辑 / 删除 / 增删模型；
   要改就改插件源码或它的设置项。插件停用 / 卸载后配置从列表消失，正在用它的会话会收到
   「配置不存在」的明确报错。
2. **只收集已安装的全局插件**（`~/.fizz/plugins`）—— 模型列表是全局的；
   项目级插件里注册的模型**不会**出现在设置页（避免「A 项目有、B 项目没有」的隐形状态）。
3. **id 自动加前缀**：`plugin:<插件 manifest id>:<你给的 id>`，两个插件都用 `local` 也不会撞。
   会话里存的是拼好的 id；卸载插件后旧绑定会悬空（报错让用户重选）。
4. **apiKey 走插件的设置项**（`secret: true`），不要写死在源码里；环境变量只作无界面部署兜底。
5. **注册时机**：服务端启动、每轮对话 / 定时任务 / 助手回合前、保存插件设置 / 安装卸载后都会
   按「插件目录源码 + 设置值」指纹重建；改完插件下一轮对话就生效。

### 3.5 注册界面（`view`）

插件在界面上只有一样静态声明：**图标**（`plugin.json` 的 `icon`）；所有界面（主视图区**标签页**）都由插件自带的前端 bundle 渲染，见 3.7。

**插件不占图标栏、也没有自己的侧栏。** 图标栏里只有一颗「插件」：侧栏是**插件列表**（一个插件一行，点一行就在主区域开它的标签页，默认打开 `order` 最小的面）。

| 东西 | 落在哪 | 说明 |
| --- | --- | --- |
| `plugin.json` 的 `icon` | 「插件」侧栏里这一行的图标 | 支持插件目录内图片文件路径（如 `icon.svg`）或 `data:image/*` data URI；没写就画一个占位 |
| `plugin.json` 的 `client.surfaces` | 主视图区的**标签页** | 点插件时打开 `order` 最小的那一面；其余面由插件用 `openView` 开 |

> **服务端渲染界面已移除**：插件界面一律走 `plugin.json` 的 `client.entry` + `client.surfaces` 前端 bundle，服务端不要写界面渲染。

#### 图标：用官方 logo，不加衬底

插件图标只写在 `plugin.json` 的 `icon`：

- 推荐写插件目录内的图片相对路径，例如 `"icon": "icon.svg"`（支持 `.svg` / `.png` / `.jpg` / `.jpeg` / `.webp` / `.gif` / `.ico`）；发现时读成 data URI 发给前端，不执行插件代码，停用后图标也不会丢。
- 也兼容直接写 `data:image/*` 的 data URI（不收远程 URL：渲染端可能跑在 `file://` 下、离线不可用、还会暴露你在看哪些插件）。
- 上限：文件 48KB，转成 data URI 后 64KB。
- **直接用该项目的官方 logo**（Simple Icons 之类），**不要自己画一个带深色圆角底的方块**：列表里是 16px 展示，衬底会吃掉大半面积，剩下的只是一小块色块，图形本身反而看不清。
- 矢量 SVG 最佳：几百字符、任意尺寸都清楚。
- 没有图标的插件由宿主画一个同尺寸的占位图标，所以各行文字左边界是齐的。

**停用的插件不会出现在插件列表里**。改完插件目录 / 设置，下一次请求就是新代码（挂载是每次现挂一次的，见 `apps/server/src/server/plugin-ui.ts`）。

### 3.7 插件界面（前端半 `client`）与 npm 依赖

插件自定义界面**只有前端半一条路**：插件自带前端项目，构建成单文件 `client.js`，宿主取回后在浏览器里用 `new Function` 执行（React 单例由宿主注入）。

**目录约定：根目录只放清单、主入口、构建产物与配置；实现、测试、词典、样式统一放 `src/`。** 根 `index.ts` / `client.tsx` 只是薄入口（一行 re-export `./src/...`），不要把实现文件平铺在根目录：

```text
redis/
  plugin.json          # entry: index.ts；client.entry: client.js；client.surfaces: [...]
  package.json         # 可选：dependencies = 服务端运行期依赖；devDependencies = 前端构建期依赖；scripts.build（node_modules 只在构建期存在）
  node_modules/        # 本地 npm install 产生，不要提交、安装插件时会跳过
  client.js            # 构建产物（npm run build:plugins 生成，留在根目录）
  icon.svg             # 插件图标（静态资产留根）
  index.ts             # 服务端主入口（薄壳）：export { default } from './src/server/index'
  client.tsx           # 前端主入口（薄壳）：export { render, messages, dispose } from './src/client/index'
  tsconfig.json        # 可选：extends agent-kit 配置，include 覆盖根入口与 src/**
  vite.config.mjs      # 可选：自定义构建（复用 fizzPluginPreset）
  src/
    server/            # 服务端实现：index.ts / store.ts / tools/…（测试同目录 *.test.ts）
    client/            # 前端实现：index.tsx / 视图组件 / hooks / 样式（测试同目录）
    shared/            # 前后端共享纯模块（protocol.ts / view-model.ts…）
    locales/           # zh.ts / en.ts / index.ts（经 messages 导出）
    assets/            # 可选：非根静态资源
```

- 服务端实现放 `src/server/index.ts`（导出插件对象），根 `index.ts` 只 re-export；
- 前端实现放 `src/client/index.tsx`（导出 `render(surfaceId, ctx)`，多语言再导出 `messages`，工具卡渲染扩展再导出 `tools`，需要清理资源时导出 `dispose`），根 `client.tsx` 只 re-export；
- 测试与被测模块同目录放 `src/` 下（如 `src/server/store.test.ts`、`src/client/view-model.test.ts`）；读清单用 `new URL('../../plugin.json', import.meta.url)`；
- 旧扁平布局仍被加载器接受（`entry` 只要求目录内相对路径），但新增/迁移的插件统一按上面的 `src/` 结构。

`plugin.json` 清单形态：

```json
{
  "id": "redis",
  "name": "Redis 管理",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "index.ts",
  "icon": "data:image/svg+xml,...",
  "client": {
    "entry": "client.js",
    "surfaces": [
      { "kind": "view", "id": "connections", "title": "连接", "order": 0 },
      { "kind": "view", "id": "keys", "title": "Redis Keys", "order": 10 }
    ]
  }
}
```

`plugin.json` 不声明 npm 依赖：服务端运行期依赖写插件根 `package.json` 的 `dependencies`，前端构建依赖写 `devDependencies`（见 3.7）。

**宿主 UI 展示的静态文案多语言（`plugin.json` 的 `i18n`）**：插件名、描述、面标题、活动栏标题、设置项标题/说明/分组/选项这些由宿主直接渲染的字符串，写在清单顶层的 `i18n` 里（`zh` 可省，缺省用原字段；key 是固定点路径）：

```jsonc
"i18n": {
  "en": {
    "name": "PDF Preview",
    "description": "…",
    "surface.pdf-viewer.title": "PDF Preview",
    "activity.title": "PDF Preview",
    "settings.mode.title": "Mode",
    "settings.mode.description": "…",
    "settings.mode.section": "General",
    "settings.mode.options.auto": "Auto"
  }
}
```

- 宿主按当前界面语言取译文，缺译文回落中文原字段；不执行插件代码即可读取（列表 / 设置页都能翻）。
- 运行时插件界面里的动态文案不放这里，放源码 `src/locales/*.ts`（见 `ctx.i18n`）；两份都只在需要被宿主 UI 展示的静态元数据上有交集。

`surfaces` 里**只能写 `view`**：插件不占图标栏、也没有自己的左侧栏。点插件时打开 `order` 最小的普通面，其余面由插件自己用 `ctx.openView(...)` 开出来。`placement` 四档：
- `tab`（缺省）：主区域标签页，出现在「插件」列表可点入口；
- `sidebar`：左侧活动栏侧边栏（配 `client.activity`）；
- `sidePanel`：**会话右侧 SidePanel 里的一颗标签**（不出现在「插件」列表可点行，用户也能在对话右上角面板菜单「插件视图」里点开；`ctx.openView({ surfaceId, params, label })` 遇到它自动开进当前 SidePanel）。同 `pluginId + surfaceId + params` 去重复用（默认同参数只开一颗），`ctx.setTitle(label)` 会改 SidePanel 标签短名。注意 `sidePanel` 标签随对话面板内存存活，刷新后不恢复。
- `composer`：**对话输入框上方槽位**（随当前会话渲染，不占标签页 / 插件列表）。`ctx` 里额外有 `conversationId` / `workspaceId` / `confirm`；切换会话会更新上下文，插件自己按 `conversationId` 查询 / 订阅自己的状态。

**贡献斜线命令（`client.commands`）**：在 `client` 里声明命令后，宿主自动把它加进输入框 `/` 命令表并走通用流程（可用性检查、可选完全访问权限校验、确认框、必要时新建草稿会话、调插件 RPC、失败时清理未使用草稿）：

```jsonc
"commands": [
  {
    "name": "my-command",
    "title": "我的命令",
    "description": "做什么",
    "argsHint": "参数提示",
    "requiresFullAccess": false,
    "confirm": { "title": "确认执行？", "description": "说明", "confirmLabel": "确认" },
    "rpc": "start",
    "statusRpc": "get"
  }
]
```

宿主调 `rpc`（缺省同命令名）时传 `{ conversationId, id, text, args, authorized: true }`；`statusRpc` 用于启动失败后判断任务是否已建立（返回空 / `null` 则清理新建草稿）。命令文案可用清单 `i18n` 的 `command.<name>.title` / `.description` / `.argsHint` / `.confirm.title` / `.confirm.description` / `.confirmLabel` 覆盖。可选布尔项：`requiresFullAccess`（需完全访问权限）、`requiresBuiltinAgent`（仅本机内置 Agent 会话）、`requiresWorkspacePath`（工作区需有磁盘目录）、`createConversation: false`（不预建草稿会话）。插件 RPC 返回 `{ sendText: "..." }` 时，宿主会把该文本当普通用户消息发送（适合把提示词交给模型执行的命令，如 `/git-commit`）。

命令可选声明 `enabledSetting: "module.enabled"`，必须引用同插件静态 `settings` 中的 boolean 项。宿主按运行时配置过滤入口，未保存时取该设置的 `default`；插件仍需按同一开关决定是否注册对应 RPC，不能只隐藏入口。

顶层 `containerPrompt` 可以是 `true`（宿主向容器注入全部提示词段）或段 id 数组（只注入选中的段，空数组不注入任何段）；未选中的函数段不会求值。容器内也装配模块的插件应使用白名单，避免宿主和容器重复注入规划、工具约定。范例见 `plugins/agent-enhancements`。

**接管文件格式预览（`client.fileOpeners`）**：在 `client` 里声明后，工作区里打开对应扩展名文件（文件树 / @点名 / 工具卡文件名等）会自动在主区域开 `surfaceId` 那页，并传 `ctx.params = { workspaceId, path }`（重复打开同一文件只聚焦已有标签）：

```jsonc
"fileOpeners": [
  { "id": "slides", "extensions": ["ppt", "pptx"], "surfaceId": "viewer", "priority": 0 }
]
```

- `surfaceId` 必须是 `client.surfaces` 里声明过的面，且 `placement` 不能是 `sidebar`；`extensions` 不带点（写了会自动归一小写），多插件命中时 `priority` 大者胜；只下发**已启用**插件。目标面为 `placement: 'sidePanel'` 时，文件预览开进发起方对话的**右侧 SidePanel 标签**；否则开主区域标签。
- 插件停用时 opener 不再下发，文件自动回落内置预览或提示不支持；若用户从「插件」列表手动点开该面（没有 `path`），界面应处理空 `params`。
- 拿文件字节用 `await ctx.fetchWorkspaceFileUrl(path, workspaceId)`（返回带鉴权的 blob URL，用 `fetch(url).then(r => r.arrayBuffer())` 或直接给查看器，**用完调 `URL.revokeObjectURL(url)`**），或 `ctx.rpc(method, payload, { workspaceId })` 走服务端半解析。别依赖全局 `activeWorkspaceId` 当默认工作区。

#### 仓库外开发（npm）

SDK 发布后用 `npm create @fizz/plugin@latest my-plugin`，进入目录执行 `npm install`、`npm run typecheck`、`npm run build`。`vite.config.mts` 从 `@fizz/plugin-sdk/vite` 导入 `fizzPluginPreset`；不要复制 preset 或 extends 仓库 tsconfig。服务端、前端类型分别 `import type` 自 `@fizz/plugin-sdk/server`、`@fizz/plugin-sdk/client`，`compilerOptions.types` 加 `@fizz/plugin-sdk/ui`。声明 `engines.fizz` 时宿主按 semver 范围检查，不兼容的插件禁用并在管理列表报错。分发要包含 `src/server` 和 `client.js`。详见 `packages/plugin-sdk/README.md`。

仓库内用 `npm run create:plugin -- my-plugin`；先在根运行 `npm run build -w @fizz/plugin-sdk` 生成类型。内置插件统一从 `@fizz/plugin-sdk/vite` 引用 preset，不要按相对路径引用仓库脚本。

#### 构建（`npm run build:plugins`）

`scripts/build-plugin-client.mjs` 按插件目录自动选模式：

| 模式 | 触发 | 行为 |
| --- | --- | --- |
| **项目模式（推荐）** | 插件根有 `client.tsx` / `client.ts` / `client.jsx` 模块 | 批量脚本调用 SDK 的 `fizzPluginPreset`，生成注册到宿主的单文件 IIFE；入口必须导出 `render` 或默认导出 |
| **自定义构建** | 插件根 `package.json` 的 `scripts.build` | 直接跑 `npm run build`（Vue / Svelte / webpack / 自定义 Vite 都走这条），产物 `client.js` 自己负责注册契约 |

项目模式里作者按普通 React 项目写 `import`：

```tsx
// client.tsx
import { useEffect, useState } from 'react'
import { Button } from '@fizz/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@fizz/ui/card'
import './styles.css'

function Keys({ surfaceId, params, rpc, openView }) {
  const [keys, setKeys] = useState<string[]>([])
  useEffect(() => { void rpc('keys', { match: '*' }).then(setKeys) }, [rpc])
  return (
    <div className="flex flex-col gap-3 p-3">
      <Button size="sm" onClick={() => openView({ surfaceId: 'key', params: { key: keys[0] }, label: keys[0] })}>
        打开第一项
      </Button>
      <Card><CardHeader><CardTitle>{surfaceId}</CardTitle></CardHeader><CardContent>{keys.join(', ')}</CardContent></Card>
    </div>
  )
}

export function render(surfaceId: string, ctx: any) {
  return surfaceId === 'keys' ? <Keys {...ctx} /> : null
}
export function dispose() {}
```

（可直接抄 `assets/client-project-template.tsx`，类型声明见 `assets/client-project.d.ts`。）

- **构建期三方依赖**（`react-activity-calendar` / `three` / `zustand` 等）和构建工具声明在**插件自己的 `package.json` 的 `devDependencies`**（不放仓库根 `package.json`，也不要写进 `dependencies`——那是服务端运行期依赖），在插件目录跑 `npm install --workspaces=false --ignore-scripts`（**不要带 `--omit=dev`**，否则 devDependencies 不会装）装进插件自己的 `node_modules`（`--workspaces=false` 避免 npm 把上级 monorepo workspace 写进插件 lockfile），构建时从插件根 `node_modules` 解析并打进 `client.js`；**`node_modules` 只在构建期存在**，不提交、不随安装复制（服务端安装插件库与前端上传安装都会跳过隐藏文件与 `node_modules`；前端上传安装包总量上限 20MB、文件数 400）。安装后前端跑的是预构建的 `client.js`，用户机器不需要装前端依赖。
- **构建期映射到宿主**（Vite 插件自动做，不用装包、也不打进产物）：`react` / `react/jsx-runtime` / `react/jsx-dev-runtime` / `react-dom` → 宿主那一份（双 React 会直接让 hooks 报错）；整个 `@fizz/ui`（根入口 `import { Button } from '@fizz/ui'` 与任意子路径 `@fizz/ui/button` 都可以）→ `host.ui`（它是 `@fizz/ui` 根入口的完整命名空间，**没有逐组件映射表**；`packages/ui/src/index.ts` 导出的原语都能直接用）；`lucide-react` → `host.icons`（完整图标命名空间，`import { AnyIcon } from 'lucide-react'` 直接用，不用装包也不限制图标白名单）；`recharts` → `host.Recharts`（宿主已装的图表库，直接 `import { Bar, Line, PieChart } from 'recharts'`，图表外层配 `ChartContainer`）；`@fizz/agent-kit/shared/lib/utils` 的 `cn` → `host.lib.cn`；分段切换（同文件面板「预览 / 编辑」开关）直接 `import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'` → `host.SegmentedToggle`，`value` 是单个字符串（非数组），`options` 为 `{ value, label, icon? }[]`（传 `icon` 是 24px 纯图标格，不传 `icon` 是文字胶囊格，`onChange(next)` 直接拿新值）。注意 `@fizz/ui/toggle-group` 是 Base UI 实现，`value` 为数组（单选也传 `value={[v]}`、`onValueChange={(v) => setV(v[0])}`），没有 `type="single"`；`@fizz/ui/select` 也是 Base UI，`<SelectValue />` 不传函数子节点且 `Select` 没传 `items` 时会直接显示原始 value，应写 `<SelectValue>{(v) => labelOf(String(v))}</SelectValue>`。第三方日历热力图可用 `react-activity-calendar`（打进插件 bundle，热力格颜色配 `theme` 用固定色值）。
- **CSS**：`client.tsx` 里 `import './styles.css'`（或任何被 import 的样式）会在构建时抽出并自动注入为 `host.injectStyle('<css>')`；插件停用 / 卸载 / 热更新时宿主按 `data-fizz-plugin` 整段摘掉。**Tailwind 注意**：web / desktop / extension 的宿主 CSS 已用 `@source` 扫描仓库内 `plugins/` 目录，插件的 Tailwind 类会直接生成；但**仓库外的用户安装插件**不在宿主扫描范围内，宿主没生成过的类（尤其任意值类）要自己编译 CSS import 或用内联 style，颜色优先用 `var(--foreground)` / `var(--muted)` 等宿主令牌。
- **资源**：构建脚本把图片 / 字体 / SVG 内联成 data URI（`assetsInlineLimit` 已拉满），保持产物是单文件；过大的资源会报"有资源没能内联进单文件"，改用 data URI 或经 RPC 返回内容。
- **产物硬约束**：单文件、不能有顶层 `import` / `export`、顶层**同步**注册（宿主用 `new Function(code)` 只等这一次执行完）；`client.js` 上限 **10MB**（超了多半是把整棵 `node_modules` 或无用大资源打进去了）。
- **自定义构建（Vue / Svelte / Solid 等）**：插件根写 `package.json` 的 `scripts.build`（自己装 `@vitejs/plugin-vue` 等），输出 `client.js` 并自己满足 bundle 契约：`window.__FIZZ_PLUGIN__(id, (host) => ({ render(surfaceId, ctx) { ... }, dispose?() {} }))`。其他框架推荐**整套打包进 bundle**，再用一个 React 壳挂载（宿主用自己的 React 树渲染 `render` 的返回值）：
  ```tsx
  // 自定义构建里的 React 壳（如果走默认打包，React 用 import 即可）
  const { React, h } = host
  function VueSurface({ surfaceId, params, rpc }) {
    const ref = React.useRef(null)
    React.useEffect(() => {
      const app = createApp(App, { surfaceId, params, rpc }).mount(ref.current)
      return () => app.unmount()
    }, [])
    return h('div', { ref, className: 'h-full' })
  }
  ```
- **热更新**：改服务端 `index.ts` 下一轮对话生效；改前端源码后重跑 `npm run build:plugins`，`clientRev`（`client.js` 的 mtime+size）变化会让已打开的插件面重新拉取并重新执行（界面里点「重试」/ 重新打开即可），无需重启服务端。

#### 运行契约（所有模式都遵守）

1. **顶部同步注册**：`window.__FIZZ_PLUGIN__('<id>', (host) => { ... return { render, dispose? } })`。`render(surfaceId, ctx)` 每次宿主渲染都会被调用，返回 `ReactNode`；它是**纯渲染**，**不能在里面调 hooks** —— 要状态就返回一个组件（`return <Keys {...ctx} />`），hooks 写在组件里。
2. **React 只能从宿主取**：项目模式下 `import ... from 'react'` 已由构建 shim 指向宿主那份；不要自己打一份 React 进 bundle。`host.ui` 是 `@fizz/ui` 根入口的完整命名空间，`host.lib.cn` 是 `cn()`，`host.icons` 是完整的 `lucide-react` 命名空间（也可直接 `import { X } from 'lucide-react'`），`host.ReactDOM` 提供 `createPortal` / `flushSync`。
3. **`ctx`（`render` 第二参，也是组件的 props）可用能力**：
   - `ctx.rpc(method, payload)`：**前端半唯一的后端入口**（服务端半 `ctx.rpc.handle(method, fn)` 注册，默认超时 60s，可用第三参 `{ timeoutMs }` 覆盖，抛错原话回前端）；别直接 `fetch('/api/...')`（桌面端渲染进程没有 HTTP 端口）。RPC 走 `plugin-runtime.ts` 的**长驻运行时**（`getPluginRuntime` 按源码 + 配置指纹复用同一份实例，改代码或改设置才重建），闭包里的 `TraceStore` / 缓存可跨 RPC 复用；但配置变更会触发卸载重挂，所以长生命周期订阅与定时器必须在 `apply` / `inject` 清理函数里释放。
   - `ctx.openConversation(conversationId, workspaceId?)`：打开既有会话标签（走宿主正式打开会话入口，别自己拼 URL）；`ctx.openPluginSettings()`：弹出**本插件的设置对话框**（配置项来自 `plugin.json.settings`，保存走宿主设置接口并自动刷新插件面）。
   - `ctx.openView({ surfaceId, params?, label?, title? })`：**开新标签的唯一手段**。标签 key / 拖拽分屏 / 关闭保护归宿主；同一个面 + 同一份 `params` 只聚焦已有标签，不重复开。
   - `ctx.params`：打开这一屏时带的参数（如「哪个连接」）；同一个面 + 不同 `params` 就是多屏，写一遍开 N 个标签。
   - `ctx.notify.success/error/info/warning(message)`：宿主 sonner 提示。
   - `ctx.i18n = { language, t(key, vars?) }`：**插件自己的多语言**（命名空间按 pluginId 隔离，不查宿主字典）。词典写在插件源码 `src/locales/zh.ts` / `src/locales/en.ts`，由 `src/client/index.tsx` 导出 `messages = { zh, en }`（根 `client.tsx` 薄壳转导出）；`t` 缺英文回落中文、再缺返回 key，支持 `{name}` 插值。`ctx.t` 已废弃（等价于 `ctx.i18n.t`，不再转发宿主翻译）。服务端半在 `apply()` 里 `ctx.i18n.provide(messages)` 后用 `ctx.i18n.t(...)`，与前端共用同一份 `locales/*.ts`。
   - 宿主每屏外面有 **ErrorBoundary**：插件代码崩溃只红这一屏 + 重试，不带崩主界面；「重试」会重建组件，别把必须跨崩溃保留的东西只放内存。
4. **弹窗**用 `import { Dialog, ... } from '@fizz/ui/dialog'`（或 `host.ui` 的 `Dialog*`）那一套：`Dialog` / `DialogContent` / `DialogHeader` / `DialogTitle` / `DialogDescription` / `DialogFooter` / `DialogClose`，别自绘遮罩（focus trap、Esc、滚动锁都在原语里）。
5. **头部（含顶栏按钮）由插件自己画**：宿主不替它渲染顶栏，`PluginTabContent` 往下整块都是插件的，宿主只画标签条。
6. **样式**：`injectStyle(css)`（项目模式由构建脚本自动调用；原始契约里手动调）按插件打 `data-fizz-plugin` 标记，停用 / 热更新时整段摘掉；别往 `document.head` 裸插 `<style>`。不认识的组件自己写原生元素 + 类名即可。
7. **npm 依赖按标准语义写插件根 `package.json`（`plugin.json` 不再有 `dependencies` 字段）**：`dependencies` 是服务端 `index.ts` 的运行期 npm 包，装进**本插件目录**自己的 `node_modules`（非扁平，每个插件独立一份；禁止写 `@fizz/*`、`zod`/`@earendil-works/pi-ai`/`ws`），走「安装插件」时服务端执行 `npm install --omit=dev` 自动装，失败会**撤回插件**；手工拷进目录的插件点设置页的「安装依赖」。`devDependencies` 是前端构建期依赖与工具，只用于本地构建并打进 `client.js`，运行期安装（`--omit=dev`）不会装它们。

## 4. import 解析

插件由 jiti 直接跑 TS 源码。裸包名能不能解析，**取决于从插件文件往上找不找得到 `node_modules`** —— 但 `zod`、`@fizz/plugin/tool-definition`、`@earendil-works/pi-ai`、`ws` 是例外：**宿主给它们配了别名**（`packages/plugin/src/loader.ts` 的 `hostSharedAliases`），所以这几个不管插件放在哪都能 import：

| 导入的包 | 仓库内 / 项目级 / `~/.fizz/plugins` |
| --- | --- |
| `zod`、`@fizz/plugin/tool-definition`、`@earendil-works/pi-ai`、`ws` | ✅ 都行（宿主别名，版本与宿主一致）—— 带参数的工具 / 插件自建 WebSocket 服务因此可以放在**任意位置** |
| 其它 `@fizz/*`（仓库内部包） | 只在「沿目录树能命中仓库」时可用（`<仓库>/.fizz/plugins`），别指望 |
| 其它第三方包 | 先写进插件根 `package.json` 的 `dependencies`（见 3.7），装好后由插件目录的 `node_modules` 解析；没声明就是 `Cannot find module 'x'` |

所以：带 Zod 的工具用 `defineTool({ parameters: z.object({...}), execute })`；裸 JSON Schema 可直接作为 `parameters`。这些公共包不挑插件目录。

同理，用字符串字面量（`'tool:call'`）代替从 `@fizz/plugin` 导入 `HOOKS` 常量、用 `ctx.get('x')` 代替 import 类型，能让插件少一层对仓库的依赖。

## 5. 依赖注入与清理

- 对象插件写 `inject: ['tools']`，或命令式 `ctx.inject(['tools'], (ctx) => {...})`：依赖没齐时**推迟挂载**，依赖一被 `set` 就自动补跑 —— 挂载顺序无关紧要。
- 工具注册 / 监听器 / `effect` 的清理都记在**插件自己的 fiber** 上，插件卸载（或下一轮重建）时自动回收，**不必手写卸载**。

## 6. 可选配置 `plugins.yml`

放在**插件根目录内**（如 `<项目>/.fizz/plugins/plugins.yml`），按 `module` 的**相对路径**匹配：

```yaml
plugins:
  - module: ./word-count.ts
    enabled: true
    config: { language: zh }
```

读配置：`apply(ctx, config)` 的第二个参数即该插件的 `config`。映射式写法（键 = module，值 = config）也支持，见 `packages/plugin/src/config.ts`。

## 7. 交付前自检

1. 在「设置 → 插件」安装并检查启停、配置和卸载。若出现加载或校验错误，按提示修正后刷新。
2. 若插件用了仓库类型，跑 `npm run typecheck`。
3. 相关验收脚本（改动框架本身时跑）：
   - `node scripts/verify-plugins-api.mjs` —— 路由按项目、落盘、回退、`errors` 上报
   - `node scripts/verify-plugins-discovery.mjs` —— 发现与 `enabled` 合并
   - `node scripts/verify-plugin-ui.mjs` —— UI 声明收集
   - `node scripts/verify-plugin-hot-reload.mjs` —— 热重载（改文件 / 改依赖 / 坏插件自愈）
   - 工具声明与执行使用相邻 Vitest 单元测试验证，不启动应用。
   - `node scripts/verify-agent-plugins.mjs` —— 装配结果等价 + **插件逐个隔离**（坏插件不影响同轮其它插件）
   - `node scripts/verify-oss-signature.mjs` —— 手写 AWS SigV4 的签名验证（AWS 官方示例向量，不联网、不需要凭据）
4. 改完存盘即可，无需重启服务端 —— 新代码在**下一轮对话**生效（正在跑的那一轮不算）。设置页的插件声明同理，点「刷新」就会重跑一遍。

## 8. 不要做的事

- 不要往 `packages/contracts` 加类型 —— 公共类型落点是 `packages/plugin`。
- 不要在插件里 import `@fizz/plugin` 的 Node-only 子路径 `config` / `loader`（那是宿主发现加载用的）。
- 不要指望同 priority 覆盖内置工具能悄悄生效 —— 会抛错，必须显式调高 `priority`。
- 服务端半（`index.ts`）直接写 TS 源码，加载器用 jiti 跑，不需要构建；只有前端半（`client.tsx`）需要跑 `npm run build:plugins` 产出 `client.js`。
