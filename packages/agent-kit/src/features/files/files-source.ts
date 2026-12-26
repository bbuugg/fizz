/**
 * 工作区文件面板的**数据来源**：`FilesSource` 接口 + 工作区适配工厂。
 *
 * 从 `FilesPanel.tsx` 抽出：文件树与文件预览现在是两颗平级标签，各自要构造一份
 * `FilesSource`（媒体 URL / 读 / 写 / 保存都走它）。共用这一份，避免两处实现漂移。
 *
 * 其余注释见接口方法自身。
 */
import { t } from '@fizz/i18n'
import { downloadJob, runTransfer } from '@fizz/agent-kit/shared/lib/file-transfer/jobs'
import { notifyWorkspaceFsChanged } from '@fizz/agent-kit/shared/lib/fs-changed'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { ApiError } from '@fizz/agent-client/api'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { FsContentSearchResult, FsListResult, FsSearchResult } from '@fizz/contracts/agent-api'

/**
 * 文件面板的**数据来源**抽象。
 *
 * 两处用同一种「文件树 + 预览 / 编辑」交互，但数据在完全不同的地方：
 * - **工作区**（Agent 会话）：服务端 `/api/workspaces/:id/files`，真源是跑 Agent 那台机器；
 * - **流程节点容器**：服务端反向代理到容器 bridge，真源是容器里的 `/workspace`。
 *
 * 与其复制一份面板，不如把「取目录 / 读文件 / 写文件 / 取媒体 URL」这四件事抽成接口 ——
 * 面板本身（树、懒加载、Monaco、预览、Ctrl+S）两种场景一字不改地复用。
 * 后加的「下载 / 在文件管理器中定位」同样走这个接口，且**各自按能力显隐**：容器
 * 工作台只实现 `download`（文件在镜像里，本机定位不到），桌面端的工作区两个都有，
 * web 宿主只有 `download`。
 */
export interface FilesSource {
  inspectLink?: import('../file-browser/file-link').InspectLink
  /** 根目录显示名（工作区名 / 容器工作区） */
  rootLabel: string
  /**
   * 列一个目录。
   *
   * `includeIgnored`：**只有工作区来源认它** —— 打开后连命中忽略规则的条目一起返回
   * （条目带 `ignored: true`，见「显示被忽略」开关）。容器 / 外部来源列的就是原样，
   * 多出来的这个参数对它们是空操作。
   *
   * 返回值是 `{ entries, truncated }` 而不是裸数组：`truncated` 表示「服务端因条目过多
   * 没列全」，界面得把它说出来（否则用户只会以为文件不见了）。
   */
  list(dir: string, includeIgnored?: boolean): Promise<FsListResult>
  /** 媒体文件的**可播放 URL**（图片 / 视频 / 音频预览用） */
  mediaUrl(path: string): Promise<string>
  read(path: string): Promise<{ content?: string; binary?: boolean; size?: number } | null>
  /**
   * 按文件正文搜索（文件面板的搜索框）。
   *
   * 只有工作区来源实现 —— 容器来源没有对应的服务端接口，面板据此不渲染搜索入口。
   * 失败时**抛错**（面板用 toast 提示错误），不像文件名搜索那样静默返回空列表。
   */
  searchContent?(
    query: string,
    opts?: { path?: string; limit?: number }
  ): Promise<FsContentSearchResult>
  /**
   * 按文件名 / 相对路径搜索（文件面板搜索框的「文件名」模式）。
   *
   * 走 `/api/workspaces/:id/files/search`（与 `@` 点名同一索引）：文件与目录都返回，
   * 查询带 `/` 时按相对路径匹配。失败时抛错（与 `searchContent` 一致）。
   */
  searchFiles?(query: string, opts?: { limit?: number }): Promise<FsSearchResult>
  /** 写文件；返回错误文本，null = 成功 */
  write(path: string, content: string): Promise<string | null>
  /** 另存为：未确认覆盖时必须原子创建；冲突由保存弹窗明确确认后重试。 */
  saveAs?(path: string, content: string, overwrite: boolean): Promise<{ ok: true } | { ok: false; conflict?: boolean; error: string }>
  /** 删除文件或目录（递归）；返回错误文本，null = 成功。不支持时返回 '不支持' */
  delete?(path: string): Promise<string | null>
  /** 复制文件或目录到指定父目录；返回错误文本，null = 成功。不支持时返回 '不支持' */
  copy?(path: string, dest: string): Promise<string | null>
  /** 移动 / 重命名文件或目录到指定父目录；返回错误文本，null = 成功。不支持时返回 '不支持'。
   * 传 `name` = 重命名（只换最后一段，父目录仍是 `dest`） */
  move?(path: string, dest: string, name?: string): Promise<string | null>
  /** 在某个目录下新建文件夹；返回错误文本，null = 成功。不支持时返回 '不支持' */
  mkdir?(dir: string, name: string): Promise<string | null>
  /** 在某个目录下新建（空）文件；返回错误文本，null = 成功。不支持时返回 '不支持' */
  createFile?(dir: string, name: string): Promise<string | null>
  /**
   * 把**本机选中的文件**上传到某个目录。
   *
   * 返回形状与其它方法不同（要能区分「同名冲突」与真失败）：冲突时调用方弹确认框，
   * 用户点头再带 `overwrite` 重传一次 —— 绝不静默盖掉同名文件。
   *
   * 只有 **web 宿主的工作区来源**实现它：desktop 的文件本机就够得着（要搬直接拖资源
   * 管理器），容器来源的文件在容器里、走的是另一套桥。没实现 = 面板不渲染上传入口。
   */
  upload?(
    dir: string,
    file: File,
    overwrite?: boolean
  ): Promise<{ ok: true } | { ok: false; conflict?: boolean; error: string }>
  /**
   * 把文件**下载到本机**（浏览器另存为）。返回错误文本，null = 已触发下载。
   *
   * 工作区来源走带鉴权的 `/media`；容器来源是同源 raw 直链。
   * 桌面宿主能定位时面板只用定位、不显示下载（同一槽位二选一），那时本方法不会被调用。
   */
  download?(path: string, fileName: string): Promise<string | null>
  /**
   * 把**文件夹**打包下载到本机（服务端打 zip）。返回错误文本，null = 已触发下载。
   *
   * 只有工作区来源提供（服务端能把这台机器上的目录打成 zip）；容器来源的文件在镜像里，
   * 其 raw 直链只认单个文件，所以不提供 —— 没提供 = 面板不给文件夹渲染「下载」入口。
   * 与单文件「下载」同一条显隐判据（`canDownload`）：desktop 宿主下文件本机就够得着，
   * 不需要下载按钮，这里也不会露出来。
   * `includeIgnored` 仅在用户确认后传 true；默认仍应用工作区忽略规则。
   */
  downloadDir?(path: string, fileName: string, includeIgnored?: boolean): Promise<string | null>
  /**
   * 在**本机**文件管理器里显示（选中）这个文件。只有「本机就够得着这些文件」的来源提供 ——
   * 桌面端的工作区（后端跑在这台机器上）。容器来源刻意不提供：文件在镜像里，本机定位不到；
   * web 宿主也没有这个方法。没提供 = 面板不渲染这个入口（不要给一个必然失败的按钮）。
   *
   * ⚠️ **声明了 ≠ 这个宿主能干这事**：`workspaceSource` 无条件赋值本方法（它要负责
   * 「相对路径 → 宿主机绝对路径」的拼接，只有工作区来源知道 `ws.path`），面板另有一道
   * `!!getAgentHostOrNull()?.revealInFileManager` 的判据 —— 少了它 web 下也会露出定位按钮，
   * 而下载按钮被"同一槽位二选一"顶掉，正好反了。
   */
  revealInFileManager?(path: string): Promise<string | null>
  /**
   * 在**本机**文件管理器里**打开这个目录**（进入它，而不是在父目录里选中它）。
   *
   * 与 `revealInFileManager` 平行的第二条出口：那个负责「文件」，这个负责「目录」——
   * 文件夹右键、文件树空白处（= 根目录）都用它。同样只有「本机就够得着这些文件」的来源
   * 提供，面板另有一道 `!!getAgentHostOrNull()?.openFileManagerAt` 的判据（见 `canOpenInFileManager`）。
   */
  openInFileManager?(path: string): Promise<string | null>
  /**
   * 把树里的**相对路径**换成这个来源所在机器上的**绝对路径**（右键菜单「复制绝对路径」用）。
   *
   * ⚠️ 与 `revealInFileManager` 是两码事：定位要求「本机就够得着这些文件」，复制绝对路径
   * 只要求「知道根目录」，所以 web 工作区来源也有 —— 那条路径在**跑 server 的那台机器**上
   * 是真实存在的（容器来源则是容器里的 `/workspace/...`），用户常拿它去终端 / 别的工具里用。
   *
   * 返回 `null` = 根目录此刻未知（工作区还没加载完 / 已被删）—— 面板会在点击时给出提示，
   * 而不是往剪贴板里塞一条拼错的路径。
   */
  absolutePath?(path: string): string | null
}

/**
 * 把工作区数据（`AgentApp`）适配成 `FilesSource`。
 *
 * `app.writeWorkspaceFile` 的返回形状与其它三个不同（错误在返回值里而不是抛异常），
 * 这里把它拉平到统一约定。
 *
 * ⚠️ **所有会改文件的出口都从这里过一遍**（保存 / 复制 / 剪切移动 / 删除 / 新建文件 /
 * 新建文件夹），成功后统一 `notifyWorkspaceFsChanged`。git 面板的改动列表靠它刷新
 * （见 `lib/fs-changed.ts`）—— 少挂一个，那个操作造成的 git 改动就得以「手动点刷新」
 * 才看得见。加新���写操作时**先在这里包一层**，别直接调 `app.*`。
 */
export function workspaceSource(getApp: () => AgentApp | undefined, workspaceId: string): FilesSource {
  /** 包一层「成功后喊一声文件变了」；返回形状不变（错误文本 / null = 成功） */
  const notifying = (kind: string, run: () => Promise<string | null>): Promise<string | null> =>
    run().then((err) => {
      if (err === null) notifyWorkspaceFsChanged(workspaceId, kind)
      return err
    })

  /**
   * 相对路径 → 宿主机绝对路径（定位 / 打开目录 / 复制绝对路径共用）。
   *
   * 分隔符**跟着根走**：根是 `C:\a\b` 就用 `\`，是 `/home/x` 就用 `/`。
   * 以前一律用 `/` 拼，Windows 下会拼出 `C:\Users\x\.fizz-server\conversations\<id>/conf`
   * 这种**混合形态** —— 复制到终端里难看，喂给资源管理器更糟（它认不出来时不报错，
   * 直接开「文档」，见 `apps/desktop/src/main/opener.ts` 的 `toNativePath`）。
   *
   * 每次调用现查工作区（而不是闭包捕获）：来源对象在挂载时建好，那会儿工作区可能还没加载完。
   */
  const absolutePathOf = (path: string): string | null => {
    const root = getApp()?.workspaces.find((w) => w.id === workspaceId)?.path
    if (!root) return null
    const base = root.replace(/[\\/]+$/, '')
    const tail = path.replace(/^[\\/]+/, '')
    if (!tail) return base
    const sep = base.includes('\\') || /^[A-Za-z]:/.test(base) ? '\\' : '/'
    const head = sep === '\\' ? base.replace(/\//g, '\\') : base
    return `${head}${sep}${tail.replace(/[\\/]/g, sep)}`
  }

  const download = async (path: string, fileName: string, isDir = false, includeIgnored = false) => {
    const app = getApp()
    if (!app?.api) return t('未连接')
    const { api, downloadWorkspaceFile } = app
    const hostLabel = app.workspaces.find((w) => w.id === workspaceId)?.name
    try {
      await downloadJob({ source: 'workspace', name: fileName, remotePath: path, hostLabel }, async (options) => {
        // 排队或重试时连接已切换，不能向另一台服务端请求同名路径。
        if (getApp()?.api !== api) throw new Error(t('未连接'))
        const error = await downloadWorkspaceFile(workspaceId, path, fileName, isDir, includeIgnored, options)
        if (error) throw new Error(error)
      })
      return null
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }

  return {
    rootLabel: getApp()?.workspaces.find((w) => w.id === workspaceId)?.name ?? '',
    // 只有这个来源支持「连被忽略的一起列」—— 忽略规则是工作区列表接口自己施加的
    inspectLink: (path, kind) => getApp()?.api?.fileLink(path, kind, { workspaceId }) ?? Promise.reject(new Error(t('未连接'))),
    list: (dir, includeIgnored) =>
      getApp()?.listWorkspaceFiles(workspaceId, dir, includeIgnored) ??
      Promise.resolve<FsListResult>({ entries: [] }),
    mediaUrl: async (path) => (await getApp()?.fetchWorkspaceMedia(workspaceId, path)) ?? '',
    read: (path) => getApp()?.readWorkspaceFile(workspaceId, path) ?? Promise.resolve(null),
    searchContent: async (query, opts) => {
      const app = getApp()
      if (!app) throw new Error(t('未连接'))
      return app.searchWorkspaceFileContents(workspaceId, query, opts)
    },
    searchFiles: async (query, opts) => {
      const app = getApp()
      if (!app) throw new Error(t('未连接'))
      return app.searchWorkspaceFiles(workspaceId, query, opts?.limit)
    },
    write: (path, content) =>
      notifying('write', () =>
        getApp()?.writeWorkspaceFile(workspaceId, path, content) ?? Promise.resolve(t('未连接'))
      ),
    saveAs: async (path, content, overwrite) => {
      const api = getApp()?.api
      if (!api) return { ok: false, error: t('未连接') }
      try {
        await api.writeWorkspaceFile(workspaceId, path, content, overwrite)
      } catch (err) {
        return { ok: false, conflict: err instanceof ApiError && err.status === 409,
          error: err instanceof Error ? err.message : String(err) }
      }
      notifyWorkspaceFsChanged(workspaceId, 'write')
      return { ok: true }
    },
    // 约定：null = 成功，字符串 = 错误文本。`notifying` 原样返回内层结果，成功的 null
    // 不能再被 `?? '未连接'` 兜成假错误 —— 否则删成功了也要报「未连接」。
    delete: (path) =>
      notifying('delete', async () => {
        const r = await getApp()?.deleteWorkspaceFile(workspaceId, path)
        if (!r) return t('未连接')
        return r.ok ? null : r.error
      }),
    copy: (path, dest) =>
      notifying('copy', async () => {
        const r = await getApp()?.copyWorkspaceFile(workspaceId, path, dest)
        if (!r) return t('未连接')
        return r.ok ? null : r.error
      }),
    move: (path, dest, name) =>
      notifying('move', async () => {
        const r = await getApp()?.moveWorkspaceFile(workspaceId, path, dest, name)
        if (!r) return t('未连接')
        return r.ok ? null : r.error
      }),
    mkdir: async (dir, name) =>
      notifying('mkdir', async () => {
        const app = getApp()
        if (!app?.api) return t('未连接')
        // 工作区相对路径直接交给服务端：远端工作区由后端拼远端根，前端不碰路径拼接
        // （以前拼 `ws.path` 走的是「宿主机绝对路径」那条接口，远端工作区根本建不了）
        return app.createWorkspaceDir(workspaceId, dir, name)
      }),
    // 新建文件 = 写一个空内容的文件（写接口本身就是 create-or-overwrite）
    createFile: (dir, name) =>
      notifying('create', () =>
        getApp()?.writeWorkspaceFile(workspaceId, dir ? `${dir}/${name}` : name, '') ??
        Promise.resolve(t('未连接'))
      ),
    /**
     * 上传本机文件到工作区目录（Web / desktop 文件选择器与拖拽共用）。
     *
     * 走 `app.api.uploadWorkspaceFile`（JSON + base64 → 服务端按**字节**落盘）：**不能**
     * 塞进上面的 `write` —— 那条路是 UTF-8 文本，图片 / 压缩包会被写坏。
     *
     * 这里不用 `notifying`：它只认「错误文本 | null」，而 409 是「同名文件已存在」这种
     * **问过用户就能继续**的结果，不是一句错误文案。成功时手动喊一声 `notifyWorkspaceFsChanged`。
     */
    upload: async (dir, file, overwrite) => {
      const app = getApp()
      if (!app?.api) return { ok: false, error: t('未连接') }
      const path = dir ? `${dir}/${file.name}` : file.name
      try {
        const api = app.api
        const outcome = await runTransfer({
          source: 'workspace', kind: 'upload', name: file.name, remotePath: path, size: file.size,
          hostLabel: app.workspaces.find((w) => w.id === workspaceId)?.name,
          // 原接口直接写目标（包括确认覆盖），不允许中途取消留下半份，也不自动重放覆盖授权。
          canCancel: false, retry: false,
          needsConfirmation: (error) => !overwrite && error instanceof ApiError && error.status === 409,
          run: async (_, report) => {
            await api.uploadWorkspaceFile(workspaceId, path, file, overwrite ?? false, report)
          }
        })
        if (outcome === 'canceled') return { ok: false, error: t('已取消') }
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          return { ok: false, conflict: true, error: err.message }
        }
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
      notifyWorkspaceFsChanged(workspaceId, 'upload')
      return { ok: true }
    },
    // 只读动作：不写文件，不必 notifyWorkspaceFsChanged
    download,
    downloadDir: (path, fileName, includeIgnored) => download(path, fileName, true, includeIgnored),
    /**
     * 在系统文件管理器里定位。本来源永远赋值它：这里要负责「相对路径 → 宿主机绝对路径」
     * 的拼接，而只有工作区来源知道 `ws.path`。
     *
     * **能不能调由面板另外判**（`!!getAgentHostOrNull()?.revealInFileManager`）—— web 宿主
     * 没实现这个方法，按钮压根不会露出来，走到这里说明宿主支持、只是路径没解析对。
     */
    revealInFileManager: async (path) => {
      const reveal = getAgentHostOrNull()?.revealInFileManager
      if (!reveal) return t('当前环境不支持在文件管理器中定位')
      const abs = absolutePathOf(path)
      if (abs === null) return t('工作区目录未知')
      const r = await reveal(abs)
      return r.ok ? null : (r.error ?? t('打开文件管理器失败'))
    },
    /**
     * 在文件管理器里**打开目录**（文件夹右键 / 文件树空白处 = 根目录）。与上面共用同一份
     * 「相对路径 → 绝对路径」拼接；Windows 的 explorer 认带尾斜杠的目录路径，还是顺手去掉。
     */
    openInFileManager: async (path) => {
      const open = getAgentHostOrNull()?.openFileManagerAt
      if (!open) return t('当前环境不支持在文件管理器中打开')
      const abs = absolutePathOf(path)
      if (abs === null) return t('工作区目录未知')
      const r = await open(abs.replace(/[\\/]+$/, ''))
      return r.ok ? null : (r.error ?? t('打开文件管理器失败'))
    },
    // 「复制绝对路径」：与定位共用同一份拼接（见上），只是不要求宿主机够得着
    absolutePath: absolutePathOf
  }
}
