/** 防回归：soft / mixed / hard 的文案必须能区分「改动留在哪、工作区会不会被丢」。 */
import { beforeEach, describe, expect, it } from 'vitest'
import { setLanguage } from '@fizz/i18n'
import { resetDialogAction, resetDialogDescription, resetDialogTitle } from './reset-policy'

const commit = { hash: 'a'.repeat(40), short: 'aaaaaaa', subject: '修复登录' }

beforeEach(() => {
  setLanguage('zh')
})

describe('reset dialog copy', () => {
  it('soft 说明只移动 HEAD、改动留在暂存区，不谎报丢改动', () => {
    const target = { ...commit, mode: 'soft' as const }
    expect(resetDialogTitle(target)).toContain('软重置到 aaaaaaa')
    const desc = resetDialogDescription(target)
    expect(desc).toContain('暂存区与工作区都不动')
    expect(desc).toContain('已暂存的改动')
    expect(desc).toContain('reflog')
    expect(desc).not.toContain('直接丢失')
    expect(resetDialogAction(target)).toBe('软重置')
  })

  it('hard 点明未提交的改动会直接丢失、无法撤销，确认按钮写明丢改动', () => {
    const target = { ...commit, mode: 'hard' as const }
    expect(resetDialogTitle(target)).toContain('硬重置到 aaaaaaa')
    const desc = resetDialogDescription(target)
    expect(desc).toContain('直接丢失')
    expect(desc).toContain('无法撤销')
    expect(desc).toContain('阻挡目标路径的未跟踪文件或目录也可能被覆盖或删除')
    expect(desc).not.toContain('未跟踪的新文件不会被删除')
    expect(desc).toContain('reflog')
    expect(resetDialogAction(target)).toContain('丢弃改动')
  })

  it('mixed 说明工作区文件保留、改动变成未暂存，不谎报丢改动', () => {
    const target = { ...commit, mode: 'mixed' as const }
    expect(resetDialogTitle(target)).toContain('混合重置到 aaaaaaa')
    const desc = resetDialogDescription(target)
    expect(desc).toContain('工作区文件保持原样')
    expect(desc).toContain('未暂存')
    expect(desc).not.toContain('直接丢失')
    expect(resetDialogAction(target)).toBe('混合重置')
  })

  it('没有提交标题时退化成「这次提交」，不出现空引号', () => {
    const desc = resetDialogDescription({ ...commit, subject: '', mode: 'hard' })
    expect(desc).toContain('这次提交')
    expect(desc).not.toContain('提交「」')
  })

  it('英文界面有完整翻译', () => {
    setLanguage('en')
    const hard = { ...commit, mode: 'hard' as const }
    expect(resetDialogTitle(hard)).toContain('Hard reset to aaaaaaa')
    expect(resetDialogDescription(hard)).toContain('cannot be undone')
    expect(resetDialogAction(hard)).toContain('Hard reset')
    const soft = { ...commit, mode: 'soft' as const }
    expect(resetDialogTitle(soft)).toContain('Soft reset to aaaaaaa')
    expect(resetDialogDescription(soft)).toContain('staged changes')
    expect(resetDialogAction(soft)).toBe('Soft reset')
  })

  it('目标为空时给出安全的兜底文案', () => {
    expect(resetDialogTitle(null)).toBe('重置当前分支？')
    expect(resetDialogDescription(null)).toBe('')
    expect(resetDialogAction(null)).toBe('混合重置')
  })
})
