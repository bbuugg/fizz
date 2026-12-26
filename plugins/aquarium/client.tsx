import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { Button } from '@fizz/ui/button'
import { AlarmClock, Box, Check, CloudRain, Fish, Gift, Maximize2, Minus, Monitor, Plus, Shell, Sparkles, Volume2, Waves, X } from 'lucide-react'
import { capacity, decor, goals, population, species, themes, type Change, type Command, type Tank } from './tank'
import { createSea } from './sea'
import { drawFish } from './art'
import { syncSchool, type Status } from './school'
import { createFocusBridge } from './focus'
import { lighting } from './reef'
import './reef.css'

const subscribeFocus = createFocusBridge()

// 工作台的聚合状态只发给 overlay；同一窗口内其它视图共用它，不读取会话数据。
let activity: Status = 'idle'
const watchers = new Set<() => void>()
function watch(fn: () => void) { watchers.add(fn); return () => { watchers.delete(fn) } }
function setStatus(status: Status) {
  if (status === activity) return
  activity = status
  watchers.forEach(fn => fn())
}
const reasons = {
  food: ['鱼食用完了，每 10 分钟恢复一份', 'Out of food. One portion refills every 10 min.'],
  funds: ['贝壳不足，完成每日目标可获得贝壳', 'Earn more shells from daily goals.'],
  full: ['鱼缸已满，请先移出一条鱼', 'Tank full. Return a fish to the nursery first.'],
  last: ['至少保留一条小鱼', 'Keep at least one fish.'],
  locked: ['累计专注时间还不够', 'More focus minutes needed.'],
  invalid: ['操作已失效，请重试', 'Action no longer available.']
}

function useTank(ctx: Context) {
  const [tank, setTank] = useState<Tank | null>(null)
  const [offline, setOffline] = useState(false)
  const [notice, setNotice] = useState<{ zh: string; en: string } | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 2600)
    return () => clearTimeout(timer)
  }, [notice])
  const revision = useRef(-1)
  const sea = useRef<ReturnType<typeof createSea> | null>(null)
  const latest = useRef(ctx); latest.current = ctx
  const receive = useCallback((change: Change) => {
    if (!change?.state || change.state.revision <= revision.current) return
    revision.current = change.state.revision
    setTank(change.state)
    sea.current?.update(change.state)
    if (change.effect) sea.current?.react(change)
    if (change.effect === 'focus') setNotice({ zh: '专注完成 · 贝壳 +6', en: 'Focus complete · +6 shells' })
    if (change.effect === 'reward') setNotice({ zh: '目标达成 · 贝壳 +4', en: 'Goal reached · +4 shells' })
    if (change.effect === 'task') setNotice({ zh: 'AI 完成任务，鱼群开饭啦！', en: 'Task finished · Feeding time!' })
  }, [])
  const send = useCallback(async (command: Command) => {
    const { rpc, notify, i18n } = latest.current
    try {
      const change = await rpc<Change>('tank', command)
      setOffline(false)
      receive(change)
      if (change.result !== 'ok') notify.info(reasons[change.result][i18n.language === 'en' ? 1 : 0])
    } catch (error) {
      setOffline(true)
      if (command.type !== 'visit') notify.error(error instanceof Error ? error.message : String(error))
    }
  }, [receive])
  const [hour, setHour] = useState(() => new Date().getHours())
  const { subscribe, agentStatus } = ctx
  useEffect(() => {
    if (agentStatus) setStatus(agentStatus)
  }, [agentStatus])
  useEffect(() => {
    const off = subscribe('reef', data => receive(data as Change))
    const offInk = subscribe('ink', () => {
      sea.current?.react('ink')
      setNotice({ zh: 'AI 遇到错误，章鱼喷墨了', en: 'AI error · Ink alert!' })
    })
    const visit = () => {
      if (document.hidden) return
      setHour(new Date().getHours())
      void send({ type: 'visit' })
    }
    visit()
    const timer = window.setInterval(visit, 60000)
    document.addEventListener('visibilitychange', visit)
    window.addEventListener('focus', visit)
    const offFocus = subscribeFocus(id => { void send({ type: 'focus', id }) })
    return () => {
      off(); offInk(); offFocus(); clearInterval(timer)
      document.removeEventListener('visibilitychange', visit); window.removeEventListener('focus', visit)
    }
  }, [subscribe, send, receive])
  return { sea, tank, send, offline, notice, hour }
}

function Portrait({ kind }: { kind: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!.getContext('2d')!
    const [f] = syncSchool([], species.map((_, i) => Number(i === kind)), 124, 96)
    c.clearRect(0, 0, 124, 96)
    drawFish(c, { ...f, x: 72, y: 48, face: 1, wave: 1 }, kind === 7 ? .84 : kind === 3 ? 1 : 1.39)
  }, [kind])
  return <canvas ref={ref} width={124} height={96} aria-hidden="true" />
}

type Send = (cmd: Command) => Promise<void>
function Nursery({ tank: s, send, en }: { tank: Tank; send: Send; en: boolean }) {
  const [page, setPage] = useState(0)
  const t = (zh: string, english: string) => en ? english : zh
  const labels = [t('图鉴', 'Fish'), t('布景', 'Scene'), t('每日', 'Goals')]
  const names = [t('投喂鱼群', 'Feed the school'), t('完成 AI 任务', 'Finish an AI turn'), t('完成番茄专注', 'Complete a Pomodoro')]
  return <div className="aq-nursery">
    <nav aria-label={t('水族馆管理', 'Aquarium controls')}>
      {labels.map((label, i) => <Button variant="ghost" key={i} aria-pressed={page === i} onClick={() => setPage(i)}>
        {label}{i === 2 && goals.some((g, n) => !s.claimed[n] && s.daily[n] >= g) && <i />}
      </Button>)}
    </nav>
    {page === 0 && <>
      <div className="aq-caption">{t('在缸', 'Residents')} {population(s)}/{capacity} · {t('收集', 'Collected')} {s.owned.filter(Boolean).length}/{species.length}</div>
      {species.map(([zh, english, , , , , , cost, minutes], i) => {
        const name = t(zh, english), locked = !s.owned[i] && minutes > s.minutes
        const traits = [t('好奇 · 中层', 'Curious'), t('活泼 · 巡游', 'Explorer'), t('敏捷 · 群游', 'Schooling'), t('优雅 · 慢游', 'Graceful'), t('悠闲 · 底层', 'Leisurely'), t('轻盈 · 上层', 'Delicate'), t('灵巧 · 中层', 'Agile'), t('温顺 · 底层', 'Gentle')]
        return <div className="aq-row" key={i}>
          <Portrait kind={i} />
          <div><strong>{name}</strong><small>{locked ? `${t('专注', 'Focus')} ${s.minutes}/${minutes} min` : traits[i]}</small></div>
          {s.owned[i] && <><Button variant="ghost" size="icon" aria-label={`${t('移出', 'Remove')} ${name}`} disabled={!s.residents[i]} onClick={() => send({ type: 'remove', index: i })}><Minus /></Button>{s.residents[i]}</>}
          <Button variant="ghost" aria-label={`${t('放入', 'Add')} ${name}`} disabled={locked} onClick={() => send({ type: 'fish', index: i })}>
            {s.owned[i] ? <Plus /> : <><Shell />{cost}</>}
          </Button>
        </div>
      })}
      <p>{t('首次解锁消耗贝壳。移出的鱼回到育苗池，随时可免费放回。', 'Unlock once with shells. Removed fish can always return for free.')}</p>
    </>}
    {page === 1 && <>
      <div className="aq-caption">{t('海域与光照', 'Water & lighting')}</div>
      <div className="aq-grid">{themes.map((name, i) => <Button variant="ghost" key={i} aria-pressed={s.theme === i} onClick={() => send({ type: 'theme', index: i })}><b data-theme={i} />{t(name[0], name[1])}</Button>)}</div>
      <div className="aq-caption">{t('海底摆件', 'Decorations')}</div>
      <div className="aq-grid">{decor.map(([zh, english, cost], i) => <Button key={i} variant="ghost" aria-pressed={s.visible[i]} onClick={() => send({ type: 'decor', index: i })}>
        {s.visible[i] && <Check />}{t(zh, english)}{!s.furniture[i] && <><Shell />{cost}</>}
      </Button>)}</div>
      <div className="aq-caption">{t('偏好', 'Preferences')}</div>
      <div className="aq-grid">{(['rain', 'motion', 'sound', 'mini', 'glass', 'threeD'] as const).map((key, i) => {
        const Icon = [CloudRain, Sparkles, Volume2, Monitor, Waves, Box][i]
        return <Button key={key} variant="ghost" aria-pressed={s[key]} onClick={() => send({ type: 'toggle', key })}><Icon />{[t('水面落雨', 'Rain'), t('动态效果', 'Motion'), t('气泡音效', 'Bubbles'), t('迷你鱼缸', 'Mini tank'), t('挂件透明', 'Glass tank'), t('3D 鱼群', '3D fish')][i]}</Button>
      })}</div>
      <p>{t('迷你鱼缸浮在工作台内。独立桌面鱼缸可在桌面端「设置 → 插件 → 桌面挂件」开启。', 'The mini tank floats in Fizz. For a separate desktop window, use Settings → Plugins → Desktop widgets.')}</p>
    </>}
    {page === 2 && <>
      <div className="aq-caption">{t('连续陪伴', 'Streak')} · {s.streak} {t('天', 'days')}</div>
      {goals.map((goal, i) => <div className="aq-row" key={i}>
        <Gift /><div><strong>{names[i]}</strong><small>{Math.min(goal, s.daily[i])} / {goal}</small></div>
        <Button variant="ghost" disabled={s.claimed[i] || s.daily[i] < goal} onClick={() => send({ type: 'claim', index: i })}>{s.claimed[i] ? <Check /> : <><Shell />+4</>}</Button>
      </div>)}
      <p>{t('每日签到 +2 贝壳，领取全部目标解锁沉船。连续 3 天解锁月光斗鱼，7 天解锁星海鳐。', 'Visit daily for 2 shells. Claim all goals for the shipwreck. Visit 3 days for Moon betta, 7 for Star ray.')}</p>
      <div className="aq-caption">{t('成长记录', 'Milestones')}</div>
      <div className="aq-row"><AlarmClock /><div>{t('累计专注', 'Focus time')}</div>{s.minutes} min</div>
      <div className="aq-row"><Fish /><div>{t('累计投喂', 'Feedings')}</div>{s.fed}</div>
      <div className="aq-row"><Sparkles /><div>{t('AI 完成轮次', 'AI turns')}</div>{s.tasks}</div>
      <p>{t('每 10 分钟恢复 1 份鱼食，上限 30。AI 完成一轮会自动投喂并补给 1 份。番茄时钟每完成 25 分钟专注获得 6 贝壳。', '1 food every 10 minutes, up to 30. Each completed AI turn feeds the fish and adds one portion. Earn 6 shells per 25-minute Pomodoro.')}</p>
    </>}
  </div>
}

function Aquarium({ ctx }: { ctx: Context }) {
  const { tank, send, sea, offline, notice, hour } = useTank(ctx)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [show, setShow] = useState(true)
  const status = useSyncExternalStore(watch, () => activity)
  const mini = ctx.surfaceId === 'bowl', desk = ctx.surfaceId === 'desk', side = ctx.surfaceId === 'reef'
  const compact = mini || desk
  const enabled = !!tank && (!mini || !!tank.mini)
  const en = ctx.i18n.language === 'en'
  const t = (zh: string, english: string) => en ? english : zh
  const Widget = ctx.OverlayWidget
  const latest = useRef(tank); latest.current = tank
  useEffect(() => {
    if (!enabled || !canvas.current || !latest.current) return
    const scene = createSea(canvas.current, latest.current, () => activity, compact)
    sea.current = scene
    return () => { scene.dispose(); sea.current = null }
  }, [enabled, sea, compact])
  useEffect(() => { sea.current?.schedule() }, [status, hour, sea])
  useEffect(() => ctx.widget?.setHitTest((x, y) => {
    const r = Math.min(22, innerWidth / 2, innerHeight / 2)
    return Math.hypot(Math.max(0, r - Math.min(x, innerWidth - x)), Math.max(0, r - Math.min(y, innerHeight - y))) <= r
  }), [ctx.widget])
  if (mini && (!enabled || !Widget)) return null
  if (!tank) return <div className="aq-wait">{offline ? <Button onClick={() => send({ type: 'visit' })}>{t('连接失败，重试', 'Reconnect')}</Button> : t('潜入海底…', 'Diving in…')}</div>
  const feed = (x = .5, y = .13) => { sea.current?.unlock(); void send({ type: 'feed', x, y }) }
  const open = () => ctx.openView({ surfaceId: 'ocean' })
  const theme = themes[lighting(tank.theme, hour)]
  const label = status === 'working' ? t('AI 工作中', 'Working') : status === 'approval' ? t('等待审批', 'Approval needed') : t(theme[0], theme[1])
  const scene = <div className="aq-water">
    <canvas className="aq-canvas" ref={canvas} aria-label={`${label} · ${population(tank)} ${t('条鱼，点击投喂', 'fish. Click to feed.')}`}
      onPointerMove={e => {
        const r = e.currentTarget.getBoundingClientRect()
        sea.current?.point({ x: e.clientX - r.left, y: e.clientY - r.top })
      }} onPointerLeave={() => sea.current?.point(null)}
      onClick={e => {
        const r = e.currentTarget.getBoundingClientRect()
        feed((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
      }} />
    <div className="aq-top"><span role="status" data-status={status}><i />{offline ? t('离线', 'Offline') : label}</span>
      {!compact && <span><Shell />{tank.shells}</span>}
    </div>
    <div className="aq-note" role="status">{notice && <span>{t(notice.zh, notice.en)}</span>}</div>
    <div className="aq-bar">
      <Button variant="ghost" onClick={() => feed()} aria-label={t('投喂', 'Feed')}><Fish />{!compact && t('投喂', 'Feed')} {tank.food}</Button>
      {!desk && <Button variant="ghost" size="icon" title={t('迷你鱼缸', 'Mini tank')} aria-label={t('迷你鱼缸', 'Mini tank')} aria-pressed={tank.mini} onClick={() => send({ type: 'toggle', key: 'mini' })}>{mini ? <X /> : <Monitor />}</Button>}
      {(side || mini) && <Button variant="ghost" onClick={open} aria-label={t('打开水族馆', 'Open aquarium')}><Maximize2 />{side && t('进入', 'Open')}</Button>}
      {!side && !compact && <Button variant="ghost" aria-pressed={show} onClick={() => setShow(!show)}><Waves />{t('管理', 'Manage')}</Button>}
      {desk && <Button variant="ghost" size="icon" aria-label={t('切换海域', 'Change lighting')} onClick={() => send({ type: 'theme', index: (tank.theme + 1) % themes.length })}><Waves /></Button>}
    </div>
  </div>
  const content = <section className="aq-tank" data-mode={ctx.surfaceId}>
    {scene}
    {!compact && (side || show) && <Nursery tank={tank} send={send} en={en} />}
  </section>
  if (mini && Widget) return <Widget id="mini" autoHideHandle initial={{ x: 20, y: Math.max(0, innerHeight - 265) }}>{content}</Widget>
  return content
}

export function render(_id: string, ctx: Context) { return <Aquarium ctx={ctx} /> }
