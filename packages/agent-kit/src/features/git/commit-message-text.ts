/** 两套历史列表共用提交 message 拼装；按需取正文，不能把 subject 冒充完整 message。 */
export function commitMessageText(commit: { subject: string; body?: string }): string {
  return [commit.subject, commit.body].filter(Boolean).join('\n\n')
}

export async function readCommitMessage(
  commit: { subject: string; body?: string },
  load: () => Promise<{ subject: string; body?: string }>,
): Promise<string> {
  return commitMessageText(commit.body !== undefined ? commit : await load())
}
