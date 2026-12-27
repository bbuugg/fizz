# Magpie 网关

插件仅托管自己启动的 Magpie 进程；发现端口上已有兼容网关时只连接，不接管、停止或重启外部进程。所有启动、停止、重启和安装操作串行执行。停止会等待进程真正退出；启动必须等 `/v1/models` 就绪才算成功。

## 参数与 Web 登录

- 网关端口和 Web 管理端口须为 1024–65535 的整数；开启 Web 时两者不得相同。
- 开启托管 Web 界面前，先在插件设置中填写**固定访问密钥**：至少 16 位，只允许字母、数字和 `-._~`。打开管理地址后，用该密钥登录。空值或非法密钥会明确报错，不再静默回退到无法取回的随机密钥。
- 密钥使用宿主设置页的 secret 存储，不另存明文文件，也不回填到状态接口、登录 URL 或日志。遗忘密钥时在插件设置中重新填写即可，保存配置后宿主会重建插件进程。
- 子进程不继承宿主的 `MAGPIE_*` 环境变量。网关地址、Web 地址与访问密钥由插件设置统一决定。
- 已运行的外部网关有自己的 Web 地址和密钥；插件中的设置不会改变它，界面显示的地址仅为配置值。
- 自定义二进制路径须指向可执行文件，不支持在路径后拼命令行参数。无效路径会报错，不再静默运行 PATH 中的另一份程序。

## 状态栏快捷操作

启用插件后，底部状态栏显示 Magpie 的运行、安装或异常状态；状态每 10 秒刷新一次，点击入口时也会刷新。展开后可启动、停止、重启、刷新模型、打开已开启的 Web 管理界面，或进入面板与设置。不接管外部网关，停止和重启仅对托管进程开放；状态读取失败时显示「状态不可用」，不再将旧快照当作在线状态。

## 安装与更新

下载只由用户点击触发，登记为宿主后台任务，可从插件面板或后台任务面板取消。取消会等下载流、临时文件和进程恢复处理完成。安装前执行 SHA-256 校验，替换失败保留旧二进制；下载失败或取消时恢复原先托管的网关，卸载或停用插件时不会重启。

下载文件保存在插件数据目录 `bin/`，不修改自定义路径或系统 PATH 中的程序。若设置了自定义路径，下载新版后应清空该项以使用插件安装的版本。

## 开发

`npm run typecheck` → `npm run build`。单测使用仓库根目录的 Vitest：

```bash
./node_modules/.bin/vitest run plugins/magpie/src/server --maxWorkers=1
```

安装包需同时包含 `plugin.json`、`index.ts`、`src/server`、`src/shared`、`src/locales` 和 `client.js`。

## English

The plugin owns only processes it launches. Existing gateways are connected without taking over or stopping them. Lifecycle operations are serialized; startup waits for `/v1/models`, and shutdown waits for the actual process exit.

The managed web UI requires a fixed key in plugin settings (16+ letters, digits or `-._~`). Open the web address and sign in with that key. Keys remain in the host's secret settings and child environment, never in status responses, URLs or logs. Host `MAGPIE_*` environment variables are not inherited. Unmanaged gateways keep their own web address and credentials.

Ports must be integers between 1024 and 65535, and the gateway and web ports must differ. An invalid custom binary path fails explicitly rather than silently using another binary. Paths are not shell command lines.

Manual downloads are registered as host background tasks. Cancellation waits for cleanup and, where appropriate, restores the previously managed gateway. SHA-256 verification is mandatory. Failed replacement preserves the old binary. Downloads update only the plugin data directory's `bin/`, not custom binaries or PATH installations.

The status bar shows process, installation and error states, refreshed every 10 seconds and when opened. Its popover offers lifecycle controls, model refresh, the configured web UI and settings. External gateways cannot be stopped or restarted here. Failed status requests invalidate the old online indication.
