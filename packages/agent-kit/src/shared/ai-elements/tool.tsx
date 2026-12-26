"use client";

import {
  TraceCollapsible, TraceLine, TraceIcon, TraceTitle,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
} from "@fizz/ui/trace";
import { cn } from "@fizz/agent-kit/shared/lib/utils";
import { writeClipboard } from "@fizz/agent-kit/shared/lib/clipboard";
import { CodeBlock as TraceCodeBlock, CodeBlockContent } from "@fizz/ui/code-block";
import { useT } from "@fizz/agent-kit/shared/lib/language";
import type { ToolUIPart } from "ai";
import {
  ArrowRightLeftIcon,
  BellIcon,
  BookOpenIcon,
  BotIcon,
  BrainIcon,
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  CloudIcon,
  CodeIcon,
  CopyIcon,
  DatabaseIcon,
  DownloadIcon,
  FilePenIcon,
  FilePlusIcon,
  FileSearchIcon,
  FileSymlinkIcon,
  FileTextIcon,
  FileXIcon,
  FolderIcon,
  GlobeIcon,
  ImageIcon,
  LinkIcon,
  ListChecksIcon,
  MailIcon,
  MessageSquareIcon,
  PackageIcon,
  PuzzleIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  Square,
  SquareTerminalIcon,
  UploadIcon,
  UsersIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@fizz/ui/button";
import type { ComponentProps, ReactNode } from "react";
import { isValidElement, useEffect, useRef, useState } from "react";
import { CodeBlock } from "@fizz/agent-kit/shared/ai-elements/code-block";
import { isToolContentOutput, type ToolContentPart } from "@fizz/contracts";

import { Tooltip, TooltipContent, TooltipTrigger } from "@fizz/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@fizz/ui/dialog";
import { useIsMobile } from "@fizz/agent-kit/shared/hooks/useIsMobile";

export type ToolProps = ComponentProps<typeof TraceCollapsible>;

export const Tool = ({ className, ...props }: ToolProps) => (
  <TraceCollapsible
    className={cn("not-prose", className)}
    {...props}
  />
);

export type ToolHeaderProps = {
  title?: string;
  type: ToolUIPart["type"];
  state: ToolUIPart["state"];
  /**
   * ACP 工具类别（`toolCall.kind`：read / edit / execute …）。
   *
   * 只用来在**工具名认不出**时兜底那颗图标（见 `toolHeadIcon`）：外部 Agent 常常不报
   * 工具名（落成占位名 `"tool"`），这时图标必须跟标题一样按类别走，否则会出现
   * 「文字写『读取』、图标是扳手」。内置工具不传。
   */
  acpKind?: string;
  /**
   * 插件工具声明的头部图标名（`ctx.tools.register(..., { icon })`）：任意 lucide 图标名
   * （`mail` / `file-text` / `shield-check` …）。常用图标走 `TOOL_ICON_NAMES` 同步显示，
   * 其余首次出现时动态加载；未知名称回退原有兜底链（内置表 → ACP 类别 → 扳手）。
   */
  toolIcon?: string;
  /**
    * 明细（命令 / 主入参 / 读写的文件）：在标题后显示，宽度不足时视觉截断。
   *
    * 宽度优先保住工具名 / 意图，命令与路径是次级信息。
   *
   * 宽度：**不给固定上限**，按内容宽铺开（有位置就完整显示），只有真的超出行宽才由
    * flex 收缩让位；标题保持单行，右侧状态图标 / 停止钮 / 展开按钮固定不收缩。
   *
    * 内容和按钮采用独立弹性区域，窄屏时只收缩文本区。
   *
   * 被截断的全文：桌面悬停名字（或明细）出 Tooltip，触屏点名字开全文弹窗；
   * 命令类工具的内容区还会再回声一份（见 PartView）。
   *
   */
  detail?: string;
  /**
   * 明细**可点**时给的动作用（现在只有一种：文件类工具点开那个文件）。
   *
   * 为什么值得做：`read` / `write` / `edit` 的明细就是被操作的那个文件，而「看一眼它现在
   * 长什么样」是扫对话流时最常见的下一步 —— 让用户自己去右侧文件树里一层层找，等于把
   * 这条信息白给了。
   *
   * 只有**明细整段就是那个目标**（或以目标收尾，见 `PartView` 的 `endsWith` 判据）时才传：
   * 明细是「命令 / 搜索词 / prompt」时不该有这颗入口。
   *
   * ⚠️ 点它必须 `stopPropagation` —— 外层是 `TraceCollapsibleTrigger`，不拦就把卡片开合了一次
   * （同一个坑见 `onStop` 的说明）。
   */
  detailAction?: { label: string; run: () => void };
  /**
   * 明细**后面**再挂一小段内容（现在只有一种：`edit` / `write` 的 `+N −M` 增删行数）。
   *
   * 为什么不让调用方把它拼进 `detail` 字符串：那几个数字要**带颜色**（绿 + / 红 −），
   * 而 `detail` 是一整段纯文本（还要进 Tooltip / 全文弹窗）。挂成独立节点，颜色与
   * `tabular-nums` 都归它自己，明细的截断 / 让位规则一点不受影响。
   *
   * 宽度：渲染方自己带 `shrink-0` —— 这几个字符比被截断的路径值钱得多，窄屏上先压路径。
   */
  detailExtra?: ReactNode;
  /**
   * 工具名右侧的**运行态**（子智能体的「运行中 · 正在读文件 · 已调用 N 个工具」等）。
   *
   * 运行态要一眼可见，不该被挤到卡片内容区里当正文。
   */
  status?: ReactNode;
  /** 停止操作与折叠触发器平级。 */
  onStop?: () => void;
  /** 停止钮文案（缺省「停止」） */
  stopLabel?: string;
  /** 转后台操作：本地工作区里仍在跑的命令 / 子智能体可移交后台任务表。 */
  onDetach?: () => void;
  /** 转后台钮文案（缺省「转到后台」） */
  detachLabel?: string;
  /**
   * 这一条是不是**本轮直播里还在跑**（所属消息仍在流式）。
   *
   * 只有它为真时，运行态才画成转圈的 loading。历史里因异常中断残留的未结算 part
   * （用户停止 / 断线 / 进程被杀）也停在 `input-streaming` / `input-available`，
   * 给它们转圈等于在说「它还在跑」—— 所以那两档在非直播时退回静态图标。
   *
   * 缺省 true：自造头部的调用方（插件面板等）不必关心这个区别。
   */
  live?: boolean;
  className?: string;
};

const RUNNING_STATES = new Set<ToolUIPart["state"]>(["input-streaming", "input-available"]);
const STATUS_SHRINK = "shrink-[99]";

const STATUS_LABELS: Record<ToolUIPart["state"], string> = {
  "input-streaming": "正在生成参数",
  "input-available": "执行中",
  "approval-requested": "等待审批",
  "approval-responded": "已审批",
  "output-available": "已完成",
  "output-error": "出错",
  "output-denied": "已拒绝",
};

/**
 * 明细的全文弹窗（触屏 / 窄窗口共用）。
 *
 * 触屏上 Radix Tooltip 永远打不开（没有 hover），所以明细本身在头部行里就能点，
 * 点开是能选中、能复制的全文弹窗；命令仍然紧跟在工具名后面，不再被挪到下一行。
 */
function DetailDialog({
  title,
  detail,
  open,
  onOpenChange,
}: {
  title?: string;
  detail: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const tr = useT();
  const [copied, setCopied] = useState(false);

  // 关掉弹窗时复位，复制的勾不该留到下次打开。
  useEffect(() => {
    if (!open) {
      setCopied(false);
    }
  }, [open]);

  const copy = (): void => {
    // 剪贴板可能不可用（非安全上下文 / 无权限）：弹窗里的文字仍可手动选中复制，不额外报错
    void writeClipboard(detail).then(
      () => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1200);
      },
      () => undefined
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title ?? tr("完整内容")}</DialogTitle>
        </DialogHeader>
        <div className="relative max-h-[60vh] overflow-hidden rounded-md bg-muted/50">
          <pre
            // 全局默认禁选（styles.css 的白名单制）：这块是要拿去复制 / 贴给别人的，显式放开
            // 折行显示：长参数 / 代码宁可换行也不要横向拖动
            className="max-h-[60vh] overflow-auto px-2 py-1.5 font-mono text-xs leading-5 whitespace-pre-wrap break-all"
          >
            {detail}
          </pre>
          <button
            type="button"
            title={copied ? tr("已复制") : tr("复制")}
            aria-label={copied ? tr("已复制") : tr("复制")}
            onClick={(event) => {
              event.stopPropagation();
              copy();
            }}
            // 复制入口常驻：无边框 / 无底色，只有图标。
            className="absolute right-1.5 bottom-1.5 rounded p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
          >
            {copied ? (
              <CheckIcon className="size-4 text-emerald-500" />
            ) : (
              <CopyIcon className="size-4" />
            )}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 明细单行文本：溢出时鼠标悬停自动横向滚动（来回跑，露出被裁掉的尾部）。
 *
 * 用 `scrollLeft` 逐帧推进，而不是 `scrollTo({ behavior: 'smooth' })`：内容长度未知，
 * 平滑滚动的时长由浏览器按距离决定，长命令会一闪而过。
 *
 * 手动滚动即停：`wheel`（横向 / Shift / Ctrl）或 `pointerdown` 之后，本次悬停不再自动滚，
 * 指针移出时复位到开头并清掉「手动过」标记，下次悬停重新从 0 开始。
 * 触屏（`pointerType === "touch"`）与「减少动态效果」都不启用。
 */
function HoverAutoScrollSpan({
  className,
  children,
  ...props
}: ComponentProps<"span">) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const SPEED = 55; // px/s
    const EDGE_PAUSE_MS = 600;
    let raf = 0;
    let running = false;
    /** 用户已经手动滚过：本次悬停内不再自动滚 */
    let manual = false;
    let direction: 1 | -1 = 1;
    let last = 0;
    let holdUntil = 0;

    const limit = () => Math.max(0, el.scrollWidth - el.clientWidth);

    const stop = (): void => {
      running = false;
      last = 0;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    const tick = (now: number): void => {
      if (!running) return;
      const max = limit();
      if (max <= 0) {
        stop();
        return;
      }
      if (!last) last = now;
      const dt = Math.min(now - last, 64) / 1000;
      last = now;
      if (now >= holdUntil) {
        let next = el.scrollLeft + direction * SPEED * dt;
        if (next >= max) {
          next = max;
          direction = -1;
          holdUntil = now + EDGE_PAUSE_MS;
        } else if (next <= 0) {
          next = 0;
          direction = 1;
          holdUntil = now + EDGE_PAUSE_MS;
        }
        el.scrollLeft = next;
      }
      raf = requestAnimationFrame(tick);
    };

    const enter = (event: PointerEvent): void => {
      // 触屏没有 hover 语义：pointerenter 是点击时合成的，别在这种设备上自己滚
      if (event.pointerType === "touch") return;
      if (manual || running) return;
      if (limit() <= 0) return;
      stop();
      el.scrollLeft = 0;
      direction = 1;
      holdUntil = 0;
      running = true;
      raf = requestAnimationFrame(tick);
    };

    const leave = (): void => {
      stop();
      manual = false;
      el.scrollLeft = 0;
    };

    /** 手动滚动的入口：横向滚轮、Shift/Ctrl + 滚轮、按住拖动。 */
    const onWheel = (event: WheelEvent): void => {
      if (Math.abs(event.deltaX) > 0 || event.shiftKey || event.ctrlKey) {
        manual = true;
        stop();
      }
    };
    const onPointerDown = (): void => {
      manual = true;
      stop();
    };

    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("pointerdown", onPointerDown);
    return () => {
      stop();
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  return (
    <span ref={ref} className={className} {...props}>
      {children}
    </span>
  );
}

/**
 * 触发行里的「标题 + 明细」两段文本（图标与状态图标之外的所有文字）。
 *
 * 工具名 / 意图优先保留，明细作为补充内容在空间不足时视觉截断。
 *
 * - 标题保持单行，全文保留在 DOM 与 Tooltip 中。
 * - 明细（命令 / 路径）是补充信息，空间不足时视觉截断。它有多处回声
 *   （Tooltip / 全文弹窗 / 内容区），截断不丢信息。
 *
 * 标题区使用 flex-1/min-w-0；状态、停止和展开按钮不收缩，始终留在卡片内。
 *
 * 文本区域可收缩且不设百分比宽度，右侧按钮作为独立固定区。
 *
 * 桌面渲染标题与明细；触屏的标题留在卡片触发器内，这里只渲染明细，
 * 避免点工具名时被全文弹窗的热区拦截。
 *
 * 明细还可以**可点**（`detailAction`）：文件类工具的明细就是它读 / 写 / 改的那个文件，
 * 点一下在右侧「文件」面板里打开它。只换外层元素（`span[role=button]`），截断与让位
 * 规则一字不改 —— 所以可点与不可点的明细在同一行里长得一样宽。
 *
 * 标题、明细、状态和操作区共用 `items-center` 垂直居中，整行保持单行不换行：
 * 停止按钮的 hover 背景也会与工具名、状态图标处在同一条视觉中线。
 */
function ToolHeadLabel({
  titleText,
  detail,
  detailAction,
  extra,
}: {
  titleText?: string;
  detail?: string;
  /** 明细可点时的动作（见 `ToolHeaderProps.detailAction`）；不传就是普通文字 */
  detailAction?: { label: string; run: () => void };
  /** 明细后面的附加节点（增删行数，见 `ToolHeaderProps.detailExtra`） */
  extra?: ReactNode;
}) {
  return (
    <>
      {titleText ? (
        <TraceTitle title={titleText}>{titleText}</TraceTitle>
      ) : null}
      {detail ? (
        detailAction ? (
          /*
           * 可点的明细：语义上是颗按钮，但**不能**用 `<button>` —— 它坐在
           * `TraceCollapsibleTrigger`（本身就是 `<button>`）里面，嵌套按钮是非法 HTML，
           * 浏览器会把内层悄悄提出去（同一个坑见 `ToolHeadLabel` 的触屏分支）。
           *
           * 拦冒泡：不拦的话点这一下会先把卡片开合一次（外层触发器把点击当成了自己）。
           */
          <HoverAutoScrollSpan
            role="button"
            tabIndex={0}
            aria-label={detailAction.label}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              detailAction.run();
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              detailAction.run();
            }}
            // 悬停才出下划线：路径满屏都是，常态带下划线会把这一行读成一排链接
             className="min-w-0 flex-1 cursor-pointer overflow-x-auto no-scrollbar whitespace-nowrap font-mono text-xs transition-colors hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:underline focus-visible:outline-none"
          >
            {detail}
          </HoverAutoScrollSpan>
        ) : (
           <HoverAutoScrollSpan className="min-w-0 flex-1 overflow-x-auto no-scrollbar whitespace-nowrap font-mono text-xs">{detail}</HoverAutoScrollSpan>
        )
      ) : null}
      {/* 增删行数这类「小结论」跟在明细后面：它不带截断、也不参与让位（`shrink-0` 由渲染方给） */}
      {extra ?? null}
    </>
  );
}

/**
 * 工具卡头部图标：**命令类给终端、文件类给文件**，认不出的才退回扳手。
 *
 * 判据用 `type`（调用点一律传 `tool-<工具名>`）而不是标题：标题常常是模型写的 `intent`
 * （「修一下登录流程」），认工具只能靠名字；而 `type` 每个调用点本来就在传，不用再加一条 prop。
 *
 * 工具名与 `shared/lib/parts.ts` 的 `TOOL_LABELS` 是同一套；这里只列**需要换图标**的那些，
 * 认不出的一律扳手 —— 新工具漏配图标最多是沿用旧观感，不会变成空白。
 *
 * 为什么命令类要分开：一条命令的结果区是一整块终端面板（`LiveOutputBlock`），
 * 与「读文件 / 写文件」那种文件卡片是两种东西。都挂扳手时，扫对话流只能靠读字分辨
 * 这一步是改代码还是跑命令。
 *
 * 文件类是一套 `File*` 家族：读 / 写 / 改 / 删 一字之差靠字形分（同一份文件从读、改到删
 * 在流里是连着的三张卡，形状一致才看得出是同一件事的推进）。搜内容用放大镜、找文件用
 * 「文件 + 放大镜」、列目录用文件夹 —— 这三步常挨在一起，各给一颗才不至于一路扳手。
 *
 */
const TOOL_HEAD_ICONS: Record<string, LucideIcon> = {
  run_command: SquareTerminalIcon,
  run_in_terminal: SquareTerminalIcon,
  read_terminal_output: SquareTerminalIcon,
  send_keys: SquareTerminalIcon,
  list_terminal_sessions: SquareTerminalIcon,
  read: FileTextIcon,
  write: FilePlusIcon,
  edit: FilePenIcon,
  glob: FileSearchIcon,
  grep: SearchIcon,
  // 抓网页：与 ACP 的 `fetch` 类别同一颗地球，扫流时「联网取资料」一眼可辨
  web_fetch: GlobeIcon,
  // 待办清单：与 `ListChecks` 字形一致，一眼看出这是在维护任务列表
  todowrite: ListChecksIcon,
  // 读取技能说明：书本，与「读文件」的文件字形分开
  skill: BookOpenIcon,
  // 查找 MCP 工具：与「搜内容」同一颗放大镜
  tool_search: SearchIcon,
  // 调用延迟加载的 MCP 工具：与默认工具同一颗扳手，和「查找」的放大镜分开
  tool_call: WrenchIcon,
};

/**
 * ACP 的 `kind` → 头部图标（**只在工具名认不出时兜底**）。
 *
 * 外部 Agent（ACP）经常**只报类别、不报工具名**：`acp.ts` 那边拿不到 `name` 时就落成占位名
 * `"tool"`，真正的信息全在 `kind` 里（`read` / `edit` / `execute` …，协议字段名
 * `toolCall.kind`，前端叫 `acpKind`）。
 *
 * 文案早就按它兜底了（`parts.ts` 的 `toolCardTitle`：`"tool" + read` → 「读取」），
 * 但图标只看工具名 —— 于是出现过「文字写着『读取』、图标却是扳手」。这里补上同一条
 * 兜底链：**工具名 → ACP 类别 → 扳手**，两边口径一致。
 *
 * 与 `TOOL_HEAD_ICONS` 用同一套字形：`read` 就是内置 `read` 的那份文件、`execute` 就是
 * 终端，扫对话流时内置工具与外部 Agent 的同一种动作长得一样。
 */
const ACP_KIND_ICONS: Record<string, LucideIcon> = {
  read: FileTextIcon,
  edit: FilePenIcon,
  delete: FileXIcon,
  move: FileSymlinkIcon,
  search: SearchIcon,
  execute: SquareTerminalIcon,
  fetch: GlobeIcon,
  think: BrainIcon,
  switch_mode: ArrowRightLeftIcon,
};

/**
 * 插件工具声明的常用图标快速表（`ctx.tools.register(..., { icon })`）。
 *
 * 用 lucide 名称字符串而不是组件：插件进程跨 IPC / 源码现场跑，不能传 React 组件。
 * 这里只放最常用的图标：同步命中、首帧立即显示；**不是白名单** —— 其余任意 lucide
 * 图标名（如 `shield-check`）走 `lucide-react` 按需动态加载，加载前先显示扳手兜底。
 */
export const TOOL_ICON_NAMES: Record<string, LucideIcon> = {
  wrench: WrenchIcon,
  puzzle: PuzzleIcon,
  globe: GlobeIcon,
  search: SearchIcon,
  "file-text": FileTextIcon,
  folder: FolderIcon,
  terminal: SquareTerminalIcon,
  code: CodeIcon,
  database: DatabaseIcon,
  mail: MailIcon,
  message: MessageSquareIcon,
  bell: BellIcon,
  calendar: CalendarIcon,
  image: ImageIcon,
  book: BookOpenIcon,
  list: ListChecksIcon,
  sparkles: SparklesIcon,
  cloud: CloudIcon,
  download: DownloadIcon,
  upload: UploadIcon,
  link: LinkIcon,
  settings: SettingsIcon,
  users: UsersIcon,
  package: PackageIcon,
  bot: BotIcon,
  clock: ClockIcon,
  copy: CopyIcon,
  check: CheckIcon,
};

/** 工具名 / ACP 类别 / 插件图标名都没命中时的同步兜底链 */
function fallbackToolHeadIcon(toolName: string, acpKind?: string | null): LucideIcon {
  if (toolName.startsWith("agent-")) return BotIcon;
  return (
    TOOL_HEAD_ICONS[toolName] ??
    (acpKind ? ACP_KIND_ICONS[acpKind] : undefined) ??
    WrenchIcon
  );
}

/**
 * 工具名 + ACP 类别 + 插件声明图标名 → 头部图标（同步路径）。
 *
 * 顺序是**插件声明优先、工具名其次、类别兜底**：
 * - 插件工具注册时声明了 icon（常用表同步命中）就用它（如「发送通知」配信封）；
 * - 内置工具（`run_command` / `read` / 派活 `agent-*` …）只靠名字，图标一个都不变；
 * - 外部 Agent 报了 `name` 且命中表时照名字走（不同 agent 可能复用 `read` 之类的名字）；
 * - 名字认不出（多半是占位名 `"tool"` 或各家自己的命名）再看 `acpKind`，最后才扳手。
 *   ⚠️ 别把顺序倒过来：`kind` 是粗类别，命中它会把 `run_command`、派活卡这些各有专门字形的
 *   工具压成「一类一个图标」。
 *
 * 任意 lucide 图标名的异步解析见 `useToolHeadIcon`（组件里请用那个）。
 */
export function toolHeadIcon(
  toolName: string,
  acpKind?: string | null,
  toolIcon?: string | null
): LucideIcon {
  const declared = toolIcon ? TOOL_ICON_NAMES[toolIcon.trim()] : undefined;
  if (declared) return declared;
  return fallbackToolHeadIcon(toolName, acpKind);
}

/** `mail` / `file-text` / `Mail` / `ShieldCheckIcon` / `shield_check` → lucide 的 kebab 名称 */
function lucideKebabName(raw: string): string {
  let name = raw.trim();
  if (!name) return "";
  if (name.startsWith("Lucide")) name = name.slice("Lucide".length);
  if (name.endsWith("Icon") && name.length > "Icon".length) name = name.slice(0, -"Icon".length);
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}

/** 已解析的插件图标缓存（含动态加载失败的 null，避免反复尝试） */
const LUCIDE_ICON_CACHE = new Map<string, LucideIcon | null>();
const LUCIDE_ICON_PENDING = new Map<string, Promise<LucideIcon | null>>();

type LucideDynamicImports = Record<string, () => Promise<{ default?: unknown }>>;

/**
 * 按需加载任意 lucide 图标（`lucide-react/dynamic` 的按图标拆包：只拉用到的那一颗）。
 * 找不到 / 加载失败返回 null，调用方据此退回同步兜底链。
 */
export function loadLucideToolIcon(raw: string): Promise<LucideIcon | null> {
  const key = raw.trim();
  if (!key) return Promise.resolve(null);
  const cached = LUCIDE_ICON_CACHE.get(key);
  if (cached !== undefined) return Promise.resolve(cached);
  const pending = LUCIDE_ICON_PENDING.get(key);
  if (pending) return pending;
  const task = (async () => {
    try {
      const { dynamicIconImports } = (await import("lucide-react/dynamic")) as {
        dynamicIconImports: LucideDynamicImports;
      };
      const loader = dynamicIconImports[lucideKebabName(key)];
      const mod = loader ? await loader() : null;
      const icon = mod?.default;
      const resolved =
        typeof icon === "function" || (typeof icon === "object" && icon !== null)
          ? (icon as LucideIcon)
          : null;
      LUCIDE_ICON_CACHE.set(key, resolved);
      return resolved;
    } catch {
      LUCIDE_ICON_CACHE.set(key, null);
      return null;
    } finally {
      LUCIDE_ICON_PENDING.delete(key);
    }
  })();
  LUCIDE_ICON_PENDING.set(key, task);
  return task;
}

function cachedToolIcon(key: string): LucideIcon | null | undefined {
  if (!key) return undefined;
  const fast = TOOL_ICON_NAMES[key];
  if (fast) return fast;
  return LUCIDE_ICON_CACHE.get(key);
}

/**
 * 组件里解析工具头部图标（支持任意 lucide 图标名）：
 * 常用表 / 已缓存 / 内置工具同步返回；其余先返回兜底图标，动态加载完成后自动替换。
 *
 * 导出给过程分组的抬头用（`TurnStepGroup` 的 `toolName + acpKind + toolIcon`）：那里与
 * `ToolHeader` 必须是**同一颗**，否则展开前后（组抬头 / 组内的卡）同一步会换图标。
 */
export function useToolHeadIcon(
  toolName: string,
  acpKind?: string | null,
  toolIcon?: string | null
): LucideIcon {
  const key = (toolIcon ?? "").trim();
  const [loaded, setLoaded] = useState<{ key: string; icon: LucideIcon | null }>(() => ({
    key,
    icon: cachedToolIcon(key) ?? null
  }));
  useEffect(() => {
    if (!key) {
      setLoaded({ key, icon: null });
      return;
    }
    const direct = cachedToolIcon(key);
    if (direct !== undefined) {
      setLoaded({ key, icon: direct });
      return;
    }
    let alive = true;
    void loadLucideToolIcon(key).then((icon) => {
      if (alive) setLoaded({ key, icon });
    });
    return () => {
      alive = false;
    };
  }, [key]);
  const declared = key
    ? (TOOL_ICON_NAMES[key] ?? (loaded.key === key ? loaded.icon : null))
    : null;
  return declared ?? fallbackToolHeadIcon(toolName, acpKind);
}

/** `tool-<工具名>` → 头部图标 hook（组件里用），兼容非工具类型退到扳手 */
function useToolTypeIcon(
  type: string,
  acpKind?: string | null,
  toolIcon?: string | null
): LucideIcon {
  return useToolHeadIcon(
    type.startsWith("tool-") ? type.slice("tool-".length) : type,
    acpKind,
    toolIcon
  );
}

export const ToolHeader = ({
  className,
  title,
  type,
  state,
  acpKind,
  toolIcon,
  detail,
  detailAction,
  detailExtra,
  status,
  onStop,
  stopLabel,
  onDetach,
  detachLabel,
  live = true,
  ...props
}: ToolHeaderProps) => {
  const tr = useT();
  /**
   * 触屏：明细仍紧跟工具名，但改成可点（点开全文弹窗，见 `DetailDialog`）；
   * 桌面端留在触发行里、悬停出 Tooltip。
   */
  const touch = useIsMobile();
  const [detailOpen, setDetailOpen] = useState(false);
  const titleText = title ?? type.split("-").slice(1).join("-");
  const running = RUNNING_STATES.has(state);
  const failed = state === "output-error" || state === "output-denied";
  const pending = state === "approval-requested";
  const traceStatus = failed ? "error" : pending ? "pending" : running && live ? "running" : undefined;
  const detailOpenable = touch && !!detail;
  const openDetail = (): void => setDetailOpen(true);
  const HeadIcon = useToolTypeIcon(type, acpKind, toolIcon);
  const trigger = (
    <TraceCollapsibleTrigger className={className} {...props} showChevron={!onStop && !onDetach}>
      <TraceLine status={traceStatus}>
        <Tooltip delayDuration={100}>
          <TooltipTrigger asChild>
            <span className="inline-flex shrink-0" role="img" aria-label={tr(STATUS_LABELS[state])}>
              <TraceIcon>
                {pending ? <ClockIcon /> : <HeadIcon />}
              </TraceIcon>
            </span>
          </TooltipTrigger>
          <TooltipContent>{tr(STATUS_LABELS[state])}</TooltipContent>
        </Tooltip>
        {detailOpenable ? (
          // 工具名留在外层 Trigger 的热区里，与最右侧箭头共用卡片开合；
          // 只有中间明细拦冒泡、打开全文弹窗。文件路径仍优先走 detailAction。
          <span className="flex min-w-0 flex-1 flex-nowrap items-center gap-2">
            <TraceTitle title={titleText}>{titleText}</TraceTitle>
            <span
              role="button"
              tabIndex={0}
              title={detail}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openDetail();
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.stopPropagation();
                openDetail();
              }}
              className="flex min-w-0 flex-1 flex-nowrap cursor-pointer items-center gap-2 transition-colors hover:text-foreground"
            >
              <ToolHeadLabel
                detail={detail}
                detailAction={detailAction}
                extra={detailExtra}
              />
            </span>
          </span>
        ) : (
          <Tooltip delayDuration={100}>
            <TooltipTrigger asChild>
              {/* 名字与明细一起做触发区：被截断的往往是明细，悬停它同样该出全文 */}
              <span className="flex min-w-0 flex-1 flex-nowrap items-center gap-2">
                <ToolHeadLabel
                  titleText={titleText}
                  detail={detail}
                  detailAction={detailAction}
                  extra={detailExtra}
                />
              </span>
            </TooltipTrigger>
            {/* 明细与标题同一个 Tooltip：悬停就能同时看到「这一步干什么 + 具体命令 / 路径」 */}
            <TooltipContent className="max-w-[28rem]">
              <div className="break-words">{titleText}</div>
              {detail ? (
                <div className="mt-1 max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap break-all opacity-80">
                  {detail}
                </div>
              ) : null}
            </TooltipContent>
          </Tooltip>
        )}
        {status ? (
          <span className={cn("min-w-0 truncate", STATUS_SHRINK)}>{status}</span>
        ) : null}
      </TraceLine>
    </TraceCollapsibleTrigger>
  );
  const head = (
    <div className="flex min-w-0 max-w-full items-center gap-1">
      {trigger}
      {onDetach ? (
        <Tooltip delayDuration={100}>
          <TooltipTrigger asChild>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={detachLabel ?? tr("转到后台")}
              className="size-5 shrink-0"
              onClick={onDetach}
            >
              <ArrowRightLeftIcon className="size-3 text-muted-foreground" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{detachLabel ?? tr("转到后台")}</TooltipContent>
        </Tooltip>
      ) : null}
      {onStop ? (
        <>
          <Tooltip delayDuration={100}>
            <TooltipTrigger asChild>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={stopLabel ?? tr("停止")}
                className="size-5 shrink-0"
                onClick={onStop}
              >
                {/* 20px 与 TraceLine 行高一致，避免出现停止按钮时整条工具头被撑高。 */}
                <Square className="size-3 text-destructive" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{stopLabel ?? tr("停止")}</TooltipContent>
          </Tooltip>
          <TraceCollapsibleTrigger aria-label={titleText} className="size-5 shrink-0 justify-center" />
        </>
      ) : null}
      {!onStop && onDetach ? (
        <TraceCollapsibleTrigger aria-label={titleText} className="size-5 shrink-0 justify-center" />
      ) : null}
    </div>
  );
  // 桌面端只渲染这一行（没有额外的外壳 DOM）；触屏多一个全文弹窗
  if (!touch || !detail) return head;
  return (
    <>
      {head}
      <DetailDialog
        title={title}
        detail={detail}
        open={detailOpen}
        onOpenChange={setDetailOpen}
      />
    </>
  );
};

export type ToolContentProps = ComponentProps<typeof TraceCollapsibleContent>;

export const ToolContent = TraceCollapsibleContent;

export type ToolInputProps = ComponentProps<"div"> & {
  input: ToolUIPart["input"];
};

export const ToolInput = ({ className, input, ...props }: ToolInputProps) => (
  <div className={cn("space-y-2 overflow-hidden p-4", className)} {...props}>
    <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
      Parameters
    </h4>
    <CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
  </div>
);

export type ToolOutputProps = ComponentProps<"div"> & {
  output: ToolUIPart["output"];
  errorText: ToolUIPart["errorText"];
};

/**
 * 这段文本**真的是 JSON** 吗（决定代码块用哪套语法高亮）。
 *
 * ⚠️ 以前对所有字符串一律 `language="json"`：终端输出、构建日志这类纯文本被 JSON 语法
 * 逐字切开 —— 每个数字都变成独立的 token span（`/dev/vda1` → `/dev/vda` + `1`、
 * `x86_64` → `x` + `86` + `_` + `64`），满屏都是跳出来的数字，单词也断了。
 * 只有首字符是 `{` / `[` 且能 parse 的才算 JSON，其余按纯文本渲染。
 */
const looksLikeJson = (text: string): boolean => {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
};

export const ToolOutput = ({
  className,
  output,
  errorText,
  ...props
}: ToolOutputProps) => {
  if (!(output || errorText)) {
    return null;
  }

  if (errorText) {
    return (
      <TraceCodeBlock size="sm" variant="destructive" className={className} {...props}>
        <CodeBlockContent wrap className="max-h-64">{errorText}</CodeBlockContent>
      </TraceCodeBlock>
    );
  }

  // 富工具结果（Playwright MCP 截图等）：文本按纯文本铺，媒体直接显示图片，
  // 不能走下面对象的 JSON 分支 —— 那会把 base64 整个 JSON 打出来。
  if (isToolContentOutput(output)) {
    const text = output.content
      .filter((part) => part.type === "text")
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("\n");
    const media = output.content.filter(
      (part): part is Extract<ToolContentPart, { type: "image" | "audio" }> =>
        part.type === "image" || part.type === "audio"
    );
    return (
      <div className={cn("min-w-0 max-w-full space-y-2 overflow-hidden p-4", className)} {...props}>
        <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
          Result
        </h4>
        <div className="min-w-0 max-w-full space-y-2">
          {text ? (
            looksLikeJson(text) ? (
              <CodeBlock code={text} language="json" />
            ) : (
              <TraceCodeBlock size="sm">
                <CodeBlockContent wrap className="max-h-64">{text}</CodeBlockContent>
              </TraceCodeBlock>
            )
          ) : null}
          {media.map((part, index) =>
            part.type === "image" ? (
              <img
                key={index}
                src={`data:${part.mimeType};base64,${part.data}`}
                alt=""
                className="max-h-64 max-w-full rounded-md border"
              />
            ) : (
              <audio key={index} controls src={`data:${part.mimeType};base64,${part.data}`} />
            )
          )}
        </div>
      </div>
    );
  }

  let Output = <div>{output as ReactNode}</div>;

  if (typeof output === "object" && !isValidElement(output)) {
    Output = (
      <CodeBlock code={JSON.stringify(output, null, 2)} language="json" />
    );
  } else if (typeof output === "string") {
    // 纯文本不进 Shiki（`language` 的类型里只有真语言，没有 plain text）：
    // 直接铺等宽 pre —— 不高亮、不切词，也省掉一次异步高亮。
    // 是 JSON 的才交给 CodeBlock（见 looksLikeJson 的说明）。
    Output = looksLikeJson(output) ? (
      <CodeBlock code={output} language="json" />
    ) : (
      // 长输出由代码块内部滚动，滚动条样式跟随宿主。
      <TraceCodeBlock size="sm">
        <CodeBlockContent wrap className="max-h-64">{output}</CodeBlockContent>
      </TraceCodeBlock>
    );
  }

  return (
    <div className={cn("min-w-0 max-w-full space-y-2 overflow-hidden p-4", className)} {...props}>
      <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        Result
      </h4>
      <div
        className={cn(
          // 横向内容（长命令 / 宽表格）本来就要滚：滚条藏掉，手势与滚轮照常
          "min-w-0 max-w-full overflow-x-auto no-scrollbar rounded-md text-xs [&_table]:w-full",
          "bg-muted text-foreground"
        )}
      >
        {Output}
      </div>
    </div>
  );
};
