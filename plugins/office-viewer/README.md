# Office 预览

一个纯前端、只读的 Word / Excel / PowerPoint 轻量预览插件。文件不上传到第三方，不需要 Office、LibreOffice、CDN 或额外 HTTP 服务。

## 使用

在 Fizz **设置 → 插件 → 离线库**中安装并启用「Office 预览」。随后在 SidePanel 文件列表或文件管理器中点击受支持的文件，即在原有预览区域展示，不额外打开插件标签。

也可以从插件列表手动打开预览器，选择本机文件。顶部 header 集中文件名、Excel 工作表切换、Excel／PPT 翻页和原文件下载，不显示常驻说明行或下边框。

离线库与已安装插件是独立副本；更新库中的构建产物后，需要更新／重新安装已安装的插件，关闭旧预览并重新打开才能使用修复。

## 首版范围

| 格式 | 支持内容 | 已知限制 |
| --- | --- | --- |
| `.docx` | 正文、图片、表格、基础分页及页眉页脚 | 复杂排版与 Office 可能不同；使用系统字体，不渲染 HTML altChunk |
| `.xlsx` | 可见工作表切换、单元格文本、基础字体／颜色／对齐、合并单元格 | 每页 100 行，最多预览前 10000 行、100 列；不展示图表、图片、完整打印排版或所有数字格式；公式只读保存的缓存值，无缓存时显示公式文本 |
| `.pptx` | 按页查看基础幻灯片版式、文字和图片 | 不保证复杂图形／图表／字体保真；不播放动画、音频、视频；固定 960px 画布，小面板可横向滚动 |

旧版 `.doc / .xls / .ppt`、带宏格式、密码加密文件暂不支持。宏、公式、嵌入媒体均不执行。

## 隔离与限制

- 宿主读取文件并管理 blob URL；插件不把文件管理器或远端路径重新解释为本地工作区路径。
- 解析器运行在 `sandbox="allow-scripts"`、不允许同源访问的 iframe 中。CSP 禁止远程请求、嵌套框架、对象、表单及未授权脚本，仅允许内嵌图片／字体和解析器生成的排版样式。
- 只在初始化时向确定的 iframe 交接 MessagePort，校验父窗口、每帧随机令牌及来源（兼容桌面 `file://` 的不透明来源）；确认连接后，文档字节才通过私有端口传送，不进入 HTML 字符串。
- 上限：原文件 25 MB、ZIP 目录声明解压总量 100 MB、4000 个条目、200 张幻灯片。预览器启动限时 10 秒，连接成功后解析限时 45 秒，分别显示启动失败与解析超时。
- 这些是轻量预览的尽力保护，不是独立进程的内存／CPU 硬隔离；复杂文档仍可能让浏览器短时忙碌。对超大或无法解析的文件，建议下载后用本机应用打开。

## 开发

在仓库根目录运行：

```sh
npm ci --prefix plugins/office-viewer --ignore-scripts
node scripts/build-plugin-client.mjs plugins/office-viewer
./node_modules/.bin/tsc --noEmit -p plugins/office-viewer/tsconfig.json
./node_modules/.bin/vitest run plugins/office-viewer/src --maxWorkers=1
```

构建会把解析器先编译为独立 IIFE 字符串，再内联进插件 `client.js`；没有运行时动态 chunk、worker 或 CDN。分发包含 `plugin.json`、`index.ts`、`client.js`、图标及许可证，不需要安装开发依赖。

## 主要第三方组件

- [docx-preview 0.4.1](https://github.com/VolodymyrBaydalka/docxjs)：Apache-2.0
- [ExcelJS 4.4.0](https://github.com/exceljs/exceljs)：MIT
- [pptx-preview 1.0.7](https://github.com/501351981/pptx-preview)：ISC（npm 包声明）
- [fflate 0.8.4](https://github.com/101arrowz/fflate)：MIT

相关许可证副本保存在 `licenses/`。依赖的准确版本见 `package-lock.json`。

## English

Install and enable **Office Preview** from Settings → Plugins → Offline library. Open `.docx`, `.xlsx` or `.pptx` in the existing side-panel or file-manager preview, or choose a local file from the plugin view. All parsing stays in the browser; no Office installation or third-party uploads are required.

This is a lightweight, read-only preview, not an Office replacement. Legacy and encrypted formats are unsupported; layout fidelity is limited. Macros, formula calculation, animations and embedded media are not run. Spreadsheets show at most 10,000 rows and 100 columns, with saved formula results only. Files are limited to 25 MB; complex documents should be downloaded and opened in a local application.
