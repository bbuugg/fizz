// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。
import { useState } from "react";
import { WorkspacePicker } from "@fizz/agent-kit/features/chat/WorkspacePicker";
import { WorkspaceSettingsDialog } from "@fizz/agent-kit/features/projects/WorkspaceSettingsDialog";
import { selectNewWorkspace } from "@fizz/agent-kit/features/chat/select-new-workspace";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import { requestCommandPalette } from "@fizz/agent-kit/shared/lib/command-palette";
import { useIsMobile } from "@fizz/agent-kit/shared/hooks/useIsMobile";
import { MobileWorkspaceAddFlow } from "@fizz/agent-kit/features/chat/MobileWorkspaceAddFlow";
import { useT } from "@fizz/agent-kit/shared/lib/language";

/**
 * 空会话里的工作区选择（由「开始新对话」页的标题句挂进来）。
 *
 * 分工：顶栏那行是「这个会话属于哪个项目」的只读事实，这里是**下一条消息**的归属 ——
 * 会话的 `workspaceId` 落库后不可改，所以切换 = 回空会话，下一条消息按新归属新建。
 * 已有会话时不再渲染这个入口：摆一个能把人踢回空会话的选择器只会让人以为能改归属。
 *
 * 标题句里用 `variant="inline"`（文字入口；未选时是一枚不依赖字符的空位条）；定时任务
 * 表单仍用默认的 pill。
 *
 * **必须选一个项目**：会话的 `workspaceId` 落库后不可改，未选时发送会提示先选项目。
 *
 * 「加项目」的四条动作（选目录 / Git / 远端 / 容器）**不在这里摆菜单**：它们全在命令面板
 * 的「新建工作区」页里（结果完全一样：登记成工作区 + 切过去）。下拉只留一条「新建工作区」
 * 直接把面板开到那一页 —— 两处各摆一套只会慢慢漂。原先那套 `useWorkspaceAddActions` +
 * 四个弹窗（含已删的 `RemoteWorkspaceDialog`）从这里撤掉了。
 *
 * **项目设置**：下拉行尾 hover 出现齿轮，点开 `WorkspaceSettingsDialog`（改名 / worktree /
 * 容器 / 移除工作区）。弹窗挂在这里而不是只挂在侧栏，是因为①手机上根本没有侧栏；
 * ②新加的空项目在侧栏没有会话行，这里是最先能看到它的地方。
 */
export function WorkspaceSelect({
  app,
  variant
}: {
  app: AgentApp
  variant?: 'pill' | 'inline'
}) {
  const t = useT();
  /** 正在改设置的项目 id（null = 弹窗关着）；指向的项目被移除时自然回落成关闭 */
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const isMobile = useIsMobile();
  /** 手机版「新建工作区」动作抽屉：不经过命令面板 */
  const [addOpen, setAddOpen] = useState(false);
  const settingsWorkspace = settingsId
    ? app.workspaces.find((workspace) => workspace.id === settingsId) ?? null
    : null;

  return (
    <>
      <WorkspacePicker
        value={app.activeWorkspaceId}
        variant={variant}
        workspaces={app.workspaces.filter((workspace) => workspace.path)}
        onChange={(next) => {
          // 只决定**下一条消息**的归属（会话的 workspaceId 落库后不可改）。
          // 这一行平时只在空会话里出现，这里再退一次空会话是兜底：将来若有人把它放回会话页，
          // 也不会让人误以为改的是当前会话的归属。
          app.selectWorkspace(next, false);
          if (app.activeConversationId) void app.openConversation(null);
        }}
        remoteHostName={(workspace) =>
          app.sshHosts.find((host) => host.id === workspace.remote?.hostId)?.name ?? null
        }
        onManage={(workspace) => setSettingsId(workspace.id)}
        // 桌面 / web 保留命令面板的「新建工作区」页；手机端走底部抽屉 + 表单弹窗 / 目录抽屉
        onNewWorkspace={
          isMobile
            ? () => setAddOpen(true)
            : () => requestCommandPalette({ moduleId: "workspaces", pageId: "add" })
        }
        title={t("工作区：Agent 只能读写这个目录里的东西。切换会回到空会话（会话归属不可改）")}
      />
      {isMobile && (
        <MobileWorkspaceAddFlow
          app={app}
          open={addOpen}
          onOpenChange={setAddOpen}
          onAdded={(workspace) => selectNewWorkspace(app, workspace)}
        />
      )}
      <WorkspaceSettingsDialog
        app={app}
        workspace={settingsWorkspace}
        onOpenChange={(open) => {
          if (!open) setSettingsId(null);
        }}
        // 设置里新建 worktree → 与「新建工作区」同一个落点：切过去并开一颗它的新对话标签
        onWorkspaceCreated={(workspace) => selectNewWorkspace(app, workspace)}
        onImported={(ids) => {
          const last = ids[ids.length - 1];
          if (last) void app.openConversation(last);
        }}
      />
    </>
  );
}
