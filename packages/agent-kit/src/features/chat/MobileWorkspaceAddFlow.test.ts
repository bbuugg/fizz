/** 防回归：手机版新建工作区不走命令面板，工作区选择器用抽屉，远端流程用主机抽屉 + 目录抽屉。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('手机版新建工作区流程', () => {
  it('共享流程用动作抽屉、远端主机列表与 ServerDirPicker 抽屉', () => {
    const source = read('./MobileWorkspaceAddFlow.tsx')
    expect(source).toContain('<ActionDrawer')
    expect(source).toContain('flow.remoteHosts')
    expect(source).toContain('<ServerDirPicker')
    expect(source).toContain('flow.addRemoteWorkspace')
  })

  it('新建对话里的工作区入口在手机端打开动作抽屉，不走命令面板', () => {
    const source = read('./WorkspaceSelect.tsx')
    expect(source).toContain('<MobileWorkspaceAddFlow')
    expect(source).toContain('isMobile')
    expect(source).toContain('() => setAddOpen(true)')
  })

  it('手机首页添加项目也使用共享流程，不再把远端入口转给命令面板', () => {
    const shell = read('../../../../../apps/mobile/src/app/app-shell.tsx')
    const homeBar = read('../../../../../apps/mobile/src/app/layout/MobileHomeBar.tsx')
    expect(shell).toContain('<MobileWorkspaceAddFlow')
    expect(shell).not.toContain('homeWorkspaceAdd')
    expect(shell).not.toContain('requestCommandPalette("new-workspace")')
    expect(homeBar).not.toContain('ActionDrawer')
    expect(homeBar).toContain('onOpenAdd')
  })
})
