/**
 * 防回归：手机上（`hideActions`）不渲染行尾操作浮层，暂存 / 回退 / 打开文件改走
 * 长按 / 右键菜单（与「历史提交」同一套）。桌面端仍保留 hover 浮层。
 *
 * 静态断言只看「浮层按钮在不在」：菜单内容在未打开时不会进 markup，
 * 所以手机端出现按钮文案就说明又回到了常显图标的老路。
 * 同一文件在两组中必须显示各自的增删统计；窄屏也保留数字，未知统计不能冒充零行。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { GitChange } from '@fizz/workspace/git'
import { ChangeRow } from './ChangeRow'

// SSR 下 useLayoutEffect 只报警告；换成 useEffect 让输出干净（与 GitHistory.test 同款处理）
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useLayoutEffect: react.useEffect }
})

const change: GitChange = { path: 'src/a.ts', index: 'M', worktree: 'M' }

function renderRow(hideActions: boolean, item = change, staged = false): string {
  return renderToStaticMarkup(
    <ChangeRow
      change={item}
      letter="M"
      open={false}
      onToggle={() => {}}
      onToggleStage={() => {}}
      onRollback={() => {}}
      onOpenFile={() => {}}
      openFileLabel="在文件面板中打开 src/a.ts"
      staged={staged}
      stageLabel="暂存这个文件"
      rollbackLabel="丢弃这个文件未暂存的改动"
      busy={null}
      hideActions={hideActions}
    />
  )
}

describe('ChangeRow', () => {
  it.each([false, true])('更改 / 暂存分别显示独立行数，手机隐藏操作但不隐藏统计：%s', (hideActions) => {
    const item = {
      ...change,
      indexStat: { insertions: 12, deletions: 4, binary: false },
      worktreeStat: { insertions: 3, deletions: 1, binary: false }
    }
    const staged = renderRow(hideActions, item, true)
    const unstaged = renderRow(hideActions, item)
    expect(staged).toContain('+12')
    expect(staged).toContain('−4')
    expect(staged).not.toContain('+3')
    expect(unstaged).toContain('+3')
    expect(unstaged).toContain('−1')
    expect(unstaged).not.toContain('+12')
  })

  it('二进制显示标签，未知统计不显示虚假的零行', () => {
    expect(renderRow(true, { ...change, worktreeStat: { insertions: 0, deletions: 0, binary: true } })).toContain('二进制')
    expect(renderRow(true)).not.toContain('+0')
    expect(renderRow(true)).not.toContain('−0')
  })

  it('桌面端保留行尾操作按钮', () => {
    const html = renderRow(false)
    expect(html).toContain('暂存这个文件')
    expect(html).toContain('丢弃这个文件未暂存的改动')
  })

  it('手机端隐藏行尾操作按钮（改走长按菜单）', () => {
    const html = renderRow(true)
    expect(html).not.toContain('暂存这个文件')
    expect(html).not.toContain('丢弃这个文件未暂存的改动')
    expect(html).not.toContain('在文件面板中打开 src/a.ts')
  })
})
