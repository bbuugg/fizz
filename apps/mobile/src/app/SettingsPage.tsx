/**
 * 手机版设置：**设置首页是底部胶囊导航的一级页面**（`MobileTabPager` 里的一页，
 * 和「首页 / 定时任务」一样左右滑动进入），每个设置项则是压在外壳页面栈上的独立页面。
 *
 * 两条路互不影响：
 * - 首页 ↔ 定时任务 ↔ 设置 走分页器，返回键 / 右滑不参与（它们是一级页面）；
 * - 任何入口（模型选择器、定时任务表单、命令面板…）都能把某个设置项直接压进
 *   当前页面栈，返回时自然回到来源页。
 *
 * 本文件提供两样东西：`useMobileSettingsData`（导航分组、宿主扩展项与导入 / 导出
 * 对话框状态，首页与内容页共用一份，避免两处各拼一套 extraGroups 走偏）与
 * `SettingsStack`（只渲染设置项内容页）。
 */
import { useState } from 'react'
import { Cpu, Database, FileDown, FileUp, LogOut } from 'lucide-react'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentShortcutConfig } from '@fizz/agent-kit/shared/lib/shortcuts'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { DataTransferDialog, type TransferMode } from '@fizz/agent-kit/features/transfer/DataTransferDialog'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { buildSettingsGroups } from '@fizz/agent-kit/features/settings/sections'
import type { SettingsExtraGroup, SettingsNavGroup } from '@fizz/agent-kit/features/settings/types'
import { getAgentHost } from '@fizz/agent-client/host'
import { useMobileRuntimeMode } from '@/runtime/mode-context'
import { MobilePageStack } from '@/app/layout/MobilePageStack'
import { MobileSettingsDetailPage } from '@/app/layout/MobileSettingsPages'

/** 与 GeneralTab 等内置 Tab 同款的「胶囊选择钮」样式（选中态 border-primary/60 bg-secondary） */
const CHIP_BASE =
  'rounded-md border px-3 py-1.5 text-xs transition-colors'
const CHIP_IDLE = 'border-border/60 text-muted-foreground hover:text-foreground'

/** 栈里的一页：设置项内容页（设置首页不在栈上，它是分页器的一级页面）。 */
export interface MobileSettingsPage {
  key: string
  tab: string
  title?: string
  /** false = 正在滑出，动画结束后由外壳从栈里移除 */
  open?: boolean
}

/**
 * 设置导航数据：首页的导航列表与内容页的标题都读这一份。
 *
 * 必须在**外壳**里调用一次、两边传同一份 —— 首页和内容页是两个组件，
 * 各拼一套 `extraGroups` 迟早会出现「首页有、点进去没有」这种偏差。
 */
export function useMobileSettingsData(app: AgentApp) {
  /** 导入 / 导出对话框的模式（null = 关闭） */
  const [transfer, setTransfer] = useState<TransferMode>(null)
  /** 「退出」是「连接型宿主」（web / 手机）才有的概念（宿主能力叫 `canDisconnect`）：desktop 内置后端恒在 */
  const canDisconnect = getAgentHost().canDisconnect
  const tr = useT()
  const runtimeMode = useMobileRuntimeMode()
  const handleExit = (): void => {
    app.logout()
  }

  const extraGroups: SettingsExtraGroup[] = [
    ...(runtimeMode?.localAvailable
      ? [{
          title: tr('运行环境'),
          items: [{
            id: 'runtime-mode',
            label: tr('运行方式'),
            icon: Cpu,
            content: (
              <section className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  {tr('切换运行环境会保留两种环境各自的登录身份；只有身份失效时才需要重新登录。')}
                </p>
                {runtimeMode.mode === 'local' && (
                  <p className="text-sm text-muted-foreground">{tr('切换到远程会停止本机引擎及正在执行的任务，本机数据仍会保留。')}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-pressed={runtimeMode.mode === 'remote'}
                    disabled={runtimeMode.switching || runtimeMode.mode === 'remote'}
                    onClick={() => void runtimeMode.switchMode('remote')}
                    className={cn(CHIP_BASE, runtimeMode.mode === 'remote' ? 'border-primary/60 bg-secondary text-foreground' : CHIP_IDLE)}
                  >
                    {tr('连接已有服务端')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={runtimeMode.mode === 'local'}
                    disabled={runtimeMode.switching || runtimeMode.mode === 'local'}
                    onClick={() => void runtimeMode.switchMode('local')}
                    className={cn(CHIP_BASE, runtimeMode.mode === 'local' ? 'border-primary/60 bg-secondary text-foreground' : CHIP_IDLE)}
                  >
                    {tr('使用本机引擎')}
                  </button>
                </div>
                {runtimeMode.switching && (
                  <p role="status" className="text-xs text-muted-foreground">{tr('正在切换运行环境…')}</p>
                )}
                {runtimeMode.error && <p role="alert" className="text-sm text-destructive">{runtimeMode.error}</p>}
              </section>
            )
          }]
        } satisfies SettingsExtraGroup]
      : []),
    {
      title: tr('数据'),
      items: [
        {
          id: 'data',
          label: tr('数据'),
          icon: Database,
          content: (
            <div className="space-y-6">
              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-sm font-medium">
                  <FileUp className="size-3.5" />
                  {tr('导入 / 导出')}
                </div>
                <p className="text-xs leading-4 text-muted-foreground">
                  {tr('把两类数据（主机 / 脚本）打包导出成文件带走，或在别的设备上导回。导入会按名称合并同名项，不会先清空现有数据。')}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setTransfer('export')}
                    className={cn(CHIP_BASE, CHIP_IDLE)}
                  >
                    {tr('导出数据')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransfer('import')}
                    className={cn(CHIP_BASE, CHIP_IDLE)}
                  >
                    {tr('导入数据')}
                  </button>
                </div>
              </section>
            </div>
          )
        }
      ]
    },
    // 「退出」是一个动作、不是一组设置：不画分组标题，导航列表底部就是一行「退出」，
    // 点一下直接退出（不进内容页 —— 那个页面里本来也只有一个按钮）
    ...(canDisconnect
      ? [
          {
            items: [
              {
                id: 'exit',
                label: tr('退出'),
                icon: LogOut,
                tone: 'destructive',
                action: handleExit
              }
            ]
          } satisfies SettingsExtraGroup
        ]
      : [])
  ]

  const groups = [
    ...buildSettingsGroups(app, 'mobile'),
    ...extraGroups
  ] as unknown as SettingsNavGroup[]

  const labelOf = (tab: string): string =>
    groups.flatMap((group) => group.items).find((item) => item.id === tab)?.label ?? ''

  return { groups, extraGroups, labelOf, transfer, setTransfer }
}

export type MobileSettingsData = ReturnType<typeof useMobileSettingsData>

export function SettingsStack({
  data,
  app,
  shortcuts,
  onSaveShortcuts,
  onShortcutRecordingChange,
  pages,
  active,
  onPop
}: {
  data: MobileSettingsData
  app: AgentApp
  shortcuts: AgentShortcutConfig[]
  onSaveShortcuts: (shortcuts: AgentShortcutConfig[]) => void
  onShortcutRecordingChange: (recording: boolean) => void
  pages: readonly MobileSettingsPage[]
  /** 设置项栈在前台且没有更高层浮层挡住手势时为 true */
  active: boolean
  /** 返回上一层（弹出栈顶页面） */
  onPop: () => void
}) {
  const tr = useT()

  if (pages.length === 0) return null

  return (
    <>
      {/*
        栈根与空 base 必须保持透明：它们只是页面层的定位容器，底色由各页自己铺。
        给这里画底会在页面滑入 / 右滑返回时把下面的会话页整块盖住，看起来像一张
        不透明底板在动，而不是设置页盖在来源页上滑进滑出。
        根容器还必须 `pointer-events-none`：离场动画期间栈还没卸载，但它已经不该拦住
        下面分页器的横向滑动 —— 每页自己用 `pointer-events-auto` 接收交互。
      */}
      <MobilePageStack
        className="pointer-events-none absolute inset-0 z-[110] text-foreground"
        base={null}
        active={active}
        pages={pages.map((page) => ({
          key: page.key,
          open: page.open !== false,
          content: (
            <MobileSettingsDetailPage
              tab={page.tab}
              title={page.title || data.labelOf(page.tab) || tr('设置')}
              extraGroups={data.extraGroups}
              app={app}
              shortcuts={shortcuts}
              onSaveShortcuts={onSaveShortcuts}
              onShortcutRecordingChange={onShortcutRecordingChange}
              onBack={onPop}
            />
          ),
          onBack: onPop,
          layerClassName: 'pointer-events-auto bg-surface-1'
        }))}
        onPop={onPop}
      />
      {/*
        导入 / 导出对话框。modal，放在页面层（DOM 在后 = 盖在设置页上）。
      */}
      <DataTransferDialog app={app} mode={data.transfer} onClose={() => data.setTransfer(null)} />
    </>
  )
}
