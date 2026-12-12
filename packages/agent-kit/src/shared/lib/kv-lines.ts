/**
 * 设置页里那些「`K=V` 一行一个」的多行文本框（MCP 的环境变量 / 请求头、ACP agent 的
 * 环境变量）共用同一份解析与回填实现 —— 两处各写一套，迟早一边认 `=` 两侧空格、
 * 另一边不认，用户看到的就是「保存了但没生效」。
 *
 * 约定（与 dotenv 的常见写法一致，但不做引号与变量展开）：
 * - 等号**左侧不能为空**；左右两侧都去两端空白（粘贴进来的行常带缩进 / 尾随空格）；
 * - 空行、没有 `=` 的行直接跳过（不当成注释，也不报错）。
 */
export function parseKvLines(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const eq = line.indexOf('=')
    if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim()
  }
  return out
}

/** 回填成多行文本：键值顺序按对象自身的顺序（保存时未排序，读出来不变） */
export function formatKvLines(kv?: Record<string, string>): string {
  return Object.entries(kv ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join('\n')
}
