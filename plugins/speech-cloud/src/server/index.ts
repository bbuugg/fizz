/** 云端语音识别统一入口；三家配置与 provider 独立，不迁移旧插件配置。 */
import aliyun from './aliyun'
import baidu from './baidu'
import tencent from './tencent'
import { messages as aliyunMessages } from '../locales/aliyun'
import { messages as baiduMessages } from '../locales/baidu'
import { messages as tencentMessages } from '../locales/tencent'

type PluginContext = Parameters<typeof aliyun.apply>[0]
  & Parameters<typeof baidu.apply>[0]
  & Parameters<typeof tencent.apply>[0]

type CloudConfig = Record<string, unknown>

/** 设置值仍用宿主支持的平铺键存储，仅在交给适配器时去掉厂商前缀。 */
function providerConfig(config: CloudConfig, provider: string): CloudConfig {
  const prefix = `${provider}.`
  return Object.fromEntries(
    Object.entries(config)
      .filter(([key]) => key.startsWith(prefix) && key !== `${prefix}enabled`)
      .map(([key, value]) => [key.slice(prefix.length), value])
  )
}

/** 三家原来都有 provider.name / test.ok 等键，合并后必须加命名空间并一次性提供词典。 */
function namespace(provider: string, dictionary: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(dictionary).map(([key, value]) => [`${provider}.${key}`, value]))
}

const messages = {
  zh: {
    ...namespace('aliyun', aliyunMessages.zh),
    ...namespace('baidu', baiduMessages.zh),
    ...namespace('tencent', tencentMessages.zh)
  },
  en: {
    ...namespace('aliyun', aliyunMessages.en),
    ...namespace('baidu', baiduMessages.en),
    ...namespace('tencent', tencentMessages.en)
  }
}

export default {
  name: '云端语音识别',
  inject: [],

  apply(ctx: PluginContext, config: CloudConfig = {}) {
    if (ctx.has?.('i18n')) ctx.i18n?.provide(messages)
    // SDK 在适配器实际发起识别时加载；一家的缺省凭据不影响另外两家。
    if (config['aliyun.enabled'] === true) aliyun.apply(ctx, providerConfig(config, 'aliyun'))
    if (config['baidu.enabled'] === true) baidu.apply(ctx, providerConfig(config, 'baidu'))
    if (config['tencent.enabled'] === true) tencent.apply(ctx, providerConfig(config, 'tencent'))
  }
}
