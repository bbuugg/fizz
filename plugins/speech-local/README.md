# 本地语音识别插件

通过 `ctx.speech.register()` 接入 Fizz 当前的服务端语音 provider 契约。采集、16 kHz PCM、WebSocket、取消与结果交付仍由宿主管理；插件负责模型下载和推理。

## 使用

打开 **设置 → 插件 → 本地语音识别**，主动下载并选择一个模型，然后在 **设置 → 语音** 选择「本地语音模型」。模型约 25 MB–2.19 GB，下载后只保存在本机插件数据目录，不随应用安装包分发。下载完成会自动将它设为当前模型。

模型与下载源在插件设置详情的内嵌面板中管理：

- **当前模型**：从已下载的模型中选择，选中后立即切换；
- **模型管理**：下载、取消、删除模型（删除会二次确认），下载中行内显示进度；
- **下载源**：点击设置行弹出选项，默认 `hf-mirror.com` 镜像；部分网络下 `huggingface.co` 无法直连，可切回官方。下载源只替换主机名，仓库路径与固定 revision 不变，文件仍按 SHA-256 校验，且只影响之后开始的下载；
- **语音服务**：显示当前是否已配置。

流式模型（sherpa-onnx，支持边说边出字）：

- **Sherpa Zipformer 中文轻量 · 流式**：约 25 MB，轻量中文流式模型；
- **Sherpa Zipformer 中文 · 流式**：约 165 MB，中文识别更准；
- **Sherpa Zipformer 中英 · 流式**：约 198 MB，中英文混合语音。

非流式 / 兼容模型（transcribe-cpp）：

- **Nemotron Streaming 3.5 · Q8**：推荐，多语言（含中文），支持中间结果；
- **Whisper Medium · Q8**：语言覆盖广，但内存与推理开销较高，停止后返回结果；
- **Qwen3-ASR 0.6B · Q8**：中文与方言准确率高，自动识别 30 种语言，停止后返回结果；
- **Qwen3-ASR 1.7B · Q8**：同系列更高精度，体积约 2.19 GB，停止后返回结果；
- **Fun-ASR-Nano 2512 · Q8**：中英日与中文方言、口音识别，停止后返回结果。

模型由各自 Hugging Face 仓库托管；下载时固定 revision、核对文件大小与 SHA-256。请在使用前查看各模型仓库的许可证：sherpa-onnx 流式模型与 Whisper、Qwen3-ASR 为 Apache-2.0；Fun-ASR-Nano 采用 FunASR Model License v1.1（非 Apache/MIT，使用与分发需署名并保留模型名称）；Nemotron 采用各自的模型许可。本插件和 Fizz 不重新分发模型文件。

## 运行隔离

`transcribe-cpp`、`sherpa-onnx-node` 及其平台原生包安装在插件依赖根。原生推理运行于独立 Node 子进程；载入、推理崩溃或超时不会直接拖垮服务端主进程。桌面 Electron 子进程以 `ELECTRON_RUN_AS_NODE=1` 启动；macOS / Linux 下由父进程注入平台原生库搜索路径（`DYLD_LIBRARY_PATH` / `LD_LIBRARY_PATH`）。

`worker.mjs` 是插件运行文件，不是被客户端构建器 bundle 的 UI 文件；构建 / 打包配置会把整个插件目录连同插件依赖一并分发。
