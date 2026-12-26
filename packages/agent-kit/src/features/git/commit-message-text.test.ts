/** 防止复制 message 丢多行正文、旧接口无 body 时出现 undefined，读取失败伪装成功。 */
import { describe, expect, it, vi } from 'vitest'
import { commitMessageText, readCommitMessage } from './commit-message-text'

describe('完整提交 message', () => {
  it('包含标题和全部正文，已有正文时不再拉取', async () => {
    const load = vi.fn()
    const commit = { subject: 'fix: issue', body: 'details\n\nSigned-off-by: Author' }
    expect(await readCommitMessage(commit, load)).toBe('fix: issue\n\ndetails\n\nSigned-off-by: Author')
    expect(load).not.toHaveBeenCalled()
  })
  it('列表只有 subject 时按需取完整正文，失败直接上抛供 toast 反馈', async () => {
    const load = vi.fn(async () => ({ subject: 'title', body: 'body' }))
    expect(await readCommitMessage({ subject: 'title' }, load)).toBe('title\n\nbody')
    expect(load).toHaveBeenCalledTimes(1)
    await expect(readCommitMessage({ subject: 'title' }, async () => { throw new Error('读取失败') })).rejects.toThrow('读取失败')
  })
  it('无正文的旧接口仍可以复制标题，空内容返回空字符串', () => {
    expect(commitMessageText({ subject: 'title' })).toBe('title')
    expect(commitMessageText({ subject: '' })).toBe('')
  })
})
