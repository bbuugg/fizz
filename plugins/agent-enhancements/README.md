# Agent 增强

一个插件管理七项 Agent 基础能力，代码仍按模块独立维护。在设置 → 插件中安装并启用 **Agent 增强**，进入插件设置后按分组配置。

| 模块 | 默认状态 | 说明 |
| --- | --- | --- |
| 工具意图 | 开 | 为工具参数补充执行意图，实时显示工具卡标题 |
| 时间感知 | 开 | 报告步骤与工具的墙钟耗时，仅临近上限时提醒预算 |
| 快捷命令 | 开 | 提供 `/git-commit`、`/compact`（原生和 Pi 引擎共用手动压缩，不发送命令文本）；关闭后同时隐藏入口并停止注册 RPC |
| 待办清单 | 开 | 提供 Agent 的 `todowrite` 工具及计划卡，不是独立待办应用 `todo` |
| RTK 命令重写 | 关 | 配置 RTK 可执行路径和重写超时后启用 |
| MCP 工具渐进加载 | 开 | 达到工具数量阈值后，通过 `tool_search` / `tool_call` 按需发现调用 |
| 上下文注入 | 开 | 项目规则、长期约定、全局与项目记忆索引及 `memory` 工具 |

## 开关与配置

- 插件总开关控制整套能力，模块开关独立控制该模块的注册。
- 关闭模块保留配置；下一轮对话使用新设置，不在执行中的一轮撤销能力。
- 配置键使用模块前缀，例如 `rtk.bin`、`todowrite.planningPrompt`、`context-injection.projectDoc`。
- 上下文注入的模块开关与“启用自己的提示词”是两个独立选项；后者关闭不会停用项目规则或记忆。
- 关闭时间感知不影响宿主的步数硬限制和最终纯文本收尾。

## 工作区边界

- 本地工作区支持七项模块。
- 远端工作区保持原有范围：仅启用时间感知，不在本机读取远端项目的规则或记忆。长驻运行时在每次调用时判断工作区，避免跨项目串用。
- 容器运行时内联工具意图、时间感知和待办清单，遵循统一插件和模块开关。项目规则等上下文由宿主读取，按 `containerPrompt` 的段白名单注入；不将整套提示词重复添加到容器。

## 旧插件

这是新的插件 ID `agent-enhancements`，不兼容、读取或迁移原七个插件的设置和数据。插件库不再提供原七个独立入口。若用户目录已安装原插件，请先禁用或卸载旧插件，再启用本插件，避免重复注册；不会自动删除用户目录里的旧插件。

## 上下文压缩（原生 / Pi）

`/compact` 和上下文圆环的手动压缩使用同一入口。命令不新建会话、不作为用户消息发送；需要已有对话和可安全切分的历史。关闭快捷命令不影响圆环和自动压缩。

宿主提供两个异步 waterfall，独立于快捷命令插件。其他插件可以在 `apply(ctx)` 中注册：

```ts
ctx.inject(['hooks'], c => {
  c.hooks.on('context:should-compact', async (info, next) =>
    info.phase === 'step' && info.usedTokens > info.contextWindow * 0.7 ? true : next())
  c.hooks.on('context:compact', async (info, next) => {
    if (info.reason !== 'manual') return next()
    const result = await next()
    return { ...result, instructions: [result.instructions, '保留待办和已验证的测试结果。'].filter(Boolean).join('\n') }
  })
})
```

- `context:should-compact`：未达自动阈值时在轮前和步骤边界询问，每轮至多提前触发一次。不能阻止正常阈值压缩。
- `context:compact`：安全切分后收到 `engine`、`conversationId`（如有）、`reason`（`manual` / `threshold` / `plugin`）、`history`（待摘要前缀文本，不可信）、`hasAttachments`、`beforeTokens`、`maxOutputTokens`。返回 `{ summary }` 可直接提供摘要；有附件、摘要为空或超限时仍由宿主模型处理。`next()` 返回下游决定，缺省 `{}`，不在钩子超时内等待模型。钩子遵循宿主 5 秒时限，不能更改保留尾部和落盘锚点。

## 开发

- `src/server.ts`：宿主统一装配；`src/container.ts`：容器支持的模块子集。
- `src/modules/`：七个独立模块及同目录测试。
- `src/client/`：待办工具卡渲染。

在仓库根目录执行：

```bash
node scripts/build-plugin-client.mjs plugins/agent-enhancements
./node_modules/.bin/tsc --noEmit -p plugins/agent-enhancements/tsconfig.json
./node_modules/.bin/vitest run plugins/agent-enhancements --maxWorkers=1
```
