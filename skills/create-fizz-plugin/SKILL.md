---
name: create-fizz-plugin
description: Create/modify Fizz plugins in .fizz/plugins using ctx.tools, ctx.prompt, ctx.hooks, ctx.ui.setting/icon, ctx.rpc and client bundles. Use when asked to 创建/修改 Fizz 插件 or add a plugin tool/UI. Do not use for third-party skill installs.
---

# 创建 Fizz 插件

Fizz 插件 = 磁盘上的一个**目录**：目录里必须有 `plugin.json`（身份描述），入口文件由它指定。`@fizz/plugin`（Cordis 风格精简版）在**每一轮对话开始时**把插件挂到一个 turn context 上；**会话状态钩子**（`conversation:*`）则挂在按工作区长驻的宿主上（见 3.2）。插件通过 `ctx` 提供的服务给 Agent **加 / 覆盖工具、往系统提示词里插话、拦截工具调用、声明设置项、发通知**。

本 skill 讲「怎么在本仓库里写出一个能跑起来的插件」。动手前先读完下面的位置与生效规则。

## 1. 放哪、怎么生效

| 位置 | 说明 |
| --- | --- |
| `<仓库根>/plugins/<id>/`（随包分发，**要提交进 git**） | **内置**插件，随产品走、所有项目都会扫到（如 `plugins/oss/`）。目录标记见同级的 `builtin-plugins.json`。⚠️ 只放「对所有使用者都成立」的能力 —— 需要个人账号 / 配额 / 私有服务的第三方集成放**用户级**（如 `~/.fizz/plugins/storage-to/`） |
| `<项目>/.fizz/plugins/<id>/` | **项目级**插件，只在那个项目里生效 |
| `~/.fizz/plugins/<id>/`（Windows 为 `%USERPROFILE%\.fizz\plugins`） | **用户级**插件，所有项目都会扫到 |

- **只认目录 + `plugin.json`**：根目录里的散装 `.ts` / `.js` 一律忽略（单文件插件不再支持）。扫描会跳过 `.` 开头的目录。
- 最小结构：

  ```text
  my-plugin/
    plugin.json
    index.ts
  ```

  `plugin.json` 的 `id` / `name` / `version` / `apiVersion` / `entry` **必填**，可选 `description` / `author`；未知字段会被拒绝。`id` 只能 `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`，`apiVersion` 目前只认 `1`，`entry` 是目录内的相对路径（`.ts` / `.js`，不能是绝对路径、不能带 `..`）。
- 默认**全部启用**。启停**按位置分两个面管，互不牵动**：
  - **内置 + 用户级**：**全局开关**，在 **设置 →「插件」** 里勾选（服务端存全局一份，`GET/POST /api/plugins?scope=global`）。这两类对所有项目生效，所以**没有**「按项目单独停用」这回事。
  - **项目级**（`<项目>/.fizz/plugins`）：在**侧栏项目「更多」→「插件」**弹窗里勾选（服务端按 workspaceId 存，见 `apps/server/src/api/plugins/route.ts`）。
- 内置根**不在库层探测**：`standardPluginRoots` 只收 `builtinDir` 参数，由宿主决定（服务端见 `apps/server/src/server/plugin-roots.ts`；路径探测在 `builtin-dirs.ts`：环境变量 `FIZZ_BUILTIN_PLUGINS_DIR` → 打包态的 `resourcesPath` → 从 cwd 往上找，后两条要求 `builtin-plugins.json` 标记）。
- 挂载发生在每轮对话开始：**新增**一个插件目录，下一轮即可见。
- **改已有插件支持热重载**：加载器按**整个目录**的源码指纹（递归相对路径 + mtime + size）判断有没有变（`packages/plugin/src/loader.ts` 的 `pluginSourceSignature` / `moduleCache`），变了就重新 import —— 存盘后**下一轮对话**即是新代码，不用重启服务端。
  - 新一轮生效的进度：正在跑的那一轮不受影响（每轮重建 turn context 并重新加载）。
  - 插件 import 的**相对依赖文件**（同目录里的 helper）改动也能读到新内容。
  - 走「安装 / 卸载」接口时服务端会**主动作废**缓存（`invalidatePluginModule`）。

### 安装与卸载（面板里就能做）

插件面板（设置 →「插件」/ 项目「更多」→「插件」）上有两个按钮：

| 操作 | 行为 |
| --- | --- |
| **安装插件** | 选一个本地**插件目录**（里面要有 `plugin.json`）→ 服务端把目录内所有文件写进**对应作用域的插件根**（全局 → `~/.fizz/plugins`，项目 → `<项目>/.fizz/plugins`），安装目录名取 manifest 的 `id`。客户端只给相对路径，**不接受绝对路径 / `..`** |
| **卸载**（卡片上的垃圾桶） | 把插件**整个目录**删掉（两步确认），并清掉它残留的**设置值**与**启停名单**里的记录 |

几条规矩（服务端 `api/plugins/install` / `uninstall` 里写死的）：

- **协议是 JSON + base64**：desktop 的 IPC 桥 body 只支持字符串，multipart 过不去。
- **id 重名 → 409**：不悄悄覆盖别人的插件，也不许顶掉内置插件（要更新就先卸载再装）。
- **装完立刻体检**：`plugin.json` 校验 + apply 一遍，跑不起来 → **删掉刚写的目录并报错**，不留一个每次扫盘都报错的坏目录。
- **内置插件不能卸载**：它随产品分发（进 git、打包后可能只读），只能用开关停用。
- 装 / 卸之后**立刻生效**：模块与插件模型缓存当场作废，响应就是重扫后的完整清单 —— 前端直接覆盖，不必再拉一次。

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

## 3. 八个服务（插件能力的唯一入口）

| 服务 | 干什么 | 关键方法 |
| --- | --- | --- |
| `ctx.tools` | 加 / 覆盖 Agent 工具 | `register(name, tool, opts)`、`registerAll(tools, opts)`、`decorate(fn)`、`conflicts()` |
| `ctx.prompt` | 往系统提示词插段 | `section(id, text, { priority, source })`、`remove(id)` |
| `ctx.hooks` | 拦截 / 通知 Agent 行为 | `on(hookName, listener)` |
| `ctx.ui` | 声明设置项 / 插件图标 | `setting(item)`、`icon(dataUri)` |
| `ctx.models` | 往**设置 →「模型」**里注册只读模型配置（网关 + 模型清单 + 每模型配置） | `register(config)`、`list()` |
| `ctx.workspace` | 这一轮绑定的**工作区根**：把模型给的相对路径解析成绝对路径 | `path`、`label`、`resolve(p)`、`contains(p)` |
| `ctx.conversation` | 当前会话的可回溯**原始证据**（压缩前历史 + 本轮工具过程），只读、不能按会话 id 取别处 | `evidence()` |

⚠️ `ctx.workspace` **只有绑定了目录的回合**才有（未绑定目录的会话、设置页那次 inspect 都没有）。所以别把它写进顶层 `inject` —— 那会让插件在 inspect 里被整体推迟，连设置表单都不出现。要它就用 `ctx.inject(['tools', 'workspace'], …)` 单独注册那一半（见 3.4 末尾）。

⚠️ `ctx.conversation` 同理，**只有正在跑的一轮对话**才有（证据源由引擎提供，设置页那次 inspect 与长驻 context 都没有）。需要它就用 `ctx.inject(['conversation', 'tools'], …)`。内置历史 MCP 已提供只读工具 `read_handoff_history`，通过 `action` 选择查询方式。插件拿到的证据正文是 `{ messageId, toolCallId?, text }`。

另外：`ctx.events`（`fiber-local` 的 `on` / `emit`，父层看不见）、`ctx.logger`（`info` / `warn` / `error` / `extend`）、`ctx.get(name)`（读任意已提供的服务）。

### 3.1 注册工具（`ctx.tools`）

工具对象按 AI SDK 的形状写：`{ description, inputSchema, execute }`。

```ts
import { z } from 'zod'
import { tool } from 'ai'

export default function (ctx) {
  ctx.tools.register(
    'word_count',
    tool({
      description: '数一段文本的字符数',
      inputSchema: z.object({ text: z.string().describe('要数的文本') }),
      execute: async ({ text }) => `${text.length} 字`
    }),
    { source: 'word-count', mutating: false }
  )
}
```

`register` 的 opts：`priority`（缺省 0）、`origin`（`'plugin'` | `'builtin'`）、`source`（冲突报错里显示的名字）、`mutating`（是否改东西，审批闸门据此决定要不要确认）。

**覆盖规则（信任模型，见 `packages/plugin/src/services/tools.ts`）**：同名工具 **priority 最高者胜出**；最高 priority **并列时加载期直接抛错**。内置工具以 priority 0 注册，所以插件想覆盖内置工具必须**显式把 priority 调到 > 0**，否则整轮装配就炸。

工具返回值一般是字符串（模型直接读）；出错就 `throw`，会变成一次 tool error（仓库价值观：不许静默失败）。

**要给所有工具统一加字段 / 改 schema**，用 `ctx.tools.decorate(fn)`（整表进、整表出，允许异步；装配期在套审批 / 钩子壳之前跑完，所以注入的字段会进模型请求与上下文估算）。范例见内置插件 `plugins/tool-intent`。

**工具对象必须是 AI SDK 的形状 —— 少了 `execute` 会被当场拒绝**（真实踩过的坑）：

| 你写的 | 结果 |
| --- | --- |
| `{ description, execute }` | ✅ **无参工具就这样写**（省略 `inputSchema`，SDK 会补一个空对象 schema） |
| `{ description, inputSchema: z.object({...}), execute }` | ✅ 需要能 `import { z } from 'zod'`（见第 4 节） |
| `{ description, inputSchema: jsonSchema({...}), execute }` | ✅ 需要能 `import { jsonSchema } from 'ai'` |
| `{ description, inputSchema: { type: 'object', ... }, execute }` | ❌ 裸 JSON Schema 会被 SDK 当函数调用 → 发请求时 `TypeError: schema is not a function` |
| `{ description, handler }` / 任何**没有 `execute`** 的对象 | ❌❌ **最坑**：`ctx.tools.register()` **装配期直接抛错**（报错点明工具名与 `execute`），错误显示在「项目插件」弹窗顶部 —— 这个插件本轮不生效，但**不会拖垮会话**。为什么非得是 `execute`：以前这种形状能混进工具表，AI SDK 把它当「客户端工具」——不执行、不产出 tool-result，那一轮在 tool-call 之后就结束，前端**永远显示「执行中」**。`handler` 是别家的叫法，这里必须叫 `execute` |

`inputSchema` 的这几种边界都不是猜的：`scripts/verify-plugin-tool-shape.mjs` 直接问 AI SDK 的 `asSchema` 钉死了它们。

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

示例见内置的 `plugins/wecom-notify/`（完成 / 等待审批 / 等待回答三种通知、去重与节流）。

### 3.3 声明设置项（`ctx.ui`）

只做**声明**、不做渲染：登记 schema，前端（设置 →「插件」/ 项目「更多 → 插件」）读同一份结构
自行渲染成可编辑表单，值由服务端存。插件自定义界面不在这里声明 —— 界面只有前端半一条路
（见 3.5 与 3.7）。

```ts
export default {
  inject: ['ui'],
  apply(ctx, config) {
    ctx.ui.setting({ id: 'strict', title: '严格模式', type: 'boolean', default: false })
    ctx.ui.setting({ id: 'level', title: '档位', type: 'select', options: [{ label: '低', value: 'low' }] })
    ctx.ui.setting({ id: 'token', title: 'API 令牌', type: 'string', secret: true }) // ← 密钥项
    // 读值：约定「设置项 id 就是 config 里的键名」
    const token = typeof config?.token === 'string' ? config.token : process.env.MY_TOKEN
  }
}
```

| 要点 | 说明 |
| --- | --- |
| **id = config 键名** | 设置值在挂载前合进 `config`（`plugins.yml` 的 config < 设置页里存的值），插件用 `config.<id>` 读；环境变量留在插件自己手里兜底（容器 / 无界面部署） |
| **`secret: true`** | 值落盘经 `SecretBox` 加密、**明文不回传浏览器**（GET 只给 `hasValue`，同模型配置的 `hasApiKey`）；界面留空 = 保持原值，清空要点「清除」。**密钥进 git 是红线**，所以别写进插件源码 |
| **类型与校验** | `boolean` / `string` / `number` / `select`（要给 `options`）；保存时服务端只收**你声明过的**键、按声明收敛类型 —— `id` 缺省、`type` 不认识、`select` 没候选都会在 apply 时**当场抛错**（红字显示在插件列表顶部） |
| **生效时机** | 保存后**立刻生效**：挂载缓存按「插件目录源码 + 设置值」判指纹，值一变就重新挂载（不必重启服务端） |
| **默认值** | `default` 只是**界面上的初值**，不会自动进 `config` —— 插件要自己处理「没配过」的情况 |
| **图标** | `ctx.ui.icon('data:image/png;base64,…')` 声明插件列表里的图标。**只收 `data:image/*` 的 data URI**（不收远程 URL：渲染端可能跑在 `file://` 下、离线不可用、还会暴露你在看哪些插件；也不收裸 SVG 源码：本仓库规矩是 SVG 一律经 `<img>` 渲染，绝不注入 DOM），上限 96KB。列表里按 **24px** 渲染：**优先给矢量 SVG**（`data:image/svg+xml,` + URL 编码，几百字节、任何尺寸都清晰、可 diff）；给位图就按 96×96 以上准备，**别拿 favicon 那种细节图凑**（缩到 24px 会糊成一团）。非正方形（横版 logo）也能用，前端 `object-contain` 不拉伸 |

收集这些声明时宿主会把插件 `apply` 一遍（见 `inspectPluginUi`），所以声明了**自定义服务名**的 `inject` 会因依赖不齐被推迟、声明收集不到。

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
    ctx.ui.setting({ id: 'token', title: '网关令牌', type: 'string', secret: true })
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
2. **只收集全局插件**（内置 `plugins/` 与 `~/.fizz/plugins`）—— 模型列表是全局的；
   项目级插件里注册的模型**不会**出现在设置页（避免「A 项目有、B 项目没有」的隐形状态）。
3. **id 自动加前缀**：`plugin:<插件 manifest id>:<你给的 id>`，两个插件都用 `local` 也不会撞。
   会话里存的是拼好的 id；卸载插件后旧绑定会悬空（报错让用户重选）。
4. **apiKey 走插件的设置项**（`secret: true`），不要写死在源码里；环境变量只作无界面部署兜底。
5. **注册时机**：服务端启动、每轮对话 / 定时任务 / 助手回合前、保存插件设置 / 安装卸载后都会
   按「插件目录源码 + 设置值」指纹重建；改完插件下一轮对话就生效。

### 3.5 注册界面（`ctx.ui.icon` / `view`）

插件在界面上只有一样静态声明：**图标**（`plugin.json` 的 `icon`，或 `apply()` 里 `ctx.ui.icon(dataUri)`）；所有界面（主视图区**标签页**）都由插件自带的前端 bundle 渲染，见 3.7。

**插件不占图标栏、也没有自己的侧栏。** 图标栏里只有一颗「插件」：侧栏是**插件列表**（一个插件一行，点一行就在主区域开它的标签页，默认打开 `order` 最小的面）。

| 东西 | 落在哪 | 说明 |
| --- | --- | --- |
| `plugin.json` 的 `icon`（或 `apply()` 里 `ctx.ui.icon(dataUri)`） | 「插件」侧栏里这一行的图标 | 清单里的 `icon` 优先，没写才用 `ctx.ui.icon(...)`；都没有就画一个占位 |
| `plugin.json` 的 `client.surfaces` | 主视图区的**标签页** | 点插件时打开 `order` 最小的那一面；其余面由插件用 `openView` 开 |

> **服务端 blocks 界面（`ctx.ui.view` / `ctx.ui.panel`）已整体移除**：老插件调用它们会在 apply 时直接拿到一条指向前端半的报错。新插件不要再写服务端渲染界面。

#### 图标：用官方 logo，不加衬底

插件图标（`plugin.json` 的 `icon` / `ctx.ui.icon(...)`）只收 **`data:image/*` 的 data URI**（不收远程 URL、也不收裸 SVG 源码 —— 后者等于给插件一个往界面注入标记的口子），上限 64KB（`plugin.json`）/ 96KB（`ctx.ui.icon`）。

- **优先写在 `plugin.json` 里**：静态声明，插件不必先跑起来列表就能画对；`plugin.json` 没写才用 `apply()` 里的 `ctx.ui.icon(...)`。
- **直接用该项目的官方 logo**（Simple Icons 之类），**不要自己画一个带深色圆角底的方块**：列表里是 16px 展示，衬底会吃掉大半面积，剩下的只是一小块色块，图形本身反而看不清。
- 矢量 SVG 最佳：`data:image/svg+xml,` + `encodeURIComponent(svg源码)`，几百字符、任意尺寸都清楚。
- 没有图标的插件由宿主画一个同尺寸的占位图标，所以各行文字左边界是齐的。

**停用的插件不会出现在插件列表里**。改完插件目录 / 设置，下一次请求就是新代码（挂载是每次现挂一次的，见 `apps/server/src/server/plugin-ui.ts`）。

### 3.7 插件界面（前端半 `client`）与 npm 依赖

插件自定义界面**只有前端半一条路**：插件自带前端项目，构建成单文件 `client.js`，宿主取回后在浏览器里用 `new Function` 执行（React 单例由宿主注入）。**插件根下直接放 `client.tsx` / `package.json`，与 `plugin.json`、`index.ts` 放一起，不要另开 `ui/` 子目录。**

```text
redis/
  plugin.json          # entry: index.ts；client.entry: client.js；client.surfaces: [...]
  index.ts             # 服务端半：工具 / 钩子 / ctx.rpc.handle(...)
  client.tsx           # 前端源码（React + TSX；也支持 client.ts / 带 export 的 client.jsx）
  styles.css           # 可选：被 client.tsx import，构建时自动内联
  package.json         # 可选：第三方前端依赖（node_modules 只在构建期存在）
  node_modules/        # 本地 npm install 产生，不要提交、安装插件时会跳过
  client.js            # 构建产物（npm run build:plugins 生成）
```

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
  },
  "dependencies": { "ioredis": "^5.4.1" }
}
```

`surfaces` 里**只能写 `view`**：插件不占图标栏、也没有自己的侧栏。点插件时打开 `order` 最小的那一面，其余面由插件自己用 `ctx.openView(...)` 开出来。

#### 构建（`npm run build:plugins`）

`scripts/build-plugin-client.mjs` 按插件目录自动选模式：

| 模式 | 触发 | 行为 |
| --- | --- | --- |
| **项目模式（推荐）** | 插件根有 `client.tsx` / `client.ts`（或 `client.jsx` 里有 `export`） | 用仓库自带的 Vite 打包成单文件 IIFE，自动包上 `window.__FIZZ_PLUGIN__(id, (__FIZZ_HOST__) => {...})` 外壳 |
| **自定义构建** | 插件根 `package.json` 的 `scripts.build` | 直接跑 `npm run build`（Vue / Svelte / webpack / 自定义 Vite 都走这条），产物 `client.js` 自己负责注册契约 |
| **轻量模式（兼容）** | `client.jsx` 里没有 `export`、直接写 `window.__FIZZ_PLUGIN__` | 沿用 tsc 经典 JSX 转换，不打包依赖 |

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

- **构建期三方依赖**（`lucide-react` / `zustand` 等）在插件根跑 `npm install`，从插件根 `node_modules` 解析并打进 `client.js`；**`node_modules` 只在构建期存在**，不提交、不随安装上传（安装面板会自动跳过隐藏文件与 `node_modules`；安装包总量上限 20MB、文件数 400）。
- **构建期映射到宿主**（Vite 插件自动做，不用装包、也不打进产物）：`react` / `react/jsx-runtime` / `react/jsx-dev-runtime` / `react-dom` → 宿主那一份（双 React 会直接让 hooks 报错）；`@fizz/ui/*` 的常用原语（`Button` / `Input` / `Card*` / `Badge` / `Tabs*` / `Table*` / `Select*` / `Dialog*` / `Progress` / `Spinner` / `Skeleton` / `Separator` / `Switch` / `Textarea` / `ScrollArea` / `Label`）→ `host.ui`；`@fizz/agent-kit/shared/lib/utils` 的 `cn` → `host.lib.cn`。
- **CSS**：`client.tsx` 里 `import './styles.css'`（或任何被 import 的样式）会在构建时抽出并自动注入为 `host.injectStyle('<css>')`；插件停用 / 卸载 / 热更新时宿主按 `data-fizz-plugin` 整段摘掉。**Tailwind 注意**：宿主 CSS 是预构建的，插件写宿主没生成的 Tailwind 类不会生效 —— 在插件里自己编译一份 CSS 并 import；只写常用类或使用宿主 CSS 变量（`var(--background)` 等）最稳。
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
2. **React 只能从宿主取**：项目模式下 `import ... from 'react'` 已由构建 shim 指向宿主那份；不要自己打一份 React 进 bundle。`host.ui` 是 `@fizz/ui` 原语表，`host.lib.cn` 是 `cn()`，`host.icons` 是常用 lucide 图标，`host.ReactDOM` 提供 `createPortal` / `flushSync`。
3. **`ctx`（`render` 第二参，也是组件的 props）可用能力**：
   - `ctx.rpc(method, payload)`：**前端半唯一的后端入口**（服务端半 `ctx.rpc.handle(method, fn)` 注册，超时 60s，抛错原话回前端）；别直接 `fetch('/api/...')`（桌面端渲染进程没有 HTTP 端口）。每次 RPC 调用都会**现挂一次插件实例**（见 `apps/server/src/server/plugin-ui.ts`），handler 要无状态：连接池 / 缓存放模块作用域，别指望实例字段活到下一次调用。
   - `ctx.openView({ surfaceId, params?, label?, title? })`：**开新标签的唯一手段**。标签 key / 拖拽分屏 / 关闭保护归宿主；同一个面 + 同一份 `params` 只聚焦已有标签，不重复开。
   - `ctx.params`：打开这一屏时带的参数（如「哪个连接」）；同一个面 + 不同 `params` 就是多屏，写一遍开 N 个标签。
   - `ctx.notify.success/error/info/warning(message)`：宿主 sonner 提示。
   - 宿主每屏外面有 **ErrorBoundary**：插件代码崩溃只红这一屏 + 重试，不带崩主界面；「重试」会重建组件，别把必须跨崩溃保留的东西只放内存。
4. **弹窗**用 `host.ui` 的 `Dialog*`（或 import `@fizz/ui/dialog`）那一套：`Dialog` / `DialogContent` / `DialogHeader` / `DialogTitle` / `DialogDescription` / `DialogFooter` / `DialogClose`，别自绘遮罩（focus trap、Esc、滚动锁都在原语里）。
5. **头部（含顶栏按钮）由插件自己画**：宿主不替它渲染顶栏，`PluginTabContent` 往下整块都是插件的，宿主只画标签条。
6. **样式**：`injectStyle(css)`（项目模式由构建脚本自动调用；原始契约里手动调）按插件打 `data-fizz-plugin` 标记，停用 / 热更新时整段摘掉；别往 `document.head` 裸插 `<style>`。不认识的组件自己写原生元素 + 类名即可。
7. **`dependencies`（服务端）与前端 `package.json` 是两套**：`plugin.json.dependencies` 是服务端 `index.ts` 的 npm 包，合成**插件根目录共享 `node_modules`**（pnpm + hoisted，全进程只有一个 `@fizz/plugin` 实例；冲突按插件 id 字典序先到先得；禁止写 `@fizz/*`），走「安装插件」时服务端自动装，失败会**撤回插件**；手工拷进目录的插件点设置页的「安装依赖」。前端依赖走插件根 `package.json`，只在构建期存在并打进 `client.js`。

## 4. import 解析

插件由 jiti 直接跑 TS 源码。裸包名能不能解析，**取决于从插件文件往上找不找得到 `node_modules`** —— 但 `zod` 与 `ai` 是例外：**宿主给它们配了别名**（`packages/plugin/src/loader.ts` 的 `hostSharedAliases`），所以这两个不管插件放在哪都能 import：

| 导入的包 | 仓库内 / 项目级 / `~/.fizz/plugins` |
| --- | --- |
| `zod`、`ai` | ✅ 都行（宿主别名，版本与宿主一致）—— 带参数的工具因此可以放在**任意位置** |
| `@fizz/*`（仓库内部包） | 只在「沿目录树能命中仓库」时可用（`<仓库>/.fizz/plugins`），别指望 |
| 其它第三方包 | 先写进 `plugin.json` 的 `dependencies`（见 3.7），装好后由插件根的 `node_modules` 解析；没声明就是 `Cannot find module 'x'` |

所以：**带参数的工具就用 `zod`**（`inputSchema: z.object({...})`），它现在不挑插件位置。写 `import { z } from 'zod'` / `import { tool } from 'ai'` 都行；只想要最少的依赖面，就别用 `tool()` 包装，直接给 `{ description, inputSchema, execute }`（两者都对，见 3.1 的形态表）。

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

1. 文件放好 → 确认它出现在列表里、开关能勾：**项目级**看**侧栏项目「更多」→「插件」**，**内置 / 用户级**看**设置 →「插件」**。**顶部若有红色错误，就是加载 / 校验没过**（比如工具缺 `execute`），照报错改完点「刷新」即可。
2. 若插件用了仓库类型，跑 `npm run typecheck`。
3. 相关验收脚本（改动框架本身时跑）：
   - `node scripts/verify-plugins-api.mjs` —— 路由按项目、落盘、回退、`errors` 上报
   - `node scripts/verify-plugins-discovery.mjs` —— 发现与 `enabled` 合并
   - `node scripts/verify-plugin-ui.mjs` —— UI 声明收集
   - `node scripts/verify-plugin-hot-reload.mjs` —— 热重载（改文件 / 改依赖 / 坏插件自愈）
   - `node scripts/verify-plugin-tool-shape.mjs` —— 工具形态（缺 `execute` 装配期报错并进 `errors`）+ `inputSchema` 边界
   - `node scripts/verify-agent-plugins.mjs` —— 装配结果等价 + **插件逐个隔离**（坏插件不影响同轮其它插件）
   - `node scripts/verify-oss-signature.mjs` —— 手写 AWS SigV4 的签名验证（AWS 官方示例向量，不联网、不需要凭据）
4. 改完存盘即可，无需重启服务端 —— 新代码在**下一轮对话**生效（正在跑的那一轮不算）。设置页的插件声明同理，点「刷新」就会重跑一遍。

## 8. 不要做的事

- 不要往 `packages/contracts` 加类型 —— 公共类型落点是 `packages/plugin`。
- 不要在插件里 import `@fizz/plugin` 的 Node-only 子路径 `config` / `loader`（那是宿主发现加载用的）。
- 不要指望同 priority 覆盖内置工具能悄悄生效 —— 会抛错，必须显式调高 `priority`。
- 服务端半（`index.ts`）直接写 TS 源码，加载器用 jiti 跑，不需要构建；只有前端半（`client.tsx`）需要跑 `npm run build:plugins` 产出 `client.js`。
