/**
 * 项目的小号徽标：两三个字母 + 一档按名字稳定分配的淡色底。
 *
 * 侧栏会话平铺之后，每行要靠**项目身份**区分归属 —— 一排灰色文件夹图标长得一模一样。
 * 用名字派生的首字母和颜色来分（不落盘、不加字段）：同一项目在所有会话行里恒定同色，
 * 不同项目撞色也只是相邻两组的事，比每行都画一个文件夹强。
 *
 * 语义只有「这是哪个项目」，不要在这里塞运行态 / 未读点（会话行在外层叠加自己的未读点）。
 */
import { cn } from "@fizz/agent-kit/shared/lib/utils";

/**
 * 底色与文字色成对给：`/15` 的淡底 + 同一色系的文字，暗色下降一档更亮。
 * 纯字符串字面量（Tailwind 只认源码里出现过的类名）。
 */
const BADGE_TONES = [
  "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  "bg-sky-500/15 text-sky-700 dark:text-sky-400",
  "bg-violet-500/15 text-violet-700 dark:text-violet-400",
  "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  "bg-rose-500/15 text-rose-700 dark:text-rose-400",
  "bg-teal-500/15 text-teal-700 dark:text-teal-400",
] as const;

/** 名字的首字母：拉丁字母 / 数字取前两个，其它（中文等）取第一个字 */
export function workspaceInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  const ascii = trimmed.match(/[A-Za-z0-9]/g);
  if (ascii) return ascii.slice(0, 2).join("").toUpperCase();
  return Array.from(trimmed)[0] ?? "?";
}

/** 稳定的色档：同一个名字永远落到同一档（FNV-1a 32 位够散） */
export function workspaceToneIndex(name: string): number {
  let hash = 0x811c9dc5;
  for (const char of name) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % BADGE_TONES.length;
}

export function WorkspaceBadge({
  name,
  iconData,
  className,
}: {
  name: string;
  /** 用户上传后随工作区记录落盘的 data URL；没有就回退首字母 */
  iconData?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] text-[0.5625rem] font-semibold leading-none",
        BADGE_TONES[workspaceToneIndex(name)],
        className,
      )}
    >
      {iconData ? (
        <img src={iconData} alt="" className="size-full rounded-[4px] object-cover" />
      ) : (
        workspaceInitials(name)
      )}
    </span>
  );
}
