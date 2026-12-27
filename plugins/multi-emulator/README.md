# 多平台模拟器 / Multi-platform Emulator

多平台复古游戏模拟器：FC / NES、SFC / SNES、GBA、GB / GBC、MD / Genesis 与街机使用 **EmulatorJS 4.2.3 + libretro WASM 核心**，DOS 使用 **js-dos 6.22.60**，Flash 使用 **Ruffle 0.8.0**，J2ME 使用随包分发的 **j2me.js 运行时**。

> 不包含商业游戏 ROM，请选择自己有权使用的文件。H5 网页游戏不纳入（需要站点自身的运行时与网络环境），本次不提供。

## 支持的平台与格式

| 平台 | 运行时 / 核心 | 可用扩展名 |
| --- | --- | --- |
| FC / NES | EmulatorJS / fceumm | `.nes` `.unf` `.zip` `.7z` |
| SFC / SNES | EmulatorJS / snes9x | `.sfc` `.smc` `.zip` `.7z` |
| GB / GBC | EmulatorJS / gambatte | `.gb` `.gbc` `.zip` `.7z` |
| GBA | EmulatorJS / mgba | `.gba` `.zip` `.7z` |
| MD / Genesis | EmulatorJS / genesis_plus_gx | `.md` `.gen` `.smd` `.bin` `.zip` `.7z` |
| 街机 | EmulatorJS / FBNeo | `.zip` `.7z` |
| DOS | js-dos（DOSBox WASM） | `.zip` `.jsdos` |
| Flash | Ruffle | `.swf` |
| J2ME | 随包 j2me.js 运行时 | `.jar` |

- 非压缩 ROM 按扩展名自动识别平台；`.zip` 多平台共用，按首页「平台」下拉框所选平台处理（建议压缩包里只放一款游戏）。
- 单个文件最大 32 MiB。插件不内置 BIOS 文件；依赖 BIOS 的游戏需要自行提供有权使用的文件。
- **DOS**：压缩包内需包含游戏可执行文件（`.exe` / `.com` / `.bat`）或 `.jsdos/dosbox.conf`、`dosbox.conf`（读取其中 `[autoexec]` 命令）。未提供配置时自动在压缩包内挑选启动程序（优先根目录、与压缩包同名或常见启动文件名，避开 setup / install / readme 等辅助程序）。
- **Flash**：只支持现代浏览器可执行的 WASM 运行时；`allowNetworking: "internal"`，外部网络请求被页面 CSP 阻止，依赖外链资源的 SWF 可能无法完整运行；ActionScript 3 兼容性以 Ruffle 上游为准。
- **J2ME**：需要现代浏览器（Blob module、AudioWorklet、AudioContext 等）；默认显示尺寸 `240×320`，首页选择 J2ME 后可在平台旁切换显示尺寸再导入。触屏设备会显示虚拟方向键 / 确认键 / 数字键，桌面端使用键盘方向键、Enter、数字键与软键映射。

## 使用

- 插件在活动栏提供入口，侧栏展示已添加的游戏列表与搜索框；点击右上角 `+` 选择平台后导入 ROM（仅压缩包按所选平台处理）。
- 每个游戏打开为独立的 view 标签页；EmulatorJS 平台点击模拟器里的「开始游戏」；DOS / Flash / J2ME 导入后自动启动。
- 键盘方向键移动，Z / X / Enter 等常用映射由 EmulatorJS 按平台自动配置，可在模拟器菜单里调整；按键 / 手柄映射与模拟器菜单设置按游戏保存到宿主页面的 localStorage，重新打开游戏会恢复。插件设置里的「默认按键」可配置一套全局默认键盘 / 手柄映射（含快速存档 / 读档 / 切换存档槽 / 快进 / 倒带 / 慢动作等热键），保存在服务端并跨设备同步；没有在游戏内改过按键的游戏使用这套全局默认，改过的游戏优先使用自己的配置。DOS / Flash / J2ME 主要使用方向键、Enter / 空格与数字键，触屏设备提供对应虚拟按键。
- 游戏标签工具栏支持重新开始、全屏与 J2ME 显示尺寸切换。导入的文件会通过 JSON + base64 上传（每片 1 MiB，逐片等待确认），并持久化到宿主分配的插件数据目录中的 `roms/`；相同内容自动去重（同一内容按不同平台重新上传会更新平台记录）。
- 侧栏游戏列表只显示单行名称，不再显示平台和文件大小；每项可点击打开游戏标签，悬停可移动分组、下载 ROM 或删除。下载保留上传时的文件名和原始二进制内容；ZIP 不会重新压缩。
- `+` 菜单支持新建分组，分组菜单支持新建子分组、编辑名称与上级、删除分组；游戏可拖到分组或「未分组」，也可用行尾菜单移动。分组与游戏归属保存在服务端的 `groups.json`，换设备连接同一服务端可用；删除分组仅将游戏与子分组移到上一级，不删除 ROM。搜索游戏时保留祖先分组，搜索分组名会显示整棵子树。
- `+` 菜单的「获取游戏 ROM」二级菜单提供 itch.io NES 分类、Morphcat Games 官方发布页和 fcnesyouxi.top 入口。换设备连接**同一个 Fizz 服务端**即可载入或下载，无需重复上传；独立部署之间不会自动同步。旧版仅在浏览器临时打开、未保存到服务端的 ROM，需要重新导入一次。
- 服务端限制单文件 32 MiB，整个库最多 128 个文件、256 MiB 原始 ROM 数据（base64 落盘有约 1/3 的额外空间开销）。分片暂存同时最多 2 个文件，每个文件闲置 5 分钟后回收；上传失败会尝试显式取消，完整收齐才交给游戏库保存。同一服务端的使用者共享此库，不按客户端或会话隔离；请仅上传有权使用的 ROM。保存失败会提示，本次仍可在当前浏览器游玩，但不会获得跨设备能力。
- **ROM 文件跨设备可用不代表游戏进度同步**：存档、按键设置等仍由各运行时在浏览器本地管理，是否可用取决于浏览器存储权限。删除服务端 ROM 不会删除浏览器进度存档。

## 实现

- EmulatorJS 的脚本、样式、解压 worker、语言包内联到 `client.js`，无 CDN 运行依赖；各平台压缩 WASM 核心（`vendor/emulatorjs/cores/<core>-legacy-wasm.data`）与构建报告（`vendor/emulatorjs/reports/<core>.json`）由插件服务端通过 `core.load` RPC 按需返回，不内联进客户端 bundle。
- DOS / Flash / J2ME 的运行时文件随插件放在 `vendor/jsdos`、`vendor/ruffle`、`vendor/j2me`，由插件服务端通过 `runtime.load` RPC 返回；平台白名单集中在 `src/systems.ts`，服务端只接受白名单里的 id，文件名和路径不来自请求。
  - DOS：`js-dos.js` + `wdosbox.js` 与同一版本的 `wdosbox.wasm.gz`（启动时在 iframe 内解压并把 `wdosbox.js` / `wdosbox.wasm.js` 的 XHR 映射到 Blob URL）。
  - Flash：`ruffle.js` + `ruffle_web_bg.wasm.gz`（启动时解压并把 Ruffle 的 WASM `fetch` 映射到 Blob URL，兼容字符串、URL 与 Request；MVP 版 WASM 同样映射到标准版）。禁用 SWF 脚本访问，DOS / Flash 共用触屏方向、动作与数字按键，失焦或取消手势时释放按键。
  - J2ME：运行时文件含哈希校验清单，iframe 内为每个文件建立 Blob URL 并拦截 XHR / fetch / script / link / worker / AudioWorklet 的相对路径加载；LibAdlMidi 的 `import.meta.url` 与 `document.currentScript` 路径在生成 Blob 前改写。清单里的 SRI 不会用于 Blob 脚本。JAR 使用无冒号的稳定虚拟路径映射到 Blob，以兼容上游的 JAR 列表解析与本地存档标识。
- 游戏在 `srcdoc` iframe 中运行。为了支持 Blob worker 和 IndexedDB，iframe 允许同源；这不是执行不可信 JS 的安全隔离。仅加载固定的模拟器与运行时代码，ROM 作为字节数据传入。
- 父子窗口通信校验具体窗口与同源身份；`srcdoc` 用 `window.origin` 读取继承的安全源，不能用值为 `"null"` 的 `location.origin`。桌面端 `file://` 下宿主与消息事件的来源可能分别为 `file://` / `null`（与 office-viewer 同一口径），按宿主来源兼容这两种不透明来源。ROM 与核心/运行时在父页面通过插件 RPC 保存或载入，再作为字节数据发送至游戏 iframe。所有 iframe 的 CSP 均阻止外部网络连接，自动更新检查由插件适配层禁用。
- 游戏运行中若浏览器拒绝保持屏幕常亮等权限，只记录警告，不会遮住正常游戏；其它运行错误仍报告失败。
- **许可**：
  - EmulatorJS 使用 GPL-3.0，许可见 `licenses/emulatorjs.LICENSE` 和 `vendor/emulatorjs/LICENSE`；WASM 核心来自 EmulatorJS 4.2.3 对应核心构建，上游 <https://github.com/EmulatorJS/EmulatorJS>、<https://github.com/EmulatorJS/build>。
  - js-dos 6.22.60（含 DOSBox WASM）许可见 `vendor/jsdos/LICENSE`；上游 <https://github.com/caiiiycuk/js-dos>。
  - Ruffle 0.8.0 许可见 `vendor/ruffle/LICENSE`、`vendor/ruffle/LICENSE_APACHE`、`vendor/ruffle/LICENSE_MIT`；上游 <https://github.com/ruffle-rs/ruffle>。
  - J2ME：随包运行时的许可证文本见 `vendor/j2me/LICENSE`（GPL-3.0）。当前文件尚未对应到可复现构建的上游源码提交，具体来源追溯和许可证合规核验仍待完成；此说明不代表已替换为官方上游构建。

## ROM 获取

- [itch.io 的 NES 游戏分类](https://itch.io/games/tag-nes)：选择作者发布、明确提供 NES ROM 下载的自制游戏；部分免费，部分付费。只有网页试玩或 PC 安装包的作品不能直接导入。
- [Morphcat Games 官方 itch.io 页面](https://morphcatgames.itch.io/)：查看作者提供的 NES 游戏和购买选项，以下单页是否包含 `.nes` 下载为准。
- [fcnesyouxi.top](https://www.fcnesyouxi.top/)：第三方 FC / NES 游戏资源站点，请自行确认资源授权。
- 免费、自制不等于公有领域，也不等于允许再分发；请遵守作者许可。不要将未获授权的商业 ROM 随插件打包。

## 安装说明

插件 ID 与目录为 `multi-emulator`，显示名为「多平台模拟器」。旧版 `nes-emulator` 的插件数据目录不会自动迁移到新 ID；如之前导入过游戏，需要在新插件中重新导入一次。

> 说明：加入三套独立运行时后插件目录约 30 MB，超过手工上传插件的 20 MB 解码上限；内置插件库随包分发不受此限制，手工上传需要精简或使用内置目录。

开发命令（仓库根目录）：

```sh
node_modules/.bin/tsc --noEmit -p plugins/multi-emulator
node_modules/.bin/vitest run plugins/multi-emulator/src/client/rom.test.ts plugins/multi-emulator/src/client/emulator-html.test.ts plugins/multi-emulator/src/client/runtime-html.test.ts plugins/multi-emulator/src/server/library.test.ts plugins/multi-emulator/src/server/core-assets.test.ts plugins/multi-emulator/src/server/runtime-assets.test.ts
npm run build:plugins -- plugins/multi-emulator
```
