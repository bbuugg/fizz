/**
 * 侧栏顶部的**项目筛选**：一颗图标按钮 → 可搜索的项目清单（`PickerPanel` 那一套）。
 *
 * 「会话平铺成一条时间线」之后，项目不再是分组、而是**筛选条件**：点某个项目只看它的会话
 * （worktree 子项目一起算进来，口径在 `sidebar-conversations.ts`）。清单最上面常驻
 * 「所有项目」，与图片参考里的形态一致；搜索按名字 / 目录路径匹配（目录不显示在行里，
 * 但用户经常记得路径）。
 *
 * ## 为什么复用 `PickerPanel`
 *
 * 「点开能搜、能滚、带勾选」的面板在本仓已经定型（工作区 / 模型 / 分支都是它）。
 * 项目清单只是换了数据源：搜索框 + 工作区行 + 空态与工作区下拉**共用同一份**
 * （`workspace-picker-list.tsx`），这里只补「所有项目」行、会话数与行尾齿轮。
 *
 * ## 为什么清单里只列顶层项目
 *
 * worktree 的会话已归到父项目的范围里；清单里再列一遍只会让项目数翻倍。要单看某条
 * worktree，点会话行上的项目徽标（那里传的是 worktree 自己的 id）。
 */
import { useState } from "react";
import { Folder, ListFilter } from "lucide-react";
import { Popover, PopoverTrigger } from "@fizz/ui/popover";
import {
  PickerItem,
  PickerLabel,
  PickerPanel,
} from "@fizz/ui/picker-panel";
import type { AgentWorkspace } from "@fizz/workspace/workspace-types";
import { WorkspacePickerList } from "@fizz/agent-kit/features/chat/workspace-picker-list";
import { useIsMobile } from "@fizz/agent-kit/shared/hooks/useIsMobile";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import { cn } from "@fizz/agent-kit/shared/lib/utils";
import { WorkspaceBadge } from "@fizz/agent-kit/features/chat/WorkspaceBadge";

export function SidebarProjectFilter({
  value,
  projects,
  totalCount,
  countOf,
  onChange,
  onManage,
  remoteHostName,
}: {
  /** 当前筛选的项目 id；`null` = 所有项目 */
  value: string | null;
  /** 顶层项目清单（worktree 已归到父项目，不单独列） */
  projects: AgentWorkspace[];
  /** 全部未归档会话数（「所有项目」那行名字紧贴的括号数） */
  totalCount: number;
  /** 某个项目（含 worktree 子树）里未归档的会话数，紧贴名字右侧以括号展示 */
  countOf: (workspaceId: string) => number;
  onChange: (workspaceId: string | null) => void;
  /**
   * 打开某个项目的「项目设置」（改名 / worktree / 容器 / 移除工作区…）。
   *
   * 这个面板是**唯一列出全部项目的地方**（含还没有会话的空项目）：项目设置原先只挂在
   * 会话行右键菜单上，新加的项目没发消息就找不到删除入口（2026-12 用户报的）。
   * 不传就不画那颗齿轮。
   */
  onManage?: (workspace: AgentWorkspace) => void;
  /** 远端项目所在主机的展示名；空 = 主机已删除（行内位置显示主机名，本地显示目录） */
  remoteHostName?: (workspace: AgentWorkspace) => string | null;
}) {
  const t = useT();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  /** 搜索词只活在一次打开里（关面板即清空，下次打开是完整清单） */
  const [query, setQuery] = useState("");

  const keyword = query.trim().toLowerCase();

  /*
   * 项目清单本身很小，直接拍平算一遍。`projects` 是顶层项目（含找不到父项目的 worktree），
   * 顺序沿用调用方给的（新建的在后），这里不再排序 —— 用户自己排过的顺序更值钱。
   */
  const rows = projects.filter((workspace) =>
    keyword
      ? [workspace.name, workspace.path].some((field) =>
          field.toLowerCase().includes(keyword),
        )
      : true,
  );

  const close = (): void => setOpen(false);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t("筛选项目")}
          aria-pressed={value !== null}
          title={t("筛选项目")}
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8",
            // 正在按项目筛：按钮点亮成主题色，一眼看出列表不是全部
            value !== null && "bg-primary-soft text-primary",
          )}
        >
          <ListFilter className="size-3.5 shrink-0 [@media(hover:none)]:size-4" />
        </button>
      </PopoverTrigger>
      <PickerPanel
        side="bottom"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        header={<PickerLabel>{t("筛选项目")}</PickerLabel>}
      >
        <WorkspacePickerList
          // 手机不自动聚焦：软键盘会在面板定位之后才弹出，把面板顶到键盘下面
          autoFocus={!isMobile}
          keyword={query}
          onKeywordChange={setQuery}
          searchPlaceholder={t("搜索项目")}
          searchLabel={t("搜索项目")}
          workspaces={rows}
          activeId={value}
          onSelect={(workspace) => {
            close();
            if (workspace.id !== value) onChange(workspace.id);
          }}
          iconOf={(workspace) => <WorkspaceBadge name={workspace.name} iconData={workspace.iconData} />}
          countOf={(workspace) => countOf(workspace.id)}
          metaOf={(workspace) =>
            workspace.remote
              ? remoteHostName?.(workspace) ?? t("主机已删除")
              : workspace.path
          }
          onSettings={
            onManage
              ? (workspace) => {
                  close();
                  onManage(workspace);
                }
              : undefined
          }
          empty={t("没有匹配的项目")}
          // 「所有项目」常驻第一行（不参与搜索过滤）：它是「取消筛选」的唯一入口
          leading={
            <PickerItem
              value="__all__"
              icon={<Folder />}
              active={value === null}
              // 与下面各项目行一致：勾位不常驻占位
              reserveCheck={false}
              onSelect={() => {
                close();
                if (value !== null) onChange(null);
              }}
            >
              {t("所有项目")}
              {/* 与下面各项目行同一口径：数量用括号紧贴名字右侧，不推到行尾 */}
              {totalCount > 0 ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                  ({totalCount})
                </span>
              ) : null}
            </PickerItem>
          }
        />
      </PickerPanel>
    </Popover>
  );
}
