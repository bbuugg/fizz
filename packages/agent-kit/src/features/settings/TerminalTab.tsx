/**
 * 终端设置：「偏好」页（终端分组的第一个条目）。
 *
 * 这里都是纯客户端偏好（落 localStorage，见 `lib/terminal-prefs.ts` 与
 * `lib/terminal-shell.ts`），不走服务端；改动实时生效 —— 消费方（终端面板 /
 * 工具条）通过 useSyncExternalStore 订阅同一个 key，开关一拨立即按新偏好行事，
 * 不用重开终端。
 */
import { useEffect, useState } from 'react'
import { ClipboardPaste, Copy, History, ScrollText, Sparkles, SquareTerminal } from 'lucide-react'
import type { ShellDetectResult } from '@fizz/shells'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import {
  setTerminalCommandHistoryEnabled,
  setTerminalCommandPrediction,
  setTerminalCopyOnSelect,
  setTerminalPasteOnRightClick,
  setTerminalScrollback,
  TERMINAL_SCROLLBACK_OPTIONS,
  useTerminalCommandHistoryEnabled,
  useTerminalCommandPrediction,
  useTerminalCopyOnSelect,
  useTerminalPasteOnRightClick,
  useTerminalScrollback,
  type TerminalScrollback
} from '@fizz/agent-kit/shared/lib/terminal-prefs'
import { setTerminalShell, useTerminalShell } from '@fizz/agent-kit/shared/lib/terminal-shell'
import { SettingsChoicePopover } from '@fizz/agent-kit/features/settings/ChoicePopover'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { SettingsGroup, SettingsPage, SettingsRow, SettingsSwitchRow } from '@fizz/ui/settings-navigation'

/** 「跟随系统默认」在 ToggleGroup 里的取值（ToggleGroup 只收字符串，null 用哨兵代替） */
const PLATFORM_DEFAULT = '__platform-default__'

export function TerminalTab({ app }: { app: AgentApp }) {
  const tr = useT()
  const isMobile = useIsMobile()
  const copyOnSelect = useTerminalCopyOnSelect()
  const pasteOnRightClick = useTerminalPasteOnRightClick()
  const commandPrediction = useTerminalCommandPrediction()
  const commandHistoryEnabled = useTerminalCommandHistoryEnabled()
  const scrollback = useTerminalScrollback()

  /** 默认终端（设置里配，工具条「终端」主按钮用它） */
  const defaultShell = useTerminalShell()
  /** 宿主探测到的可选 shell（null = 还没拉到 / 不支持选择） */
  const [shells, setShells] = useState<ShellDetectResult | null>(null)

  // 拉一次可选 shell。listTerminalShells 是 store 的 action（引用稳定），effect
  // 实际只在挂载时跑一次；万一将来引用变动，cancelled 标志防竞态、setShells 幂等，也无害
  const { listTerminalShells } = app
  useEffect(() => {
    let cancelled = false
    void listTerminalShells()
      .then((result) => {
        if (!cancelled) setShells(result)
      })
      .catch(() => {
        if (!cancelled) setShells(null)
      })
    return () => {
      cancelled = true
    }
  }, [listTerminalShells])

  return (
    <SettingsPage>
      <SettingsGroup title={tr('交互')}>
        <SettingsSwitchRow
          id="terminal-copy-on-select"
          title={(
            <span className="inline-flex items-center gap-1.5">
              <Copy className="size-3.5 text-muted-foreground" />
              {tr('选中即复制')}
            </span>
          )}
          description={tr('选中终端文字后自动复制。')}
          checked={copyOnSelect}
          onCheckedChange={setTerminalCopyOnSelect}
        />
        <SettingsSwitchRow
          id="terminal-paste-on-right-click"
          title={(
            <span className="inline-flex items-center gap-1.5">
              <ClipboardPaste className="size-3.5 text-muted-foreground" />
              {tr('右键粘贴')}
            </span>
          )}
          description={tr('选中文字时仍弹原菜单')}
          checked={pasteOnRightClick}
          onCheckedChange={setTerminalPasteOnRightClick}
        />
        <SettingsSwitchRow
          id="terminal-command-prediction"
          title={(
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-muted-foreground" />
              {tr('命令预测')}
            </span>
          )}
          description={tr(
            isMobile
              ? '根据历史与常见命令给出补全建议。'
              : '根据历史与常见命令给出补全建议；→ 接受，Ctrl+↑/↓ 换选。'
          )}
          checked={commandPrediction}
          onCheckedChange={setTerminalCommandPrediction}
        />
      </SettingsGroup>

      <SettingsGroup title={tr('历史与显示')}>
        <SettingsSwitchRow
          id="terminal-command-history"
          title={(
            <span className="inline-flex items-center gap-1.5">
              <History className="size-3.5 text-muted-foreground" />
              {tr('记录命令历史')}
            </span>
          )}
          description={tr('关闭后不再新增记录')}
          checked={commandHistoryEnabled}
          onCheckedChange={setTerminalCommandHistoryEnabled}
        />
        <SettingsChoicePopover
          title={tr('滚动缓冲')}
          icon={<ScrollText className="size-3.5" />}
          description={tr('每个标签各占一份内存，别开太多')}
          valueLabel={tr('{n} 行', { n: scrollback })}
          value={String(scrollback)}
          // 选项只来自 TERMINAL_SCROLLBACK_OPTIONS，回填的值一定合法（prefs 里还有一道校验）
          onSelect={(v) => setTerminalScrollback(Number(v) as TerminalScrollback)}
          options={TERMINAL_SCROLLBACK_OPTIONS.map((n) => ({
            value: String(n),
            label: tr('{n} 行', { n })
          }))}
        />
      </SettingsGroup>

      <SettingsGroup title={tr('终端选择')}>
        {shells === null ? (
          <SettingsRow
            icon={<SquareTerminal className="size-3.5" />}
            title={tr('默认终端')}
            description={tr('正在检测可用终端…')}
          />
        ) : shells.shells.length === 0 ? (
          <SettingsRow
            icon={<SquareTerminal className="size-3.5" />}
            title={tr('默认终端')}
            description={tr('宿主没提供可选的终端，只能用平台默认。')}
          />
        ) : (
          <SettingsChoicePopover
            title={tr('默认终端')}
            icon={<SquareTerminal className="size-3.5" />}
            description={tr('只影响新开的终端')}
            valueLabel={shells.shells.find((shell) => shell.id === defaultShell)?.name ?? tr('跟随系统默认')}
            value={defaultShell ?? PLATFORM_DEFAULT}
            onSelect={(id) => setTerminalShell(id === PLATFORM_DEFAULT ? null : id)}
            options={[
              {
                value: PLATFORM_DEFAULT,
                label: tr('跟随系统默认')
              },
              ...shells.shells.map((shell) => ({
                value: shell.id,
                label: shell.name
              }))
            ]}
          />
        )}
      </SettingsGroup>
    </SettingsPage>
  )
}
