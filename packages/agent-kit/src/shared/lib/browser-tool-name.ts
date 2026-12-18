/**
 * 内置浏览器工具名判定：自动挂出浏览器面板时用它匹配 `tool-result`。
 *
 * 内置 Agent 直接挂裸名 `browser_*`；ACP 经 `fizz-browser` HTTP MCP 暴露时，
 * 外部 Agent 上报的工具名会带 MCP server 命名空间（如 `mcp__fizz-browser__browser_navigate`
 * 或 `fizz-browser__browser_navigate`），只认 `startsWith('browser_')` 会漏掉。
 * 其他 MCP（如外部 playwright）的 `browser_*` 不带 fizz-browser 命名空间，保持不命中，
 * 避免弹出一个空的内置浏览器面板。
 */
const BROWSER_TOOL_PREFIX = 'browser_'
const FIZZ_BROWSER_NAMESPACES = ['mcp__fizz-browser__', 'fizz-browser__']

export function isFizzBrowserToolName(toolName: string): boolean {
  const bare = FIZZ_BROWSER_NAMESPACES.reduce(
    (name, prefix) => (name.startsWith(prefix) ? name.slice(prefix.length) : name),
    toolName
  )
  return bare.startsWith(BROWSER_TOOL_PREFIX) && bare !== 'browser_close'
}
