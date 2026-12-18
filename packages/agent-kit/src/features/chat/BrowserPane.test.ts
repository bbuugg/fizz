/** 防止调试栏与画布共用同级 React key，连续更新时残留多份网页画面。 */
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('keeps the canvas and developer tools distinct for the same active tab', () => {
  const source = readFileSync(new URL('./BrowserPane.tsx', import.meta.url), 'utf8')
  const keys = ['BrowserCanvas', 'BrowserLogs'].map((component) => {
    const key = source.match(new RegExp(`<${component}\\s+key=\\{(.+?)\\}\\s`))?.[1]
    expect(key).toBeDefined()
    return key?.replace(/\b(activeTab|tab)\b/g, '1')
  })
  expect(keys[0]).not.toBe(keys[1])
})
