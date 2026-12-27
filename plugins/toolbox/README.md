# 工具箱

将原工具站的 **56 个工具 / 7 个分类**作为 Fizz 原生插件提供。版本 `1.0.6`。

- 命令面板 → 工具箱：可按分类浏览，也可直接搜索每个工具的中文名、英文名和关键词。每项命令从 catalog 的 Lucide 配置生成独立 SVG 图标，与工具标签使用相同图形（需要支持条目 `icon` 的新版宿主）。
- 每个工具打开宿主标签页；同一工具复用标签，不同工具可以同时打开。
- 工具箱目录页提供搜索、分类筛选；不接入 URL 路由，不带原站侧边栏、多标签或 PWA。
- 页面按需挂载，复用宿主 React、UI、主题和 Monaco；不需要另开服务器、端口或 AI 调用。

## 使用与安装

仓库中的 `plugins/toolbox/` 是内置插件候选目录，**不会自动成为已安装插件**。在 Fizz「设置 → 插件」中从内置插件库安装并启用「工具箱」，然后在命令面板搜索工具名称。此迁移没有修改原工具站或用户已安装插件目录。

## 目录和构建

`src/catalog.json` 是工具元数据的唯一来源；页面位于 `src/pages/tools/<id>/index.tsx`。修改目录后运行生成器，不手改 `plugin.json` 和 `src/pages.ts`。

从仓库根目录执行：

```sh
npm ci --prefix plugins/toolbox
npm run build --prefix plugins/toolbox
npm run typecheck --prefix plugins/toolbox
npx vitest run plugins/toolbox/src --maxWorkers=1
# 同时运行宿主 bundle 校验：
node scripts/build-plugin-client.mjs plugins/toolbox
```

前端启用插件 SDK 的 `splitting: true`，输出 `client.js`、`client.manifest.json` 和 `client-chunks/`，**发布和安装时三者必须一起携带**。入口与同步依赖合计约 **185 KiB**（含合并 CSS），其余工具页面与大型依赖按需通过宿主鉴权 API / desktop IPC 加载；总产物约 **9 MiB / 84 个 chunk**。图片、GIF/PDF Worker 和 FLAC 编码器仍内联，不依赖原站文件、CDN 或原站根路径。

需要支持分包的新宿主；旧宿主会提示升级。网络加载失败可点击“重试”（会重建 React.lazy 实例）；若插件已更新，应刷新插件列表后重新打开。上述大小来自构建产物依赖图统计，不是实际网络性能测量。

## 隔离和安全适配

- 不引入 Tailwind preflight；工具样式限定在 `.fizz-toolbox` / `.fizz-toolbox-portal`，弹窗沿用宿主 Portal。
- 编辑器使用宿主本地 Monaco 资源，不再切换全局 Monaco 主题。
- Markdown 预览和富文档导出净化 HTML；外链通过宿主 `openExternal`。
- TOTP 账户密钥仅在标签的 React 状态中暂存，关闭或重新加载即清除，不写 localStorage。
- 键盘测试仅处理聚焦测试区内的按键，保留 Tab、Escape、Ctrl/Command 系统与宿主快捷键。
- 图片粘贴只响应工具区域的粘贴事件，不在 document 上监听剪贴板。
- GIF 编码器结束、失败、关闭时释放活动和空闲 Worker；音频录制关闭时停止轨道。

## 兼容性与已知限制

- 摄像头、麦克风、剪贴板需要安全上下文及浏览器/系统授权；Electron、手机 WebView 的可用性由宿主与系统决定。此插件不绕过权限。
- 远程图片仍受 CORS 限制；HTTPS 页面连接 `ws://` 可能被混合内容策略阻止。
- 文件默认在浏览器本地处理；WebSocket、远程图片、浏览器语音服务等联网功能除外。浏览器语音合成可能使用系统的联网语音服务。
- 浏览器 SpeechSynthesis 无法直接输出音频文件，保留语音播放，**移除了原站实际只能录到静音的“下载语音”入口**。
- 隐藏标签不等于关闭标签，不能将其视为取消任务。关闭页面才会执行组件清理；浏览器权限行为与后台媒体行为仍需各端实测。
- 目录、命令名称和新增外壳文案提供中英文；迁入的工具内部表单目前主要保留中文，不宣称完整英文覆盖。
- 目前完成静态构建、类型检查及纯函数测试，未启动浏览器/Electron，未逐工具或多端实测。

## 来源与第三方许可

工具页面、GIF Worker、FLAC 编码器和素材迁自同机原工具站；原站未改动。`scripts/licenses.mjs` 收集 npm 依赖的原始许可证到 `licenses/`，索引见 `licenses/index.json`。

编解码器包括 LAME（`@breezystack/lamejs`，LGPL）和 libflacjs（https://github.com/mmig/libflac.js）。迁入的 libflac 单文件本身未附独立许可证头；对外再分发前应补齐该精确版本的来源、许可证及对应源码义务，不应将整个 bundle 当作统一 MIT 许可。
