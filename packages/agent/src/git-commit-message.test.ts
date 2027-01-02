/** 防止模型的代码围栏、解释正文或截断结果直接进入单行提交框。 */
import { describe, expect, it, vi } from 'vitest'
const { completePiText } = vi.hoisted(() => ({ completePiText: vi.fn() }))
vi.mock('./pi-completion', () => ({ completePiText }))
import { cleanCommitSubject, generateGitCommitMessage } from './git-commit-message'

const input = { model: {} as import('@fizz/workspace/model-settings').AiModelConfig, context: 'staged changes', language: 'zh' as const, abortSignal: new AbortController().signal }

describe('generateGitCommitMessage', () => {
  it('只取一行，按界面语言生成并传递取消信号', async () => {
    completePiText.mockResolvedValueOnce({ text: '<think>计划</think>\n```text\n提交信息：“fix(ui): 修复按钮”\n\n正文\n```' })
    await expect(generateGitCommitMessage(input)).resolves.toBe('fix(ui): 修复按钮')
    expect(completePiText).toHaveBeenCalledWith(expect.objectContaining({
      prompt: input.context, system: expect.stringContaining('Simplified Chinese'), abortSignal: input.abortSignal
    }))
  })
  it.each([{ text: '' }, { text: 'unfinished', finishReason: 'length' }, { text: '<think>something' }, { text: 'x'.repeat(201) }])('拒绝不可用的输出 %#', async (result) => {
    completePiText.mockResolvedValueOnce(result)
    await expect(generateGitCommitMessage(input)).rejects.toThrow('模型未返回')
  })
  it('不把 Markdown 章节名或说明当作提交标题，只恢复唯一明确的提交行', () => {
    expect(cleanCommitSubject('## Context\n调整点名菜单\n## Commit\n```text\nfix(chat): 搜索时隐藏分类\n```')).toBe('fix(chat): 搜索时隐藏分类')
    expect(() => cleanCommitSubject('## Context\n调整点名菜单')).toThrow('模型未返回')
    expect(() => cleanCommitSubject('## Context\nfix: A\nfeat: B')).toThrow('模型未返回')
    expect(cleanCommitSubject('#123 修复点名菜单')).toBe('#123 修复点名菜单')
  })
  it('cleanCommitSubject 供 ACP 路径复用同一套清洗与校验', () => {
    expect(cleanCommitSubject('```text\nfix: 修复生成提交信息\nbody\n```')).toBe('fix: 修复生成提交信息')
    expect(cleanCommitSubject('提交信息：feat: support acp')).toBe('feat: support acp')
    expect(() => cleanCommitSubject('<think>unfinished')).toThrow('模型未返回')
  })
})
