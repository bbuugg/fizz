/**
 * POSIX 权限位 → `drwxr-xr-x`（列表视图的权限列 / 属性弹窗共用）。
 *
 * `mode` 是 lstat 的 `st_mode`（含文件类型位）。只拿到低 9 / 12 位（没有类型位）时，
 * 类型字符由 `isDir` / `isLink` 兜底 —— 老服务端 / 某些 SFTP 实现可能只回权限位。
 *
 * 特殊位按 `ls -l` 的规矩：有执行位显示小写 `s` / `t`，没有执行位显示大写 `S` / `T`。
 */
const TYPE_BITS = 0o170000

export function formatMode(mode: number, isDir = false, isLink = false): string {
  const typeBits = mode & TYPE_BITS
  const type =
    typeBits === 0o040000
      ? 'd'
      : typeBits === 0o120000
        ? 'l'
        : typeBits === 0o060000
          ? 'b'
          : typeBits === 0o020000
            ? 'c'
            : typeBits === 0o010000
              ? 'p'
              : typeBits === 0o140000
                ? 's'
                : typeBits === 0o100000
                  ? '-'
                  : isDir
                    ? 'd'
                    : isLink
                      ? 'l'
                      : '-'

  const rw = (readMask: number, writeMask: number): string =>
    `${mode & readMask ? 'r' : '-'}${mode & writeMask ? 'w' : '-'}`

  /** 特殊位 + 执行位：`s` / `S` / `t` / `T` / `x` / `-` */
  const special = (specialMask: number, execMask: number, lower: string, upper: string): string => {
    const hasSpecial = (mode & specialMask) !== 0
    const hasExec = (mode & execMask) !== 0
    if (hasSpecial) return hasExec ? lower : upper
    return hasExec ? 'x' : '-'
  }

  return [
    type,
    rw(0o400, 0o200),
    special(0o4000, 0o100, 's', 'S'),
    rw(0o40, 0o20),
    special(0o2000, 0o10, 's', 'S'),
    rw(0o4, 0o2),
    special(0o1000, 0o1, 't', 'T')
  ].join('')
}
