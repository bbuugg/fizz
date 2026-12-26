/** 防回归：三种动作共用同一表单，非对话动作不依赖模型，授权不预先勾选。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const form = readFileSync(new URL('./TriggerEditDialog.tsx', import.meta.url), 'utf8')
const desktop = readFileSync(new URL('./TriggersPanel.tsx', import.meta.url), 'utf8')
const mobile = readFileSync(new URL('../../../../../apps/mobile/src/app/layout/MobileTriggersPage.tsx', import.meta.url), 'utf8')
const history = readFileSync(new URL('./TriggerRunHistory.tsx', import.meta.url), 'utf8')

describe('automation form', () => {
  it('提供三种动作，命令表单不要求选择模型', () => {
    for (const type of ['conversation', 'command', 'script']) expect(form).toContain(`<SelectItem value="${type}">`)
    expect(form).toContain('if (isConversation && !modelTarget?.configId)')
    expect(form).toContain('const [authorized, setAuthorized] = useState(false)')
    expect(form).toContain('variant="muted"')
    expect(form).toContain('sm:max-w-md')
  })
  it('动作与解释器下拉在首次打开时就有展示标签，不回退为内部 value', () => {
    expect(form).toContain("items={{ conversation: t('开启 AI 对话'), command: t('执行命令'), script: t('执行脚本') }}")
    expect(form).toContain("items={{ bash: 'bash', python: 'python', node: 'node', powershell: 'PowerShell (pwsh)' }}")
  })
  it('两端均提供独立工作区历史入口，规则全部删除也能访问；输出只作文本渲染', () => {
    for (const source of [desktop, mobile]) {
      expect(source).toContain('<WorkspaceTriggerRunHistory api={app.api} workspaces={app.workspaces} />')
      expect(source).toContain('<TriggerRunHistory api={app.api} workspaceId={selected.workspaceId} triggerId={selected.id} />')
    }
    expect(history).toContain('api.getTriggerRunLogs(workspaceId, id, offset)')
    expect(history).toContain('setLogs(old => [...old, ...page.logs].slice(-400))')
    expect(history).not.toContain('dangerouslySetInnerHTML')
    expect(history).not.toContain('window.confirm')
    expect(history).toContain('<InlineDeleteButton')
  })
  it('两端复用动作详情，不给命令显示虚假的对话历史', () => {
    for (const source of [desktop, mobile]) {
      expect(source).toContain('<TriggerActionDetails trigger={selected} />')
      expect(source).toContain("(!selected.action || selected.action.type === 'conversation')")
    }
  })
})
