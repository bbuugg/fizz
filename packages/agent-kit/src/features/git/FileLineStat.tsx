/** 历史提交、暂存、更改三份文件列表共用的行数展示；未知时不拿零行冒充。 */
import type { GitLineStat } from '@fizz/workspace/git'
import { t } from '@fizz/i18n'

export function FileLineStat({ stat }: { stat?: GitLineStat }) {
  if (!stat) return null
  return (
    <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
      {stat.binary ? t('二进制') : (
        <>
          <span className="text-emerald-500" aria-label={t('新增 {count} 行', { count: stat.insertions })}>+{stat.insertions}</span>{' '}
          <span className="text-red-500" aria-label={t('删除 {count} 行', { count: stat.deletions })}>−{stat.deletions}</span>
        </>
      )}
    </span>
  )
}
