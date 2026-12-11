/**
 * 文件面板正文搜索的「搜索范围」路径归一。
 *
 * 单独成文件而不是塞进 `files-source.ts`：那个模块会拉上 `AgentApp` / host 一大串依赖，
 * 纯函数放在这里才能用 node 环境直接测。
 *
 * 用户会输入 `src` / `./src/` / `src\components` 这几种写法，服务端只认「不含首尾分隔符的
 * POSIX 相对路径」。这里只做形式归一，**不校验越界** —— `..` 之类的越界由服务端 `resolve`
 * 拒绝（403），前端不该自己发明一套路径校验。
 */
export function normalizeSearchPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+|\/+$/g, '')
}
