/**
 * 防回归：`AppShell` 的快捷键 hook 会读取面板注册表，因此注册表 Provider 必须包住外壳，
 * 不能只包 `AppRoutes` / `PanelView`。检查两端 JSX 结构，避免遗漏 mobile 的独立入口。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const appEntries = [
  ['web / desktop', fileURLToPath(new URL('./App.tsx', import.meta.url))],
  ['mobile', fileURLToPath(new URL('../../../../apps/mobile/src/app/App.tsx', import.meta.url))],
] as const

describe('应用面板注册表层级', () => {
  it.each(appEntries)('%s 的 AppShell 位于 FeaturePanelProvider 内', (_platform, filePath) => {
    const source = readFileSync(filePath, 'utf8')
    expect(source).toMatch(
      /<FeaturePanelProvider\b[^>]*>\s*<AppShell\b[^>]*>[\s\S]*?<AppRoutes\s*\/>[\s\S]*?<\/AppShell>\s*<\/FeaturePanelProvider>/,
    )
  })
})
