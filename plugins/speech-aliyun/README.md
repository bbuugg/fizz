# 阿里云语音识别插件（Fizz）

通过阿里云智能语音交互（ISI）实时语音识别 Node.js SDK（`alibabacloud-nls`）为 Fizz 提供流式语音转写：边说边出中间结果，停止录音后返回整段文本。

## 安装

把整个 `speech-aliyun` 目录（或它的 zip 压缩包）通过 Fizz 的「设置 → 插件 → 安装插件 / 安装压缩包」安装即可。插件根目录的 `package.json` 声明了 `alibabacloud-nls` 依赖（`dependencies`），安装时宿主会自动装进本插件目录的 `node_modules`。

## 配置

在「设置 → 插件 → 阿里云语音识别」里填写：

| 设置项 | 说明 |
| --- | --- |
| `AppKey` | 智能语音交互控制台「全部项目」里的项目 Appkey |
| `AccessKey ID` / `AccessKey Secret` | 推荐：插件自动调用 `CreateToken` 获取并续期 Token；RAM 子账号授予 `AliyunNLSSpeechServiceAccess` 即可 |
| `临时 Token` | 可选，仅调试用：控制台获取的 Token，有有效期且不会自动刷新；填了优先使用 |
| `网关地址` | 默认上海 `wss://nls-gateway.cn-shanghai.aliyuncs.com/ws/v1`，其他地域按需修改 |
| `定制词表 ID` | 可选，对应 `vocabulary_id` |
| `标点预测` / `数字智能转换` / `实时中间结果` | 开关，默认全开 |

## 文件

- `plugin.json`：Fizz 插件清单（id `speech-aliyun`，provider id `aliyun`）
- `package.json`：npm 依赖声明（`alibabacloud-nls`）
- `index.ts`：服务端实现（`ctx.speech.register` + `CreateToken` POP 签名与缓存）
- `index.test.ts`：单测（mock SDK 与 `fetch`）
- `alibabacloud-nls.d.ts`：SDK 的最小类型声明
