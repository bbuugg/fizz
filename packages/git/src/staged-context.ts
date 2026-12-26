/** 仅取当前工作区暂存的内容。Git 在工作区目录执行，`.` 将子目录项目限制在本子树。 */
import type { GitExec } from './git-panel'

const DIFF = ['diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-cr-at-eol']
const PRIVATE_FILE = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|ed25519|ecdsa)|credentials(?:\..*)?|secrets?(?:\..*)?|.*\.(?:pem|key|p12|pfx))$/i
const GENERATED = /(?:^|\/)(?:node_modules\/|dist\/|vendor\/|.*\.min\.[jc]s$|.*\.map$|package-lock\.json$|pnpm-lock\.yaml$|yarn\.lock$)/i

// 除文件名过滤外，避免把常见内联凭据、含认证信息的 URL 和私钥行送到模型。
function scrub(text: string): string {
  return text.replace(/-----BEGIN [^\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\n]*PRIVATE KEY-----|$)/g, '[redacted]')
    .replace(/^.*(?:password|passwd|secret|api[_-]?key|access[_-]?token|token|authorization)["']?\s*[:=].*$/gim, '[redacted]')
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[redacted]@')
}

/** --raw 的对象 ID 也参与比较，同名文件重新暂存时不能回填旧结果。 */
export async function stagedContext(
  cwd: string, exec: GitExec, signal: AbortSignal, log: (line: string) => void
) {
  const read = async (args: string[], optional = false) => {
    signal.throwIfAborted()
    log(`git ${args.join(' ')}`)
    const result = await exec(cwd, args, { timeoutMs: 10000 })
    signal.throwIfAborted()
    if (!result.ok && !optional) throw new Error('无法读取暂存区，请检查 Git 仓库')
    return result.ok ? result.stdout : ''
  }
  const snapshot = () => read([...DIFF, '--raw', '--no-abbrev', '--relative', '-z', '--', '.'])
  const initial = await snapshot()
  if (!initial) throw new Error('请先暂存要提交的更改')
  const records = initial.split('\0')
  const files: string[] = []
  const paths: string[] = []
  let chars = 0
  for (let i = 0; i + 1 < records.length; i += 2) {
    const path = records[i + 1]
    const status = records[i].split(' ').at(-1)
    if (!path || !status || PRIVATE_FILE.test(path)) continue
    if (status === 'U') throw new Error('请先解决合并冲突')
    if (files.length < 150) files.push(`${status} ${JSON.stringify(path)}`)
    if (GENERATED.test(path) || paths.length >= 40 || chars + path.length > 5000) continue
    paths.push(`:(literal)${path}`)
    chars += path.length
  }
  if (!files.length) throw new Error('没有可用于生成提交信息的暂存改动')
  // 路径与 diff 都不进入后台任务日志。日志只保留命令选项和路径数量。
  let patch = ''
  if (paths.length) {
    const args = [...DIFF, '--unified=2', '--relative', '--']
    log(`git ${args.join(' ')} (${paths.length} 个文件)`)
    const result = await exec(cwd, [...args, ...paths], { timeoutMs: 10000 })
    signal.throwIfAborted()
    if (!result.ok) throw new Error('无法读取暂存区，请检查 Git 仓库')
    patch = result.stdout.slice(0, 20000)
  }
  // 新仓库没有 HEAD，缺少历史时仍然允许生成首次提交信息。
  const history = await read(['log', '-5', '--format=%s', '--', '.'], true)
  const check = async () => {
    if (await snapshot() !== initial) throw new Error('暂存区已变化，请重新生成提交信息')
  }
  await check()
  return {
    context: scrub(`Recent subjects:\n${history.slice(0, 800)}\nStaged files (may be partial):\n${files.join('\n').slice(0, 4500)}\nStaged diff (excerpt):\n${patch}`),
    check
  }
}
