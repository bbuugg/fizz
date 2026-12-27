# 云端语音识别

一个插件提供三个独立的语音识别服务：阿里云、百度、腾讯云。支持同时配置与启用，实际使用的服务在 Fizz 的语音识别设置中选择，不自动跨厂商切换。

## 安装与配置

通过插件库安装，或将整个 `speech-cloud` 目录 / zip 压缩包导入 Fizz。宿主根据 `package.json` 安装阿里云与腾讯云 SDK；百度适配器使用 Node 内置 `fetch`。

在插件设置中进入相应分组，填写凭据并打开该组的启用开关（默认均关闭）：

| 分组 | 必要凭据 | 能力 |
| --- | --- | --- |
| 阿里云 | AppKey + AccessKey ID / Secret，或 AppKey + 临时 Token | 流式识别、中间结果，单次最长 300 秒 |
| 百度 | API Key + Secret Key | 整段识别，单次最长 60 秒 |
| 腾讯云 | SecretId + SecretKey | 整段识别、热词，单次最长 60 秒 |

阿里云临时 Token 优先于 AccessKey，过期后需手动更换；正式使用推荐 AccessKey 自动换取 Token。其他参数的含义、控制台入口与权限建议见各设置项说明。

启用的厂商会独立出现在语音识别服务列表中；凭据缺失只影响对应厂商。连接测试沿用各厂商的实现：百度仅获取 OAuth Token；阿里云与腾讯云会提交静音音频，可能产生服务用量。

所有配置只从设置页读取，不使用环境变量。标记为密钥的字段由宿主加密存储，保存后不向浏览器回传明文。

## 配置结构

设置按 `section` 分为「阿里云」「百度」「腾讯云」三组，使用宿主现有设置页，无额外客户端 bundle。

配置键使用厂商前缀，例如 `aliyun.enabled`、`aliyun.appKey`、`baidu.secretKey`、`tencent.secretKey`。这些是平铺键，而不是嵌套对象；三家的配置互不读取。

插件 ID 为 `speech-cloud`，插件内 provider ID 分别为 `aliyun`、`baidu`、`tencent`；宿主完整服务 ID 为 `plugin:speech-cloud:<provider>`。阿里云与腾讯云 SDK 仅在实际识别 / 连接测试时加载。

本插件替代原来的三个独立云识别插件，**不兼容或迁移旧插件配置与服务选择**。使用新插件后需要重新配置，并停用 / 卸载已安装的旧插件，避免服务重复出现。本地识别 `speech-local` 不受影响。

## 源码

- `src/server/index.ts`：分发带前缀的配置、注册启用的厂商、统一提供命名空间隔离的词典。
- `src/server/{aliyun,baidu,tencent}.ts`：各厂商认证、连接测试与识别会话。
- `src/locales/{aliyun,baidu,tencent}/`：各厂商中英文词典。
- `plugin.json`：设置分组、默认值与静态文案。

测试命令（仓库根目录）：

```bash
npx vitest run plugins/speech-cloud/src/server
```
