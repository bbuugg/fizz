import * as React from "react"
import { cn } from "cn"

/**
 * 液态玻璃按钮 —— 配方对齐相邻项目 `ainav/web` 首页那套（`web/src/app/globals.css`
 * 的 `--glass-*` / `.glass-pill` / `.glass-sheen` / `.liquid-lens`）。
 *
 * ## 与旧版差在哪（这正是「不太像」的原因）
 *
 * 旧版是**竖向几乎全透明**的渐变（`from-white/35 via-white/10 to-white/5`）配一条
 * `white/30` 的描边和一圈很重的黑投影 —— 读起来像一颗「带白边的灰圆盘」，
 * 没有玻璃的厚度。ainav 那套的关键是四件东西同时到位：
 *
 * 1. **斜向 140° 的实色玻璃色**（亮色 0.74→0.44、暗色 0.12→0.045），不是竖向透明渐变；
 * 2. **1px 亮边 + `inset 0 1px 0` 的顶部镜面高光**，加柔和的景深投影；
 * 3. **132° 斜向高光扫过表面**（`.glass-sheen`）；
 * 4. **跟随指针的边缘光圈**（`.liquid-lens`）：只在非触摸指针下出现，
 *    `--lens-x/y` 由 `pointermove` 直接写在按钮上，无 rAF、无拖影。
 *
 * ## 结构（改之前先读）
 *
 * - 最外层 `<button>` 只负责位置 / 尺寸 / 形状 / 事件，**不放描边与投影**。
 * - 中间那层是「整颗按钮」的缩放层（按下 `scale-90`）：描边、投影、材质、图标全在
 *   里面，按下时一起缩；外层不能 `overflow-hidden`（投影会被裁掉），内层用
 *   `rounded-[inherit]` 跟着外层圆角走。
 * - 材质层 `-z-10` + 外层 `isolate`：图标不用包 relative 也能压在材质上面。
 *
 * ## `frosted`
 *
 * 拖动这类「每帧都在移动」的场景把磨砂关掉（`frosted={false}`）：`backdrop-filter`
 * 元素一移动，每帧都要重算它背后那一整块（压在终端画布上尤其贵）。
 *
 * ⚠️ 关磨砂时必须补一层**不透明底**（见下面 `!frosted` 的 `-z-20` 底色）：原来的玻璃色
 * 是半透明渐变，靠 `backdrop-filter` 才显得「有材质」；一去掉模糊，背后的终端文字直接
 * 透出来，看起来就像拖动时背景变透明了（用户反馈）。底色垫在玻璃渐变之下，
 * 高光 / 描边 / 投影仍然保留。
 */
/** 斜向玻璃色（亮色奶白 / 暗色极淡白洗），按钮与滑条共用 */
const GLASS_TINT =
  "bg-[linear-gradient(140deg,rgba(255,255,255,0.74),rgba(255,255,255,0.44))] dark:bg-[linear-gradient(140deg,rgba(255,255,255,0.12),rgba(255,255,255,0.045))]"

/**
 * 浅色背景上的玻璃色：纯白为主、中间压一条很淡的冷色透光带（不用石板灰，避免整块发灰），
 * 比默认档更薄，让 32px 模糊背后的明暗真的透出来；白底上的「玻璃厚度」交给
 * `GLASS_SHADOW_CONTRAST` 的顶部镜面高光 + 底部折射暗边 + 景深投影。暗色主题仍用淡白洗。
 */
const GLASS_TINT_CONTRAST =
  "bg-[linear-gradient(140deg,rgba(255,255,255,0.68),rgba(208,226,247,0.36)_52%,rgba(255,255,255,0.42))] dark:bg-[linear-gradient(140deg,rgba(255,255,255,0.16),rgba(255,255,255,0.055))]"

/** 主操作（发送）：主色底 + 一层白色玻璃高光，保留 CTA 的强调但不变成实心块 */
const GLASS_TINT_ACCENT =
  "bg-primary bg-[linear-gradient(140deg,rgba(255,255,255,0.3),rgba(255,255,255,0.08))]"

/** 危险操作（停止）：破坏色底 + 同样的白色玻璃高光 */
const GLASS_TINT_DANGER =
  "bg-destructive bg-[linear-gradient(140deg,rgba(255,255,255,0.3),rgba(255,255,255,0.08))]"

/** 1px 亮边 + 顶部镜面高光 + 柔和景深投影（ainav 的 --glass-rim / --glass-inner / --glass-shadow） */
const GLASS_SHADOW =
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_18px_44px_-16px_rgba(15,23,42,0.24),0_2px_8px_rgba(15,23,42,0.06)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_20px_50px_-16px_rgba(0,0,0,0.62),0_2px_10px_rgba(0,0,0,0.3)]"

const GLASS_RIM = `border border-white/70 dark:border-white/20 ${GLASS_SHADOW}`

/** 浅色背景用的描边与厚度：白边在白底上会消失，改用前景色的一层淡描边；
 *  另外在玻璃内侧补「顶部镜面 + 底部折射暗边 + 内发光」，纯白玻璃在白底上才有一层
 *  可辨认的厚度，而不是一条空心描边。 */
const GLASS_SHADOW_CONTRAST =
  "shadow-[inset_0_1px_0_rgba(255,255,255,0.96),inset_0_-2px_5px_rgba(15,23,42,0.1),inset_0_0_12px_rgba(255,255,255,0.5),0_12px_28px_-12px_rgba(15,23,42,0.28),0_2px_6px_rgba(15,23,42,0.08)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.3),inset_0_-2px_5px_rgba(0,0,0,0.35),0_16px_36px_-14px_rgba(0,0,0,0.65),0_2px_8px_rgba(0,0,0,0.32)]"

const GLASS_RIM_CONTRAST = `border border-foreground/15 dark:border-white/20 ${GLASS_SHADOW_CONTRAST}`

/**
 * 主操作色块上的描边：**白色淡描边**，与危险色那条同款。
 *
 * ⚠️ 别改回 `border-primary-foreground/30`：暗色主题里 `--primary-foreground` 是近黑色
 * （primary 本身就是浅色，见 themes.css），那条描边于是变成一圈黑边、跟景深投影糊在一起 ——
 * 观感就是「这颗按钮没有边框」，和用白边的停止钮摆在一起明显不是一套材质（用户报过：
 * 「停止按钮有边框，发送没有」）。玻璃的亮边本来就该是白的，与底色深浅无关。
 */
const GLASS_RIM_ACCENT = `border border-white/35 dark:border-white/25 ${GLASS_SHADOW}`

/** 危险色块上的描边：白色淡描边，与红色底拉开边界 */
const GLASS_RIM_DANGER = `border border-white/35 dark:border-white/25 ${GLASS_SHADOW}`

/** 底色档位：玻璃按钮与玻璃表面共用同一张表 */
type GlassTone = "default" | "contrast" | "accent" | "danger"

function glassTint(tone: GlassTone): string {
  if (tone === "contrast") return GLASS_TINT_CONTRAST
  if (tone === "accent") return GLASS_TINT_ACCENT
  if (tone === "danger") return GLASS_TINT_DANGER
  return GLASS_TINT
}

function glassRim(tone: GlassTone): string {
  if (tone === "contrast") return GLASS_RIM_CONTRAST
  if (tone === "accent") return GLASS_RIM_ACCENT
  if (tone === "danger") return GLASS_RIM_DANGER
  return GLASS_RIM
}

const GLASS_BLUR = "backdrop-blur-[32px] backdrop-saturate-[180%]"

/** 跟随指针的 1.5px 描边光圈（见 `.liquid-lens::before` 的配方） */
const LIQUID_LENS_RIM_STYLE: React.CSSProperties = {
  padding: "1.5px",
  background:
    "radial-gradient(56px circle at var(--lens-x, 50%) var(--lens-y, 50%), rgba(255,255,255,0.95), rgba(255,255,255,0.7) 20%, rgba(255,255,255,0.1) 46%, rgba(255,255,255,0) 62%)",
  WebkitMask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
  WebkitMaskComposite: "xor",
  mask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
  maskComposite: "exclude",
  opacity: "var(--lens-opacity, 0)",
  mixBlendMode: "screen",
}

/** 指针下方的柔和扫光（`screen` 混合，只提亮、不遮内容） */
const LIQUID_LENS_SHEEN_STYLE: React.CSSProperties = {
  background:
    "radial-gradient(120px circle at var(--lens-x, 50%) var(--lens-y, 50%), rgba(255,255,255,0.5), rgba(255,255,255,0.18) 34%, rgba(255,255,255,0) 68%)",
  opacity: "var(--lens-opacity, 0)",
  mixBlendMode: "screen",
}

export function LiquidGlassButton({
  pressed,
  selected = false,
  frosted = true,
  tone = "default",
  className,
  style,
  children,
  type = "button",
  onPointerMove,
  onPointerEnter,
  onPointerLeave,
  ...props
}: React.ComponentProps<"button"> & {
  /** 受控按下态；不传则跟随按钮自身的 `:active` */
  pressed?: boolean
  /** 选中 / 激活：材质更亮、文字回到前景色 */
  selected?: boolean
  /** 是否启用磨砂（`backdrop-filter`）；拖动等频繁移动时传 false */
  frosted?: boolean
  /**
   * 底色档位：`default` 适合压在深色内容上（终端悬浮球）；
   * `contrast` 给白色 popover / 顶栏用 —— 纯白玻璃在白底上会隐形。
   */
  tone?: GlassTone
}) {
  const tint = glassTint(tone)
  const rim = glassRim(tone)
  /** 指针位置 → CSS 变量（`.liquid-lens` 的配方）；触摸设备跳过，光圈是纯装饰 */
  const trackLens = (event: React.PointerEvent<HTMLButtonElement>): void => {
    // 拖动中（`frosted={false}`）不要每帧读 getBoundingClientRect()：那是强制回流，
    // 会跟贴边动画抢帧；光圈本来也只是装饰
    if (!frosted || event.pointerType === "touch") return
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = ((event.clientX - rect.left) / rect.width) * 100
    const y = ((event.clientY - rect.top) / rect.height) * 100
    const style = event.currentTarget.style
    style.setProperty("--lens-x", `${x.toFixed(2)}%`)
    style.setProperty("--lens-y", `${y.toFixed(2)}%`)
    style.setProperty("--lens-opacity", "1")
  }

  const lensStyle = LIQUID_LENS_RIM_STYLE

  return (
    <button
      type={type}
      className={cn(
        "group relative isolate rounded-full text-foreground/90 outline-none",
        // 磨砂必须挂在外层按钮自己身上，不能只放在内层材质 span 上：
        // 消息列表「回到底部」钮显示 / 隐藏时会对这颗 button 播 `opacity` 过渡，
        // `opacity < 1` 的祖先会成为新的 backdrop root，子层 `backdrop-filter` 于是
        // 只采样到这颗透明按钮自己，整段动画里玻璃变成一层透明色。挂在被淡入淡出的
        // 元素本身上，模糊才继续采样背后的页面内容。
        frosted && GLASS_BLUR,
        tone === "accent" && "text-primary-foreground",
        tone === "danger" && "text-white",
        "disabled:pointer-events-none disabled:opacity-50",
        selected && "text-foreground",
        className
      )}
      // Safari / Electron 的 WebKit 前缀 Tailwind 不自动补，显式给一份
      style={{
        ...style,
        ...(frosted ? { WebkitBackdropFilter: "blur(32px) saturate(180%)" } : null)
      }}
      onPointerMove={(event) => {
        trackLens(event)
        onPointerMove?.(event)
      }}
      onPointerEnter={(event) => {
        trackLens(event)
        onPointerEnter?.(event)
      }}
      onPointerLeave={(event) => {
        event.currentTarget.style.setProperty("--lens-opacity", "0")
        onPointerLeave?.(event)
      }}
      {...props}
    >
      <span
        className={cn(
          "absolute inset-0 flex items-center justify-center rounded-[inherit]",
          // 1px 亮边 + 顶部镜面高光 + 柔和景深投影（与滑条共用同一份材质）
          rim,
          "transition-transform duration-150 ease-out",
          pressed === undefined
            ? "group-active:scale-90"
            : pressed
              ? "scale-90"
              : "scale-100"
        )}
      >
        {/* 无磨砂时垫一层不透明底：玻璃渐变是半透明的，少了 backdrop-blur 会直接透出
            背后的终端内容（拖动时看起来像背景变透明）。垫在 `-z-10` 材质层之下。 */}
        {!frosted && (
          <span
            aria-hidden
            className="-z-20 absolute inset-0 rounded-[inherit] bg-white/95 dark:bg-zinc-800/95"
          />
        )}
        <span
          aria-hidden
          className={cn(
            "-z-10 absolute inset-0 overflow-hidden rounded-[inherit]",
            tint
          )}
        >
          {/* 132° 斜向高光：玻璃的「厚度」全靠这层（普通渐变，不吃 backdrop-filter）。
              所有档位都用完整强度 —— 之前 contrast 档减淡过，结果顶栏按钮看起来像实心白圆盘。 */}
          <span className="absolute inset-0 bg-[linear-gradient(132deg,rgba(255,255,255,0.5),rgba(255,255,255,0.14)_26%,rgba(255,255,255,0)_52%)] dark:bg-[linear-gradient(132deg,rgba(255,255,255,0.16),rgba(255,255,255,0.05)_30%,rgba(255,255,255,0)_56%)]" />
          {/* 悬停 / 选中时整体提亮一点，与 ainav 的 .glass-hover 同款 */}
          <span
            className={cn(
              "absolute inset-0 bg-white/25 transition-opacity duration-150 dark:bg-white/10",
              selected ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-active:opacity-100"
            )}
          />
          {/* 跟随指针的边缘光圈：mask 只留 1.5px 边框环，screen 混合不遮内容 */}
          <span className="pointer-events-none absolute -inset-px rounded-[inherit] transition-opacity duration-200" style={lensStyle} />
        </span>
        {children}
      </span>
    </button>
  )
}

/**
 * 液态玻璃表面（非 button 用）：滑条、「发送 + 下拉」这类整块玻璃的容器。
 *
 * 与 `LiquidGlassButton` 共用**同一份材质** —— 斜向玻璃色、1px 亮边 + 镜面高光、
 * 景深投影、132° 扫光、跟随指针的边缘光圈，逐层对齐（差别只在外层是 `div`、没有
 * 按下缩放）。所以同一行里一颗玻璃圆钮和一块玻璃药丸摆在一起不会「一个像玻璃、
 * 一个像实心色块」（用户报过：带下拉的发送钮和单颗发送钮看着不是一回事）。
 *
 * 内容放 `children`，材质与光圈由本组件铺在下面，消费方不要重复画。
 * 圆角由 `className` 决定（默认 `rounded-full`，材质层用 `rounded-[inherit]` 跟着走）。
 */
export function LiquidGlassSurface({
  className,
  children,
  tone = "default",
  ref,
  ...props
}: React.ComponentProps<"div"> & {
  /**
   * 底色档位：白色 popover / 顶栏上用 `contrast`，主操作上用 `accent`，
   * 破坏性动作（停止 / 删除）用 `danger` —— 与 `LiquidGlassButton` 的四档一一对应。
   */
  tone?: GlassTone
}) {
  const tint = glassTint(tone)
  const rim = glassRim(tone)
  return (
    <div
      {...props}
      ref={ref}
      className={cn(
        "relative isolate rounded-full text-foreground/90",
        tone === "accent" && "text-primary-foreground",
        tone === "danger" && "text-white",
        rim,
        className
      )}
      onPointerMove={(event) => {
        // 触摸设备没有「指向」，光圈是纯装饰
        if (event.pointerType === "touch") return
        const rect = event.currentTarget.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        const style = event.currentTarget.style
        style.setProperty(
          "--lens-x",
          `${(((event.clientX - rect.left) / rect.width) * 100).toFixed(2)}%`
        )
        style.setProperty(
          "--lens-y",
          `${(((event.clientY - rect.top) / rect.height) * 100).toFixed(2)}%`
        )
        style.setProperty("--lens-opacity", "1")
      }}
      onPointerLeave={(event) => event.currentTarget.style.setProperty("--lens-opacity", "0")}
    >
      {/*
        材质层：与 `LiquidGlassButton` 的内层逐行一致（`-z-10` + `overflow-hidden`，
        扫光与光圈都在里面，`-inset-px` 的描边环跟着裁）。children 在上面 → 里面的
        按钮只要给透明底 + 半透明 hover 就能保留玻璃质感。
      */}
      <span
        aria-hidden
        className={cn(
          "-z-10 absolute inset-0 overflow-hidden rounded-[inherit]",
          tint,
          GLASS_BLUR
        )}
        // Safari / Electron 的 WebKit 前缀 Tailwind 不自动补，显式给一份
        style={{ WebkitBackdropFilter: "blur(32px) saturate(180%)" }}
      >
        {/* 132° 斜向高光：玻璃的「厚度」全靠这层（普通渐变，不吃 backdrop-filter） */}
        <span className="absolute inset-0 bg-[linear-gradient(132deg,rgba(255,255,255,0.5),rgba(255,255,255,0.14)_26%,rgba(255,255,255,0)_52%)] dark:bg-[linear-gradient(132deg,rgba(255,255,255,0.16),rgba(255,255,255,0.05)_30%,rgba(255,255,255,0)_56%)]" />
        {/* 指针下方的柔和扫光 + 1.5px 边缘光圈 */}
        <span
          className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-200 ease-out"
          style={LIQUID_LENS_SHEEN_STYLE}
        />
        <span
          className="pointer-events-none absolute -inset-px rounded-[inherit] transition-opacity duration-200 ease-out"
          style={LIQUID_LENS_RIM_STYLE}
        />
      </span>
      {children}
    </div>
  )
}

/**
 * 面板级液态玻璃的**外框**：`isolate`（让光圈能升到 `z-10`）+ **纯实色面板底** + 淡描边 +
 * 景深投影。
 *
 * 底色直接写在容器上（不靠子层铺 `-z-10` 的实底）：弹窗里全是表单 / 列表，只要底是透的，
 * 背后的页面就会混进正文；实色放在容器自己身上最不容易出岔子。
 *
 * 用在命令面板 / Dialog / AlertDialog 的内容容器上，和 `LiquidGlassPanel` 一起用：
 *
 * ```tsx
 * <DialogPrimitive.Content className={cn("fixed ... rounded-xl", GLASS_PANEL_CLASS, className)}>
 *   <LiquidGlassPanel />
 *   {children}
 * </DialogPrimitive.Content>
 * ```
 *
 * ⚠️ 容器上的 `bg-popover` 别删，也别再叠别的底色。
 */
export const GLASS_PANEL_CLASS = `isolate bg-popover ${GLASS_RIM_CONTRAST}`

/**
 * 面板级液态玻璃的**可透底版本**：与 `GLASS_PANEL_CLASS` 同一套描边 + 镜面高光 + 景深投影，
 * 但底色换成 `--surface-2` —— 它跟随主题的透明设置（透明主题 / 背景媒体下是比画布更实一档
 * 的半透明底，见 `useColorTheme.ts` 的 `surface()` / `surfaceOf()`），不透明主题下就是主题底色。
 *
 * 给**常驻主界面面板**用（输入卡片）：它一直压在画布上，不能像弹窗那样钉死实色
 * `--popover`，否则再透的主题里它也是一整块白板。弹窗 / 弹出层仍用 `GLASS_PANEL_CLASS`。
 *
 * ⚠️ 容器上别再叠 `bg-popover` / `bg-card` / `bg-background`，会把 `--surface-2` 盖掉。
 */
export const GLASS_SURFACE_PANEL_CLASS = `isolate bg-surface-2 ${GLASS_RIM_CONTRAST}`

/** 指针位置 → 跟随光圈的 CSS 变量（面板容器在自己的 `onPointerMove` 里调） */
export function trackLiquidLens<T extends HTMLElement>(event: React.PointerEvent<T>): void {
  // 触摸设备没有「指向」，光圈是纯装饰
  if (event.pointerType === "touch") return
  const rect = event.currentTarget.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const style = event.currentTarget.style
  style.setProperty("--lens-x", `${(((event.clientX - rect.left) / rect.width) * 100).toFixed(2)}%`)
  style.setProperty("--lens-y", `${(((event.clientY - rect.top) / rect.height) * 100).toFixed(2)}%`)
  style.setProperty("--lens-opacity", "1")
}

/** 指针离开 → 收起光圈（面板容器在自己的 `onPointerLeave` 里调） */
export function clearLiquidLens<T extends HTMLElement>(event: React.PointerEvent<T>): void {
  event.currentTarget.style.setProperty("--lens-opacity", "0")
}

/** 边缘光圈的遮罩：只留 `padding` 宽的一圈（与 `.liquid-lens::before` 同一套 mask 配方） */
const EDGE_LIGHT_MASK: React.CSSProperties = {
  padding: "2px",
  WebkitMask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
  WebkitMaskComposite: "xor",
  mask: "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)",
  maskComposite: "exclude",
  opacity: "var(--lens-opacity, 0)",
}

/**
 * 面板边缘光圈的亮色档：**主题色**的一圈光（ainav 输入框浅色下用品牌绿，这里换成
 * `--primary`，跟着用户选的主题走）。固定 180px 半径 —— 大面板上用百分比会把整条边
 * 一起点亮，看着像描边高亮而不是「光标附近亮了」。
 */
const EDGE_LIGHT_PRIMARY: React.CSSProperties = {
  ...EDGE_LIGHT_MASK,
  background:
    "radial-gradient(180px circle at var(--lens-x, 50%) var(--lens-y, 50%), color-mix(in srgb, var(--primary) 75%, transparent), color-mix(in srgb, var(--primary) 38%, transparent) 20%, color-mix(in srgb, var(--primary) 8%, transparent) 46%, color-mix(in srgb, var(--primary) 0%, transparent) 62%)",
}

/** 暗色档：深底上主色会发闷，改用纯白（与按钮 / ainav 的 `.dark .liquid-lens` 一致） */
const EDGE_LIGHT_WHITE: React.CSSProperties = {
  ...EDGE_LIGHT_MASK,
  background:
    "radial-gradient(180px circle at var(--lens-x, 50%) var(--lens-y, 50%), rgba(255,255,255,0.95), rgba(255,255,255,0.7) 20%, rgba(255,255,255,0.1) 46%, rgba(255,255,255,0) 62%)",
}

/** 边缘光圈层共用的定位外壳（大小 / 圆角跟着宿主容器走，`z-10` 压在内容之上） */
const EDGE_LIGHT_LAYER = 'pointer-events-none absolute inset-0 z-10 rounded-[inherit] transition-opacity duration-200 ease-out'

/**
 * 通用的**边缘流光**：任意圆角容器都能挂（输入卡片 / 权限 pill / 提问卡 …），
 * 只有边框内侧亮一圈，光标底下没有扫光 / 光斑。
 *
 * 宿主要做三件事，缺一不可：
 * 1. `relative isolate`：`z-10` 的这层要能压在内容之上、又不能漏到外面去；
 * 2. 圆角类（`rounded-xl` / `rounded-full` …）：光圈按 `rounded-[inherit]` 跟着走；
 * 3. 用 `useLiquidGlassLens()` 返回的指针处理器（写 `--lens-*` 变量）。
 */
export function LiquidGlassEdgeLight({ className }: { className?: string }) {
  return (
    <>
      <span
        aria-hidden
        className={cn(EDGE_LIGHT_LAYER, "dark:hidden", className)}
        style={EDGE_LIGHT_PRIMARY}
      />
      <span
        aria-hidden
        className={cn(EDGE_LIGHT_LAYER, "hidden dark:block", className)}
        style={EDGE_LIGHT_WHITE}
      />
    </>
  )
}

/**
 * 边缘流光的指针处理器：直接展开到宿主要素上即可，例如
 *
 * ```tsx
 * <div className="relative isolate rounded-xl" {...useLiquidGlassLens()}>
 *   <LiquidGlassEdgeLight />
 * </div>
 * ```
 *
 * 宿主已有同名处理器时自己包一层（`trackLiquidLens(event)` + 原回调），这里不替你合并。
 */
export function useLiquidGlassLens(): {
  onPointerEnter: React.PointerEventHandler<HTMLElement>
  onPointerMove: React.PointerEventHandler<HTMLElement>
  onPointerLeave: React.PointerEventHandler<HTMLElement>
} {
  return React.useMemo(
    () => ({
      onPointerEnter: (event: React.PointerEvent<HTMLElement>) => trackLiquidLens(event),
      onPointerMove: (event: React.PointerEvent<HTMLElement>) => trackLiquidLens(event),
      onPointerLeave: (event: React.PointerEvent<HTMLElement>) => clearLiquidLens(event)
    }),
    []
  )
}

/**
 * 面板级液态玻璃的**边缘光圈**（弹窗 / 命令面板用）：就是 `LiquidGlassEdgeLight`。
 *
 * 面板底（实色 `--popover`）、描边与景深投影由容器的 `GLASS_PANEL_CLASS` 提供，
 * 这里只管那圈跟随指针的光。
 */
export function LiquidGlassPanel() {
  return <LiquidGlassEdgeLight />
}

/** 调用方自己的指针处理器（有就传进来，Hook 会先写光圈位置再调它） */
export interface GlassPanelHandlers {
  onPointerEnter?: React.PointerEventHandler<HTMLElement>
  onPointerMove?: React.PointerEventHandler<HTMLElement>
  onPointerLeave?: React.PointerEventHandler<HTMLElement>
}

/**
 * 面板级玻璃外壳的**一次封装**：类名、边缘流光层、指针追踪三样一起给。
 *
 * 给「不能换成普通 div」的容器用（Radix 的 `PopoverContent` / `DialogContent` / `SelectContent`）：
 *
 * ```tsx
 * const glass = useGlassPanel(props)   // props 里的同名指针处理器会自动串起来
 * <PopoverContent {...props} {...glass.handlers} className={cn(glass.className, 'flex ...')}>
 *   {glass.edge}
 *   {children}
 * </PopoverContent>
 * ```
 *
 * 普容器（本身就是一个 div）直接用 {@link GlassPanel}，连展开都不用写。
 */
export function useGlassPanel(handlers: GlassPanelHandlers = {}): {
  /** 玻璃外壳的类（实色底 + 淡描边 + 景深投影） */
  className: string
  /** 展开到容器上：先写 `--lens-*`，再调调用方自己的处理器 */
  handlers: GlassPanelHandlers
  /** 边缘流光层，放在容器内容最前面 */
  edge: React.ReactNode
} {
  const { onPointerEnter, onPointerMove, onPointerLeave } = handlers
  const merged = React.useMemo<GlassPanelHandlers>(
    () => ({
      onPointerEnter: (event) => {
        trackLiquidLens(event)
        onPointerEnter?.(event)
      },
      onPointerMove: (event) => {
        trackLiquidLens(event)
        onPointerMove?.(event)
      },
      onPointerLeave: (event) => {
        clearLiquidLens(event)
        onPointerLeave?.(event)
      }
    }),
    [onPointerEnter, onPointerMove, onPointerLeave]
  )
  return React.useMemo(
    () => ({ className: GLASS_PANEL_CLASS, handlers: merged, edge: <LiquidGlassPanel /> }),
    [merged]
  )
}

/**
 * 普通 `div` 容器的面板级玻璃外壳：类名、边缘流光、指针追踪一次到位。
 *
 * ```tsx
 * <GlassPanel className="absolute left-2 top-2 w-72 ...">…</GlassPanel>
 * ```
 *
 * ⚠️ 容器自己要有定位（`absolute` / `fixed`；Radix 的 popper 容器自带 `position: absolute`）：
 * 边缘流光层是 `absolute inset-0`，宿主没定位就会跑到外层祖先上去。
 */
export function GlassPanel({ className, children, ...props }: React.ComponentProps<'div'>) {
  const glass = useGlassPanel(props)
  return (
    <div {...props} {...glass.handlers} className={cn(glass.className, className)}>
      {glass.edge}
      {children}
    </div>
  )
}
