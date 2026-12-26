/**
 * 防回归：服务端 `ctx.i18n` 只查本插件登记的词典（命名空间隔离），
 * 语言优先取调用期上下文，无调用期时回落 `ctx.locale` 的宿主当前语言。
 */
import { describe, expect, it } from 'vitest'
import { createAppContext } from '../context'
import { withPluginCallContext } from '../call-context'
import { I18nService } from './i18n'
import { LocaleService } from './locale'

const messages = {
  zh: { greeting: '你好 {name}', onlyZh: '仅中文' },
  en: { greeting: 'Hello {name}' }
}

function makeCtx(language?: () => 'zh' | 'en') {
  const ctx = createAppContext('i18n-test')
  if (language) ctx.set('locale', new LocaleService(ctx, language))
  const i18n = new I18nService(ctx)
  ctx.set('i18n', i18n)
  i18n.provide(messages)
  return ctx
}

describe('I18nService', () => {
  it('调用期语言优先，缺英文回落中文，再缺返回 key；不查宿主字典', () => {
    const ctx = makeCtx(() => 'zh')
    const i18n = ctx.i18n
    expect(withPluginCallContext({ language: 'en' }, () => i18n.t('greeting', { name: 'Fizz' }))).toBe(
      'Hello Fizz'
    )
    expect(withPluginCallContext({ language: 'en' }, () => i18n.t('onlyZh'))).toBe('仅中文')
    expect(withPluginCallContext({ language: 'en' }, () => i18n.t('missing.key'))).toBe('missing.key')
    expect(i18n.t('greeting', { name: 'Fizz' })).toBe('你好 Fizz')
  })

  it('无调用期上下文时回落 ctx.locale（长驻 runtime 的宿主当前语言 getter）', () => {
    const ctx = makeCtx(() => 'en')
    expect(ctx.i18n.language).toBe('en')
    expect(ctx.i18n.t('greeting', { name: 'Fizz' })).toBe('Hello Fizz')
  })

  it('未 provide 词典时 t 原样返回 key', () => {
    const ctx = createAppContext('i18n-empty')
    const i18n = new I18nService(ctx)
    ctx.set('i18n', i18n)
    expect(i18n.t('anything')).toBe('anything')
  })
})
