# 添加界面语言

程序库和播放器共用这里的界面语言。简体中文和英语随加载器内置；繁體中文、日本語、한국어、Español、Português (Brasil)、Français、Deutsch、Italiano、Русский、Türkçe、العربية、हिन्दी、Bahasa Indonesia、ไทย、Tiếng Việt 按选择加载。跟随系统时，`zh-Hant`、香港、澳门和台湾的中文偏好匹配繁体包，显式简体脚本仍匹配简体。

增加新语言不必改 JS：

1. 复制 `en.json` 为 `xx.json`（`xx` 为语言代码，如 `ja`、`zh-TW`）。
2. 翻译 JSON 里的字符串；**不要改键名**。
3. 在 `manifest.json` 的 `languages` 数组追加一项：

```json
{ "code": "ja", "name": "日本語", "file": "ja.json" }
```

刷新页面后，设置里的「界面语言」会出现新选项。

也可在设置页用「导入语言包」加载同样格式的 JSON（会存到本机，不写仓库）：

```json
{
  "code": "ja",
  "name": "日本語",
  "strings": {
    "nav.games": "ゲーム"
  }
}
```

随发布的语言包须覆盖 `en.json` 的全部键，并保留 `{name}`、`{size}` 等占位符以及原文换行。运行 `npm run startup:test` 检查语言包格式，运行 `npm run player:test` 检查切换和分享页面偏好。用户自行导入的语言包可以只包含部分键，缺项会回退到英语，再回退到简体中文。游戏中的文字、游戏资源和原始运行日志不在界面翻译范围内。
