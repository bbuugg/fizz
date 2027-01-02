/**
 * 共享浏览器的工具栏：导航 + 面包屑 + 根/常用位置 + 刷新 + 新建 + 上传 + 视图 + 隐藏。
 *
 * 能力按 `BrowserSource` 的可选方法显隐（没 `roots` 不画盘符、没 `createFile` 不画
 * 新建文件、没 `upload` 不画上传），不另设开关矩阵。
 *
 * ⚠️ 断行用的是**面板容器宽度**（`@container/file-browser`），不是浏览器视口：
 * 侧栏展开 / 面板被拖窄时也要能换行。类名断言在 `browser-toolbar.test.ts`。
 */
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Eye,
  EyeOff,
  FilePenLine,
  FilePlus2,
  FolderDown,
  FolderPlus,
  HardDrive,
  Home,
  LayoutGrid,
  List,
  RefreshCw,
  Upload
} from 'lucide-react'
import { Button } from '@fizz/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { ToolButton } from '@fizz/agent-kit/features/file-browser/browser-tile'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { FileBrowserController } from '@fizz/agent-kit/features/file-browser/use-file-browser'

export interface BrowserToolbarProps {
  browser: FileBrowserController
  /** 左侧标题（SFTP 是「主机名（user@host）」） */
  title?: React.ReactNode
  /** 上传下拉里的额外项（本地：远程下载） */
  uploadMenuExtra?: React.ReactNode
  /** 常用位置下拉底部额外项（本地：回收站） */
  placesMenuExtra?: React.ReactNode
  /** 视图切换之前的额外入口（SFTP：跳转路径） */
  extra?: React.ReactNode
  onPickFiles: () => void
  onPickDir: () => void
  onNewDraft?: () => void
  onNewFile?: () => void
  onNewDir?: () => void
  uploadDisabled?: boolean
}

export function BrowserToolbar({
  browser,
  title,
  uploadMenuExtra,
  placesMenuExtra,
  extra,
  onPickFiles,
  onPickDir,
  onNewDraft,
  onNewFile,
  onNewDir,
  uploadDisabled
}: BrowserToolbarProps): React.JSX.Element {
  const tr = useT()
  const { source, roots } = browser
  const viewIsGrid = browser.view === 'grid'
  const canUpload = Boolean(source.upload) && !uploadDisabled

  return (
    <div className="flex flex-wrap shrink-0 items-center gap-1 px-2 py-1.5 @2xl/file-browser:flex-nowrap">
      {title ? (
        <span className="shrink-0 max-w-48 truncate text-xs font-medium text-muted-foreground" title={typeof title === 'string' ? title : undefined}>
          {title}
        </span>
      ) : null}
      <ToolButton
        icon={<ArrowLeft className="size-4" />}
        label={tr('后退')}
        onClick={browser.back}
        disabled={!browser.canBack}
      />
      <ToolButton
        icon={<ArrowRight className="size-4" />}
        label={tr('前进')}
        onClick={browser.forward}
        disabled={!browser.canForward}
      />
      <ToolButton
        icon={<ArrowUp className="size-4" />}
        label={tr('上一级')}
        onClick={browser.goUp}
        disabled={!browser.canUp}
      />
      <ToolButton
        icon={<Home className="size-4" />}
        label={tr('主目录')}
        onClick={() => void browser.goHome()}
        disabled={!roots && !source.home}
      />
      {roots ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="size-7 shrink-0 p-0"
              title={tr('这台电脑 / 常用位置')}
              aria-label={tr('这台电脑')}
            >
              <HardDrive className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            {roots.places.map((place) => (
              <DropdownMenuItem key={place.id} onSelect={() => void browser.navigateTo(place.path)}>
                <Home className="size-3.5" />
                <span className="truncate">{place.label}</span>
                <span className="ml-auto max-w-24 truncate font-mono text-[10px] text-muted-foreground">
                  {place.path}
                </span>
              </DropdownMenuItem>
            ))}
            {roots.drives.length ? <DropdownMenuSeparator /> : null}
            {roots.drives.map((drive) => (
              <DropdownMenuItem key={drive.id} onSelect={() => void browser.navigateTo(drive.path)}>
                <HardDrive className="size-3.5" />
                <span className="truncate">{drive.label}</span>
              </DropdownMenuItem>
            ))}
            {placesMenuExtra ? <DropdownMenuSeparator /> : null}
            {placesMenuExtra}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <ToolButton
        icon={<RefreshCw className={cn('size-4', browser.loading && 'animate-spin')} />}
        label={tr('刷新')}
        onClick={() => browser.reload()}
      />

      {/* 面包屑（可点，横向溢出时自己滚） */}
      <div className="mx-0 flex basis-full min-w-24 flex-1 items-center gap-0.5 overflow-x-auto no-scrollbar rounded-md bg-secondary/60 px-2 py-1 @2xl/file-browser:basis-auto @2xl/file-browser:mx-1">
        {browser.crumbs.length === 0 ? (
          <span className="text-xs text-muted-foreground">{tr('加载中…')}</span>
        ) : (
          browser.crumbs.map((crumb, i) => (
            <span key={crumb.path} className="flex shrink-0 items-center gap-0.5">
              {i > 0 ? <ChevronDown className="size-3 -rotate-90 text-muted-foreground" /> : null}
              <button
                type="button"
                className={cn(
                  'max-w-40 truncate rounded px-1 text-xs hover:bg-background/80',
                  i === browser.crumbs.length - 1
                    ? 'font-medium text-foreground'
                    : 'text-muted-foreground',
                  browser.dropPath === crumb.path && 'bg-primary/20 ring-1 ring-primary'
                )}
                title={crumb.path}
                onClick={() => void browser.navigateTo(crumb.path)}
                onDragOver={(e) => browser.onDirDragOver(crumb.path, e)}
                onDragLeave={() => browser.clearDropPath(crumb.path)}
                onDrop={(e) => browser.onDirDrop(crumb.path, e)}
              >
                {crumb.label}
              </button>
            </span>
          ))
        )}
      </div>

      <ToolButton
        icon={browser.showHidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
        label={browser.showHidden ? tr('隐藏以 . 开头的文件') : tr('显示隐藏文件')}
        active={browser.showHidden}
        onClick={() => browser.setShowHidden(!browser.showHidden)}
      />
      {onNewDraft ? (
        <ToolButton
          icon={<FilePenLine className="size-4" />}
          label={tr('新建临时文件')}
          onClick={onNewDraft}
        />
      ) : null}
      {source.createFile && onNewFile ? (
        <ToolButton
          icon={<FilePlus2 className="size-4" />}
          label={tr('新建文件')}
          onClick={onNewFile}
        />
      ) : null}
      {source.mkdir && onNewDir ? (
        <ToolButton
          icon={<FolderPlus className="size-4" />}
          label={tr('新建文件夹')}
          onClick={onNewDir}
        />
      ) : null}
      {source.upload ? (
        <div className="flex shrink-0 items-center">
          <Button
            size="sm"
            className="h-7 gap-1 rounded-r-none px-2 text-xs"
            disabled={!canUpload}
            title={tr('上传文件（可多选）')}
            onClick={onPickFiles}
          >
            <Upload className="size-3.5" />
            {tr('上传')}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                className="h-7 rounded-l-none border-l border-primary-foreground/25 px-1"
                disabled={!canUpload}
                title={tr('上传文件 / 文件夹')}
                aria-label={tr('上传文件或文件夹')}
              >
                <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={onPickFiles}>
                <Upload className="size-3.5" />
                {tr('上传文件')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onPickDir}>
                <FolderDown className="size-3.5" />
                {tr('上传文件夹')}
              </DropdownMenuItem>
              {uploadMenuExtra ? <DropdownMenuSeparator /> : null}
              {uploadMenuExtra}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}
      {extra}
      <div className="ml-auto flex shrink-0 items-center">
        <ToolButton
          icon={viewIsGrid ? <List className="size-4" /> : <LayoutGrid className="size-4" />}
          label={viewIsGrid ? tr('切换为列表视图') : tr('切换为网格视图')}
          onClick={() => browser.setView(viewIsGrid ? 'list' : 'grid')}
        />
      </div>
    </div>
  )
}
