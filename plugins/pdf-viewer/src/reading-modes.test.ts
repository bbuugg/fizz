/** 防回归：阅读模式双语文案与随包更新版本保持一致。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { zh } from './locales/zh'
import { en } from './locales/en'

const json = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))

describe('PDF reading modes distribution', () => {
  it('ships a newer manifest with matching package and lock versions', () => {
    const manifest = json('../plugin.json')
    const pkg = json('../package.json')
    const lock = json('../package-lock.json')
    expect(manifest.version).toBe('1.1.1')
    expect(pkg.version).toBe(manifest.version)
    expect(lock.version).toBe(manifest.version)
    expect(lock.packages[''].version).toBe(manifest.version)
  })
  it('keeps mode names and reading-region labels translated', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    for (const key of ['toolbar.single', 'toolbar.continuous', 'toolbar.switchMode', 'toolbar.document'] as const) {
      expect(zh[key]).toBeTruthy()
      expect(en[key]).toBeTruthy()
    }
  })
})
