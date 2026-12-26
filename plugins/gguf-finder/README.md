# GGUF 下载（gguf-finder）

搜索 Hugging Face 生态（HF-Mirror / Hugging Face / HF.co / ModelScope）上的 GGUF 量化模型，按量化位宽分组展示仓库文件与体积，生成多源直链，支持一键复制与在系统浏览器打开下载（不经过 Fizz 服务端代理文件内容）。

## 功能

- 模型搜索：关键词、排序（热度 / 下载 / 点赞 / 最近更新 / 最新发布）、任务类型筛选、镜像源选择、cursor 分页；
- 量化分组：按 `q2_k` / `q3_k_m` / `q4_0` / `q4_k_m` / `q5_k_m` / `q6_k` / `q8_0` / `fp16` / `bf16` 等推断位宽分组，分片文件（`-00001-of-0000N.gguf`）自动合并；
- 直链获取：每个文件/分片提供复制直链、直接下载链接，分片模型支持一键复制全部直链；
- 模型简介：按需拉取并渲染 README.md；
- 源回退：ModelScope 没有对应仓库时自动回退到 HF-Mirror，并在界面提示。

## 结构

- `plugin.json`：插件清单（host 运行，单 `main` 视图）；
- `src/server`：RPC 方法 `search` / `tree` / `readme`，由 Node 端请求上游 API；
- `src/shared`：前后端共用的类型、镜像常量与链接/格式化工具；
- `src/client`：搜索页、模型详情页、README 渲染与中文/英文文案；
- `client.js`：由 `npm run build:plugins -- plugins/gguf-finder` 生成的插件前端产物。
