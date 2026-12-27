# 插件命令面板数据源（palette）

`client.palette` 为宿主命令面板贡献数据源，与聊天输入框的 `client.commands`（`/命令`）独立。Web、桌面和手机使用同一套实现，不需要插件渲染自己的命令面板。

宿主内置能力通过[通用外壳与模块注册](command-palette.md)接入。第三方插件继续使用本文的 JSON / RPC 协议，共享展示与调度，但不开放任意宿主 React 页面注册。

- 根级空搜索词：显示各插件模块入口，不唤醒所有动态数据源。
- 根级输入关键词：聚合已启用插件、主机、脚本、会话的搜索结果，可以直接命中深层工具。会话沿用现有标题 / 消息正文搜索接口。
- 进入模块或子目录：只查询当前数据源、当前路径的后代；空词只列直接子项。
- Esc 有词先清词，无词退一层，根级无词关闭。返回保留搜索词、选中项、已加载分页和滚动位置。
- 停用 / 卸载插件会移除入口和结果；停在该插件页面时退回最近可用祖先。已打开的工具标签仍沿用宿主既有插件标签生命周期。

## 1. 静态工具树

在完整 `plugin.json` 的 `client` 中增加声明；下面是 `client` 段示例：

```json
{
  "entry": "client.js",
  "surfaces": [
    { "kind": "view", "id": "tool", "title": "工具箱", "placement": "tab" }
  ],
  "palette": [
    {
      "id": "tools",
      "title": "工具箱",
      "keywords": ["toolbox", "utilities"],
      "items": [
        {
          "id": "text",
          "title": "文本工具",
          "kind": "page",
          "children": [
            {
              "id": "json",
              "title": "JSON 格式化",
              "description": "格式化与检查 JSON 文本",
              "keywords": ["json", "format", "格式化"],
              "kind": "action",
              "action": {
                "type": "surface",
                "surfaceId": "tool",
                "params": { "tool": "json" }
              }
            }
          ]
        }
      ]
    }
  ]
}
```

宿主打开 `tool` 面并传入 `ctx.params.tool = 'json'`。根级搜索 `json` 或 `文本 格式化` 都能命中，不必先打开父目录。静态搜索匹配名称、说明、关键词和父级名称，忽略大小写并作 NFKC 归一化。

`kind: "page"` 提供 `children`；`kind: "action"` 提供 `action`，二者不能混用。条目 ID 在同级唯一，不同目录可复用相同 ID。身份由插件、数据源和完整 ID 路径共同确定，不使用显示标题。

数据源、静态条目（目录 / 动作）和动态结果条目都可声明可选的 `icon`，值为最长 64,000 字符的 `data:image/*` URI，例如 `"icon": "data:image/svg+xml;base64,..."`；不接受远程 URL 或 HTML。条目图标优先；省略时目录仍显示文件夹，动作沿用宿主语义图标 / 数据源图标 / 通用命令图标。图标以独立图片渲染，SVG 不能继承宿主的 `currentColor`，应自行设置可适配浅、深色背景的颜色。无需加载插件前端即可展示，且不影响打开工具后通过 `ctx.setTabIcon()` 设置标签图标。

条目级 `icon` 需要新版宿主支持；旧版严格清单校验器会拒绝未知字段。

## 2. 动态列表与搜索

大量数据或需要服务端查询时，声明 `rpc` 替代 `items`：

```json
{
  "id": "tools",
  "title": "工具箱",
  "description": "浏览和搜索工具",
  "rpc": "palette.search"
}
```

同一数据源的 `items` / `rpc` 必须二选一；一个插件可声明多个数据源。只有 RPC 的插件可以不提供 `client.entry`。动态数据源应声明 `activationEvents: ["onRpc"]` 及 `requires: { "services": ["rpc"] }`，兼容默认的 `process` 运行模式；发现清单不会执行插件代码。

通过 `ctx.rpc.handle('palette.search', handler, { timeoutMs: 4500 })` 注册查询。类型可从 `@fizz/plugin-sdk/server` 导入（仓库内也可从 `@fizz/plugin` 导入）：

```ts
import type { PaletteQuery, PaletteResult } from '@fizz/plugin-sdk/server'
```

宿主仍使用既有鉴权 JSON RPC 通道，payload 为：

```json
{
  "providerId": "tools",
  "query": "json",
  "path": ["text"],
  "limit": 30,
  "locale": "zh"
}
```

| 字段 | 约定 |
| --- | --- |
| `providerId` | 当前插件内声明的数据源 ID |
| `query` | 已去首尾空格的关键词，最长 256 字符 |
| `path` | 当前页面的完整 ID 路径；根级 `[]` |
| `limit` | 本页数量，1–50；当前 UI 请求 30 |
| `cursor` | 可选的、不超过 512 字符的分页游标；仅属于本次查询和路径 |
| `locale` | `zh` / `en`，动态标题与说明由插件本地化 |

返回：

```json
{
  "items": [
    {
      "id": "json",
      "path": ["text", "json"],
      "breadcrumb": ["文本工具"],
      "title": "JSON 格式化",
      "description": "正文或关键词也可以命中，标题不必包含搜索词",
      "kind": "action",
      "action": {
        "type": "surface",
        "surfaceId": "tool",
        "params": { "tool": "json" }
      }
    }
  ],
  "nextCursor": "next-page"
}
```

- `path` 包含**条目自身**，最后一段等于 `id`。有词时可以返回任意深度的后代，但不能越出请求的 `path`。无词时只能返回直接子项。
- 目录项返回 `kind: "page"`，不要带 `children` 或 `action`；用户进入后，宿主以该目录的完整 `path` 再次请求本方法。
- `breadcrumb` 是可选的父级显示名称；缺省展示父级 ID。路径始终用稳定 ID，不能用本地化标题。
- 无下一页时**省略** `nextCursor`，不要返回空字符串、`null` 或重复游标。下一页不能重复已返回的条目身份。
- 宿主信任插件的搜索语义，不会再按标题筛掉内容命中的结果；但会校验类型、数量、路径、重复 ID 和动作目标。
- 处理器也必须校验输入：方法仍可通过普通插件 RPC 调用，不能把命令面板的调用校验当作自身唯一防线。

## 3. 动作与权限

支持两种 JSON 动作，不执行返回的 JS、任意 URL 或宿主 API 路径：

1. `surface`：打开**当前插件已声明的 `tab` 面**，传入可选的简单 `params`（字符串、有限数字、布尔值）。设置、覆盖层、侧栏、桌面挂件等面不能用作此动作目标。
2. `rpc`：调用**当前插件自己的**已注册方法：

```json
{
  "type": "rpc",
  "method": "tools.run",
  "payload": { "toolId": "example" },
  "confirm": "将执行此工具的操作，是否继续？"
}
```

RPC 动作按可能有副作用处理：只读档拒绝；其他档位也必须明确确认，`confirm` 为可选说明。不提供确认通道时拒绝。确认后重新检查插件、权限与原始会话 / 工作区 / 连接上下文，不会把命令转发到后来切换的新会话。不会为了运行工具自动创建草稿会话或给 Agent 提权。

这不替代插件内部的业务校验或工具审批。耗时的执行 / 索引任务仍须登记后台任务并提供日志及显式取消，不应塞进查询处理器。

## 4. 调度、取消与资源边界

- 输入防抖 250ms；全局最多 4 个查询在执行，同一数据源串行，排队中的过期查询会移除。
- 一个数据源出错 / 超时仅在自己的分组提示并提供重试，不等待全部数据源一起完成。
- 命令面板查询必须使用清单声明的方法。服务端截止时间最多 5 秒（处理器自设更短超时仍有效），并触发处理器 `call.signal`；前端也有等待上限。
- **查询必须只读**，外部 I/O 应使用 `call.signal`。中断是协作式的，不承诺杀掉插件进程；不应忽略 signal 后继续计算或写数据。
- 换词、换作用域、换工作区 / 连接、关闭面板或停用插件后，迟到响应不会回写。
- 单个数据源最多加载 300 条可见结果；需要更多时缩小关键词。一次面板会话只保留最多 32 份结果缓存，用于返回时恢复现场；重新打开清空，数据源修订 / 语言 / 工作区 / API 连接隔离。
- 每插件最多 16 个数据源、合计 2000 个静态条目、路径最多 32 层。ID 为 `[A-Za-z0-9][A-Za-z0-9._-]{0,127}`；RPC 方法名沿用既有 64 字符限制。
- 可选的 provider `icon` 只能是最多 64KB 的 `data:image/*`，缺省沿用插件图标；不访问 CDN。

## 5. 静态文案本地化

在 `plugin.json.i18n.en` 中提供：

```json
{
  "name": "Toolbox",
  "palette.tools.title": "Tools",
  "palette.tools.description": "Browse and search tools",
  "palette.tools.item.text.title": "Text tools",
  "palette.tools.item.text/json.title": "JSON formatter",
  "palette.tools.item.text/json.description": "Format and validate JSON"
}
```

`item.` 后是用 `/` 连接的完整 ID 路径。关键词建议同时包含常用中英文名称。动态结果按请求的 `locale` 返回，静态文本未翻译时回落清单中文。

这是一项新增宿主能力，旧宿主不会识别 `client.palette`。修改已有插件接入时，同步递增插件版本并重建其前端分发产物；本接口不要求新增前端依赖。
