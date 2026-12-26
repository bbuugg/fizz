/** SFTP 面板接受粘贴路径；工作区 backend 另检查归一化不能改写已校验的 POSIX 路径。 */
export function normalizeSftpPath(input: string): string {
  const raw = String(input ?? '').trim()
  if (!raw) return '/'
  let p = raw.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  if (!p.startsWith('/')) p = '/' + p
  if (p.length > 1) p = p.replace(/\/+$/, '')
  return p || '/'
}

/** 在目录下拼一项（根目录不会再拼出双斜杠）。 */
export function joinSftpPath(dir: string, name: string): string {
  const base = normalizeSftpPath(dir)
  return base === '/' ? `/${name}` : `${base}/${name}`
}
