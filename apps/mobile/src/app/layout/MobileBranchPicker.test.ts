/**
 * 防回归：手机 Git 面板的分支选择器必须和模型选择器一样从底部抽屉弹出，
 * 不能再退回共享版那颗 288px 的 Popover 小浮层。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('手机分支选择器底部抽屉', () => {
  it('vite 与 tsconfig 都把 BranchPicker 指向手机实现', () => {
    const vite = read('../../../vite.config.ts')
    expect(vite).toContain("'@fizz/agent-kit/features/chat/BranchPicker': resolve(")
    expect(vite).toContain("'src/app/layout/MobileBranchPicker.tsx'")
    const tsconfig = read('../../../tsconfig.json')
    expect(tsconfig).toContain('"@fizz/agent-kit/features/chat/BranchPicker": ["./src/app/layout/MobileBranchPicker.tsx"]')
  })

  it('手机实现用 Dialog 外壳并把 PickerPanel 切到 drawer 形态', () => {
    const mobile = read('./MobileBranchPicker.tsx')
    expect(mobile).toContain("import { Dialog, DialogTrigger } from '@fizz/ui/dialog'")
    expect(mobile).not.toContain("@fizz/ui/popover")
    expect(mobile).not.toContain('<Popover')
    expect(mobile).toContain('<Dialog\n')
    expect(mobile).toContain('<DialogTrigger asChild>')
    expect(mobile).toContain('<PickerPanel\n          drawer')
    expect(mobile).toContain("drawerTitle={detail ? detail.name : tr('选择分支')}")
    // 共享业务行为仍在：搜索 / 新建 / 二级操作 / 删除确认
    expect(mobile).toContain('BranchVirtualList')
    expect(mobile).toContain("tr('新建分支…')")
    expect(mobile).toContain('<AlertDialog')
  })
})
