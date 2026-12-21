/**
 * Hello World 插件的前端半：展示插件前端半可用的宿主能力。
 *
 * - ctx.notify（宿主 sonner Toast：success / info / warning / error）
 * - ctx.rpc（调服务端半注册的方法：greet / ping / fail / storage_* / stream_broadcast）
 * - ctx.subscribe（订阅服务端 ctx.stream.emit 广播的事件）
 * - ctx.openSocket（连接插件自己的 WebSocket 端点）
 * - ctx.openView（开一个新标签页，带 params）
 * - ctx.setTitle / ctx.setCloseGuard（改标签标题、注册关闭守卫）
 * - ctx.pickFiles / ctx.saveFile（宿主文件选择 / 保存）
 * - host.ui 原语（Dialog / Tabs / Select / Table / Progress / Spinner / Skeleton …）
 * - host.MonacoEditor（宿主 Monaco 编辑器）
 *
 * 在仓库根目录跑 `node scripts/build-plugin-client.mjs plugins/hello-world` 生成 `client.js`。
 */
import { useEffect, useRef, useState } from 'react'
import MonacoEditor from '@fizz/agent-kit/features/files/MonacoEditor'
import { RunnerGame } from './game'
import { RacerGame } from './racer'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@fizz/ui/card'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Progress } from '@fizz/ui/progress'
import { ScrollArea } from '@fizz/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@fizz/ui/select'
import { Separator } from '@fizz/ui/separator'
import { Skeleton } from '@fizz/ui/skeleton'
import { Spinner } from '@fizz/ui/spinner'
import { Switch } from '@fizz/ui/switch'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@fizz/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@fizz/ui/tabs'
import { Textarea } from '@fizz/ui/textarea'

function HelloWorld({
  rpc,
  notify,
  openView,
  subscribe,
  openSocket,
  setTitle,
  setCloseGuard,
  pickFiles,
  saveFile
}: any) {
  const [name, setName] = useState('')
  const [count, setCount] = useState(0)
  const [excited, setExcited] = useState(false)
  const [message, setMessage] = useState('')
  const [serverTime, setServerTime] = useState('')
  const [settingsInfo, setSettingsInfo] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [level, setLevel] = useState('low')
  const [note, setNote] = useState('')
  const [progress, setProgress] = useState(30)
  const [showSkeleton, setShowSkeleton] = useState(true)

  // 存储（ctx.storage）
  const [storage, setStorage] = useState<any>(null)
  const [storageBusy, setStorageBusy] = useState(false)

  // 实时：事件订阅 + WebSocket
  const [streamText, setStreamText] = useState('来自前端的事件')
  const [streamEvents, setStreamEvents] = useState<Array<{ message: string; at: number }>>([])
  const [wsStatus, setWsStatus] = useState<'closed' | 'connecting' | 'open'>('closed')
  const [wsInput, setWsInput] = useState('ping')
  const [wsMessages, setWsMessages] = useState<string[]>([])
  const wsRef = useRef<any>(null)

  // 宿主能力：标签标题 / 关闭守卫 / 文件 / Monaco
  const [titleText, setTitleText] = useState('Hello World')
  const [guardOn, setGuardOn] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [savedPath, setSavedPath] = useState('')
  const [monacoValue, setMonacoValue] = useState('{\n  "hello": "world"\n}')

  useEffect(() => {
    let cancelled = false
    void rpc('storage_get')
      .then((result: any) => {
        if (!cancelled) setStorage(result)
      })
      .catch(() => {})
    const off = subscribe('hello-broadcast', (data: any) => {
      const event =
        data && typeof data === 'object'
          ? { message: String(data.message ?? ''), at: Number(data.at ?? Date.now()) }
          : { message: String(data ?? ''), at: Date.now() }
      setStreamEvents((list) => [event, ...list].slice(0, 10))
    })
    return () => {
      cancelled = true
      off?.()
    }
  }, [rpc, subscribe])

  useEffect(() => {
    return () => {
      wsRef.current?.close?.()
      wsRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!guardOn) {
      setCloseGuard(null)
      return
    }
    let blockedOnce = false
    setCloseGuard(() => {
      if (!blockedOnce) {
        blockedOnce = true
        notify.warning('关闭守卫：已拦截第一次关闭，再点一次即可关闭')
        return false
      }
      return true
    })
    return () => setCloseGuard(null)
  }, [guardOn, notify, setCloseGuard])

  const greet = async () => {
    setLoading(true)
    try {
      const result = await rpc('greet', { name })
      setMessage(result.message)
      setServerTime(result.serverTime)
      setSettingsInfo(result.settings ?? null)
      notify.success('问候已发送')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  const ping = async () => {
    setLoading(true)
    try {
      const result = await rpc('ping', { delay: 1200 })
      setMessage(result.message)
      setServerTime(result.serverTime)
      notify.info(result.message)
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  const fail = async () => {
    try {
      await rpc('fail')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const storageCall = async (method: string) => {
    setStorageBusy(true)
    try {
      const result = await rpc(method)
      setStorage(result)
      if (method === 'storage_increment') notify.success(`计数 +1：${result.count}`)
      if (method === 'storage_reset') notify.info('计数已重置')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setStorageBusy(false)
    }
  }

  const broadcast = async () => {
    try {
      await rpc('stream_broadcast', { message: streamText })
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const connectWs = () => {
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    setWsMessages([])
    setWsStatus('connecting')
    try {
      const socket = openSocket('from=hello-world')
      wsRef.current = socket
      socket.onMessage((data: any, binary: boolean) => {
        const text = binary ? '[binary]' : typeof data === 'string' ? data : '[bytes]'
        setWsMessages((list) => [...list, `← ${text}`].slice(-20))
      })
      socket.onClose((reason?: string) => {
        setWsStatus('closed')
        setWsMessages((list) =>
          [...list, `连接关闭${reason ? `：${reason}` : ''}`].slice(-20)
        )
        if (wsRef.current === socket) wsRef.current = null
      })
      setWsStatus('open')
    } catch (err) {
      setWsStatus('closed')
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const disconnectWs = () => {
    wsRef.current?.close?.()
    wsRef.current = null
    setWsStatus('closed')
  }

  const sendWs = () => {
    if (!wsRef.current) {
      notify.warning('先连接 WebSocket')
      return
    }
    const text = wsInput
    wsRef.current.send(text)
    setWsMessages((list) => [...list, `→ ${text}`].slice(-20))
  }

  const pick = async () => {
    try {
      const files = await pickFiles()
      setPicked(files.map((file: any) => `${file.name}（${file.size} 字节）`))
      notify.info(files.length ? `选中 ${files.length} 个文件` : '没有选择文件')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const save = async () => {
    try {
      const bytes = new TextEncoder().encode(
        `Hello World!\n生成时间：${new Date().toLocaleString()}\n`
      )
      const result = await saveFile('hello-world.txt', bytes)
      setSavedPath(result ?? '')
      if (result) notify.success(`已保存：${result}`)
      else notify.info('已取消保存')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const heading = excited ? 'HELLO WORLD!!!' : 'Hello World'

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-foreground">{heading}</h1>
        <p className="text-sm text-muted-foreground">
          插件能力展示：设置项、工具、提示词、钩子、RPC、存储、事件、WebSocket、文件、组件、标签页
        </p>
      </div>

      <Tabs defaultValue="toast">
        <TabsList className="flex-wrap">
          <TabsTrigger value="toast">Toast</TabsTrigger>
          <TabsTrigger value="rpc">RPC</TabsTrigger>
          <TabsTrigger value="live">实时</TabsTrigger>
          <TabsTrigger value="ui">组件</TabsTrigger>
          <TabsTrigger value="host">宿主能力</TabsTrigger>
          <TabsTrigger value="view">标签页</TabsTrigger>
        </TabsList>

        <TabsContent value="toast" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Toast 通知</CardTitle>
              <CardDescription>通过 ctx.notify 弹出宿主 sonner 提示</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button onClick={() => notify.success('这是一条成功提示')}>成功</Button>
              <Button variant="outline" onClick={() => notify.info('这是一条普通信息')}>
                信息
              </Button>
              <Button variant="outline" onClick={() => notify.warning('这是一条警告提示')}>
                警告
              </Button>
              <Button variant="destructive" onClick={() => notify.error('这是一条错误提示')}>
                错误
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>弹窗（Dialog）</CardTitle>
              <CardDescription>使用宿主提供的 Dialog 原语</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" onClick={() => setDialogOpen(true)}>
                打开弹窗
              </Button>
              <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Hello Dialog</DialogTitle>
                    <DialogDescription>
                      这是一个由宿主 Dialog 原语渲染的弹窗，带焦点管理和 Esc 关闭。
                    </DialogDescription>
                  </DialogHeader>
                  <DialogFooter>
                    <DialogClose asChild>
                      <Button variant="outline">关闭</Button>
                    </DialogClose>
                    <Button
                      onClick={() => {
                        setDialogOpen(false)
                        notify.success('你在弹窗里点了确定')
                      }}
                    >
                      确定
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="rpc" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>调用服务端 RPC</CardTitle>
              <CardDescription>
                前端半通过 ctx.rpc 调服务端半注册的方法（greet / ping / fail）
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-2">
                <Label htmlFor="hello-name">名字</Label>
                <Input
                  id="hello-name"
                  value={name}
                  placeholder="World"
                  onChange={(e: any) => setName(e.target.value)}
                  onKeyDown={(e: any) => {
                    if (e.key === 'Enter') void greet()
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void greet()} disabled={loading}>
                  {loading ? '请求中…' : '发送问候'}
                </Button>
                <Button variant="outline" onClick={() => void ping()} disabled={loading}>
                  慢请求（1.2s）
                </Button>
                <Button variant="outline" onClick={() => void fail()}>
                  触发失败
                </Button>
                <Button variant="ghost" onClick={() => setName('')} disabled={loading}>
                  清空
                </Button>
                {loading ? <Spinner /> : null}
              </div>
              {message ? (
                <div className="flex flex-col gap-1 rounded-md border p-3">
                  <div className="text-base font-medium text-foreground">{message}</div>
                  <div className="text-xs text-muted-foreground">
                    服务器时间：{serverTime}
                  </div>
                  {settingsInfo ? (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <Badge variant="outline">prefix={settingsInfo.prefix}</Badge>
                      <Badge variant="outline">tone={settingsInfo.tone}</Badge>
                      <Badge variant="outline">excited={String(settingsInfo.excited)}</Badge>
                      <Badge variant="outline">
                        密钥={settingsInfo.hasToken ? '已配置' : '未配置'}
                      </Badge>
                    </div>
                  ) : null}
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                问候语受「设置 → 插件 → Hello World」里的设置项影响；密钥项只回 hasToken，
                明文不出服务端。
              </p>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="live" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>事件订阅（ctx.subscribe / ctx.stream）</CardTitle>
              <CardDescription>
                点按钮让服务端 ctx.stream.emit 广播一条事件，本页通过 ctx.subscribe 收到
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={streamText}
                  onChange={(e: any) => setStreamText(e.target.value)}
                  className="max-w-xs"
                  placeholder="要广播的消息"
                />
                <Button onClick={() => void broadcast()}>广播事件</Button>
              </div>
              {streamEvents.length ? (
                <ScrollArea className="h-32 rounded-md border p-3">
                  <div className="flex flex-col gap-1.5">
                    {streamEvents.map((event, i) => (
                      <div key={`${event.at}-${i}`} className="text-xs text-foreground">
                        <span className="text-muted-foreground">
                          {new Date(event.at).toLocaleTimeString()}
                        </span>{' '}
                        {event.message}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              ) : (
                <p className="text-xs text-muted-foreground">还没有收到事件。</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>插件 WebSocket（ctx.openSocket / ctx.ws）</CardTitle>
              <CardDescription>
                连到插件自己的 WS 端点；服务端会先发 welcome，之后把收到的文本原样 echo 回来
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={wsStatus === 'open' ? 'default' : 'outline'}>
                  状态：{wsStatus}
                </Badge>
                <Button size="sm" onClick={connectWs} disabled={wsStatus === 'connecting'}>
                  连接
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={disconnectWs}
                  disabled={wsStatus === 'closed'}
                >
                  断开
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={wsInput}
                  onChange={(e: any) => setWsInput(e.target.value)}
                  className="max-w-xs"
                  placeholder="发送给服务端的文本"
                />
                <Button size="sm" onClick={sendWs} disabled={wsStatus !== 'open'}>
                  发送
                </Button>
              </div>
              {wsMessages.length ? (
                <ScrollArea className="h-32 rounded-md border p-3">
                  <div className="flex flex-col gap-1.5 font-mono text-[0.6875rem] text-foreground">
                    {wsMessages.map((line, i) => (
                      <div key={i} className="break-all">
                        {line}
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              ) : (
                <p className="text-xs text-muted-foreground">还没有 WebSocket 消息。</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="ui" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>基础组件</CardTitle>
              <CardDescription>Badge / Button / Switch / Input / Textarea / Select</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge>默认</Badge>
                <Badge variant="secondary">次要</Badge>
                <Badge variant="outline">描边</Badge>
                <Badge variant="destructive">危险</Badge>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" onClick={() => setCount((c) => c - 1)}>
                  -1
                </Button>
                <span className="min-w-12 text-center text-lg font-semibold text-foreground">
                  {count}
                </span>
                <Button size="sm" onClick={() => setCount((c) => c + 1)}>
                  +1
                </Button>
                <Button size="sm" variant="outline" onClick={() => setCount(0)}>
                  重置
                </Button>
              </div>

              <div className="flex items-center gap-2">
                <Switch id="hello-excited" checked={excited} onCheckedChange={setExcited} />
                <Label htmlFor="hello-excited">兴奋模式</Label>
              </div>

              <div className="flex flex-col gap-2">
                <Label>下拉选择</Label>
                <Select value={level} onValueChange={setLevel}>
                  <SelectTrigger className="w-48">
                    <SelectValue placeholder="选一个档位" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">低</SelectItem>
                    <SelectItem value="medium">中</SelectItem>
                    <SelectItem value="high">高</SelectItem>
                  </SelectContent>
                </Select>
                <div className="text-xs text-muted-foreground">当前档位：{level}</div>
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="hello-note">多行文本</Label>
                <Textarea
                  id="hello-note"
                  value={note}
                  placeholder="在这里随便写点什么…"
                  onChange={(e: any) => setNote(e.target.value)}
                />
              </div>
            </CardContent>
          </Card>

          <Separator />

          <Card>
            <CardHeader>
              <CardTitle>反馈组件</CardTitle>
              <CardDescription>Progress / Spinner / Skeleton / ScrollArea</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <Progress value={progress} className="flex-1" />
                <span className="text-sm text-muted-foreground">{progress}%</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setProgress((p) => (p >= 100 ? 0 : p + 20))}
                >
                  加 20%
                </Button>
              </div>

              <div className="flex items-center gap-3">
                <Spinner />
                <span className="text-sm text-muted-foreground">Spinner 加载中</span>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowSkeleton((v) => !v)}
                >
                  {showSkeleton ? '隐藏骨架屏' : '显示骨架屏'}
                </Button>
              </div>
              {showSkeleton ? (
                <div className="flex flex-col gap-2">
                  <Skeleton className="h-4 w-3/4" />
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-4 w-2/3" />
                </div>
              ) : null}

              <ScrollArea className="h-32 rounded-md border p-3">
                <div className="flex flex-col gap-2">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <div key={i} className="text-sm text-muted-foreground">
                      可滚动内容第 {i + 1} 行
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Monaco 编辑器</CardTitle>
              <CardDescription>由宿主提供（host.MonacoEditor）</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="h-48 overflow-hidden rounded-md border">
                <MonacoEditor
                  value={monacoValue}
                  onChange={setMonacoValue}
                  language="json"
                  showLanguageSelector
                />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>表格（Table）</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>能力</TableHead>
                    <TableHead>来源</TableHead>
                    <TableHead>状态</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {[
                    ['Toast 通知', 'ctx.notify'],
                    ['RPC 调用', 'ctx.rpc'],
                    ['设置项声明', 'ctx.ui.setting'],
                    ['Agent 工具', 'ctx.tools.register'],
                    ['提示词段落', 'ctx.prompt.section'],
                    ['工具钩子', 'ctx.hooks.on'],
                    ['持久化存储', 'ctx.storage'],
                    ['事件订阅', 'ctx.stream / ctx.subscribe'],
                    ['WebSocket', 'ctx.ws / ctx.openSocket'],
                    ['标签页', 'ctx.openView / ctx.setTitle'],
                    ['关闭守卫', 'ctx.setCloseGuard'],
                    ['文件选择 / 保存', 'ctx.pickFiles / ctx.saveFile']
                  ].map(([label, source]) => (
                    <TableRow key={label}>
                      <TableCell>{label}</TableCell>
                      <TableCell>{source}</TableCell>
                      <TableCell>
                        <Badge variant="secondary">可用</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="host" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>持久化存储（ctx.storage）</CardTitle>
              <CardDescription>
                服务端半把计数写到插件数据目录的 counter.json，跨 RPC 调用保留
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">文件：{storage?.file ?? 'counter.json'}</Badge>
                <Badge variant="secondary">计数：{storage?.count ?? 0}</Badge>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => void storageCall('storage_increment')}
                  disabled={storageBusy}
                >
                  +1
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void storageCall('storage_get')}
                  disabled={storageBusy}
                >
                  重新读取
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void storageCall('storage_reset')}
                  disabled={storageBusy}
                >
                  重置
                </Button>
              </div>
              {storage?.updatedAt ? (
                <div className="text-xs text-muted-foreground">
                  最近更新：{new Date(storage.updatedAt).toLocaleString()}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>标签标题与关闭守卫</CardTitle>
              <CardDescription>
                ctx.setTitle 改当前标签名；ctx.setCloseGuard 在关闭 / 刷新前拦一道
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={titleText}
                  onChange={(e: any) => setTitleText(e.target.value)}
                  className="max-w-xs"
                  placeholder="标签标题"
                />
                <Button size="sm" onClick={() => setTitle(titleText)}>
                  设置标签标题
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setTitleText('Hello World')
                    setTitle('Hello World')
                  }}
                >
                  恢复
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="hello-guard" checked={guardOn} onCheckedChange={setGuardOn} />
                <Label htmlFor="hello-guard">开启关闭守卫（第一次关闭会被拦下）</Label>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>文件选择与保存</CardTitle>
              <CardDescription>ctx.pickFiles / ctx.saveFile，三端走同一套宿主桥</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => void pick()}>
                  选择文件
                </Button>
                <Button size="sm" onClick={() => void save()}>
                  保存示例文件
                </Button>
              </div>
              {picked.length ? (
                <div className="flex flex-col gap-1 rounded-md border p-3 text-xs text-foreground">
                  {picked.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
              ) : null}
              {savedPath ? (
                <div className="text-xs text-muted-foreground">保存结果：{savedPath}</div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="view" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>打开新标签页（openView）</CardTitle>
              <CardDescription>
                通过 ctx.openView 在主区域新开一个插件标签页，并传入 params
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button
                onClick={() =>
                  openView({
                    surfaceId: 'detail',
                    params: { from: 'main', tag: 'first' },
                    label: '详情 · first',
                    title: 'Hello 详情页'
                  })
                }
              >
                打开详情页（first）
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  openView({
                    surfaceId: 'detail',
                    params: { from: 'main', tag: 'second' },
                    label: '详情 · second',
                    title: 'Hello 详情页'
                  })
                }
              >
                打开详情页（second）
              </Button>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>自定义页面（小游戏）</CardTitle>
              <CardDescription>
                插件面就是普通 React 页面：Canvas + rAF 就能做一个跳过障碍物的小游戏
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Button
                onClick={() =>
                  openView({
                    surfaceId: 'game',
                    label: '跳过障碍物',
                    title: 'Hello 小游戏'
                  })
                }
              >
                打开小游戏
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  openView({
                    surfaceId: 'race',
                    label: 'Three.js 赛车',
                    title: 'Hello 赛车'
                  })
                }
              >
                打开 Three.js 赛车
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}

function Detail({ params, notify, openView, setTitle }: any) {
  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-foreground">Hello 详情页</h1>
        <p className="text-sm text-muted-foreground">这是通过 openView 打开的第二个面</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>打开时传入的参数</CardTitle>
          <CardDescription>来自 ctx.params</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <pre className="rounded-md border p-3 text-xs text-foreground">
            {JSON.stringify(params ?? {}, null, 2)}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => notify.info('来自详情页的 Toast')}
            >
              弹一条 Toast
            </Button>
            <Button
              variant="outline"
              onClick={() => setTitle(`Hello · ${params?.tag ?? '详情'}`)}
            >
              改标签标题
            </Button>
            <Button
              variant="ghost"
              onClick={() =>
                openView({
                  surfaceId: 'main',
                  label: 'Hello World',
                  title: 'Hello World'
                })
              }
            >
              回到 Hello World
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

export function render(surfaceId: string, ctx: any) {
  if (surfaceId === 'main') return <HelloWorld {...ctx} />
  if (surfaceId === 'detail') return <Detail {...ctx} />
  if (surfaceId === 'game') return <RunnerGame {...ctx} />
  if (surfaceId === 'race') return <RacerGame {...ctx} />
  return null
}
