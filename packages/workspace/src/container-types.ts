/** 容器型项目：预置镜像、资源限额、配置与快照类型（前后端共用）。 */

/**
 * 可选运行环境（镜像）id。`CONTAINER_ENV_IMAGES` 里的键。
 *
 * ⚠️ **一律不带连字符**：镜像 tag 可在设置页按环境覆盖（见
 * `apps/server/src/server/container-projects/image.ts` 的 `tagOf`），历史约定沿用不带连字符的 id。
 */
export type ContainerEnvId = 'node' | 'php' | 'golang' | 'vite' | 'nextjs'

/** 预置镜像的一项：只暴露 id / 展示名 / 镜像 tag / 建议预览端口。 */
export interface ContainerEnvImage {
  id: ContainerEnvId
  /** 界面上显示的运行环境名 */
  label: string
  /** docker 镜像 tag */
  image: string
  /**
   * 这个环境默认监听的预览端口：创建项目时**服务端直接采用**（用户不填、也看不到），
   * 同时用它做 `docker run -p` 的容器侧端口与系统提示词里的「监听这个端口」。
   */
  suggestedPreviewPort?: number
  /**
   * 镜像自带的自动启动命令（容器里 `npm run <这个>`）：工作区**没有**
   * `.fizz/container/start.mjs` 时，容器启动会自动铺内置模板并把它跑起来。
   *
   * ⚠️ 必须与镜像里的 `ENV FIZZ_CONTAINER_AUTOSTART` 一致（真正干活的是镜像里的
   * `autostart.mjs`，这里只用于系统提示词告诉模型「不用再写启动脚本」）。
   * 缺省 = 不自动启动（node / php / golang 三个镜像的行为完全不变）。
   */
  autoStart?: string
}

/**
 * 预置镜像清单：用户建项目时从这里**手选**（不做 AI 自动匹配）。
 *
 * ⚠️ 项目记录里只存 `id`（`ContainerEnvId`），**不存 tag** —— tag 会随重建漂移。
 * ⚠️ 换镜像 = 改 `ContainerProjectConfig.image` 并**销毁旧容器按新镜像重建**。
 */
export const CONTAINER_ENV_IMAGES: readonly ContainerEnvImage[] = [
  { id: 'node', label: 'Node.js 24', image: 'fizz/agent-node:latest', suggestedPreviewPort: 3000 },
  { id: 'php', label: 'PHP 8.5', image: 'fizz/agent-php:latest', suggestedPreviewPort: 8000 },
  { id: 'golang', label: 'Go 1.27', image: 'fizz/agent-golang:latest', suggestedPreviewPort: 8081 },
  /*
   * Web 栈（Vite）：Node 24 + Vite / React / Tailwind（`docker/container-project/vite.Dockerfile`）。
   *
   * 与 `node` 的区别不是语言版本，而是**开箱即用**：镜像里烘了一份 Vite + React + TS +
   * Tailwind v4 模板（`docker/container-project/starter`），并且要求容器启动时自动把它铺进
   * 空的 `/workspace`、装好依赖、`npm run dev` 起在预览端口上（镜像里 `FIZZ_CONTAINER_AUTOSTART`）。
   * 所以新建一个这类项目、什么都不填，打开就有页面。
   *
   * 端口与 `node` 同为 3000：映射是**按项目**分配的（`-p 127.0.0.1:<随机>:3000`），两个
   * 镜像各自的项目互不影响，不必为了错开而故意换一个没人习惯的端口。
   */
  {
    id: 'vite',
    label: 'Node 24 + Vite / React / Tailwind',
    image: 'fizz/agent-vite:latest',
    suggestedPreviewPort: 3000,
    autoStart: 'dev'
  },
  /*
   * Web 栈（Next.js）：Node 24 + Next.js / React / Tailwind / lucide-react
   * （`docker/container-project/nextjs.Dockerfile`，模板 `docker/container-project/starter-nextjs`）。
   *
   * 与 `vite` 同一档「开箱即用」，差别只在框架：App Router + 服务端组件 + `next dev`。
   * 启动参数不走 Vite 那套（`next dev` 认 `-H/--hostname`、且没有 `--strictPort`），
   * 由镜像的 `FIZZ_AUTOSTART_ARGS` 交给 `autostart.mjs` 拼。
   *
   * 端口同为 3000：映射按项目分配，与 `vite` 的项目互不影响。
   */
  {
    id: 'nextjs',
    label: 'Node 24 + Next.js / Tailwind',
    image: 'fizz/agent-nextjs:latest',
    suggestedPreviewPort: 3000,
    autoStart: 'dev'
  }
]

/**
 * 容器资源限额的合法区间：**前端即时校验与服务端最终校验共用这一份**。
 *
 * 内存下限取 64 MB —— docker 本身允许更低，但低于这个数镜像里的运行时基本起不来，
 * 早点拦住比让人对着「容器没起来」猜更清楚；上限只是防手滑多按几个 0，不是物理上限。
 */
export const CONTAINER_MEMORY_LIMIT_MIN_MB = 64
export const CONTAINER_MEMORY_LIMIT_MAX_MB = 1024 * 1024
export const CONTAINER_CPUS_MAX = 1024

/**
 * 预览 key 的 query 参数名：应用内 iframe 拼地址、公网入口校验都认这一个。
 *
 * 之所以是 query 而不只是 cookie：iframe 首次导航必须自带 key（浏览器此时还没有 cookie），
 * 服务端校验通过后把它写成 cookie，页面里的子资源请求才能自动带上（见 `public-gateway.ts`）。
 */
export const PREVIEW_KEY_QUERY = 'fizz_key'

/** 预览 key 的形状：8-64 位 `[A-Za-z0-9_-]`（URL / cookie 里都不用再转义） */
export const PREVIEW_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/

/**
 * 容器型项目的配置：**有这个字段就是容器型项目**，缺省 = 普通（登记目录）项目。
 *
 * 它是 `AgentWorkspace` 的**可选**子字段，老数据没有它 → 按普通项目走、行为与现在逐字一致，
 * 所以**不需要** `DATA_VERSION` 迁移（没有改任何已有字段的默认值）。
 */
export interface ContainerProjectConfig {
  /** 目录名 / 容器名后缀 / 公网子域标签：创建时随机生成，之后不变 */
  slug: string
  /** 镜像环境 id（`CONTAINER_ENV_IMAGES` 里的键），换镜像 = 改这个 + 重建容器 */
  image: ContainerEnvId
  /**
   * 容器内预览服务端口（**不能是 8080**）：**由系统按镜像自动定**（node 3000 / php 8000 /
   * golang 8081），用户不填也不可见 —— 用户只拿到 `https://<slug>.<域名>`。
   *
   * 它只影响两件事：`docker run -p 127.0.0.1:<随机>:<这个端口>` 与提示词里告诉模型
   * 「监听这个端口」。宿主侧的端口每次启动重新分配（`allocateHostPort`），而域名始终按
   * slug 现查当前映射（见 `public-gateway.ts`）—— 所以宿主端口漂移对用户不可见。
   */
  previewPort?: number
  /** 是否对外发布（公网子域可访问）：**新建默认开**，可关掉退回本机回环预览 */
  exposed?: boolean
  /**
   * 预览 key：**未对外发布时**访问预览页要带上它（`?fizz_key=<key>` 或 cookie）。
   * 对外发布（`exposed === true`）后不再校验 —— 拿到域名的人都能看。
   *
   * 创建时自动生成；可在「容器设置」里重新生成。应用内预览会自动把它拼进公网地址，
   * 所以本机用户永远不用手输；把链接发给别人 = 把 key 一起给出去了（私密分享）。
   *
   * 老数据没有这个字段 → 未发布时公网入口一律 401（没有可用的 key），
   * 去「容器设置」点一次「重新生成」即可。
   */
  previewKey?: string
  /**
   * 容器内存上限（MB）。**缺省 / `0` = 不限制**（留给 docker 默认，即宿主机全部内存）。
   *
   * 只在 `docker run` 时生效（`--memory <n>m`）—— 容器是「run 那一刻的形状」，改了不会
   * 影响已经在跑的容器：要么走「保存并重启」，要么等下一次启动时由运行参数指纹自动重建
   * （见 `apps/server/.../container-projects/lifecycle.ts` 的 `specOf`）。
   */
  memoryLimitMb?: number
  /**
   * 容器 CPU 上限（核，允许小数如 `1.5`）。**缺省 / `0` = 不限制**（`--cpus`）。
   *
   * 与 `memoryLimitMb` 同一套「改了要重建才生效」的语义。
   */
  cpus?: number
  createdAt: number
}

/** 容器型项目在宿主机上的**瞬时运行态**（不落盘，由 `docker inspect` 现读）。 */
export interface ContainerProjectState {
  workspaceId: string
  slug: string
  image: ContainerEnvId
  /**
   * 实际使用的 docker 镜像 tag（可能被设置页的自定义 tag 覆盖）。
   *
   * 项目记录里只存 `image`（环境 id），界面要回答「这个项目到底跑在哪个镜像上」时
   * 必须看这一项 —— 环境 id 只是「Node / PHP」这种人话分类，不是镜像名。
   */
  imageTag?: string
  /**
   * 运行态。
   *
   * `stopping` 是**用户点了停止、`docker stop` 还没返回**的那几秒（它有 5s 优雅退出窗口，
   * 容器里那个服务不理会 SIGTERM 时会走满）。这一段容器其实还在跑（`docker ps` 仍列着它），
   * 但「还能不能干活」已经是否定的 —— 所以它**必须和 `running` 分开**：主区域的门据此
   * 收起对话面板（否则用户点了停止，界面还停在对话里，看着像没停成），侧栏据它显示
   * 「停止中」。别把它并回 `running`，也别并回 `stopped`（那时容器还没退干净）。
   */
  state: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'
  /**
   * 启动阶段：`prepare` | `image` | `run` | `health`。
   *
   * `prepare` 是用户点了启动之后的第一段（探 docker / 读现有容器 / 比对容器形状），
   * 慢在 dockerd 时可能持续数秒 —— 界面靠它证明「确实在动」，而不是停在「没在运行」。
   */
  phase?: string
  /** `docker build` 的流式日志（启动态界面可展开） */
  buildLog?: string
  /** 宿主分配给容器内 agent 控制面（`:8080`）的回环端口 */
  agentPort?: number
  /** 宿主分配给容器内预览服务的回环端口 */
  previewPort?: number
  /**
   * 落盘配置与**当前容器形状**不一致（改了内存 / CPU / 镜像但还没重启）。
   *
   * 只用于界面提示「有改动待生效」—— 下一次启动（`doStart`）会按运行参数指纹自动删容器
   * 重建，不需要用户做任何事；想立刻生效走「重启容器」。
   */
  pendingRestart?: boolean
  error?: string
}

/** 容器型项目的整体快照（state ws 的一个域）。 */
export interface ContainerProjectsSnapshot {
  /** 服务端是否具备该能力（docker 可用）；`false` 时前端整块不渲染 */
  available: boolean
  /** `available === false` 时的人话原因 */
  reason?: string
  /**
   * 公网域名清单（**只来自设置页**，可多个）。
   *
   * **只在「现在真的能用」时才给**：没配域名、或配了但公网入口端口没在监听
   * （`FIZZ_PUBLIC_HTTP_PORT` 没配）都缺省 —— 界面据此把「公网」那一段置灰，
   * 而不是给一个打不开的地址。判据见 server 的 `publicGatewayEnabled()`。
   *
   * 前端预览取**第一个**域名拼 `<slug>.<域名>`（多个域名等价，任一个都能打开）。
   */
  domains?: string[]
  projects: ContainerProjectState[]
}

/**
 * 一个容器镜像的状态（设置页「容器」用）。
 *
 * `env === 'base'` 是所有环境镜像的父层（`fizz/agent-runtime:latest`）—— 它单独列出来，
 * 因为 base 缺失时单独构建环境镜像会在 `FROM` 那行直接失败，界面必须让人先看见它。
 */
export interface ContainerImageInfo {
  env: ContainerEnvId | 'base'
  /** 展示名（`CONTAINER_ENV_IMAGES` 的 label / 基础层的人话名） */
  label: string
  /** 实际使用的镜像 tag（可能被设置页的自定义 tag 覆盖） */
  tag: string
  exists: boolean
  /** `docker build` 正在跑（前端据此轮询） */
  building: boolean
  /** 最近一次构建失败的错因；成功后清空 */
  error?: string
  /** 镜像大小（字节）；不存在时缺省 */
  sizeBytes?: number
  /** 镜像构建时间（毫秒）；不存在时缺省 */
  createdAt?: number
  /** tag 由环境变量接管：只检测存在性，**不提供构建**（镜像由用户自己管） */
  overridden: boolean
  /** 构建日志尾部（构建中 / 失败时给界面看） */
  log: string[]
}

/** 容器镜像快照（`GET /api/container-images`，设置页「容器」的数据源）。 */
export interface ContainerImagesSnapshot {
  /** 服务端是否具备该能力（docker daemon 可用） */
  available: boolean
  /** `available === false` 时的人话原因 */
  reason?: string
  /** docker daemon 版本（`available === false` 时缺省） */
  version?: string
  base: ContainerImageInfo
  envs: ContainerImageInfo[]
}

/**
 * 容器内 agent 允许使用的工具白名单（**宿主与容器共用一份**）。
 *
 * 只留纯文件读写 / 命令执行 / 网络 / 追问：显式排除 `browser_*`、任何 `mcp__*`（它们的作业面在宿主、不在容器里）。
 *
 * ⚠️ **不要加 `todowrite`**：这张表是给容器入口 `filterToolSet(buildAgentTools(...))` 用的，
 * 而 `todowrite` 由插件（`plugins/todowrite`）单独挂载，并不在 `buildAgentTools` 的产物里
 * （容器入口 `agent-host.mjs` 显式挂同一份插件）。名字写进来会让
 * `filterToolSet` 在每一轮起跑前抛「includeTools 里有不存在的工具：todowrite」。
 */
export const CONTAINER_AGENT_TOOL_KEYS: readonly string[] = [
  'read',
  'write',
  'edit',
  'glob',
  'grep',
  'run_command',
  'skill',
  'web_fetch',
  'ask'
]

/**
 * 容器内运行时协议的版本号。
 *
 * 宿主（`apps/server/.../container-projects/turn.ts`）与容器（`docker/container-project/runtime/agent-host.mjs`）
 * 各持**同一份字面值**（容器那份是独立 mjs、没法 import 本包，只能也是字面值），
 * 宿主握手时比对 `/health` 的 `protocolVersion`：不一致直接报「镜像版本与 server 不匹配，
 * 请重建容器」，而不是让帧静默对不上。**改容器内 `/runs` 的请求体或帧形状就把它 +1。**
 */
export const CONTAINER_PROTOCOL_VERSION = 9

/**
 * 创建容器型项目的入参。
 *
 * ⚠️ **没有 `previewPort`**：预览端口是「框架监听哪个端口」的内部细节，用户拿到的是域名。
 * 服务端按镜像（`CONTAINER_ENV_IMAGES[].suggestedPreviewPort`）自动定，见
 * `apps/server/.../container-projects/create.ts`。
 */
export interface ContainerProjectCreateInput {
  /** 展示名（可空，默认取 slug 目录名）；**不进目录名** */
  name?: string
  image: ContainerEnvId
  /** 可选：创建后立刻从这个地址 clone */
  gitUrl?: string
  /** 内存上限（MB）；缺省 / `0` = 不限制（见 `ContainerProjectConfig.memoryLimitMb`） */
  memoryLimitMb?: number
  /** CPU 上限（核）；缺省 / `0` = 不限制（见 `ContainerProjectConfig.cpus`） */
  cpus?: number
}

/** 修改容器型项目的入参（都缺省 = 不改）。 */
export interface ContainerProjectUpdateInput {
  name?: string
  image?: ContainerEnvId
  /** 公网访问开关（新建默认开）；关掉后只保留本机回环预览 */
  exposed?: boolean
  /**
   * 预览 key。`undefined` = 不改；传新值 = 换掉（前端「重新生成」时传新值）。
   * 形状校验见 `PREVIEW_KEY_PATTERN`（8-64 位 `[A-Za-z0-9_-]`）。
   */
  previewKey?: string
  /**
   * 内存上限（MB）。`undefined` = 不改；**`0` = 取消限制**（不能靠 `undefined` 表达，
   * 否则「清空输入框」永远改不掉旧值）。
   */
  memoryLimitMb?: number
  /** CPU 上限（核）。`undefined` = 不改；**`0` = 取消限制** */
  cpus?: number
}
