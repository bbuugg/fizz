# 视频播放器

独立播放 HLS、HTTP-FLV 和浏览器支持的视频，也通过 `fileOpeners` 嵌入系统文件预览。

## 安装与使用

1. 构建新版 Fizz 后，在「设置 → 插件 → 安装插件 → 从插件库安装」选择「视频播放器」并启用。随包插件库不会自动安装；开发时也可选择本目录安装。
2. 从插件页面打开播放器，输入完整 HTTP(S) 地址，选择格式并点「打开」，随后点击视频中的播放按钮。无扩展名的流地址需要手动指定 HLS 或 HTTP-FLV。
3. HTTP-FLV 可选直播或点播。HLS 以清单的直播状态为准。播放器提供原生播放、暂停、音量、进度、全屏及额外倍速、直播点跳转、重新加载按钮。
4. 也可「选择文件」播放本机视频。使用浏览器 File 创建 Blob URL，不上传文件，不先转成 base64。
5. 工作区文件、文件管理器、SFTP 等走共享文件预览的入口自动使用同一个播放器；嵌入模式不显示地址表单。

插件未安装、禁用或卸载时，文件预览提示安装并启用插件，不回退到宿主内置视频播放器。主题背景、视频会议等业务视频不受影响。

## 支持与限制

- HLS：原生 HLS 优先，否则使用 hls.js / MSE；支持直播与点播。
- HTTP-FLV：mpegts.js / MediaSource；也支持本地 FLV 文件。编码能力取决于浏览器和系统。
- MP4、WebM、MOV、MKV 等注册为视频预览文件，但不保证任意容器及编码都能播放；不提供转码。
- 不支持 RTMP、WebRTC、DRM 或本地 `.m3u8` 的相对分片读取。本地 m3u8 不注册为播放器文件类型。
- 网络源由浏览器直接请求，需正确配置 CORS（包括 HLS 的清单、分片和密钥资源）。HTTPS 工作台应使用 HTTPS 视频源。不提供服务端代理、任意请求头或凭据转发。
- 不自动有声播放，不保存 URL 历史，也不将源 URL 放入标签标题、错误详情或应用日志。源站、网络面板仍可看到必要的播放请求。
- 宿主的工作区/文件管理器/SFTP 媒体预览仍沿用鉴权读取后生成 Blob 的方式，可能整文件占用内存。插件不新增 Range 传输，大文件宜下载后本机观看。
- 隐藏标签沿用宿主保留现场策略，不强制停止播放；关闭预览、切换来源、禁用插件时释放播放器实例和插件持有的 Blob URL。宿主创建的 URL 由宿主负责回收。
- 控制条适配触屏，但 HLS/FLV 是否可用取决于浏览器/WebView 的原生 HLS、MSE 及编码支持。

## 开发

```sh
npm install --prefix plugins/video-player
npm run build:plugins -- plugins/video-player
./node_modules/.bin/tsc --noEmit -p plugins/video-player/tsconfig.json
./node_modules/.bin/vitest run plugins/video-player --maxWorkers=1
```

`client.js` 为随插件分发的构建产物，播放依赖仅打包进插件，不进入宿主公共包，不从 CDN 加载库或 worker。依赖版权声明见 `licenses/`，依赖版本由本目录 `package-lock.json` 锁定。
