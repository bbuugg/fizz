<p align="center">
  <img src="resources/app-icon.png" width="84" height="84" alt="Fizz 图标" />
</p>

<h1 align="center">Fizz</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/bbuugg/fizz/stargazers">
    <img src="https://img.shields.io/github/stars/bbuugg/fizz?style=flat&logo=github" alt="GitHub stars" />
  </a>
  <a href="https://github.com/bbuugg/fizz/releases">
    <img src="https://img.shields.io/github/v/release/bbuugg/fizz?style=flat&logo=github" alt="GitHub release" />
  </a>
</p>

<p align="center">带工作区的 Agent 运行时。自托管、单进程、全端可达。</p>

Fizz 把编码 Agent 跑在你自己的机器上，每一步都实时推到浏览器、桌面端或手机。Agent 拿到的是绑定在真实工作区里的文件与命令工具——文件树、编辑器、Git、终端——而不是一个偶尔吐代码段的聊天框。

内置智能体基于官方 **Pi Coding Agent SDK** 在服务端进程内运行，并可选接入 Claude Code、Codex 等外部 ACP Agent。

<p align="center">
  <img src="screenshots/setting.png" alt="设置 · 插件" />
</p>

<p align="center">
  <img src="screenshots/desktop.png" alt="桌面端" />
</p>

## 主要功能

- **AI Agent**：内置智能体基于官方 Pi Coding Agent SDK 在服务端进程内运行，支持模型切换、工具调用（文件 / 命令 / 搜索 / 浏览器等）、三档权限审批（只读 / 确认 / 全权限）、上下文压缩与多标签会话；可并列接入 Claude Code、Codex 等外部 ACP Agent，并通过 MCP 与技能扩展能力。
- **工作区**：每个会话绑定真实工作目录，提供文件树、Monaco 编辑器、多标签侧栏面板、Markdown / HTML / SVG / PDF / Office 预览、文件管理器与上传下载，以及完整的 Git 面板（状态、diff、暂存提交、历史、分支、worktree、submodule 与目录映射）。支持 Git worktree 与容器型项目（需宿主机可用 Docker CLI）。
- **SSH 远端工作区**：连接远端主机后可把远端目录注册为工作区，文件读写、命令执行、搜索与 Git 全部经 SSH / SFTP 在远端完成；另有主机清单与分组、SFTP 文件管理、SSH 终端与端口转发隧道（`-L` / `-R` / `-D`）。
- **终端服务端保活**：终端运行在服务端的 PTY 中，关闭页面或断线后会话继续保活，重连即可恢复；支持多客户端共享、只读 / 接管、保活名额徽标与结束连接，并内置命令历史、命令预测与搜索。
- **定时任务与脚本**：支持按 cron 触发的定时任务（在绑定的工作区中启动会话执行 prompt）、运行历史与输出下载、脚本清单管理与一键运行，以及可取消 / 转后台的长耗时后台任务。
- **插件系统**：插件可运行在受监督的独立进程或宿主进程，能贡献工具、面板、设置项与前端界面；内置插件随包分发，另有在线插件库（[fizz-plugins](https://github.com/fizz-plugins)）与独立插件 SDK。
- **多端访问**：Web、Electron 桌面端与 Android 客户端共用同一服务端；安卓端既可以连接自建服务端，也可以在本机内置运行时离线启动。核心服务单进程同源提供 HTTP、SSE、WebSocket、PTY 与 SSH。
- **安全与自托管**：单用户密码 + JWT 登录，可选 TOTP 二次验证、滑块验证码与按 IP 限流；API Key 使用 AES-256-GCM 加密落盘；Windows 下提供受限令牌写沙箱；支持 Docker Compose 一键部署。

## 快速开始

### Docker

```bash
cp .env.example .env          # 至少填上 FIZZ_JWT_SECRET
docker compose up -d --build
docker compose logs -f
```

打开 `http://<服务器IP>:7801`。第一次输入的密码就是你的密码，只保存哈希。

<details>
<summary>Compose 挂了什么，以及一个限制</summary>

- `fizz-data` → `/data`：配置、会话、加密后的 API Key、Git 身份。
- `fizz-home` → `/home/fizz/.fizz`：用户技能目录。不挂这个卷，界面里新加的技能重启就没了。
- `${FIZZ_WORKSPACE:-./workspace}` → `/workspace`：Agent 可写的目录。注册工作区时填**容器内路径** `/workspace`——文件选择器浏览的是服务端文件系统。
- `PUID` / `PGID`：填宿主机用户的 `id -u` / `id -g`，容器里新建的文件才属于你；宿主机上的工作区目录也要改成同一属主。
- 容器型项目需要 `docker run`，这里不可用：镜像里没有 Docker CLI。想用就把 server 跑在宿主机上（`npm run server`）。其他功能不受影响。

</details>

### 从源码跑

> Windows 需要装 C++ 编译工具链，终端依赖原生模块 `node-pty`。

```bash
npm install
npm run build:server
npm run build:web
npm run server       # 再构建一次 server，启动在 127.0.0.1:7801
```

server 同源托管构建好的网页，不用配 CORS。双终端开发模式：

```bash
npm run dev:stack    # 构建 server + web 并启动 server
npm run dev:web      # Vite 在 5173，/api 代理到 7801
```

### 桌面端与手机端

```bash
npm run dev:desktop    # Electron + 进程内 server
npm run pack:desktop   # 免安装目录
npm run dist:desktop   # 当前平台安装包
```

```bash
npm run add:android --workspace @fizz/mobile   # 每台机器第一次要先跑
npm run build:mobile:hosted                    # 连接你自己的服务端
npm run android:build                          # Signed release APK
```

托管版 APK 首次登录填服务端地址，同一个包可以连任意服务端。桌面端与网页版共用 `~/.fizz-server`（用 `FIZZ_DATA_DIR` 覆盖，必须是绝对路径，不展开 `~`）。`dev:desktop` 用独立的 userData，可以和安装好的客户端同时跑。

<details>
<summary>安卓：自带运行时与签名</summary>

完整 APK 把 Linux、Node 和 Fizz server 一起塞进去，在应用私有目录里于 `127.0.0.1` 启动。需要 Node.js 22、Docker Buildx、可用的 Docker daemon、Android SDK 与 JDK 21；ARM64 跨架构构建还需要 QEMU。

```bash
npm ci
npm run add:android --workspace @fizz/mobile
npm run build:mobile:runtime -- arm64-v8a  # 或 FIZZ_ANDROID_ABI=x86_64
npm run build:mobile
npm run android:build
```

不需要 root、Termux 或电脑，但模型与 API 服务仍需联网。发布包必须用**固定 keystore**——`android/` 是 `cap add android` 的生成物，默认没有签名配置。CI 读 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`；本地导出 `FIZZ_ANDROID_KEYSTORE`（路径）以及对应的密码、别名和 key 密码。应用内更新静默检查 GitHub Release，但下载与安装都需要你点。

</details>

## 插件

### 内置插件

随安装包分发，在「设置 → 插件 → 从插件库安装 → 随包插件」中安装。

- **Agent 增强**（`agent-enhancements`）：模块化 Agent 基础增强：工具意图、时间感知、快捷命令、待办清单、RTK、MCP 渐进加载与上下文注入。
- **音乐播放器**（`music-player`）：在底部状态栏播放本机音乐，并在文件预览与侧面板中查看实时波形、音频标签和文件详情。播放列表仅在当前窗口中保留。
- **系统监控**（`system-monitor`）：在状态栏左侧查看服务器 CPU 和内存占用，点击查看资源趋势、磁盘、网络和管理进程。
- **视频播放器**（`video-player`）：播放 HLS、HTTP-FLV 和浏览器支持的视频，并接管系统文件视频预览。无需转码或外部播放器。

### 插件库

在「设置 → 插件 → 从插件库安装 → 在线插件」中获取，仓库位于 [github.com/fizz-plugins](https://github.com/fizz-plugins)。

- **上下文洞察**（`agent-trace`）：聚合会话 Token 用量、缓存命中、耗时构成、活跃度、项目分布与模型计价估算。
- **AI 账号用量**（`ai-usage`）：在状态栏查看各 AI 账号的余额、订阅额度与中转站额度，支持 DeepSeek、Moonshot、SiliconFlow、OpenRouter、多个中转站、OpenAI / Anthropic Admin、Claude Code、Codex、GitHub Copilot 与 Gemini CLI。
- **接口调试**（`api-client`）：HTTP 请求、WebSocket 调试、分组管理与 OpenAPI / cURL 导入。
- **摸鱼水族馆**（`aquarium`）：养一片会呼吸的珊瑚海。投喂鱼群、收集贝壳、装扮鱼缸，和 AI 一起工作、专注与休息。
- **Edge TTS 语音合成**（`edge-tts`）：使用微软 Edge 在线语音合成服务提供多语言语音朗读，无需 API Key，可选常用中英日音色并调整语速、音调与音量。
- **FRP 面板**（`frp`）：同时或独立管理 frpc / frps 进程和端口映射，支持手动下载并校验官方二进制。
- **GGUF 下载**（`gguf-finder`）：搜索 Hugging Face / HF-Mirror / ModelScope 上的 GGUF 量化模型，按量化位宽分组展示文件与体积，生成多源直链，支持一键复制与打开下载。
- **目标长任务**（`goal`）：通过 `/goal` 在当前对话持续执行目标，支持检查点、预算、暂停和恢复。
- **Magpie 网关**（`magpie`）：托管 magpie 网关进程，把 `/v1/models` 的模型注册为模型提供商；支持检查更新并手动下载、SHA-256 校验安装当前平台二进制。
- **视频会议**（`meet`）：基于 WebRTC 的 mesh 点对点多人视频会议，支持音视频、屏幕共享、P2P 文字聊天与文件互传。
- **多平台模拟器**（`multi-emulator`）：支持 FC / NES、SFC / SNES、GBA、GB / GBC、MD / Genesis、街机（FBNeo）、DOS（js-dos）、Flash（Ruffle）与 J2ME，带服务端 ROM 游戏库、跨设备载入、键盘、触屏、手柄与全屏；不内置商业游戏 ROM。
- **Office 预览**（`office-viewer`）：在文件预览区中离线查看 Word、Excel 和 PowerPoint（docx / xlsx / pptx），无需上传第三方或安装 Office。
- **oss**（`oss`）：提供 `upload_to_oss` 工具，把工作区文件传到 S3 兼容对象存储（OSS / COS / R2 / MinIO）并生成分享链接。
- **PDF 预览**（`pdf-viewer`）：在侧栏文件预览和文件管理器预览区中使用 PDF.js 预览 PDF，支持单页或纵向连续阅读、翻页、缩放与下载。
- **番茄时钟**（`pomodoro-timer`）：和小番茄一起专注 25 分钟、休息 5 分钟，每四轮长休息；支持动画、提示音和独立计时。
- **Redis 客户端**（`redis`）：Redis 连接管理与 Key 浏览，界面由插件自带的图形前端渲染。
- **桌宠 · 小麦**（`snow-fox`）：银发狐耳的小麦会散步、追鼠标，还能感知 AI 工作状态；轻点摸头，按住身体拖动，点击爪印查看好感度、饥饿值和衣橱。桌面端可在「桌面挂件」中开启独立桌面小麦。
- **云端语音识别**（`speech-cloud`）：统一配置阿里云、百度与腾讯云语音识别，各家可独立启用、测试和选择，支持阿里云流式转写及百度、腾讯云短语音识别。
- **本地语音识别**（`speech-local`）：使用本机 GGUF 与 sherpa-onnx 模型进行离线语音识别；模型按需下载，不随 Fizz 安装包分发。
- **storage-to**（`storage-to`）：把工作区文件传到 storage.to 并拿到分享链接（工具插件）。
- **待办事项**（`todo`）：轻量待办清单：页面内管理与桌面挂件实时同步，随手记录、勾选完成。
- **工具箱**（`toolbox`）：56 个本地浏览器工具：开发调试、文本转换、图像、音视频与生活计算，支持命令面板搜索直达。
- **本地语音合成**（`tts-local`）：使用本机 ONNX 模型进行离线语音合成（Kokoro / MeloTTS / VITS 中文）；模型按需下载，不随 Fizz 安装包分发。
- **企业微信通知**（`wecom-notify`）：通过企业微信群机器人 webhook 推送消息，给模型一个 `notify` 工具。

## 独立开发插件

首次发布到 npm 后，使用 Node.js 24 执行 `npm create @fizz/plugin@latest my-plugin`，进入目录后依次执行 `npm install`、`npm run typecheck`、`npm run build`。无需克隆 Fizz；构建配置和宿主类型由 [插件 SDK](packages/plugin-sdk/README.md) 提供。

## 开发

```bash
npm run typecheck           # 所有包和端的类型检查
npm run check:boundaries    # 包边界 + 会话作用域检查，必须 0 违规
npx vitest run              # 单测全量（没有独立 npm script）
npm run build:server
npm run build:web
```

## 常见问题

**这是 Claude Code 或 Codex 的壳吗？** 不是。Fizz 有自己的 Agent 循环、工具和会话存储。ACP Agent 是可选的并列选项，内置 Agent 单靠任意受支持的模型服务就能工作。

**API Key 存在哪？** 存在数据目录里，用 `FIZZ_SECRET_KEY` 或 `secret.key` 生成的密钥做 AES-256-GCM 加密。发给浏览器的只有 `hasApiKey` / `envKeys`，没有明文。

**适合谁用？** 一个人，或者共用一台机器小团队。鉴权是单用户模型：一个密码、一枚 JWT、滑块验证码和按 IP 限流；没有账号体系，也没有用户间隔离。对外暴露前请套一层 HTTPS。

**能用手机连吗？** 可以。安卓端既能指向这个服务端，也能把整套后端跑在设备上。目前没有 iOS 版。

## 社区

关注微信公众号「**AI 实习生**」· 聚焦前沿 AI 资讯，每日精选行业动态与技术实践。

<div align="center">
  <img src="screenshots/account.png" alt="公众号：AI 实习生" width="240" />
</div>

致谢 [linux.do](https://linux.do)。
