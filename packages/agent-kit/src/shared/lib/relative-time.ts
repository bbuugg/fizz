/**
 * 相对时间（本地时钟驱动）。
 *
 * 侧栏的会话行与定时任务的「上次触发」都需要同一句「刚刚 / 3 分钟前 / 2 天前」，
 * 文案 key 在 `@fizz/i18n` 的 `agent` 字典里（`刚刚` / `{n} 秒前` … `{n} 天前`）。
 *
 * 只管展示、不管刷新：调用方自己决定多久重算一次（侧栏靠 WS / 交互重渲染，
 * 定时任务面板则有一个秒级 `now`）。
 */
import { t } from "@fizz/i18n";

export function relativeTime(
  from: number,
  now: number,
  translate: (key: string, vars?: Record<string, string | number>) => string = t,
): string {
  const seconds = Math.max(0, Math.floor((now - from) / 1000));
  // 不足 1 秒说「刚刚」：`0 秒前` 既不像人话，也会在每次重渲染时闪一下
  if (seconds < 1) return translate("刚刚");
  if (seconds < 60) return translate("{n} 秒前", { n: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return translate("{n} 分钟前", { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return translate("{n} 小时前", { n: hours });
  return translate("{n} 天前", { n: Math.floor(hours / 24) });
}
