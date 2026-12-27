/**
 * 防回归：插件词典按命名空间隔离（只查本插件 messages，不碰宿主字典）。
 * - 界面翻译缺英文回落中文、再缺回落 key，支持 {name} 插值；
 * - 清单静态文案缺翻译回落清单原字段，全缺返回空串；
 * - 设置项本地化按 settings.<id>.* 点路径取译文且不丢其它字段。
 */
import { describe, expect, it } from 'vitest'
import {
  createPluginTranslator,
  localizePluginDataTransfer,
  localizePluginSettings,
  localizePluginText
} from './plugin-i18n'

const messages = {
  zh: { 'empty.title': '打开一个 {what}', 'only.zh': '仅中文' },
  en: { 'empty.title': 'Open a {what}' }
}

describe('createPluginTranslator', () => {
  it('按当前语言取本插件词条并插值；缺英文回落中文；全缺返回 key', () => {
    const en = createPluginTranslator(messages, 'en')
    expect(en('empty.title', { what: 'PDF' })).toBe('Open a PDF')
    expect(en('only.zh')).toBe('仅中文')
    expect(en('missing.key')).toBe('missing.key')
    const zh = createPluginTranslator(messages, 'zh')
    expect(zh('empty.title', { what: 'PDF' })).toBe('打开一个 PDF')
  })

  it('没有词典时退化为 key 本身（不查宿主字典）', () => {
    expect(createPluginTranslator(undefined, 'en')('保存')).toBe('保存')
  })
})

describe('localizePluginText', () => {
  const i18n = {
    zh: { name: '中文名' },
    en: { name: 'English Name', description: 'Desc' }
  }

  it('当前语言优先，其次 zh，再次 fallback；全缺返回空串', () => {
    expect(localizePluginText(i18n, 'en', 'name', '回退')).toBe('English Name')
    expect(localizePluginText(i18n, 'en', 'description', '回退')).toBe('Desc')
    expect(localizePluginText(i18n, 'en', 'surface.x.title', '面标题')).toBe('面标题')
    expect(localizePluginText(i18n, 'zh', 'name', '回退')).toBe('中文名')
    expect(localizePluginText(i18n, 'en', 'absent')).toBe('')
    expect(localizePluginText(undefined, 'en', 'name', '原名')).toBe('原名')
  })
})

describe('localizePluginSettings', () => {
  const settings = [
    {
      id: 'mode',
      title: '模式',
      description: '说明',
      section: '常规',
      options: [{ label: '自动', value: 'auto' }, { label: '手动', value: 'manual' }]
    },
    { id: 'plain', title: '纯标题' }
  ]

  it('按 settings.<id>.* 路径本地化并保留未知字段；无词典返回原引用', () => {
    const i18n = {
      en: {
        'settings.mode.title': 'Mode',
        'settings.mode.description': 'Desc',
        'settings.mode.section': 'General',
        'settings.mode.options.auto': 'Auto'
      }
    }
    const localized = localizePluginSettings(settings, i18n, 'en')
    expect(localized[0]).toMatchObject({
      title: 'Mode',
      description: 'Desc',
      section: 'General',
      options: [
        { label: 'Auto', value: 'auto' },
        { label: '手动', value: 'manual' }
      ]
    })
    expect(localized[1]).toEqual({ id: 'plain', title: '纯标题' })
    expect(localizePluginSettings(settings, undefined, 'en')).toBe(settings)
  })
})


describe('localizePluginDataTransfer', () => {
  it('按 dataTransfer.<id>.* 本地化标题与说明，缺翻译回落声明原文', () => {
    const declarations = [
      { id: 'items', title: '条目', description: '原说明', direction: 'both' as const },
      { id: 'logs', title: '日志', direction: 'export' as const }
    ]
    const i18n = {
      en: {
        'dataTransfer.items.title': 'Items',
        'dataTransfer.items.description': 'Translated description',
        'dataTransfer.logs.title': 'Logs'
      }
    }
    expect(localizePluginDataTransfer(declarations, i18n, 'en')).toEqual([
      { id: 'items', title: 'Items', description: 'Translated description', direction: 'both' },
      { id: 'logs', title: 'Logs', direction: 'export' }
    ])
    expect(localizePluginDataTransfer(declarations, undefined, 'en')).toEqual(declarations)
  })
})
