# Pi 原生 Agent 收敛

本次实现取代 `2026-12-31-pi-only-agent-design.md` 中关于 AI SDK 消息、工具及附件兼容通道的设计。

## 单一执行路径

- 主 Agent、子智能体直接使用 Pi `Message`、provider 和工具调度；不再加载 AI SDK 或其供应商包。
- 标题与 Git 提交信息使用 Pi 单次补全，不建立另一套 Agent 循环。
- provider 凭据通过 `ModelRuntime.setRuntimeApiKey` 注入内存凭据仓库，请求观测使用公开的 provider `streamSimple` 接口，不改写私有方法。
- Pi 扩展只从 Fizz 显式管理的目录加载。不自动发现服务进程工作目录、`~/.pi` 的配置、工具或提示词。

## 重试和插话

- 一轮共用一个 Pi 内存会话，使用 Pi 的 `retry.maxRetries`、退避和连续失败计数。供应商内层重试关闭，删除 Fizz 外部重建会话重试。
- 设置中最大重试次数仍为「首次失败之后允许重试多少次」，0 仍表示不限。成功请求由 Pi 重置连续失败次数；已执行工具不重放。Pi 内存设置也做 JSON 往返，因此不限次数以 `Number.MAX_SAFE_INTEGER` 编码，避免 `Infinity` 变成 `null` 回落到默认三次；对 UI 仍报告不限。
- Pi 重试事件映射到现有 SSE 通知。每次真实模型请求前建立渲染/落盘检查点，只撤销失败请求的局部输出，保留此前成功的文本、工具与插话分段。
- 插话通过 `session.steer` 排队，由 Pi 在请求边界投递。用户插话落盘和广播以实际交付为准；纯文本响应之后也能继续处理排队输入。除附件读取说明外，原话直接交给 Pi，不再追加「必须继续原任务」指令。

## 工具与插件

- 宿主工具声明使用 `parameters: JSON Schema`，不再使用 AI SDK 的 `inputSchema`、`jsonSchema`、`asSchema`、`toModelOutput`。
- 可用 `@fizz/plugin/tool-definition` 的 `defineTool({ parameters: z.object(...), execute })` 保留作者侧 Zod 的默认值、转换和细化校验。它生成普通 JSON Schema，并在宿主执行前解析输入。
- Pi 负责参数验证、模型工具协议及执行顺序；Fizz 工具壳仍负责实时权限、审批、沙箱、远端工作区和插件 hook。工具结果通过 Fizz 的富结果契约转换为 Pi 内容。
- 插件 runner 不再复制 `ai`；工具声明模块单独构建，并通过宿主别名在仓库外和解包目录加载。
- MCP 协议自身的 `inputSchema` 字段不变，那不是 AI SDK 的兼容层。

## 上下文与历史

- 压缩使用 Pi 的预留、最近消息预算和摘要能力；删除仅用于附件兼容路径的「估算安全余量」设置，数据版本 10 清理旧值。
- Fizz 的历史仍为用户可见消息真源，工具结果仍回填 `tool-call.output`。Pi 原生签名、用量和扩展状态按历史来源保存，不能用文本相等猜测来源。
- 压缩保留 `retainedFrom`、`compactedThrough` 锚点，不拆工具批次；取消或压缩失败不覆盖原历史。
- 步数硬上限、最后一步纯文本收尾、防循环、后台任务、应用层心跳、TPS 统计与安全边界仍属于宿主职责。

## 插件升级注意

旧插件需把 AI SDK 工具声明改为上述原生参数声明；不提供静默兼容回退。内置受影响插件已递增版本。浏览器展示组件只使用本地 UI 类型，不再依赖 AI SDK 类型包。
