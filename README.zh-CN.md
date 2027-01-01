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

<p align="center">
  <img src="screenshots/home.png" width="100%" alt="Fizz —— 会话旁边是文件树和终端" />
</p>

Fizz 把编码 Agent 跑在你自己的机器上，每一步都实时推到浏览器、桌面端或手机。Agent 拿到的是绑定在真实工作区里的文件与命令工具——文件树、编辑器、Git、终端——而不是一个偶尔吐代码段的聊天框。

内置智能体基于官方 **Pi Coding Agent SDK** 在服务端进程内运行，并可选接入 Claude Code、Codex 等外部 ACP Agent。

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

### 第一轮对话

1. 在 **设置 → AI → 模型** 里加模型：provider、API Key、模型名；OpenAI 兼容网关还要填 baseURL。
2. 在「开始新对话」页选工作区：本地目录、Git 导入、SSH 主机、worktree 或容器项目。
3. 提一个具体的要求，比如「最近一次提交改了什么」。要写文件或跑命令时会先弹确认卡。
4. Agent 跑的时候在侧栏干活：文件、diff、终端；完了让它复核或提交。
5. 按信任程度在 `readonly` / `confirm` / `full` 之间切权限。
6. 把长期规矩写进 `AGENTS.md`，可复用流程写进 `SKILL.md`，重复任务挂成定时任务。

**会话终端保活**。在同一台 Fizz 服务上重新打开已保存的会话，可以接回侧栏终端。刷新页面、关掉会话标签或断网时，程序会继续运行。第二台设备先以只读方式接入，点「接管终端」即可输入。控制端关闭终端标签会结束该进程，删除会话会结束其全部终端。保活中的会话终端在全局状态栏「终端」徽标的「会话终端」分组里列出，点选即可跳到对应会话并展开终端。

**独立 SSH 终端**。在「主机与终端」点击主机新建连接；已有连接会在全局状态栏的「终端」徽标里列出（「主机终端」分组），点开清单选一条即可恢复。列表跨端实时更新。刷新页面会接回本页仍存活的连接，关闭标签只退出查看。要断开所有设备，请在控制端点「结束连接」。删除主机也会断开对应连接。

**本机终端配置**与 SSH 主机走同一套保活链路：点击本机终端配置新建连接，刷新 / 关闭标签只是退出查看，保活中的连接同样在状态栏「终端」徽标的主机终端分组里接回；删除本机终端配置会结束其全部连接。

每台服务的会话终端和独立 SSH 终端共用 20 条保活名额，每条保留 2000 行滚动历史。最后一个客户端离开后保留 24 小时。草稿要先发送第一条消息才能跨端恢复。终端保存在服务进程内存中，服务重启或远端 SSH 通道断开后无法恢复原进程。

## Git 工作树目录

在 **设置 → 通用 → worktree 根目录** 选择或输入服务端绝对路径并保存。留空时，新工作树默认放在 `<数据目录>/worktrees/<源工作区 ID>/<标识>`。建议选择仓库外的目录，避免测试和索引工具重复扫描。更改设置不会移动已有工作树，旧的 `.worktree/` 仍可在项目设置中管理。

## 远端 SSH 工作区

在 **主机** 里登记一台机器，在工作区下拉里选「连接远端服务器…」，填一个 POSIX 绝对路径（如 `/srv/app`）。服务端会通过 SFTP 探路，失败原因就地提示。

之后 Agent 的文件工具和命令都在那台机器上跑，终端走 SSH 通道，Git 命令也在远端执行；会话、审批和历史仍留在本机。

> 远端工作区暂不支持 worktree、ACP Agent、技能 / 插件、`AGENTS.md` 注入、浏览器工具和后台命令；全局 MCP 与子智能体照常可用。终端、SFTP、隧道、Git、远端工作区与监控首次连接未知主机时会等待指纹确认，可选择仅本次运行或永久信任；密钥变更会被拒绝，同地址但不同密钥的并发连接不能共享批准。无界面响应时超时拒绝，请先交互连接并确认。

修改主机连接参数会回收该主机及其跳板下游的连接、终端和隧道，下次使用按新参数重连；只改名称或分组不会断开连接。远端工作区文件操作会校验真实路径，允许根目录自身为符号链接和指向工作区内部的链接，拒绝沿链接访问工作区之外；删除或重命名外部链接本身仍可进行。SFTP 的路径检查不等同于抵御恶意远端进程并发换链的系统级沙箱。

## 界面一览

**文件** —— 在 Monaco 里编辑；图片、SVG、音视频、Markdown、HTML 都有预览。

![工作区文件面板](screenshots/desktop_filepanel.png)

**源码管理** —— 在浏览器里切分支、看 diff、暂存、提交、推送。

![工作区源码管理](screenshots/desktop_gitpanel.png)

**设置** —— 模型、外部 Agent、MCP、技能、插件、运行环境、用量。

**设置 → MCP → 会话历史回溯** 已取代原插件。内置 Agent 和容器沿用旧插件的启停偏好，通过单一工具 `read_handoff_history` 回查压缩前的消息、工具记录及本轮刚产生的结果。用 `action` 选择 `overview`（概况）、`search`（搜索）、`read`（分页原文）、`around`（前后文）、`tools`（工具筛选）或 `tasks`（最近成功写入的待办清单）。旧容器需重建以使用协议 6。

外部 ACP 授权默认关闭。开启后，声明支持 HTTP MCP 的外部 Agent 可在运行期间回查当前对话中本轮之前的记录，每轮最多 8 次，累计返回最多 32,000 字符。开启「仅本次交接」后，只能查询本轮交接区间的消息，连续发送且无交接时不可查。展开消息的 Checkpoint 可查看回查状态、用量并跳回原消息。自动过滤无法保证清除全部敏感内容，结果可能发给外部模型服务商。关闭回查不影响原有的自动交接。

![设置 · 插件](screenshots/setting.png)

**桌面端** —— 进程内 server、主题背景、托盘常驻。

![桌面端](screenshots/desktop.png)

**安卓端** —— 单标签、整屏内容，会话收在抽屉里。

<p>
  <img src="screenshots/mobile_home.png" alt="手机端 · 首页" width="300" />
  <img src="screenshots/mobile_conversation.png" alt="手机端 · 会话" width="300" />
</p>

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
