/**
 * 文件标签「无感刷新」的纯判据与刷新入口防回归。
 *
 * 防的回归：点标签上的刷新按钮时先置 loading / mediaLoading，把正文清空或换成转圈占位，
 * 读完再换回来 —— 用户看到的就是「闪一下」。刷新必须旧内容留在屏幕上原地替换，
 * 内容没变时连 state 都不动。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { planFileReload, preloadImage, type FileRefreshView } from './file-refresh'

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

const clean = (over: Partial<FileRefreshView> = {}): FileRefreshView => ({
  content: 'same',
  savedContent: 'same',
  loading: false,
  error: null,
  ...over
})

describe('文件刷新结果写回判据', () => {
  it('读取失败不能把旧内容当作已保存的空文件覆盖', () => {
    expect(planFileReload(clean(), null)).toEqual({ kind: 'read-error' })
    expect(planFileReload(clean(), '').kind).toBe('apply')
  })
  it('内容没变且状态干净 → noop，一个字段都不动（预览 / iframe 不重挂）', () => {
    expect(planFileReload(clean(), 'same')).toEqual({ kind: 'noop' })
  })

  it('内容变了 → 原地替换 content / savedContent，并清掉 loading / error', () => {
    expect(planFileReload(clean(), 'next')).toEqual({
      kind: 'apply',
      patch: { content: 'next', savedContent: 'next', loading: false, error: null }
    })
  })

  it('之前报错 / 还在加载 → 即使内容相同也要写回（把错误页 / 占位清掉）', () => {
    expect(planFileReload(clean({ content: '', savedContent: '', error: 'boom' }), '')).toEqual({
      kind: 'apply',
      patch: { content: '', savedContent: '', loading: false, error: null }
    })
    expect(planFileReload(clean({ content: '', savedContent: '', loading: true }), '')).toEqual({
      kind: 'apply',
      patch: { content: '', savedContent: '', loading: false, error: null }
    })
  })

  it('读盘期间用户又编辑了（发起时干净、回来时脏了）→ 保留用户输入，不覆盖', () => {
    expect(planFileReload(clean({ content: 'typed', savedContent: 'same' }), 'disk')).toEqual({
      kind: 'keep-edits'
    })
  })

  it('发起时就是脏标签（用户已确认丢弃并刷新）→ 以盘上内容为准，即使相同也标回干净', () => {
    expect(
      planFileReload(clean({ content: 'typed', savedContent: 'same' }), 'disk', { overwriteDirty: true })
    ).toEqual({
      kind: 'apply',
      patch: { content: 'disk', savedContent: 'disk', loading: false, error: null }
    })
    expect(
      planFileReload(clean({ content: 'same', savedContent: 'old' }), 'same', { overwriteDirty: true })
    ).toEqual({
      kind: 'apply',
      patch: { content: 'same', savedContent: 'same', loading: false, error: null }
    })
  })

  it('确认丢弃后读盘期间用户继续输入 → 保留确认之后的新编辑', () => {
    expect(
      planFileReload(clean({ content: 'typed after confirm', savedContent: 'original' }), 'disk', {
        overwriteDirty: true,
        confirmedContent: 'original edits'
      })
    ).toEqual({ kind: 'keep-edits' })
  })

  it('确认时记录的内容未变化 → 允许丢弃原编辑并刷新', () => {
    expect(
      planFileReload(clean({ content: 'confirmed edits', savedContent: 'original' }), 'disk', {
        overwriteDirty: true,
        confirmedContent: 'confirmed edits'
      })
    ).toEqual({
      kind: 'apply',
      patch: { content: 'disk', savedContent: 'disk', loading: false, error: null }
    })
  })
})

describe('图片预加载', () => {
  it('无 DOM 环境（node 单测）直接放行，不抛错', async () => {
    await expect(preloadImage('blob:demo')).resolves.toBeUndefined()
    await expect(preloadImage('')).resolves.toBeUndefined()
  })
})

describe('刷新入口不再置 loading 占位（防闪烁回归）', () => {
  const slice = (text: string, start: string, end: string): string => {
    const from = text.indexOf(start)
    const to = text.indexOf(end, from)
    expect(from).toBeGreaterThanOrEqual(0)
    expect(to).toBeGreaterThan(from)
    return text.slice(from, to)
  }

  it('文件面板的 reloadTab 静默刷新：不置 loading / mediaLoading，走统一判据与图片预加载', () => {
    const block = slice(source('./FilesPanel.tsx'), 'const reloadTab = async', 'const requestReload')
    expect(block).not.toContain('loading: true')
    expect(block).not.toContain('mediaLoading: true')
    expect(block).toContain('planFileReload(')
    expect(block).toContain('preloadImage(')
  })

  it('主区域文件标签的 reload 同样静默刷新', () => {
    const block = slice(source('./FileDocumentTab.tsx'), 'const reload = async', 'const requestReload')
    expect(block).not.toContain('loading: true')
    expect(block).not.toContain('mediaLoading: true')
    expect(block).toContain('planFileReload(')
    expect(block).toContain('preloadImage(')
  })

  it('两种文件标签确认丢弃后都快照确认时内容，读盘期间新输入不会覆盖', () => {
    expect(source('./FilesPanel.tsx')).toContain('confirmedContent')
    expect(source('./FileDocumentTab.tsx')).toContain('confirmedContent')
    expect(source('./file-refresh.ts')).toContain('tab.content !== opts.confirmedContent')
  })
})
