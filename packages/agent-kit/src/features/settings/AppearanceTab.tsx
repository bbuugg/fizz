/**
 * 外观：**明暗** + **配色主题**（内置 + 自定义，三端同一份）。
 *
 * - 配色主题：`<html data-theme="…">` 换整套中性面（背景 / 卡片 / 侧栏 / 边框 / 文字 / 圆角）。
 *   内置那几套的色值在 `@fizz/ui-tokens` 的 `themes.css`；**自定义**那几套存在 localStorage，
 *   由 `useColorTheme` 生成 `<style>` 注入（`[data-theme="custom-x"]`）。预览小卡**就地**带
 *   `data-theme` 渲染 —— 显示的就是真的那套变量，不是另抄一份色块（抄一份必然会跟 CSS 漂）。
 * - **内置主题也能直接编辑**（统一走 `ThemeEditor`）：改动写进 `overrides[id]` 覆盖层，
 *   不会自动复制出一套自定义主题；卡片右上角随时可「恢复原主题配置」（删掉覆盖层即回到
 *   `themes.css` 出厂值）。自定义主题的改动存自身，可删除；「新建自定义主题」以当前
 *   主题为种子，之后逐项改色。
 * - 背景（图片 / 视频）**属于主题**，在主题编辑器的「背景」页签里改（内置主题写覆盖层）。
 *   图片 / 视频互斥，靠把 `--background` 换成半透明来透出 —— 不这么做的话应用根节点那层
 *   `bg-background` 会把它们盖得死死的。图片是压过的 data URL、画在 `body::before`；
 *   视频放不进 `background-image`，由 `useColorTheme` 往 body 里塞 `#fizz-bg-video`，
 *   本体存在 IndexedDB（见 `shared/lib/background-video.ts`）。素材与窗口比例对不上时，
 *   `background.fit` 决定**铺满（裁）/ 完整显示（留边）**，两层共读同一个 `--fizz-bg-fit`。
 *   派生主题会连背景一起继承（视频只复制引用）。
 * - 明暗：与左下角菜单 / 手机设置页原来那三档同源（`useTheme`，跨窗口跟随）。**放在最上面**
 *   —— 它影响整个窗口的观感，不属于某一套配色。
 * - 强调色：属于主题（`themes.css` 每套一个招牌色，自定义主题在颜色页签里改），
 *   本 Tab 不再单独提供全局强调色 —— 否则「换主题色不变」会与「主题是一套完整预设」打架。
 *
 * 为什么集中到这个 Tab：原来这几件事分散在「左下角菜单 → 主题」和手机设置页的宿主扩展组里，
 * web / desktop 没有设置页入口、手机没有菜单 —— 同一个功能两套入口。现在三端都从
 * 设置 → 外观 进（手机那套扩展组已删）。
 */
import { useState, type ReactNode } from 'react'
import { Check, Copy, Monitor, Moon, Palette, Pencil, Plus, RotateCcw, Sun, Trash2 } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useTheme } from '@fizz/agent-kit/shared/hooks/useTheme'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { t } from '@fizz/i18n'
import {
  COLOR_THEMES,
  TAB_STYLES,
  useColorTheme,
  type CustomColorTheme
} from '@fizz/agent-kit/shared/hooks/useColorTheme'
import { ThemeEditor } from '@fizz/agent-kit/features/settings/ThemeEditor'
import { Segmented } from '@fizz/agent-kit/shared/components/Segmented'
import { ToggleGroup, ToggleGroupItem } from '@fizz/ui/toggle-group'
import { SettingsSectionGroup } from '@fizz/ui/settings-navigation'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@fizz/ui/alert-dialog'

/** 明暗三档（「浅色 / 深色 / 跟随系统」），与菜单里那个子菜单同构 */
const THEME_MODES = [
  { mode: 'light', label: '浅色', icon: Sun },
  { mode: 'dark', label: '深色', icon: Moon },
  { mode: 'system', label: '跟随系统', icon: Monitor }
] as const

/**
 * 主题预览卡（`ToggleGroupItem`）的样式：卡片是「块」不是按钮，要把 Toggle 默认的
 * 居中 / 定高 / 内边距全部压掉；选中态走 `data-pressed`（Base UI 的 Toggle 用 presence
 * 属性，不再有 `data-state="on"`），未选中态用 `not-data-pressed:`。
 */
const THEME_CARD_ITEM = [
  'relative block h-auto w-full min-w-0 overflow-hidden rounded-lg border-border/60 p-0 text-left font-normal whitespace-normal transition-all',
  'hover:border-border not-data-pressed:hover:bg-transparent',
  'data-pressed:border-primary data-pressed:bg-primary/5 data-pressed:hover:border-primary data-pressed:hover:bg-primary/5'
].join(' ')

/**
 * 卡片右上角的动作区（背景 / 微调 / 编辑 / 删除）。
 *
 * ⚠️ **`z-20` 不能省**：`ToggleGroupItem` 自带 `focus:z-10` / `focus-visible:z-10`
 * （shadcn 为分段控件准备的，让焦点环压住相邻段）。点选一张主题卡后它**带着焦点**，
 * 整张卡被抬到 `z-index: 10`，而这里只是 `z-auto` —— 动作区会被卡片自己的
 * **不透明预览图**盖住：`opacity` 明明已经过渡到 1，却既看不见也点不到。
 * 症状就是「选中某个主题后，hover 它自己的卡片，右上角的微调 / 背景不出现」，
 * 而没被选中的卡片一切正常（它们没有焦点，仍是 `z-auto`，与动作区同级、按 DOM 顺序后者在上）。
 *
 * `opacity-0` 时必须同时 `pointer-events-none`：否则触屏上会点中一块看不见的按钮。
 * `pointer-coarse` 让触屏（没有 hover）始终显示，`focus-within` 让键盘 Tab 进来也能看见。
 */
const THEME_CARD_ACTIONS = [
  'absolute right-1 top-1 z-20 flex gap-1 opacity-0 pointer-events-none transition-opacity',
  'focus-within:pointer-events-auto focus-within:opacity-100',
  'group-hover:pointer-events-auto group-hover:opacity-100',
  'pointer-coarse:pointer-events-auto pointer-coarse:opacity-100'
].join(' ')

/**
 * 选中卡片的整圈描边：画成卡片内部的覆盖层。
 *
 * 不能把 ring 挂在 `ToggleGroupItem` 上：`ring` 在元素外侧，父级的
 * `overflow-hidden` / 滚动容器会把左右边缘裁掉；`ring-inset` 又会被
 * `ThemePreview` 的不透明背景盖住，只剩名字那一行看得见。覆盖层在最后绘制，
 * 且 `inset-0` + 圆角与卡片一致，四周都能看见。
 */
function ActiveThemeOutline() {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-lg border-2 border-primary/35"
    />
  )
}

/** 正在使用的主题徽标：只靠一圈边框在密集卡片里不够显眼 */
function ActiveThemeBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary px-1.5 py-0.5 text-[0.625rem] font-medium text-primary-foreground">
      <Check className="size-2.5" />
      {t('使用中')}
    </span>
  )
}

export function AppearanceTab() {
  const tr = useT()
  const { mode, theme: resolved, setMode } = useTheme()
  const {
    theme,
    setTheme,
    tabStyle,
    setTabStyle,
    custom,
    backgroundOf,
    setBackground,
    isModified,
    themeForEdit,
    createCustom,
    updateTheme,
    resetTheme,
    deleteCustom
  } = useColorTheme()

  /** 正在编辑的主题（内置主题也在原地改，不再派生新主题）；null = 关闭 */
  const [editing, setEditing] = useState<{ theme: CustomColorTheme; builtin: boolean } | null>(
    null
  )
  const [deleting, setDeleting] = useState<CustomColorTheme | null>(null)
  /** 正在确认恢复原始配置的内置主题（null = 关闭） */
  const [resetting, setResetting] = useState<{ id: string; label: string } | null>(null)
  /** 存不下（配额满）/ 恢复失败时给条提示 */
  const [createError, setCreateError] = useState<string | null>(null)

  /** 新建：以当前主题为种子（内置主题的色值从 CSS 读，不在 TS 里再抄一份） */
  const handleCreate = (): void => {
    const created = createCustom()
    if (created) {
      setCreateError(null)
      setEditing({ theme: created, builtin: false })
    } else {
      setCreateError(tr('存不下：本地存储已满，试试删掉几套自定义主题或换张小一点的背景图。'))
    }
  }

  /**
   * 打开主题编辑器：内置 / 自定义走同一条路。内置主题的初值由 `themeForEdit()` 从
   * `themes.css` 原始配置 + 覆盖层合并而来；保存写回覆盖层，不再复制成自定义主题。
   */
  const handleEdit = (id: string): void => {
    const model = themeForEdit(id)
    if (!model) return
    const option = COLOR_THEMES.find((item) => item.id === id)
    setCreateError(null)
    setEditing({
      theme: option ? { ...model, name: tr(option.label) } : model,
      builtin: Boolean(option)
    })
  }

  /**
   * 派生：以该主题**当前生效的配置**（含内置主题的覆盖层）为种子新建一套自定义主题，
   * 选中它并立刻打开编辑器。派生是显式动作，不会在普通编辑内置主题时自动发生。
   */
  const handleDerive = (seedId: string): void => {
    const created = createCustom(seedId)
    if (created) {
      setCreateError(null)
      setEditing({ theme: created, builtin: false })
    } else {
      setCreateError(tr('存不下：本地存储已满，试试删掉几套自定义主题或换张小一点的背景图。'))
    }
  }

  return (
    <div className="space-y-6">
      <SettingsSectionGroup title={tr('显示与标签')}>
      {/* 明暗放最上面：它影响整个窗口的观感，不属于某一套配色 */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Sun className="size-3.5" />
          {tr('明暗')}
        </div>
        <Segmented
          ariaLabel={tr('明暗')}
          value={mode}
          onChange={setMode}
          options={THEME_MODES.map(({ mode: value, label, icon: Icon }) => ({
            value,
            label: (
              <>
                <Icon className="size-3.5" />
                {tr(label)}
              </>
            )
          }))}
        />
      </section>

      <section className="space-y-2">
        <div className="text-sm font-medium">{tr('标签样式')}</div>
        <Segmented
          ariaLabel={tr('标签样式')}
          value={tabStyle}
          onChange={(value) => {
            if (!setTabStyle(value)) setCreateError(tr('存不下：本地存储已满，试试删掉几套自定义主题或换张小一点的背景图。'))
          }}
          options={[{ value: 'auto', label: '跟随主题' }, ...TAB_STYLES]}
        />
      </section>

      </SettingsSectionGroup>

      <SettingsSectionGroup title={tr('配色主题')}>
      {/*
        `@container`：主题卡的列数按**这块内容自己的宽度**算，不看视口。

        设置页的内容区宽度由「主区域面板宽度 - 左侧菜单」决定，面板可以拖宽拖窄；手机那套
        两级设置又是另一种宽度。用 `sm:grid-cols-2` 的话，窄面板 + 宽屏幕会排出两列挤扁的
        预览卡，宽面板又永远只有两列。

        下面那条 `grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]`：
        - `16rem` = 一格的最小宽度，再窄预览图就退化成几块色条，认不出是哪套主题；
        - 外层 `min(100%, …)` 给比 16rem 还窄的容器（手机）兜底 —— 少了它，轨道撑在
          16rem 不动，容器一窄就横向溢出；
        - `auto-fill` 让浏览器按可用宽度自己决定一行几格，不必为「2 格 / 3 格」写死断点。
      */}
      <section className="@container space-y-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Palette className="size-3.5" />
          {tr('配色主题')}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">
          {tr('点卡片右上角「编辑」修改主题；内置主题可派生或恢复原配置')}
        </p>
        <ToggleGroup
          value={[theme]}
          onValueChange={(next) => {
            // 再点一次选中的那项时会给空数组：主题必须始终有一套，忽略即可
            const picked = next[0]
            if (picked) setTheme(picked)
          }}
          aria-label={tr('配色主题')}
          className="grid w-full grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-2"
        >
          {COLOR_THEMES.map((option) => {
            const active = theme === option.id
            return (
              <div key={option.id} className="group relative">
                <ToggleGroupItem value={option.id} className={THEME_CARD_ITEM}>
                  {active && <ActiveThemeOutline />}
                  <ThemePreview id={option.id} dark={resolved === 'dark'} />
                  <div className="flex items-center gap-1.5 px-2.5 py-2">
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {tr(option.label)}
                    </span>
                    {active ? (
                      <ActiveThemeBadge />
                    ) : (
                      <span className="shrink-0 text-[0.625rem] text-muted-foreground">
                        {tr(option.hint)}
                      </span>
                    )}
                  </div>
                </ToggleGroupItem>
                {/* 动作区必须压在卡片之上，见 THEME_CARD_ACTIONS 的说明 */}
                <div className={THEME_CARD_ACTIONS}>
                  <MiniButton label={tr('编辑')} onClick={() => handleEdit(option.id)}>
                    <Pencil className="size-3" />
                  </MiniButton>
                  <MiniButton
                    label={tr('派生为自定义主题')}
                    onClick={() => handleDerive(option.id)}
                  >
                    <Copy className="size-3" />
                  </MiniButton>
                  {isModified(option.id) && (
                    <MiniButton
                      label={tr('恢复原主题配置')}
                      onClick={() => setResetting({ id: option.id, label: tr(option.label) })}
                    >
                      <RotateCcw className="size-3" />
                    </MiniButton>
                  )}
                </div>
              </div>
            )
          })}

          {custom.map((item) => {
            const active = theme === item.id
            return (
              <div key={item.id} className="group relative">
                <ToggleGroupItem value={item.id} className={THEME_CARD_ITEM}>
                  {active && <ActiveThemeOutline />}
                  <ThemePreview id={item.id} dark={resolved === 'dark'} />
                  <div className="flex items-center gap-1.5 px-2.5 py-2">
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">
                      {item.name}
                    </span>
                    {active ? (
                      <ActiveThemeBadge />
                    ) : (
                      <span className="shrink-0 text-[0.625rem] text-muted-foreground">{tr('自定义')}</span>
                    )}
                  </div>
                </ToggleGroupItem>
                {/* 自定义主题卡同样要压在卡片之上，见 THEME_CARD_ACTIONS 的说明 */}
                <div className={THEME_CARD_ACTIONS}>
                  <MiniButton label={tr('编辑')} onClick={() => handleEdit(item.id)}>
                    <Pencil className="size-3" />
                  </MiniButton>
                  <MiniButton label={tr('删除')} onClick={() => setDeleting(item)}>
                    <Trash2 className="size-3" />
                  </MiniButton>
                </div>
              </div>
            )
          })}

          <button
            type="button"
            onClick={handleCreate}
            className="flex min-h-[6.25rem] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border/70 text-xs text-muted-foreground transition-colors hover:border-border hover:text-foreground"
          >
            <Plus className="size-4" />
            {tr('新建自定义主题')}
          </button>
        </ToggleGroup>
        {createError && <p className="text-xs text-destructive">{createError}</p>}
      </section>
      </SettingsSectionGroup>

      {editing && (
        <ThemeEditor
          theme={editing.theme}
          builtin={editing.builtin}
          background={backgroundOf(editing.theme.id)}
          onClose={() => setEditing(null)}
          onSave={(patch) => updateTheme(editing.theme.id, patch)}
          onBackgroundChange={(patch) => setBackground(editing.theme.id, patch)}
        />
      )}

      <AlertDialog
        open={resetting !== null}
        onOpenChange={(open) => !open && setResetting(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {tr('恢复「{name}」的原始配置？', { name: resetting?.label ?? '' })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tr(
                '这套内置主题的颜色、字体、尺度、质感与背景改动都会被清除，恢复为出厂配置。不可撤销。'
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr('取消')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (resetting && !resetTheme(resetting.id)) {
                  setCreateError(
                    tr('存不下：本地存储已满，试试删掉几套自定义主题或换张小一点的背景图。')
                  )
                }
                setResetting(null)
              }}
            >
              {tr('恢复')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr('删除「{name}」？', { name: deleting?.name ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>
              {tr('这套自定义配色和它自己的背景（图片 / 视频）会从本机移除，不可撤销。内置主题不受影响。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr('取消')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleting) deleteCustom(deleting.id)
                setDeleting(null)
              }}
            >
              {tr('删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** 预览卡右上角那两颗小按钮（悬停才出现，避免和「选中主题」的主点击抢注意力） */
function MiniButton({
  label,
  onClick,
  children
}: {
  label: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid size-6 place-items-center rounded-md border border-border/60 bg-background/90 text-muted-foreground shadow-xs backdrop-blur transition-colors hover:text-foreground"
    >
      {children}
    </button>
  )
}

/**
 * 主题预览小卡：一个缩小的窗口（侧栏 + 内容区）。
 *
 * ⚠️ 它靠**自带 `data-theme`** 拿到那套变量 —— 卡片自己声明的值压过从 `<html>` 继承来的值，
 * 所以不管当前选的是哪套，每张卡都显示自己那套真配色。深色模式下再补一个 `.dark` 类，
 * 命中 `themes.css` 里的 `.dark[data-theme='…']`。**不要**在这里写死颜色：那等于把
 * `themes.css` 的色值抄了第二份，迟早跟 CSS 对不上。
 */
function ThemePreview({ id, dark }: { id: string; dark: boolean }) {
  return (
    <div
      data-theme={id}
      className={cn('flex h-16 border-b border-border/60', dark && 'dark')}
      aria-hidden
    >
      <div className="flex w-10 flex-col gap-1 border-r border-sidebar-border bg-sidebar p-1.5">
        <span className="h-1.5 w-full rounded-full bg-sidebar-accent" />
        <span className="h-1.5 w-2/3 rounded-full bg-sidebar-accent" />
      </div>
      <div
        className="flex flex-1 flex-col justify-center gap-1 bg-background px-2"
        style={{
          backgroundImage: 'var(--fizz-theme-texture, none)',
          backgroundSize: 'var(--fizz-texture-size, auto)'
        }}
      >
        <span className="h-1.5 w-3/4 rounded-full bg-muted-foreground/40" />
        <span className="h-1.5 w-1/2 rounded-full bg-muted-foreground/25" />
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className="h-2.5 w-8 rounded-sm bg-primary" />
          <span className="font-heading text-[10px] leading-none text-foreground">Aa</span>
          <span
            className="font-mono text-[9px] leading-none"
            style={{ color: 'var(--syntax-keyword)' }}
          >
            {'{}'}
          </span>
        </div>
      </div>
    </div>
  )
}
