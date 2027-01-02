"use client";

/**
 * 应用外壳：首页（会话列表）/ 会话内容页 / 设置页 + 底部悬浮胶囊导航 + 全局弹窗。
 *
 * 本工程是**手机壳**（`apps/mobile`），这里按手机形态**写死**，不跟随窗口宽度。
 * 首页顶栏做项目筛选，底部胶囊切「首页 / 设置」；会话内容页用 `MobileAppBar`
 * 返回首页。共享组件 (`packages/agent-kit`) 自己的形态判断不归这里管 —— 在真机上
 * 它们同样落在手机分支。
 *
 * 只做**界面外壳**，不含数据层 —— 那些在 `useAppContext()` 里。主区域渲染
 * `{children}`（主区域：多标签面板）。快捷键分发也在这里：它触发的东西一半是外壳
 * 自己的（设置 / 面板 / 主题），一半是面板现场（Provider），所以放在两层中间。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { getAgentHost } from "@fizz/agent-client/host";
import { useAppContext } from "@fizz/agent-kit/shared/hooks/use-app-context";
import { useNotifyWatcher } from "@fizz/agent-kit/shared/hooks/use-notify-watcher";
import { ensureNativeNotifyReady } from "@fizz/agent-kit/shared/lib/notify";
import { useScreenAwake } from "@fizz/agent-kit/shared/hooks/use-screen-awake";
import { useErrorToast } from "@fizz/agent-kit/shared/hooks/use-error-toast";
import { APP_EVENTS } from "@fizz/agent-kit/shared/lib/app-events";
import {
  findShortcutByEvent,
  PANEL_SCOPED_SHORTCUT_ACTIONS,
  setShortcutRecording,
  setShortcuts,
  useShortcuts,
  type AgentShortcutAction,
} from "@fizz/agent-kit/shared/lib/shortcuts";
import { MobileConversationList } from "@/app/layout/MobileConversationList";
import { useMobileFilterGestures } from "@/app/layout/use-mobile-filter-gestures";
import { useAndroidBackHandler } from "@/app/android-back";
import { MOBILE_PAGE_LEAVE_MS, MobilePageStack } from "@/app/layout/MobilePageStack";
import { SwipeBackLayer } from "@/app/layout/SwipeBackLayer";
import { MobileTabPager } from "@/app/layout/MobileTabPager";
import { MobileAppBar } from "@/app/layout/MobileAppBar";
import { MobileHomeBar } from "@/app/layout/MobileHomeBar";
import { MobileBottomNav, type MobileBottomTab } from "@/app/layout/MobileBottomNav";
import {
  cancelMobileContentEnter,
  flushMobileContentEnter,
  getMobileScreen,
  setMobileScreen,
  useMobileScreen
} from "@/app/mobile-screen";
import {
  openHostTab,
  openLocalTerminalTab,
  openPluginTab,
} from "@fizz/agent-kit/shared/lib/tool-tabs";
import {
  activeTabKey,
  closeTab,
  cycleTab,
} from "@fizz/agent-kit/shared/lib/panel-store";
import { isPluginTabKey } from "@fizz/agent-kit/shared/lib/panel-tabs";
import { popPluginView } from "@fizz/agent-kit/shared/lib/plugin-view-stack";
import { registerPluginSettingsOpener } from "@fizz/agent-kit/features/plugins/plugin-settings-opener";
import { askTabCloseGuards } from "@fizz/agent-kit/shared/lib/tab-close";
import { openNewConversationTab } from "@fizz/agent-kit/features/chat/conversation-tabs";
import { AgentCommandPalette } from "@fizz/agent-kit/shell/AgentCommandPalette";
import { AppUpdateNotifier } from "@fizz/agent-kit/shell/AppUpdateNotifier";
import {
  setCommandPaletteOpener,
  type CommandPaletteEntry,
} from "@fizz/agent-kit/shared/lib/command-palette";
import { useWorkspaceAddActions } from "@fizz/agent-kit/features/chat/workspace-add-actions";
import { MobileWorkspaceAddFlow } from "@fizz/agent-kit/features/chat/MobileWorkspaceAddFlow";
import { PluginOverlays } from "@fizz/agent-kit/features/plugins/PluginOverlays";
import { ScriptRunHost } from "@fizz/agent-kit/features/scripts/RunScriptDialog";
import { MobileTriggersPage } from "@/app/layout/MobileTriggersPage";
import { MobilePluginsPage } from "@/app/layout/MobilePluginsPage";
import { QuickActionsDialog } from "@fizz/agent-kit/features/projects/QuickActionsDialog";
import { SettingsStack, useMobileSettingsData, type MobileSettingsPage } from "@/app/SettingsPage";
import { MobileSettingsHomePage } from "@/app/layout/MobileSettingsPages";
import { TooltipProvider } from "@fizz/ui/tooltip";
import { ConfirmProvider } from "@fizz/agent-kit/shared/components/ConfirmProvider";
import { DndProvider } from "react-dnd";
import { HTML5Backend } from "react-dnd-html5-backend";

/**
 * react-dnd 的**单例槽**（`DndProvider` 里那个模块级 `refCount` + `INSTANCE_SYM`）。
 *
 * ## 为什么不能省这个参数（这里踩过一个非常隐蔽的坑）
 *
 * 不传 `context` 时 `DndProvider` 用**全局对象**（浏览器下就是 `window`）当槽，并且
 * `isGlobalInstance` 为真 —— 它会在 effect 里 `++refCount`，清理时 `--refCount`，
 * **归零就把槽清掉**。而 StrictMode 的「跑一遍 → 清理 → 再跑」正好把 refCount 打到 0，
 * 槽被清空。
 *
 * 槽空了之后，**任何一次 `DndProvider` 的重渲染都会再造一个 `DragDropManager` +
 * 一个 `HTML5BackendImpl`**（`createSingletonDndContext` 只在 render 期跑）。旧后端的
 * 全局 `drag*` 监听还留在 DOM 上、旧后端上的拖拽目标还注册着，而新组件全部挂到新后端 ——
 * 于是出现「拖拽能起来、`dragenter` 也能冒泡到落区节点，但 `hover` / `canDrop` / `drop`
 * 永远不触发」这种极难定位的现象（`dragenter` 把 targetId 推进了旧后端的数组，顶层
 * `handleTopDragEnter` 读的却是新后端的空数组）。
 *
 * 传一个**自定义 context** 后 `isGlobalInstance` 为 false：槽由我们自己持有、永不被清，
 * 且首次 render 建好后一直复用 —— 整个应用只有一个 manager / 一个后端。
 *
 * ⚠️ 这个 context **必须是 `window` 本身**，不能随手给个 `{}`：HTML5 后端把它当
 * `OptionsReader.globalContext` 用 —— `rootElement` 直接取它（顶层 `drag*` 监听挂在这上面）、
 * `document` 取它的 `.document`。给空对象的话 `rootElement` 没有 `addEventListener`，
 * `setup()` 里的 SSR 护栏会直接 return —— 顶层 `handleTopDragEnter/DragOver/Drop` 一个都不注册，
 * 落区同样彻底失效（而且没有任何报错）。
 */
const DND_CONTEXT: unknown = typeof window === "undefined" ? {} : window;

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    app,
    toggleTheme,
    openConversation,
    settingsTab,
    clearSettingsTab,
    activePanel,
    toggleSideTab,
    showSideTab,
    openBrowserTab,
    toggleTerminalPanel,
    canTerminal,
    hasDirectory,
    hasWorkspace,
    quickSnapshot,
    saveQuickConfig,
    refreshQuickConfig,
    quickManageOpen,
    setQuickManageOpen,
  } = useAppContext();

  /** 打开主区域标签前先站到会渲染面板的那块视图上（面板只在对话视图渲染） */

  /**
   * `app` 的最新一份，给「只需要读它几个字段」的长期订阅用。
   *
   * 为什么需要：`useAgentApp()` **每次渲染都新建一个对象**（`agentAppFrom` 里
   * `return { … }`，没有 memo），而流式期间每个 token 都会让 `AppProvider` 重渲染 ——
   * 任何把 `app` 写进 effect 依赖的地方都会每帧重跑。读字段的订阅（如下面那个
   * `browserActive` 监听）改成读 ref：功能一模一样，但不再每帧摘挂一次监听器。
   *
   * 同一套做法在 `GitPanel` / `ServerDirPicker` 里已经用过（那边注释写了「直接进依赖
   * 会死循环 / 每帧重拉」）。⚠️ 只在**事件回调、订阅体**里这样用；
   * 依赖里该放 `app` 的 `useCallback` / `useMemo` 照旧放 —— 那是为了拿到新值。
   */
  const appRef = useRef(app);
  appRef.current = app;

  /**
   * 安卓壳：启动时补一次系统通知授权。
   *
   * 安卓 13+ 的 `POST_NOTIFICATIONS` 是**运行时权限**，不要就永远收不到后台提醒 ——
   * 而通知的意义恰恰是「用户不在看这个页面」，等他进设置页手动点就太晚了。
   * 只在原生壳里跑（web 的授权必须由真实手势触发，见 `notify.ts` 的说明），
   * 且整个会话只问一次；已经授权 / 已拒绝都不会再打扰。
   */
  useEffect(() => {
    void ensureNativeNotifyReady();
  }, []);

  /**
   * - `browser-active`:Agent 调了 `browser_*` → 自动把浏览器画面面板挂出来。三道闸:
   *   ① 只在「正看的这个会话」里动作(后台会话用浏览器不该抢当前会话的面板);
   *   ② 已挂出过就不动(Agent 一轮里会连着 snapshot / click,逐个弹会反复抢焦点);
   *   ③ 这个会话**真的开了内置浏览器**(会话开关 + 运行时已装)。
   */
  useEffect(() => {
    const onBrowserActive = (e: Event): void => {
      const detail = (e as CustomEvent<{ conversationId: string }>).detail;
      /** 每次事件都用**当时**的那份 app（ref 读最新），而不是闭包里那份 */
      const current = appRef.current;
      if (detail?.conversationId) {
        if (detail.conversationId !== current.activeConversationId) return;
        if (activePanel?.browserTabs.length) return;
        /**
         * 与桌面端同一条第三闸：外部 playwright-mcp 的工具名与内置 browser_* 相同，
         * 没开内置浏览器的会话调它们时不该弹出空的内置浏览器面板。
         */
        const conversation = current.conversations.find((c) => c.id === detail.conversationId);
        if (!current.browserInstalled || !conversation?.browserSettings?.enabled) return;
        openBrowserTab();
      }
    };
    window.addEventListener(APP_EVENTS.browserActive, onBrowserActive);
    return () => window.removeEventListener(APP_EVENTS.browserActive, onBrowserActive);
    /*
     * `app` 不在依赖里（读它几个字段而已，不是它的**引用**需要我们重新订阅）：
     * `useAgentApp()` 每次渲染都新建一个对象，而流式期间每个 token 都会让 Provider
     * 重渲染 —— 把 `app` 放进依赖，这个 effect 就每帧摘一次、挂一次 window 监听
     * （功能不变，纯属白干）。用 ref 读到最新那份即可。
     *
     * 真正需要重订阅的是 `activePanel` / `showSideTab`（它们变了
     * 回调要闭到新值）；`app` 换成 ref 后它们仍是原样参与依赖。
     */
  }, [appRef, activePanel, openBrowserTab]);

  /**
   * 屏幕常亮：手机上等一轮 Agent 跑完不用守着不让手机息屏。
   *
   * 和通知一样挂在外壳上、只挂一次：常亮是整屏的事，所有标签页
   * 都是「放着跑一会儿」。偏好（默认开）在「设置 → 通用」里。
   */
  useScreenAwake();

  /**
   * 落到「创建新任务」页（**不建会话**）：切到目标项目 + 清空当前会话 + 开占位标签 + 切视图。
   * 会话等第一句发送时才由 `runRound` 里的 `newConversation` 创建。
   */
  const startDraftConversation = useCallback(
    (workspaceId: string | null): void => {
      app.selectWorkspace(workspaceId, false);
      app.openConversation(null);
      openNewConversationTab();
      setMobileScreen("content");
    },
    [app],
  );
  /**
   * 「新建工作区」的四条入口（选文件夹 / 从 Git 导入 / 连接远端服务器 / 新建容器型项目）。
   *
   * 动作清单、顺序、图标、以及「服务端有 docker 才有容器型项目」的门控，唯一来源是
   * `useWorkspaceAddActions`（命令面板「新建工作区」页照它画），别在手机壳里另抄一份。
   *
   * `dialogs` 必须挂进这棵树（见下面 `CommandPalette` 之后）：Git 导入 / 容器型项目
   * 这两个表单弹窗是「面板先关、弹窗再开」，挂在面板里会跟着卸载、Promise 永不 settle。
   *
   * 建好后落到新项目的「创建新任务」页 —— 与 worktree 建完的落点一致（`startDraftConversation`），
   * 别在这里调 `app.newConversation`（那会立刻建一条空会话）。
   */
  const workspaceAdd = useWorkspaceAddActions(app, (ws) =>
    startDraftConversation(ws.id),
  );

  /**
   * 底部胶囊导航停在哪个页签：**首页 / 定时任务 / 设置首页完全对等**，都是分页器里
   * 的一级页面，共用同一个 `bottomTab` 状态与左右滑动，设置不做任何单独的切换逻辑。
   */
  const [bottomTab, setBottomTab] = useState<MobileBottomTab>("home");
  /**
   * 设置项内容页压在页面栈里（`settingsPages`），与设置首页无关：
   * 任何入口都能把任意设置项压进当前栈，返回时自然露出下层。
   */
  const [settingsPages, setSettingsPages] = useState<MobileSettingsPage[]>([]);
  const settingsPagesRef = useRef(settingsPages);
  settingsPagesRef.current = settingsPages;
  const settingsLeaveTimerRef = useRef<number | null>(null);
  const settingsSeqRef = useRef(0);
  /**
   * 设置项内容页栈是否**盖在前面**（只算还开着的页）：正在滑出的离场页不算，
   * 否则右滑返回后分页器还要等 340ms 离场动画播完才重新接受横向手势，切页会发涩。
   */
  const settingsDetailOpen = settingsPages.some((page) => page.open !== false);
  /** 首页导航列表与设置项内容页共用同一份设置数据 */
  const settingsData = useMobileSettingsData(app);
  /** 定时任务详情页是否打开：打开时页签左右滑切换让路给右滑返回 */
  const [triggersDetailOpen, setTriggersDetailOpen] = useState(false);

  const clearSettingsLeaveTimer = useCallback((): void => {
    if (settingsLeaveTimerRef.current !== null) {
      window.clearTimeout(settingsLeaveTimerRef.current);
      settingsLeaveTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearSettingsLeaveTimer(), [clearSettingsLeaveTimer]);

  /**
   * 压入一页设置项内容页（设置首页是分页器的一级页面，不走这里）。
   * `options.subpage / params` 用于同一设置项内部的多级页面：每一级都是独立栈页，
   * 右滑 / 返回键逐级退回，顶栏统一由公共 `MobileSubpageHeader` 渲染。
   */
  const pushSettingsPage = useCallback((tab: string, title?: string, options?: { subpage?: string; params?: Record<string, string> }): void => {
    const current = settingsPagesRef.current;
    const top = [...current].reverse().find((page) => page.open !== false);
    const subpage = options?.subpage;
    const sameParams = JSON.stringify(top?.params ?? {}) === JSON.stringify(options?.params ?? {});
    if (top && top.tab === tab && top.subpage === subpage && sameParams) return;
    const next: MobileSettingsPage[] = [
      ...current,
      {
        key: `${tab}${subpage ? `.${subpage}` : ''}:${++settingsSeqRef.current}`,
        tab,
        subpage,
        params: options?.params,
        title,
        open: true
      }
    ];
    settingsPagesRef.current = next;
    setSettingsPages(next);
  }, []);

  // 插件标签快捷菜单「设置」直达该插件的设置详情页（返回时回到原插件标签，不切底部页签）
  useEffect(() => {
    return registerPluginSettingsOpener(({ pluginId, title }) => {
      pushSettingsPage("plugins", title, { subpage: "plugin", params: { pluginId } });
    });
  }, [pushSettingsPage]);

  /** 弹出栈顶设置项页面；滑出动画播完后再从数组里移除。 */
  const popSettingsPage = useCallback((): void => {
    const current = settingsPagesRef.current;
    const top = [...current].reverse().find((page) => page.open !== false);
    if (!top) return;
    const next = current.map((page) =>
      page.key === top.key ? { ...page, open: false } : page
    );
    settingsPagesRef.current = next;
    setSettingsPages(next);
    clearSettingsLeaveTimer();
    settingsLeaveTimerRef.current = window.setTimeout(() => {
      settingsLeaveTimerRef.current = null;
      const kept = settingsPagesRef.current.filter((page) => page.open !== false);
      settingsPagesRef.current = kept;
      setSettingsPages(kept);
    }, MOBILE_PAGE_LEAVE_MS);
  }, [clearSettingsLeaveTimer]);
  /** 首页里的「已归档」二级列表：隐藏首页顶栏与底部胶囊导航，只留左上角返回 */
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [homeProjectFilter, setHomeProjectFilter] = useState<string | null>(null);
  const [projectBarOpen, setProjectBarOpen] = useState(false);
  /** 首页手势范围（含顶栏 + 会话列表）与列表滚动容器：到顶下拉展开筛选、展开时上滑收起 */
  const homeFilterScopeRef = useRef<HTMLDivElement>(null);
  const homeListScrollRef = useRef<HTMLDivElement>(null);
  useMobileFilterGestures({
    open: projectBarOpen,
    onOpenChange: setProjectBarOpen,
    targetRef: homeFilterScopeRef,
    scrollRef: homeListScrollRef,
  });
  const mobileScreen = useMobileScreen();
  const contentActive = mobileScreen === "content";
  /** 退场动画结束时要关掉的插件标签 key（见 leaveContent / handleContentExited） */
  const pendingPluginCloseRef = useRef<string | null>(null);
  /**
   * 退出内容屏回首页。手机是单标签、没有标签条可点关闭：插件页离开时必须把当前
   * 插件标签真正关掉，否则插件面会一直常挂在屏外，既看不到也卸不掉。
   * 会话标签不在这里关 —— 它要保留滚动、xterm、未发送内容等现场，下次打开会被替换。
   *
   * ⚠️ 插件标签的卸载（连带插件 client cleanup）必须等退场动画结束再做（onExited）：
   * 在动画起点同步关标签会重渲染并卸载整棵插件树，直接卡住右滑退场的那几帧。
   */
  const leaveContent = useCallback((): void => {
    const key = activeTabKey();
    pendingPluginCloseRef.current = key && isPluginTabKey(key) ? key : null;
    setMobileScreen("home");
  }, []);
  const handleContentExited = useCallback((): void => {
    const key = pendingPluginCloseRef.current;
    pendingPluginCloseRef.current = null;
    if (key) closeTab(key);
  }, []);
  const handleContentEntered = useCallback((): void => {
    // 进场后又被打开时，上一次离场挂起的关闭作废（同一插件标签可能被复用）
    pendingPluginCloseRef.current = null;
    flushMobileContentEnter();
  }, []);
  /**
   * 内容屏返回（顶栏返回 / 右滑 / 安卓返回共用）：
   * 当前是插件标签且其页内视图栈还能退一层时，先 pop 栈并返回 true
   * （右滑手势层据此回弹到原位）；到栈底才走原来的离开内容屏并延迟关闭标签。
   */
  const handleContentBack = useCallback((): boolean => {
    const key = activeTabKey();
    if (key && isPluginTabKey(key) && popPluginView(key)) return true;
    leaveContent();
    return false;
  }, [leaveContent]);
  /**
   * 显式「关闭插件页面」：先过插件关闭守卫（未保存等），允许后离开内容屏，
   * 退场动画结束再由 handleContentExited 真正关闭标签。
   */
  const closePluginPage = useCallback(async (): Promise<void> => {
    const key = activeTabKey();
    if (!key || !isPluginTabKey(key)) return;
    const approved = await askTabCloseGuards([key]);
    if (!approved.includes(key)) return;
    if (activeTabKey() !== key) return;
    if (getMobileScreen() !== "content") {
      closeTab(key);
      return;
    }
    pendingPluginCloseRef.current = key;
    setMobileScreen("home");
  }, []);
  // 没等进场动画结束就退回首页时，丢弃还没执行的「进入后再装载」并松开消息区保持。
  useEffect(() => {
    if (!contentActive) cancelMobileContentEnter();
  }, [contentActive]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteEntry, setPaletteEntry] = useState<CommandPaletteEntry>("root");
  const [paletteSession, setPaletteSession] = useState(0);

  /** 首页「添加项目」抽屉（手机版共享的 MobileWorkspaceAddFlow） */
  const [homeAddOpen, setHomeAddOpen] = useState(false);

  /**
   * 打开命令面板。命令面板由快捷键与共享的 `requestCommandPalette()`
   * （工作区下拉的「新建工作区」）触发；手机版没有常驻按钮入口（用户要求）。
   */
  const openCommandPalette = useCallback((entry: CommandPaletteEntry = "root") => {
    if (paletteOpen) return;
    setPaletteEntry(entry);
    setPaletteSession((session) => session + 1);
    setPaletteOpen(true);
  }, [paletteOpen]);

  /** 为共享工作区选择器注册入口；effect 重放后会重新注册，闭包始终读取最新状态。 */
  const openCommandPaletteRef = useRef(openCommandPalette);
  openCommandPaletteRef.current = openCommandPalette;
  useEffect(() => {
    const opener = (entry: CommandPaletteEntry): void => openCommandPaletteRef.current(entry);
    setCommandPaletteOpener(opener);
    return () => setCommandPaletteOpener(null);
  }, []);

  // ---- 可配置快捷键：配置在共享存储里（设置页写、这里分发），分发监听也在这里 ----
  const shortcuts = useShortcuts();
  /** 设置页录制中：全局分发要让路，否则组合键既被录进去又执行一遍 */
  const shortcutRecordingRef = useRef(false);
  /** 「按住说话」的按下状态：记下是哪颗物理键按下的，松手时只认那颗键，
   *  不依赖 keyup 重新匹配组合（松开瞬间修饰键状态可能已变，重匹配会漏发 voiceStop，
   *  导致麦克风卡在开启、后续再按被 Composer 的 listening 守卫拦掉）。 */
  const voiceHeldRef = useRef<string | null>(null);
  /** 语音输入快捷键（按住说话）当前是否可用 —— desktop 宿主缺语音服务，收掉（见下面 onKey） */
  const voiceShortcutAvailable = getAgentHost().capabilities.voice;

  // 前台 App 不等于正文可见：首页列表、设置页或命令面板盖住正文时不清未读。
  // 通知仍覆盖整个应用，只有已读确认受此条件约束；手机面板只显示焦点组。
  useNotifyWatcher({
    // 会话页现在是盖在整个胶囊分页器之上的全局层：它在最上面就说明正文可见，
    // 与底下停在哪个页签无关。
    contentVisible: mobileScreen === "content" && !paletteOpen && !settingsDetailOpen,
    singlePane: true,
  });

  /**
   * 安卓返回（见 `android-back.ts`）：设置页栈先退栈顶，其次会话内容页回首页，
   * 再退归档 / 定时任务页 / 首页筛选条。
   */
  useAndroidBackHandler(() => {
    // 设置页栈在最上层：返回先退栈顶页面，退完自然露出下面原本的屏幕。
    if (settingsPagesRef.current.some((page) => page.open !== false)) {
      popSettingsPage();
      return true;
    }
    // 会话页盖在所有页签之上，返回先关它，自然露出进来之前所在的页签 / 嵌套页。
    // 插件页内视图栈还有上一级时，handleContentBack 只 pop 栈、仍停在内容屏。
    if (mobileScreen === "content") {
      handleContentBack();
      return true;
    }
    if (archiveOpen) {
      setArchiveOpen(false);
      return true;
    }
    // 底部胶囊的每个一级页签行为一致：返回回到首页那一页（定时任务详情先让给详情页自己处理）。
    if (bottomTab !== "home") {
      if (bottomTab === "triggers" && triggersDetailOpen) return false;
      setBottomTab("home");
      return true;
    }
    if (projectBarOpen) {
      setProjectBarOpen(false);
      return true;
    }
    return false;
  });

  /*
   * ⚠️ 这里**刻意不装** `useKeyboardInset()`（web / desktop 那两棵外壳装着）。
   *
   * 手机壳的键盘会**缩布局视口**（`capacitor.config.ts` 的 `Keyboard.resize: 'native'`
   * 与 `SystemBars` 的原生让位 + `index.html` 的 `interactive-widget=resizes-content`），
   * `html/body` 用 `height: 100%` 就自动贴到键盘上沿。那套 JS 补偿是给「键盘只缩视觉
   * 视口、布局视口不动」的场景（iOS / 桌面浏览器）准备的，在手机上是**多余的第二次计算**：
   * 它把 `window.innerHeight` 拍成一个 px 值写进 `--app-height`，聚焦那一刻
   * `visualViewport` 与布局视口不是同一拍更新，于是先写一个偏小的值、150ms 后再写回
   * 正确值 —— 表现就是用户报的「一点输入框，整页高度先变一下又弹回去」。
   *
   * 想加回来？先确认键盘**不再**缩布局视口，否则就是重复补偿 + 高度抖动。
   * ⚠️ 也不要删 `index.html` 的 `interactive-widget=resizes-content`：只靠原生让位时
   * 终端底部快捷键条会落到输入法下层（用户报过）。
   */

  /**
   * 全局错误 → 右下角 toast（不自动隐藏）。
   * 挂在外壳而不是各个视图：这些错误（连不上服务端、clone 失败…）在哪个视图都可能发生，
   * 以前是会话面板里一条贴顶的红条，切到别的视图就没了。
   */
  useErrorToast(app.error, app.clearError);

  /** 切换底部胶囊页签：首页 / 定时任务 / 设置完全对等，只顺带关掉设置项栈与首页筛选条。 */
  const selectBottomTab = (tab: MobileBottomTab): void => {
    closeSettingsPages();
    setBottomTab(tab);
    setMobileScreen("home");
    if (tab === "home") setProjectBarOpen(false);
  };

  /** 打开设置首页：就是从任意入口切到设置页签，并清掉可能残留的设置项栈。 */
  const openSettings = (): void => {
    clearSettingsTab();
    selectBottomTab("settings");
  };

  /** 关闭设置项内容页栈（全部滑出后清空），不影响分页器当前停在哪一页。 */
  const closeSettingsPages = (): void => {
    clearSettingsTab();
    const current = settingsPagesRef.current;
    if (current.length === 0) return;
    const next = current.map((page) => ({ ...page, open: false }));
    settingsPagesRef.current = next;
    setSettingsPages(next);
    clearSettingsLeaveTimer();
    settingsLeaveTimerRef.current = window.setTimeout(() => {
      settingsLeaveTimerRef.current = null;
      settingsPagesRef.current = [];
      setSettingsPages([]);
    }, MOBILE_PAGE_LEAVE_MS);
  };

  /**
   * 快捷键录制态（页面 / 弹窗共用）：
   * 面板级快捷键（推送 / 关闭当前标签）的监听器也读这个状态，录制时按下的键既会被录下来，
   * 也会撞上面板自己的 window 监听 —— 不广播一下，录制 `Ctrl+W` 会顺手把当前标签关掉。
   * 见 shortcuts.ts 的 isShortcutRecording。
   */
  const handleShortcutRecordingChange = (recording: boolean): void => {
    shortcutRecordingRef.current = recording;
    setShortcutRecording(recording);
  };

  /** 任意入口请求打开某个设置项：直接把该页压进设置项栈，不经过设置首页。 */
  useEffect(() => {
    if (!settingsTab) return;
    pushSettingsPage(settingsTab);
    clearSettingsTab();
  }, [settingsTab, pushSettingsPage, clearSettingsTab]);

  const runShortcutAction = (action: AgentShortcutAction): void => {
    switch (action) {
      case "open-command-palette":
        // 统一走这里（收抽屉 + 开面板），别在这里只 setPaletteOpen
        openCommandPalette();
        break;
      case "open-settings":
        openSettings();
        break;
      case "toggle-sidebar-alt":
        if (mobileScreen === "home") setMobileScreen("content");
        else leaveContent();
        break;
      case "toggle-terminal":
        // 与顶栏终端主按钮同一套语义：正看着某条终端就收起面板，否则回到最后一条 / 新开一条
        if (canTerminal) {
          toggleTerminalPanel();
          setMobileScreen("content");
        } else toast.error("终端不可用：请先在左侧选中有目录的工作区");
        break;
      case "toggle-files":
        if (hasDirectory) {
          toggleSideTab("files");
          setMobileScreen("content");
        } else toast.error("文件面板不可用：请先选中有目录的工作区");
        break;
      case "toggle-git":
        if (hasDirectory) {
          toggleSideTab("git");
          setMobileScreen("content");
        } else toast.error("源代码管理不可用：请先选中有目录的工作区");
        break;
      case "toggle-theme":
        toggleTheme();
        break;
      case "next-tab":
        cycleTab(1);
        break;
      case "prev-tab":
        cycleTab(-1);
        break;
      case "new-conversation":
        // 与侧栏「新对话」同一条路：落到「创建新任务」页，**不建会话**
        // （会话类型在模型下拉里选，第一句发送时才建）
        startDraftConversation(hasWorkspace ? app.activeWorkspaceId! : null);
        break;
      case "open-workspace-in-file-manager": {
        const workspace = app.workspaces.find((w) => w.id === app.activeWorkspaceId);
        if (!workspace?.path) {
          toast.error("请先选择一个有目录的工作区");
          break;
        }
        if (workspace.remote) {
          toast.error("远端工作区不能用本机文件管理器打开");
          break;
        }
        const host = getAgentHost();
        const open = host.openFileManagerAt;
        if (!open) {
          toast.error("当前环境不支持在文件管理器中打开");
          break;
        }
        void open.call(host, workspace.path).then((result) => {
          if (!result.ok) toast.error(result.error ?? "打开文件管理器失败");
        });
        break;
      }
    }
  };

  /**
   * 动作分发的稳定引用：标题栏事件监听与快捷键监听都通过它取最新实现 ——
   * 两个监听器只挂一次（不随 `runShortcutAction` 的重建而重挂），却总能调到带最新
   * 闭包的那份（titlebar 的「新建会话」要用到最新的工作区 / 会话状态）。
   */
  const runShortcutRef = useRef(runShortcutAction);
  runShortcutRef.current = runShortcutAction;

  /**
   * 自定义标题栏（desktop 宿主，另一棵 React 树）的功能按钮：按钮按下时广播一个
   * `AgentShortcutAction`（见 app-events 的 titleAction），这里接住、丢给同一套
   * `runShortcutAction` —— 标题栏按钮与快捷键共用一个动作分发，行为天然一致
   * （「打开设置」弹窗、「切换主题」都只有一份实现）。
   *
   * `detail` 是字符串（跨树传动作名，见 app-events 的说明）；不是已知动作时 switch
   * 自然什么都不做，这里无需额外校验。
   */
  useEffect(() => {
    const onTitleAction = (e: Event): void => {
      const action = (e as CustomEvent<string>).detail;
      if (typeof action === "string")
        runShortcutRef.current(action as AgentShortcutAction);
    };
    window.addEventListener(APP_EVENTS.titleAction, onTitleAction);
    return () =>
      window.removeEventListener(APP_EVENTS.titleAction, onTitleAction);
  }, []);

  // 应用内快捷键分发：捕获阶段拦下（优先于输入框 / xterm 自己的按键处理）。
  // 输入法组合中 / 长按重复 / 设置页录制中都不参与匹配。
  useEffect(() => {
    /** 松开按键（或失焦兜底）：清掉按住状态并把停麦广播出去 */
    const releaseVoice = (): void => {
      if (voiceHeldRef.current === null) return;
      voiceHeldRef.current = null;
      window.dispatchEvent(new CustomEvent(APP_EVENTS.voiceStop));
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || e.repeat || shortcutRecordingRef.current) return;
      const hit = findShortcutByEvent(shortcuts, e);
      if (!hit) return;
      // 面板级动作（推送）：全局分发不碰它 —— 不拦截、不执行，留给面板自己在可见时挂的
      // window 监听（见 shortcuts.ts 的 PANEL_SCOPED_SHORTCUT_ACTIONS）。这里若照常
      // preventDefault + stopPropagation，会在捕获阶段先把按键吃掉，面板永远收不到。
      if (PANEL_SCOPED_SHORTCUT_ACTIONS.has(hit.action)) return;
      // 语音输入是「按住说话」：keydown 开启、keyup 取消，单独处理、不进通用分发
      // （松手停麦后再聚焦输入框，逻辑在 Composer 里）。
      if (hit.action === "voice-input") {
        // 桌面端（Electron 渲染进程）没有 Chromium 语音识别依赖的语音服务，这个动作
        // 暂时不可用 —— Composer 与 ShortcutsTab 同款按平台判断。这里**不拦截也不广播**，
        // 让这组按键照常交给浏览器：拦截了会「吞掉按键又什么都不做」。
        if (!voiceShortcutAvailable) return;
        e.preventDefault();
        e.stopPropagation();
        // 上一次 keyup 没收到时先补一次停麦，否则新一次按下会被「已在听」挡掉
        releaseVoice();
        voiceHeldRef.current = e.code;
        window.dispatchEvent(new CustomEvent(APP_EVENTS.voiceStart));
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      runShortcutRef.current(hit.action);
    };
    // keyup：当初按下那颗键（或任意一个修饰键）松开就取消（voiceHeldRef 记的是按下时的 code），
    // 不重新匹配组合键 —— 避免松开瞬间修饰键状态变化、或 Alt 组合下主键 keyup 被浏览器吞掉
    // 导致 voiceStop 漏发、麦克风卡死、后续再按被 Composer 的 listening 守卫拦掉。
    // 是否真的停麦由 Composer 依据自身状态决定（避免误关按钮开启的麦、或在未收音时乱聚焦）。
    const onKeyUp = (e: KeyboardEvent): void => {
      if (shortcutRecordingRef.current) return;
      if (!voiceHeldRef.current) return;
      const isMainKey = e.code === voiceHeldRef.current;
      const isModifier = /^(?:Alt|Control|Meta|Shift)(?:Left|Right)?$/.test(
        e.code,
      );
      if (!isMainKey && !isModifier) return;
      e.preventDefault();
      e.stopPropagation();
      releaseVoice();
    };
    // 失焦 / 页面隐藏时 keyup 不会再来：兜底收麦
    const onBlur = (): void => releaseVoice();
    const onVisibilityChange = (): void => {
      if (document.visibilityState === "hidden") releaseVoice();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
    // shortcuts 变化要重新挂监听（分发器读的是闭包里的清单）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortcuts]);

  /**
   * （曾经的「窗口聚焦全量刷列表」已移除：这些清单全部接在状态 WS 的推送上，
   * 服务端任何变更实时到达，跨客户端改动不需要靠 focus 兜底 —— 每次 focus
   * 拉 7 个列表接口看起来就像在轮询。手动刷新入口在侧栏（Sidebar 的刷新钮）。）
   */

  /**
   * 未登录：什么都不渲染，等 `AppGate` 的 `ConnectGate` 接上。
   *
   * ⚠️ 这里**不再有任何跳转**。以前是「踢回独立 `/login` 路由」，但 `/login` 在这个
   * SPA 里从来就没有视图（Next 版才有那个页面），那句 `router.replace('/login')` 唯一
   * 的实际效果是把地址栏改成 `/login`、然后再被 `AppRoutes` 的兜底改回 `/chat`。
   * 真正的门禁一直是 `AppGate` 里那句 `host.showConnectionGate && !app.connection`
   * （`app/App.tsx`），这里只负责别把外壳闪出来。
   */
  if (!app.connection) return null;

  return (
    <TooltipProvider>
      {/* 命令式确认弹窗（`useConfirm()`）：标签关闭守卫等需要「弹框问一句再答复」的地方用。
          挂在外壳根上，各处不必再挂一个 Provider。 */}
      <ConfirmProvider>
        {/*
        **唯一**的 react-dnd 后端：共享组件里的拖拽（会话面板的队列 / 插话排序等）
        共用同一个 DragDropManager，靠 item type 隔离不同语义。
        ⚠️ `context={DND_CONTEXT}` **必须传**（见 `DND_CONTEXT` 的注释）：不传的话
        StrictMode 会把 react-dnd 的单例槽清空，之后重渲染就会偷偷再造一个后端。
        也正因为 manager 由这个根 provider 提供，**别处不要再挂 `DndProvider`** ——
        嵌套的 provider 在槽为空时会各自造一个后端（这正是之前拖拽落区失效的根因）。
      */}
        <DndProvider backend={HTML5Backend} context={DND_CONTEXT}>
          {/*
        **画布只在内容页 `main` 上画一次**（`bg-background`）：首页 / 设置页各自铺底，
        顶栏自己画一层（并补顶部系统栏安全区），这样带背景图 / 视频时媒体能透出来，
        不会出现「根 + 顶栏 + 正文各叠一层、层层几乎不透」。
      */}
          {/* 高度链：`html/body/#root { height: 100% }`（见 src/index.css），整条由 CSS 决定 ——
            键盘弹起时原生把布局视口一起缩，`100%` 跟着缩，输入框自然留在键盘上方。
            这里**没有** JS 写 `--app-height` 的那一步（为什么，见上面 `useKeyboardInset` 的注释）。 */}
          {/*
        外层只剩一层工作区：首页（顶栏 + 会话列表）/ 内容页（顶栏 + 主区）/ 设置页
        叠在同一格里，底部胶囊导航浮在工作区底缘。
      */}
          {/*
        系统栏安全区**由各页顶栏 / 主区自己补**：顶部是 `MobileHomeBar` / `MobileAppBar` /
        设置页各自顶栏的安全区，底部是 `main` 的 padding-bottom 或底部导航留白。
        两处各自画 `bg-background`，安全区与栏体 / 画布同色、不会露出跟主题对不上的
        原生色带；外壳根不再垫底色、也不再带 padding，否则会多叠一层、把媒体背景盖掉。

        这几个变量由 Capacitor 8 的 `SystemBars` 插件注入到 `<html>` 上
        （`android.insetsHandling` 默认 `css`，见 `capacitor.config.ts` 那段注释）；
        web / desktop 没有它们，fallback 到 0。

        ⚠️ 别改成 `env(safe-area-inset-*)`：安卓 WebView 的 `env()` 只报屏幕刘海，
        不报系统栏（返回 0），写了等于没写。
      */}
          <div className="flex h-full flex-col overflow-hidden text-foreground">
            {/*
              应用内更新提示：只在「有新版本待下载 / 已下载待安装」时弹一条常驻 toast。
              手机上宿主同样实现了 `appUpdate`（hosted `/m/` 没有，组件自己空转），
              与桌面共用这一份，文案里的「安装器」由组件按原生壳切换。
            */}
            <AppUpdateNotifier />
            {/*
              工作区三层叠放：首页（会话列表）/ 会话内容页 / 设置页。三层都常挂载，
              内容页离屏用 translate 保留挂载，终端的 xterm / 未保存内容不会因切页丢失。
              底部胶囊导航浮在这块工作区最下面。
            */}
            {/*
              `overflow-clip` 而不是 `overflow-hidden`：内容页 / 设置页栈里的离屏层用
              `translateX(屏宽)` 停在右侧，transform 会撑大祖先的 scrollable overflow。
              `overflow-hidden` 仍是滚动容器（只是用户手势滚不动），浏览器在聚焦离屏输入框 /
              键盘弹出把焦点滚进视口时会改它的 scrollLeft，把离屏内容页和当前设置页并排
              滚进画面（右侧还是 inert，表现为「只能在左边操作」）。`overflow: clip` 不建立
              滚动容器，从根上杜绝这种横向偏移。
            */}
            <div className="relative min-h-0 flex-1 overflow-clip">
              {/*
                首页 / 定时任务 / 设置首页 = 底部胶囊导航的三页，横向 swiper 跟手滑动切换；
                设置项内容页是压在最上层的独立页面栈（见下方 `SettingsStack`）；
                会话内容页盖在分页器之上（从右侧滑入 / 滑回右侧露出分页器），常挂载不丢 xterm。
              */}
              <div
                className="absolute inset-0"
                aria-hidden={contentActive || undefined}
                inert={contentActive || undefined}
              >
                <MobileTabPager
                  value={bottomTab}
                  onChange={(tab) => {
                    if (tab === "home" || tab === "plugins" || tab === "triggers" || tab === "settings") {
                      selectBottomTab(tab);
                    }
                  }}
                  enabled={
                    !paletteOpen &&
                    !contentActive &&
                    !settingsDetailOpen &&
                    !triggersDetailOpen &&
                    !(bottomTab === "home" && archiveOpen)
                  }
                  pages={[
                    {
                      key: "home",
                      content: (
                        <MobilePageStack
                          base={
                            <div
                              ref={homeFilterScopeRef}
                              className="flex min-h-0 w-full flex-1 flex-col"
                            >
                              <MobileHomeBar
                                projectFilter={homeProjectFilter}
                                onProjectFilterChange={setHomeProjectFilter}
                                filterOpen={projectBarOpen}
                                onFilterOpenChange={setProjectBarOpen}
                                onNewConversation={() => {
                                  const filterWorkspace =
                                    homeProjectFilter &&
                                    app.workspaces.some((w) => w.id === homeProjectFilter)
                                      ? homeProjectFilter
                                      : null;
                                  startDraftConversation(filterWorkspace);
                                }}
                                onOpenAdd={() => setHomeAddOpen(true)}
                              />
                              <MobileConversationList
                                scrollRef={homeListScrollRef}
                                projectFilter={homeProjectFilter}
                                onProjectFilterChange={setHomeProjectFilter}
                                onOpenChatView={() => {
                                  // 项目行 / 新项目是显式开始新对话：开新对话内容标签并切到内容屏。
                                  openNewConversationTab();
                                  setMobileScreen("content");
                                }}
                                onWorkspaceCreated={startDraftConversation}
                                onOpenArchive={() => setArchiveOpen(true)}
                              />
                            </div>
                          }
                          pages={[
                            {
                              // 归档列表：常驻挂载（保留滚动位置），关闭时滑出屏外；
                              // 从里面打开会话再返回会落回已归档列表。
                              key: "archive",
                              open: archiveOpen,
                              onBack: () => setArchiveOpen(false),
                              layerClassName: "bg-background",
                              content: (
                                <MobileConversationList
                                  variant="archived"
                                  projectFilter={homeProjectFilter}
                                  onProjectFilterChange={setHomeProjectFilter}
                                  onOpenChatView={() => {
                                    openNewConversationTab();
                                    setMobileScreen("content");
                                  }}
                                  onWorkspaceCreated={startDraftConversation}
                                  onBack={() => setArchiveOpen(false)}
                                />
                              )
                            }
                          ]}
                          onPop={() => {
                            if (archiveOpen) setArchiveOpen(false);
                          }}
                          active={
                            bottomTab === "home" &&
                            !settingsDetailOpen &&
                            !paletteOpen &&
                            !contentActive
                          }
                        />
                      )
                    },
                    {
                      key: "plugins",
                      content: (
                        <MobilePluginsPage
                          active={bottomTab === "plugins"}
                          onOpenPlugin={(entry) => {
                            openPluginTab({
                              pluginId: entry.pluginId,
                              surfaceId: entry.target.id,
                              label: entry.target.title || entry.name,
                              title: `${entry.name} · ${entry.target.title}`
                            });
                            // bottomTab 保持 "plugins"：内容屏返回（顶栏返回 / 右滑 / 安卓返回）落回本页
                            setMobileScreen("content");
                          }}
                          onOpenPluginSettings={(title) => {
                            openSettings();
                            pushSettingsPage("plugins", title);
                          }}
                        />
                      )
                    },
                    {
                      key: "triggers",
                      content: (
                        <MobileTriggersPage
                          active={bottomTab === "triggers"}
                          covered={contentActive || settingsDetailOpen}
                          onDetailActiveChange={setTriggersDetailOpen}
                          onOpenConversation={(conversationId, workspaceId) => {
                            openConversation(conversationId, workspaceId);
                          }}
                        />
                      )
                    },
                    {
                      // 设置首页是一级页面：和首页 / 定时任务并排，能跟手滑动进入；
                      // 点某项打开的是压在上面的内容页栈（`SettingsStack`）。
                      key: "settings",
                      content: (
                        <MobileSettingsHomePage
                          groups={settingsData.groups}
                          onOpenTab={pushSettingsPage}
                        />
                      )
                    }
                  ]}
                />
              </div>

              {/*
                会话内容页挂在分页器**外面**、所有页签之上：从首页 / 归档 / 定时任务 /
                设置任一入口打开会话，返回时都直接露出进来之前那一层（含嵌套详情页）。
                常驻挂载不丢 xterm / 未保存内容；跟手右滑与顶部返回键都是收起这一层。
              */}
              <SwipeBackLayer
                active={contentActive}
                enabled={contentActive && !paletteOpen && !settingsDetailOpen}
                onEntered={handleContentEntered}
                onExited={handleContentExited}
                onBack={handleContentBack}
                // 必须压过所有页签内部的嵌套页层（MobilePageStack 最高 z-90）
                className="z-[100] bg-background"
                scrimClassName="z-[95]"
              >
                <MobileAppBar onBack={handleContentBack} onClosePlugin={closePluginPage} />
                <main
                  className="relative flex min-w-0 flex-1 flex-col bg-background"
                  // 底部手势条安全区由画布自己让（内容屏不显示底部胶囊导航）。
                  style={{ paddingBottom: "var(--safe-area-inset-bottom, 0px)" }}
                >
                  {children}
                </main>
              </SwipeBackLayer>

              {/*
                底部胶囊导航常驻在 z-40：首页 / 定时任务在它下面正常可见；
                会话页、设置页栈、归档页都是 z-50 以上的整页层，直接把它盖住而不是隐藏它。
              */}
              <MobileBottomNav
                active={bottomTab}
                onHome={() => selectBottomTab("home")}
                onPlugins={() => selectBottomTab("plugins")}
                onSettings={() => openSettings()}
                onTriggers={() => selectBottomTab("triggers")}
              />

              {/*
                设置项内容页栈：任何入口（设置首页 / 模型选择器 / 定时任务表单 / 命令面板…）
                都直接往这个栈里压页面，压在所有页签与会话页之上；返回时露出来源页。
              */}
              <SettingsStack
                data={settingsData}
                app={app}
                shortcuts={shortcuts}
                onSaveShortcuts={(next) => setShortcuts(next)}
                onShortcutRecordingChange={handleShortcutRecordingChange}
                pages={settingsPages}
                active={settingsDetailOpen && !paletteOpen}
                onPop={popSettingsPage}
                onPushPage={pushSettingsPage}
              />
            </div>

            {/* 快捷功能管理弹窗（落在当前工作区的 .fizz/workspace.json；入口是顶栏 ⚡ 下拉最底部） */}
            <QuickActionsDialog
              workspaceId={app.activeWorkspaceId ?? ""}
              snapshot={quickSnapshot}
              onSave={saveQuickConfig}
              onRefresh={refreshQuickConfig}
              open={quickManageOpen && !!app.activeWorkspaceId}
              onClose={() => setQuickManageOpen(false)}
            />
            {/* 命令面板：打开快捷键由上面的分发处理 */}
            <AgentCommandPalette
              key={paletteSession}
              app={app}
              open={paletteOpen}
              onOpenChange={setPaletteOpen}
              initialPage={paletteEntry}
              onOpenConversation={openConversation}
              shortcuts={shortcuts}
              /*
                手机没有标题栏那颗「新会话」，命令面板是唯一入口 —— 不传这个回调
                这一行就不画（桌面 / web 靠标题栏，不传）。落点与侧栏「新对话」一致。
              */
              onNewConversation={(workspaceId) =>
                startDraftConversation(workspaceId)
              }
              workspaceAdd={workspaceAdd}
              onOpenHost={(host) => {
                // 与「主机」侧栏点一行同一条路：SSH 主机 → 开主机终端标签（可多开）；
                // 本机终端配置 → 按它存下的 shell / 参数开一条宿主本机终端标签。
                // 都不进右侧面板，只是主区域的内容标签，并确保用户站在会渲染面板的视图上。
                // ⚠️ 本机终端与当前项目无关：目录来自这条配置自己的 cwd（留空 = 主目录），
                // 别把 activeWorkspace 传进去。
                if (host.kind === "local") {
                  openLocalTerminalTab({
                    hostId: host.id,
                    cwd: host.cwd ?? "",
                    shellId: host.shellId ?? null,
                    shellName: host.shellName,
                    label: host.name,
                    args: host.args,
                    autoCommand: host.autoCommand,
                  });
                } else {
                  openHostTab(host);
                }
              }}
            />

            {/*
              「运行脚本」对话框：**全 App 只有一个实例**，挂在外壳顶层。
              入口有脚本清单的卡片和命令面板的脚本二级视图，两处都只发
              `openRunScriptDialog()` 请求（见 `shared/lib/script-run.ts`），
              各自渲染一份会在「关一个、开另一个」的时序里把 body 的 pointer-events 收错。
            */}
            <ScriptRunHost app={app} />
            {/* 高于页面栈（最高 90），低于抽屉遮罩（95）和对话框（200）。 */}
            <PluginOverlays app={app} zIndex={94} />

            {/*
              「新建工作区」的表单弹窗（从 Git 导入 / 容器型项目）与表单那条路用的目录浏览器。
              挂在这里而不是面板里：选中一条时面板先关、弹窗再开，跟着面板走会被一起卸载。
            */}
            {workspaceAdd.dialogs}
            <MobileWorkspaceAddFlow
              app={app}
              open={homeAddOpen}
              onOpenChange={setHomeAddOpen}
              onAdded={(ws) => {
                setHomeProjectFilter(ws.id);
                setProjectBarOpen(false);
              }}
            />
          </div>
        </DndProvider>
      </ConfirmProvider>
    </TooltipProvider>
  );
}
