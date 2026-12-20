'use client'

/**
 * 应用品牌标识：logo + 名字。
 *
 * web 和 desktop 在 WorkspaceLayout 中共用品牌区，收起侧栏后仍显示 logo。
 * 名字与图片只在这里定义。
 *
 * 尺寸交给调用方：标题栏（36px 高）与侧栏顶栏的可用高度差着档次，
 * 一套默认值总有一边不合适。
 */
import logoSrc from '@fizz/agent-kit/shared/assets/logo.png'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

/** 应用名（品牌区唯一来源；「关于」弹窗里的名字走主进程的 productName，不是这里） */
export const APP_NAME = 'Fizz'

export function AppBrand({
  className,
  iconClassName = 'size-5',
  nameClassName = 'text-sm'
}: {
  /** 外层容器：只负责间距 / 外边距（间距默认 `gap-1.5`） */
  className?: string
  /** logo 的尺寸类（如 `size-6`）；圆角固定在这里，别再让调用方操心 */
  iconClassName?: string
  /** 名字的排版类（如 `text-xs`） */
  nameClassName?: string
}) {
  return (
    <span
      className={cn('flex min-w-0 items-center gap-1.5 font-semibold text-foreground', className)}
    >
      {/*
        `alt` 用应用名而不是空串：logo 加载失败时那行「Fizz」还在，读屏也该读出品牌。
        `shrink-0` 不能省 —— 侧栏窄到极限时（收起动画期间）它会被压成 0 宽。
      */}
      <img src={logoSrc} alt={APP_NAME} className={cn('shrink-0 rounded', iconClassName)} />
      <span className={cn('truncate', nameClassName)}>{APP_NAME}</span>
    </span>
  )
}
