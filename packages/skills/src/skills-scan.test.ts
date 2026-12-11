/**
 * 防回归：`parseSkillDoc` 是技能清单与设置页预览**共用**的解析口径。
 *
 * 以前只认单行 `key: value`，于是 `description: >` 这种块标量会把描述解析成一个 `>`、
 * 长句折行会被整段丢掉 —— 预览弹窗里看到的就是「name: xxx description: …」一大段，
 * 或者描述只剩半句。这里把三种写法各钉一条用例。
 */
import { describe, expect, it } from 'vitest'
import { parseSkillDoc } from './skills-scan'

describe('parseSkillDoc', () => {
  it('单行 frontmatter：name / description 单独取出，正文不含 frontmatter', () => {
    const doc = parseSkillDoc('---\nname: demo\ndescription: 演示技能\n---\n\n# Demo\n\n正文\n')
    expect(doc).toEqual({ name: 'demo', description: '演示技能', body: '# Demo\n\n正文' })
  })

  it('带引号的值去掉引号', () => {
    const doc = parseSkillDoc('---\nname: "demo"\ndescription: \'quoted\'\n---\nbody')
    expect(doc.name).toBe('demo')
    expect(doc.description).toBe('quoted')
  })

  it('CRLF 与 BOM 不影响解析', () => {
    const doc = parseSkillDoc('\uFEFF---\r\nname: demo\r\ndescription: 演示\r\n---\r\n\r\n# Demo\r\n')
    expect(doc).toEqual({ name: 'demo', description: '演示', body: '# Demo' })
  })

  it('块标量 `>` 折成一行，`|` 保留换行', () => {
    const folded = parseSkillDoc('---\nname: a\ndescription: >\n  第一行\n  第二行\n---\nbody')
    expect(folded.description).toBe('第一行 第二行')
    const literal = parseSkillDoc('---\nname: a\ndescription: |\n  第一行\n  第二行\n---\nbody')
    expect(literal.description).toBe('第一行\n第二行')
  })

  it('普通标量的缩进续行接成一句', () => {
    const doc = parseSkillDoc('---\nname: a\ndescription: 第一句。\n  第二句。\n---\nbody')
    expect(doc.description).toBe('第一句。 第二句。')
  })

  it('嵌套映射的子项不当成顶层键', () => {
    const doc = parseSkillDoc('---\nname: a\nmetadata:\n  author: someone\n---\nbody')
    expect(doc.name).toBe('a')
    expect(doc.description).toBeUndefined()
  })

  it('没有 frontmatter / 没有闭合标记时整段都是正文', () => {
    expect(parseSkillDoc('# 直接是正文\n')).toEqual({ body: '# 直接是正文\n' })
    expect(parseSkillDoc('---\nname: a\n# 少了收尾的 ---\n')).toEqual({
      body: '---\nname: a\n# 少了收尾的 ---\n'
    })
  })
})
