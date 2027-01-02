/**
 * 历史提交行的**悬停详情卡**（与侧栏 `ConversationHoverCard` 同一套）。
 *
 * 纯展示、不发请求：列表接口返回的 `GitCommit` 已经带作者、时间、完整哈希与 refs；
 * 如果这次提交已经展开并拉取过详情（`detail` 来自 `GitHistory` 的详情缓存），
 * 再补上提交正文与变更统计。列表里看不到的字段一律不画 —— 宁可少一行，也不要猜。
 */
import type { ComponentType, ReactNode } from 'react'
import { CalendarClock, FileDiff, GitBranch, Hash, User } from 'lucide-react'
import type { GitCommit, GitCommitDiffResult } from '@fizz/workspace/git'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/** 时间来自列表或已就绪的详情；触屏展开后也能直接查看，不依赖悬停提示。 */
export function CommitTime({ date }: { date: string }) {
  if (!date) return null
  const parsed = new Date(date)
  const valid = !Number.isNaN(parsed.getTime())
  const pad = (value: number): string => String(value).padStart(2, '0')
  const localTime = valid
    ? `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}:${pad(parsed.getSeconds())}`
    : date
  return valid ? <time dateTime={date}>{localTime}</time> : <>{date}</>
}

/** 作者 / 提交者展示口径：有邮箱时写成 `Name <email>`，只有其中一项时也不落 `undefined`。 */
export function commitIdentity(name: string, email?: string): string {
  return name && email ? `${name} <${email}>` : name || email || ''
}

function CommitHoverRow({
  Icon,
  children
}: {
  Icon: ComponentType<{ className?: string }>
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 items-start gap-1.5">
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  )
}

export function CommitHoverCard({
  commit,
  detail
}: {
  commit: GitCommit
  detail: GitCommitDiffResult | null
}) {
  const t = useT()
  const authorEmail = detail?.authorEmail || commit.authorEmail
  const author = commitIdentity(detail?.author || commit.author, authorEmail)
  const committer = commitIdentity(
    detail?.committer || commit.committer || '',
    detail?.committerEmail || commit.committerEmail
  )
  const date = detail?.committedDate || commit.committedDate || detail?.date || commit.date
  const authorDate = detail?.date || commit.date
  const differentAuthorDate =
    authorDate && date && authorDate !== date && Date.parse(authorDate) !== Date.parse(date)
  const refs = commit.refs ?? []
  const files = detail?.files ?? []
  const textFiles = files.filter((file) => !file.binary)
  const binaryCount = files.length - textFiles.length
  const body = detail?.body?.trim() ? detail.body : ''

  return (
    <div className="min-w-0 space-y-2">
      {commit.subject && (
        <div className="line-clamp-3 break-words text-sm font-medium text-foreground">
          {commit.subject}
        </div>
      )}
      <div className="space-y-1.5 text-xs text-muted-foreground">
        {author && (
          <CommitHoverRow Icon={User}>
            <span className="break-all">{author}</span>
          </CommitHoverRow>
        )}
        {committer && committer !== author && (
          <CommitHoverRow Icon={User}>
            <span className="break-all">{t('提交者：')}{committer}</span>
          </CommitHoverRow>
        )}
        {date && (
          <CommitHoverRow Icon={CalendarClock}>
            <span className="tabular-nums">
              {differentAuthorDate && t('提交时间（本地）：')}
              <CommitTime date={date} />
            </span>
          </CommitHoverRow>
        )}
        {differentAuthorDate && (
          <CommitHoverRow Icon={CalendarClock}>
            <span className="tabular-nums">
              {t('作者时间（本地）：')}
              <CommitTime date={authorDate} />
            </span>
          </CommitHoverRow>
        )}
        <CommitHoverRow Icon={Hash}>
          <span className="break-all font-mono">{commit.hash}</span>
        </CommitHoverRow>
        {refs.length > 0 && (
          <CommitHoverRow Icon={GitBranch}>
            <span className="break-all font-mono">{refs.join(' · ')}</span>
          </CommitHoverRow>
        )}
        {files.length > 0 && (
          <CommitHoverRow Icon={FileDiff}>
            <span className="flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
              <span>{t('变更：{count} 个文件', { count: files.length })}</span>
              {textFiles.length > 0 && (
                <>
                  <span className="text-emerald-500">
                    {t('新增 {count} 行', { count: textFiles.reduce((sum, file) => sum + file.insertions, 0) })}
                  </span>
                  <span className="text-red-500">
                    {t('删除 {count} 行', { count: textFiles.reduce((sum, file) => sum + file.deletions, 0) })}
                  </span>
                </>
              )}
              {binaryCount > 0 && (
                <span>{t('二进制文件：{count} 个', { count: binaryCount })}</span>
              )}
            </span>
          </CommitHoverRow>
        )}
      </div>
      {body && (
        <div className="max-h-40 select-text overflow-y-auto whitespace-pre-wrap break-words border-t pt-2 text-xs text-muted-foreground">
          {body}
        </div>
      )}
    </div>
  )
}
