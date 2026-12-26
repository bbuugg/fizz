/** 切标签只能换可见状态，文件/diff 的 key 和正文组件不能更换；只给可见文件下发行定位。 */
import { Children, type ReactElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { OpenTab, DiffTab } from './files-panel-types'
import { FilesPanelBodies } from './FilesPanelBodies'

vi.mock('./FilesPanelFileBody', () => ({ FilesPanelFileBody: () => null }))

const file = (path: string): OpenTab => ({ path, kind: null, viewMode: 'edit', content: 'text', savedContent: 'text', loading: false, saving: false, mediaLoading: false, mediaUrl: null, error: null })
const files = [file('a.ts'), file('b.json')]
const diff: DiffTab = { key: 'diff-a', path: 'a.ts', staged: false, deleted: false, hunks: [], diffText: '', loading: false, error: null }
const reveal = { line: 20, query: 'text', nonce: 1 }

function render(activeFilePath: string | null, activeDiffKey: string | null = null, items = files) {
  const onChange = vi.fn()
  const root = FilesPanelBodies({ files: items, diffs: [diff], activeFilePath, activeDiffKey, panelError: null,
    wordWrap: 'on', lineNumbers: true, reveal, onChange, onZoom: vi.fn() })
  const slots = Children.toArray(root.props.children) as ReactElement<{ inert: boolean; 'aria-hidden': boolean; className: string; children: ReactElement<{ reveal?: unknown; onChange: (value: string) => void }> }>[]
  return { slots, onChange }
}

describe('文件标签正文现场', () => {
  it('A→B→diff 时所有正文仍在，身份 key 和类型不变', () => {
    const a = render('a.ts').slots
    const b = render('b.json').slots
    const d = render(null, diff.key).slots
    expect(a).toHaveLength(3)
    expect(b.map((slot) => slot.key)).toEqual(a.map((slot) => slot.key))
    expect(d.map((slot) => slot.key)).toEqual(a.map((slot) => slot.key))
    expect(a[0].props.inert).toBe(false)
    expect(b[0].props.inert).toBe(true)
    expect(b[0].props.className).toContain('invisible')
    expect(b[0].props.className).not.toMatch(/\bhidden\b/)
    expect(b[0].props.children.type).toBe(a[0].props.children.type)
    expect(d[2].props.inert).toBe(false)
  })
  it('隐藏的正文不消费 reveal，编辑事件只写对应文件，不写当前焦点文件', () => {
    const { slots, onChange } = render('a.ts')
    expect(slots[0].props.children.props.reveal).toBe(reveal)
    expect(slots[1].props.children.props.reveal).toBeUndefined()
    slots[1].props.children.props.onChange('changed')
    expect(onChange).toHaveBeenCalledWith('b.json', 'changed')
  })
  it('关闭才回收正文，同一路径的文件与 diff 不会身份碰撞', () => {
    const before = render('a.ts').slots
    const after = render('a.ts', null, files.slice(0, 1)).slots
    expect(new Set(before.map((slot) => slot.key)).size).toBe(3)
    expect(after).toHaveLength(2)
    expect(after.map((slot) => slot.key)).toEqual([before[0].key, before[2].key])
  })
  it('diff 的编辑入口把所属文件与行号一起传回，不借用当前激活文件', () => {
    const open = vi.fn()
    const root = FilesPanelBodies({ files, diffs: [diff], activeFilePath: 'b.json', activeDiffKey: null,
      panelError: null, wordWrap: 'on', lineNumbers: true, onOpenDiffFile: open, onChange: vi.fn(), onZoom: vi.fn() })
    const slots = Children.toArray(root.props.children) as ReactElement<{ children: ReactElement<{ onOpenInFiles?: (line: number) => void }> }>[]
    expect(slots[0].props.children.props.onOpenInFiles).toBeUndefined()
    slots[2].props.children.props.onOpenInFiles!(37)
    expect(open).toHaveBeenCalledWith(diff, 37)
  })
})
