/** 防回归：关闭时保留弹窗现场；名称默认跟随 id、可单独保存，取消不落库。仅测状态与 JSX，不模拟浏览器动画。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { Dialog, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Button } from '@fizz/ui/button'
import { NumberField } from '@fizz/ui/number-field'
import { Switch } from '@fizz/ui/switch'
import { Select } from '@fizz/ui/select'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { ModelPicker } from '@fizz/agent-kit/features/chat/ModelPicker'
import { ModelsTab } from './ModelsTab'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
const navigation = vi.hoisted(() => ({
  stack: [] as Array<{ subpage: string; params?: Record<string, string>; title: string }>,
  tabs: [] as string[]
}))
const pluginSettings = vi.hoisted(() => ({ openPluginSettingsPage: vi.fn() }))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial
    return [hooks.values[index], (next: unknown) => {
      hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next
    }]
  },
  useRef: (current: unknown) => ({ current }),
  useId: () => 'models-test',
  useEffect: () => {},
}))
vi.mock('./navigation', () => ({
  SettingsInlineSubpageHeader: ({ right }: { right?: ReactNode }) => right ?? null,
  SettingsPageHeaderPortal: () => null,
  useSettingsNavigation: () => ({
    openTab: (tab: string) => {
      navigation.tabs.push(tab)
    },
    openSubpage: (subpage: string, target: { title: string; params?: Record<string, string> }) => {
      navigation.stack.push({ subpage, params: target.params, title: target.title })
    },
    back: () => {
      navigation.stack.pop()
    },
    stacked: false,
    platform: 'desktop'
  })
}))
vi.mock('@fizz/agent-kit/shared/lib/language', () => ({
  useT: () => (text: string, vars?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? `{${key}}`)),
}))
vi.mock('@fizz/agent-kit/features/plugins/plugin-settings-opener', () => pluginSettings)

type Element = ReactElement<Record<string, unknown>>
function elements(node: ReactNode): Element[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Record<string, unknown>>(child)) return []
    return [
      child,
      ...elements(child.props.children as ReactNode),
      ...elements(child.props.title as ReactNode),
      ...elements(child.props.trailing as ReactNode)
    ]
  })
}
function find(tree: ReactNode, predicate: (element: Element) => boolean): Element {
  const found = elements(tree).find(predicate)
  if (!found) throw new Error('Expected JSX element')
  return found
}
function contents(dialog: Element) {
  return elements(dialog).filter((element) =>
    [DialogTitle, Input, NumberField, Switch, Select].includes(element.type as typeof Input),
  ).map((element) => ({
    type: element.type, value: element.props.value, checked: element.props.checked,
    title: element.type === DialogTitle ? element.props.children : undefined,
  }))
}
function fixture(saved = true) {
  const app = {
    models: [{ id: 'cfg', name: 'Gateway', kind: 'openai', baseURL: 'https://example.invalid',
      models: [{ id: 'test-model', contextWindow: 200_000,
        settings: { toolCall: false, maxOutputTokens: 8_000, apiStyle: 'responses' } }] }],
    acpAgents: [] as AgentApp['acpAgents'],
    conversationTitleModel: null,
    setConversationTitleModel: vi.fn(async () => saved),
    saveModel: vi.fn(async () => saved),
    probeUpstreamModels: vi.fn(async () => ['test-model', 'new-model']),
  } as unknown as AgentApp
  const render = () => {
    hooks.cursor = 0
    const top = navigation.stack[navigation.stack.length - 1]
    return ModelsTab({ app, subpage: top?.subpage, params: top?.params })
  }
  const dialog = (tree: ReactNode, index: number) => elements(tree).filter((el) => el.type === Dialog)[index]
  const click = (label: string) => {
    const button = find(render(), (el) => el.props['aria-label'] === label || el.props.ariaLabel === label)
    ;(button.props.onClick as () => void)()
  }
  /** 根页直接列网关清单，编辑模型 / 拉取等动作都在网关详情页里 */
  const openDetail = () => {
    click('进入 Gateway')
  }
  const submit = async (index: number) => {
    const form = find(dialog(render(), index), (el) => el.type === 'form')
    ;(form.props.onSubmit as (event: { preventDefault: () => void }) => void)({ preventDefault() {} })
    await vi.waitFor(() => expect(app.saveModel).toHaveBeenCalledOnce())
    await Promise.resolve()
  }
  return { app, render, dialog, click, openDetail, submit }
}

beforeEach(() => {
  hooks.values = []
  hooks.cursor = 0
  navigation.stack = []
  navigation.tabs = []
  pluginSettings.openPluginSettingsPage.mockReset()
})

describe('插件注册的模型跳转', () => {
  const pluginModel = {
    id: 'plugin:meet:main',
    model: '',
    createdAt: 1,
    updatedAt: 1,
    name: '会议模型',
    kind: 'openai',
    models: [],
    hasApiKey: false,
    readOnly: true,
    source: 'plugin',
    sourceName: '视频会议',
    pluginId: 'meet'
  } satisfies AgentApp['models'][number]

  it('点击插件注册的模型直接打开对应插件的设置详情页', () => {
    const f = fixture()
    f.app.models.push(pluginModel)
    f.click('打开插件设置查看 会议模型')
    expect(pluginSettings.openPluginSettingsPage).toHaveBeenCalledWith('meet', '视频会议')
    expect(navigation.tabs).toEqual([])
  })

  it('缺来源插件 id 时退回插件列表', () => {
    const f = fixture()
    f.app.models.push({ ...pluginModel, pluginId: undefined })
    f.click('打开插件设置查看 会议模型')
    expect(pluginSettings.openPluginSettingsPage).not.toHaveBeenCalled()
    expect(navigation.tabs).toEqual(['plugins'])
  })
})

describe('模型名称编辑', () => {
  function change(input: Element, value: string): void {
    ;(input.props.onChange as (event: { target: { value: string } }) => void)({ target: { value } })
  }

  it('模型名称字段显示在模型 id 字段上方', () => {
    const f = fixture()
    f.openDetail()
    f.click('编辑模型 test-model')
    const labels = elements(f.dialog(f.render(), 1))
      .filter((el) => el.type === 'label')
      .map((el) => el.props.htmlFor)
    expect(labels.indexOf('models-test-model-name')).toBeLessThan(
      labels.indexOf('models-test-model-id')
    )
  })

  it('名称默认随 id，用户改名后保存不影响调用 id 和能力', async () => {
    const f = fixture()
    f.openDetail()
    f.click('编辑模型 test-model')
    const input = (name: string) => find(f.dialog(f.render(), 1), (el) => el.type === Input && el.props.name === name)
    expect(input('modelName').props.value).toBe('test-model')
    change(input('modelId'), 'next-model')
    expect(input('modelName').props.value).toBe('next-model')
    change(input('modelName'), ' 主力模型 ')
    await f.submit(1)
    expect(f.app.saveModel).toHaveBeenCalledWith(expect.objectContaining({
      models: [expect.objectContaining({ id: 'next-model', name: '主力模型', contextWindow: 200_000,
        settings: expect.objectContaining({ toolCall: false, apiStyle: 'responses' }) })]
    }))
  })

  it('编辑已有名称时预填，留空保存恢复为 id', async () => {
    const f = fixture()
    f.app.models[0].models[0].name = '原名称'
    f.openDetail()
    f.click('编辑模型 test-model')
    const input = find(f.dialog(f.render(), 1), (el) => el.type === Input && el.props.name === 'modelName')
    expect(input.props.value).toBe('原名称')
    change(input, ' ')
    await f.submit(1)
    expect(f.app.saveModel).toHaveBeenCalledWith(expect.objectContaining({
      models: [expect.objectContaining({ id: 'test-model', name: 'test-model' })]
    }))
  })

  it('拉取时只修改已有模型名称也可以保存，不丢窗口和设置', async () => {
    const f = fixture()
    f.app.models[0].models[0].name = '原名称'
    f.openDetail()
    f.click('从远端拉取 Gateway 的模型')
    const nameInput = () => find(f.dialog(f.render(), 2),
      (el) => el.type === Input && el.props.name === 'modelName:test-model')
    await vi.waitFor(() => expect(nameInput().props.value).toBe('原名称'))
    change(nameInput(), '拉取时改名')
    const save = find(f.dialog(f.render(), 2), (el) => el.type === Button && el.props.children === '保存')
    expect(save.props.disabled).toBe(false)
    ;(save.props.onClick as () => void)()
    await vi.waitFor(() => expect(f.app.saveModel).toHaveBeenCalledWith(expect.objectContaining({
      models: [expect.objectContaining({ id: 'test-model', name: '拉取时改名', contextWindow: 200_000,
        settings: expect.objectContaining({ toolCall: false }) })]
    })))
  })

  it('拉取时勾选的新模型默认用 id，取消关闭不保存名称草稿', async () => {
    const f = fixture()
    f.openDetail()
    f.click('从远端拉取 Gateway 的模型')
    const picker = () => f.dialog(f.render(), 2)
    const nameInput = () => find(picker(), (el) => el.type === Input && el.props.name === 'modelName:new-model')
    await vi.waitFor(() => expect(nameInput().props.value).toBe('new-model'))
    expect(nameInput().props.disabled).toBe(true)
    const check = find(picker(), (el) => el.props.role === 'checkbox' &&
      elements(el).some((child) => child.props.children === 'new-model'))
    ;(check.props.onClick as () => void)()
    expect(nameInput().props.disabled).toBe(false)
    change(nameInput(), '新名称')
    ;(picker().props.onOpenChange as (open: boolean) => void)(false)
    expect(f.app.saveModel).not.toHaveBeenCalled()
    f.click('从远端拉取 Gateway 的模型')
    await vi.waitFor(() => expect(nameInput().props.value).toBe('new-model'))
  })
})

describe('模型弹窗离场内容稳定', () => {
  it('模型保存成功只关闭，不在退出期间切成新增标题或移除接口风格字段', async () => {
    const f = fixture()
    f.openDetail()
    f.click('编辑模型 test-model')
    const before = f.dialog(f.render(), 1)
    expect(before.props.open).toBe(true)
    await f.submit(1)
    const after = f.dialog(f.render(), 1)
    expect(after.props.open).toBe(false)
    expect(contents(after)).toEqual(contents(before))
    f.click('编辑模型 test-model')
    expect(f.dialog(f.render(), 1).props.open).toBe(true)
  })

  it('取消关闭也保留内容；下一次新增重新初始化，而不是沿用编辑值', () => {
    const f = fixture()
    f.openDetail()
    f.click('编辑模型 test-model')
    const before = f.dialog(f.render(), 1)
    ;(before.props.onOpenChange as (open: boolean) => void)(false)
    const after = f.dialog(f.render(), 1)
    expect(after.props.open).toBe(false)
    expect(contents(after)).toEqual(contents(before))
    f.click('添加模型')
    const added = f.dialog(f.render(), 1)
    expect(added.props.open).toBe(true)
    expect(find(added, (el) => el.type === DialogTitle).props.children).toBe('添加模型')
    expect(find(added, (el) => el.type === Input).props.value).toBe('')
  })

  it('保存失败保持弹窗打开和原表单', async () => {
    const f = fixture(false)
    f.openDetail()
    f.click('编辑模型 test-model')
    const before = f.dialog(f.render(), 1)
    await f.submit(1)
    const after = f.dialog(f.render(), 1)
    expect(after.props.open).toBe(true)
    expect(contents(after)).toEqual(contents(before))
  })

  it('网关配置保存时同样保留标题、类型和表单内容', async () => {
    const f = fixture()
    f.openDetail()
    f.click('编辑 Gateway 的网关设置')
    const before = f.dialog(f.render(), 0)
    await f.submit(0)
    const after = f.dialog(f.render(), 0)
    expect(after.props.open).toBe(false)
    expect(contents(after)).toEqual(contents(before))
  })
})

describe('会话标题生成模型复用模型选择器', () => {
  const codex = { id: 'codex', name: 'Codex', models: [{ value: 'm1', name: 'Model 1' }] } as AgentApp['acpAgents'][number]

  it('复用 ModelPicker，支持选 ACP 模型并保存 acpModelId', async () => {
    const f = fixture()
    f.app.acpAgents = [codex]
    const picker = find(f.render(), (el) => el.type === ModelPicker)
    expect(picker.props.acpAgents).toEqual([codex])
    expect(picker.props.onClear).toBeTypeOf('function')
    ;(picker.props.onChange as (target: unknown) => void)({
      backend: 'acp',
      configId: 'codex',
      modelId: 'm1'
    })
    await vi.waitFor(() =>
      expect(f.app.setConversationTitleModel).toHaveBeenCalledWith({ acpAgentId: 'codex', acpModelId: 'm1' })
    )
  })

  it('已保存 ACP 模型时回填对应目标，清空时传 null', async () => {
    const f = fixture()
    f.app.acpAgents = [codex]
    f.app.conversationTitleModel = { acpAgentId: 'codex', acpModelId: 'm1' }
    const picker = find(f.render(), (el) => el.type === ModelPicker)
    expect(picker.props.value).toEqual({ backend: 'acp', configId: 'codex', modelId: 'm1' })
    ;(picker.props.onClear as () => void)()
    await vi.waitFor(() => expect(f.app.setConversationTitleModel).toHaveBeenCalledWith(null))
  })
})
