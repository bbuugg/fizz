# 多平台模拟器 / Multi-platform Emulator

基于 **EmulatorJS 4.2.3 + libretro WASM 核心** 的多平台复古模拟器，可载入兼容的本地 ROM。

> 支持 FC / NES（fceumm）、SFC / SNES（snes9x）、GBA（mgba）、GB / GBC（gambatte）、MD / Genesis（genesis_plus_gx）与街机（FBNeo）。不支持基于 DOSBox / SharedArrayBuffer 的 DOS、Flash（Ruffle）、J2ME 与纯网页 H5 游戏——它们不是 libretro 核心能承载的内容。不包含商业游戏 ROM，请选择自己有权使用的文件。

## 支持的平台与格式

| 平台 | 核心 | 可用扩展名 |
| --- | --- | --- |
| FC / NES | fceumm | `.nes` `.unf` `.zip` `.7z` |
| SFC / SNES | snes9x | `.sfc` `.smc` `.zip` `.7z` |
| GB / GBC | gambatte | `.gb` `.gbc` `.zip` `.7z` |
| GBA | mgba | `.gba` `.zip` `.7z` |
| MD / Genesis | genesis_plus_gx | `.md` `.gen` `.smd` `.bin` `.zip` `.7z` |
| 街机 | FBNeo | `.zip` `.7z` |

- 非压缩 ROM 按扩展名自动识别平台；`.zip` / `.7z` 多平台共用，按首页「平台」下拉框所选平台处理（建议压缩包里只放一款游戏）。
- 单个文件最大 32 MiB。插件不内置 BIOS 文件；依赖 BIOS 的游戏需要自行提供有权使用的文件。

## 使用

- 打开插件，在首页选择平台（仅压缩包需要），选择或拖入 ROM 文件，再点击模拟器里的「开始游戏」。
- 键盘方向键移动，Z / X / Enter 等常用映射由 EmulatorJS 按平台自动配置，可在模拟器菜单里调整。支持触屏虚拟按键和浏览器可用的手柄。
- 工具栏支持返回游戏库、更换 ROM、重新开始和全屏。导入的 ROM 会通过 JSON + base64 上传，并持久化到宿主分配的插件数据目录中的 `roms/`；相同内容自动去重。
- 首页优先展示已保存的游戏卡片（带平台标识），每款游戏提供「开始游戏」「下载 ROM」「删除」。下载保留上传时的文件名和原始二进制内容；ZIP 不会重新压缩。点击「游戏库」可从游戏返回首页选择其它游戏。
- 首页游戏库可刷新，并提供 itch.io NES 分类和 Morphcat Games 官方发布页入口。换设备连接**同一个 Fizz 服务端**即可载入或下载，无需重复上传；独立部署之间不会自动同步。旧版仅在浏览器临时打开、未保存到服务端的 ROM，需要重新导入一次。
- 服务端限制单文件 32 MiB，整个库最多 128 个文件、256 MiB 原始 ROM 数据（base64 落盘有约 1/3 的额外空间开销）。同一服务端的使用者共享此库，不按客户端或会话隔离；请仅上传有权使用的 ROM。保存失败会提示，本次仍可在当前浏览器游玩，但不会获得跨设备能力。
- **ROM 文件跨设备可用不代表游戏进度同步**：存档、按键设置等仍由 EmulatorJS 在浏览器本地管理，是否可用取决于浏览器存储权限；需要时通过模拟器菜单导出、导入存档。删除服务端 ROM 不会删除浏览器进度存档。

## 实现

- 模拟器脚本、样式、解压 worker、语言包内联到 `client.js`，无 CDN 运行依赖。
- 各平台压缩 WASM 核心（`vendor/emulatorjs/cores/<core>-legacy-wasm.data`）与构建报告（`vendor/emulatorjs/reports/<core>.json`）随插件分发，由插件服务端通过 `core.load` RPC 按所选平台读取并返回，不内联进客户端 bundle（全平台核心约 13.6 MB）。平台白名单集中在 `src/systems.ts`，服务端只接受白名单里的 id，核心文件名不来自请求。
- 游戏在 `srcdoc` iframe 中运行。为了支持 Blob worker 和 IndexedDB，iframe 允许同源；这不是执行不可信 JS 的安全隔离。仅内联固定的模拟器代码，ROM 作为字节数据传入。
- 父子窗口通信校验具体窗口与同源身份；`srcdoc` 用 `window.origin` 读取继承的安全源，不能用值为 `"null"` 的 `location.origin`。桌面端 `file://` 下宿主与消息事件的来源可能分别为 `file://` / `null`（与 office-viewer 同一口径），按宿主来源兼容这两种不透明来源。ROM 与核心在父页面通过插件 RPC 保存或载入，再作为字节数据发送至游戏 iframe。游戏 iframe 的页面 CSP 阻止外部网络连接，自动更新检查由插件适配层禁用。
- 游戏运行中若浏览器拒绝保持屏幕常亮，只记录警告，不会遮住正常游戏；其它运行错误仍报告失败。
- EmulatorJS 使用 GPL-3.0，许可见 `licenses/emulatorjs.LICENSE` 和 `vendor/emulatorjs/LICENSE`。其 JS 源码已随插件保留。
- WASM 核心来自 EmulatorJS 4.2.3 的对应核心构建；上游源码及构建入口：<https://github.com/EmulatorJS/EmulatorJS>、<https://github.com/EmulatorJS/build>。各核心对应 libretro 仓库：libretro-fceumm、libretro-snes9x、libretro-gambatte、libretro-mgba、libretro-genesis-plus-gx、libretro-fbneo。核心自身许可由 EmulatorJS 的核心信息菜单显示。

## ROM 获取

- [itch.io 的 NES 游戏分类](https://itch.io/games/tag-nes)：选择作者发布、明确提供 NES ROM 下载的自制游戏；部分免费，部分付费。只有网页试玩或 PC 安装包的作品不能直接导入。
- [Morphcat Games 官方 itch.io 页面](https://morphcatgames.itch.io/)：查看作者提供的 NES 游戏和购买选项，以下单页是否包含 `.nes` 下载为准。
- 免费、自制不等于公有领域，也不等于允许再分发；请遵守作者许可。不要将未获授权的商业 ROM 随插件打包。

## 安装说明

插件 ID 与目录为 `nes-emulator`（沿用旧 id 以保证升级可识别），显示名为「多平台模拟器」。已安装 1.3.x 的用户会看到「更新」提示。

开发命令（仓库根目录）：

```sh
node_modules/.bin/tsc --noEmit -p plugins/nes-emulator
node_modules/.bin/vitest run plugins/nes-emulator/src/client/rom.test.ts plugins/nes-emulator/src/client/emulator-html.test.ts plugins/nes-emulator/src/server/library.test.ts plugins/nes-emulator/src/server/core-assets.test.ts
npm run build:plugins -- plugins/nes-emulator
```
