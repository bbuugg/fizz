/**
 * 「打开工作区目录」的一组**菜单项**：嵌进别的菜单里用（项目行「更多操作」、会话右键菜单）。
 *
 * 原来是对话标签顶栏的一颗**分裂按钮**（左半文件管理器 / 右半 IDE 下拉）。那颗按钮
 * 与「工作区文件 / 源代码管理 / 展开面板」挤在同一行，且它做的事是**项目级**的
 * （打开的是这个工作区目录，跟当前看哪个会话无关）—— 所以整体搬进菜单里，顶栏只留
 * 「这个会话的面板」那几颗。
 *
 * `variant` 决定用哪套子菜单原语：`dropdown`（项目行的「更多操作」）或 `context`
 * （会话右键菜单）。两套原语的根不同，**不能混用**。
 *
 * 能力全部来自宿主的 `openFileManagerAt` / `listIdes` / `openIde`（见 `host.ts`）：
 * **只有 desktop 宿主实现**，web 端注入的宿主没有这些方法，所以整组菜单项在 web 上
 * 干脆不渲染（不要给浏览器一个必然失败的入口）。
 *
 * IDE 列表**懒探测**：本组件只在父菜单**打开时**才挂载，所以 `listIdes()` 只在用户
 * 真的展开菜单时走一次主进程扫 PATH —— 不在每个项目行 / 会话行挂载时白扫一遍。
 */
import { useEffect, useState } from 'react'
import { Code2, FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@fizz/ui/dropdown-menu'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@fizz/ui/context-menu'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { useT } from '@fizz/agent-kit/shared/lib/language'

/** 已探测到的 IDE（空数组 = 没探测到 / 还没探测完，此时只留「文件管理器」一项） */
function useInstalledIdes(enabled: boolean): Array<{ id: string; name: string }> {
  const host = getAgentHostOrNull()
  const [ides, setIdes] = useState<Array<{ id: string; name: string }>>([])

  useEffect(() => {
    if (!enabled || !host?.listIdes) return
    let alive = true
    void host
      .listIdes()
      .then((list) => {
        if (alive) setIdes(list)
      })
      // 探测失败只静默降级成「只有文件管理器」：这组入口不该因为扫不到 IDE 就消失
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [host, enabled])

  return ides
}

export function OpenWorkspaceItems({
  path,
  disabled,
  variant = 'dropdown'
}: {
  path: string
  disabled?: boolean
  /** 父菜单的类型：`dropdown`（更多操作）/ `context`（右键菜单） */
  variant?: 'dropdown' | 'context'
}) {
  const t = useT()
  const host = getAgentHostOrNull()
  // web 端（宿主没实现文件管理器能力）不画这组入口
  const available = !!host?.openFileManagerAt
  const ides = useInstalledIdes(available)
  if (!available) return null

  const run = async (action: () => Promise<{ ok: boolean; error?: string }>, okText: string): Promise<void> => {
    const r = await action()
    if (r.ok) toast.success(okText)
    else toast.error(r.error ?? t('打开失败'))
  }

  // 两种父菜单的根不同（`@base-ui/react/context-menu` vs `menu`），子菜单原语不能混用
  const Sub = variant === 'context' ? ContextMenuSub : DropdownMenuSub
  const SubTrigger = variant === 'context' ? ContextMenuSubTrigger : DropdownMenuSubTrigger
  const SubContent = variant === 'context' ? ContextMenuSubContent : DropdownMenuSubContent
  const Item = variant === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = variant === 'context' ? ContextMenuSeparator : DropdownMenuSeparator

  return (
    <Sub>
      <SubTrigger disabled={disabled}>
        <FolderOpen className="size-4" />
        {t('打开工作区目录')}
      </SubTrigger>
      <SubContent className="w-48">
        <Item
          onSelect={() => void run(() => host.openFileManagerAt!(path), t('已打开：{path}', { path }))}
        >
          <FolderOpen className="size-3.5 shrink-0" />
          {t('用文件管理器打开')}
        </Item>
        {ides.length > 0 && <Separator />}
        {ides.map((ide) => (
          <Item
            key={ide.id}
            onSelect={() => {
              if (!host.openIde) return
              void run(() => host.openIde!(ide.id, path), t('已用 {name} 打开：{path}', { name: ide.name, path }))
            }}
          >
            <Code2 className="size-3.5 shrink-0" />
            {t('用 {name} 打开', { name: ide.name })}
          </Item>
        ))}
      </SubContent>
    </Sub>
  )
}
