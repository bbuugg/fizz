/**
 * 终端**悬浮条**（无标签 key 的终端：侧栏 / 容器工作台）：
 *
 * 主区域终端标签（SSH / 本机）的入口与保活状态已统一收进标签条右端的面板操作菜单
 * （`panelActions`，由 `TerminalPanel` 登记给 `PanelActionsMenu`），终端里不再渲染这条
 * 可吸附悬浮条；只有没有标签 key、拿不到标签条菜单的终端仍用这里。
 *
 * 1. **保活终端的状态 / 操作**：原先占终端顶部一条横栏（终端短 id、已连接客户端数、
 *    只读 / 接管、结束连接、重连中）。现在只占条上几颗图标 + 数字，终端顶部整条让出来
 *    给命令行输出。
 * 2. **终端动作入口**（命令历史 / AI 终端助手 …）：原先是可拖动的液态玻璃悬浮球，
 *    点开在朝内侧展开半圈按钮。现在直接横排在条上，点一下就触发，不用先展开。
 *
 * 定位、拖动、贴边吸附 / 收起舌片与位置持久化由共享的 `FloatBar` 负责（浏览器录制
 * 悬浮条也用同一个组件）；这里只提供终端自己的状态区与动作按钮，以及「交互前摘掉
 * xterm 焦点」这条终端专属约束。
 *
 * 终端悬浮条**每次打开都默认处于贴边收起态**（`startCollapsed`）：展开只在本次挂载内
 * 生效，停靠边与位置仍沿用上次拖动的结果，避免一开终端就有一条工具条挡着输出。
 */
import { Hand, Loader2, Lock, Unplug, Users } from 'lucide-react'
import type { TerminalControl } from '@fizz/agent-client/web-host'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import {
  FloatBar,
  FloatBarButton,
  type FloatBarPlacement
} from '@fizz/agent-kit/shared/components/FloatBar'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { TerminalAction } from '@fizz/agent-kit/features/terminal/terminal-actions'

/** 位置键：全局一份，所有终端标签共用 */
const POS_KEY = 'fizz.web.terminalFloatBarPos.v4'
/** 旧键（v3/v2 是历史默认落点、v1 是展开条坐标的纯文本、更早是悬浮球坐标）：读到新键缺失时顺手清掉 */
const LEGACY_POS_KEYS = [
  'fizz.web.terminalFloatBarPos.v3',
  'fizz.web.terminalFloatBarPos.v2',
  'fizz.web.terminalFloatBarPos.v1',
  'fizz.web.terminalFabPos.v2',
  'fizz.web.terminalFabPos'
]
/** 默认：右上边、与顶边留一点距离、收起成舌片，尽量不挡终端内容 */
const PLACEMENT: FloatBarPlacement = {
  side: 'right',
  align: 'start',
  alignOffset: 24,
  collapsed: true
}

/**
 * 悬浮条不是输入入口：交互前先把 xterm 内部的焦点摘掉（只摘 xterm 的，不动输入框），
 * 否则移动端点一下条，软键盘会重新弹出来。
 */
function blurTerminalFocus(): void {
  const active = document.activeElement
  if (active instanceof HTMLElement && active.closest('.xterm')) active.blur()
}

export function TerminalFloatBar({
  actions,
  control,
  terminalId,
  onEnd,
  onTakeover
}: {
  actions: TerminalAction[]
  /** 服务端控制态（保活终端 / 共享终端）；null = 没有状态可显示 */
  control?: TerminalControl | null
  /** 保活终端短 id：只进 tooltip，不占条面 */
  terminalId?: string | null
  /** 「结束连接」：只有保活终端（SSH / 本机）才给 */
  onEnd?: () => void
  onTakeover?: () => void
}) {
  const tr = useT()
  /**
   * 状态区显示条件（沿用原先顶部横栏的判据）：保活终端、重连中、只读、或多客户端共享。
   * 没有动作也没有状态时整条不渲染。
   */
  const showStatus =
    !!control &&
    (!!terminalId || control === 'reconnecting' || !control.writable || control.clients > 1)
  const visible = actions.length > 0 || showStatus
  if (!visible) return null

  const statusLabel =
    control && control !== 'reconnecting'
      ? terminalId
        ? tr('已连接 {count} 个客户端 · 终端 {id}', { count: control.clients, id: terminalId })
        : tr('已连接 {count} 个客户端', { count: control.clients })
      : ''

  return (
    <FloatBar
      label={tr('终端工具条')}
      storageKey={POS_KEY}
      legacyKeys={LEGACY_POS_KEYS}
      defaultPlacement={PLACEMENT}
      expandLabel={tr('展开终端工具条')}
      onBeforeInteract={blurTerminalFocus}
      preventFocus
      startCollapsed
    >
      {/* 状态区：图标 + 数字，文字只在 tooltip 里 */}
      {showStatus && control && (
        <div className="flex items-center gap-0.5">
          {control === 'reconnecting' ? (
            <IconTip label={tr('正在重新连接终端…')}>
              <span
                role="status"
                aria-label={tr('正在重新连接终端…')}
                className="grid size-6 place-items-center text-muted-foreground"
              >
                <Loader2 className="size-3.5 animate-spin" />
              </span>
            </IconTip>
          ) : (
            <>
              <IconTip label={statusLabel}>
                <span className="inline-flex h-6 items-center gap-1 px-1.5 text-xs text-muted-foreground tabular-nums">
                  <Users className="size-3.5" />
                  {control.clients}
                </span>
              </IconTip>
              {!control.writable && (
                <>
                  <IconTip label={tr('只读，其他设备正在控制终端')}>
                    <span
                      role="status"
                      aria-label={tr('只读，其他设备正在控制终端')}
                      className="grid size-6 place-items-center text-amber-600 dark:text-amber-400"
                    >
                      <Lock className="size-3.5" />
                    </span>
                  </IconTip>
                  <FloatBarButton label={tr('接管终端')} onClick={() => onTakeover?.()}>
                    <Hand />
                  </FloatBarButton>
                </>
              )}
              {control.writable && terminalId && onEnd && (
                <FloatBarButton label={tr('结束连接')} danger onClick={onEnd}>
                  <Unplug />
                </FloatBarButton>
              )}
            </>
          )}
        </div>
      )}

      {showStatus && actions.length > 0 && (
        <span className="mx-0.5 h-3.5 w-px shrink-0 bg-border" aria-hidden />
      )}

      {/* 动作区：命令历史 / AI 终端助手 … 直接横排，点一下即触发 */}
      {actions.map((action) => (
        <FloatBarButton
          key={action.key}
          label={action.label}
          active={action.active}
          onClick={action.onClick}
        >
          {action.icon}
        </FloatBarButton>
      ))}
    </FloatBar>
  )
}
