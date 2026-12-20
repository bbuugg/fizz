/**
 * Hello World 插件的前端半：展示插件前端半可用的宿主能力。
 *
 * - ctx.notify（宿主 sonner Toast：success / info / warning / error）
 * - ctx.rpc（调服务端半注册的方法）
 * - ctx.openView（开一个新标签页，带 params）
 * - host.ui 原语（Dialog / Tabs / Select / Table / Progress / Spinner / Skeleton …）
 *
 * 在仓库根目录跑 `node scripts/build-plugin-client.mjs plugins/hello-world` 生成 `client.js`。
 */
import { useState } from 'react'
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

function HelloWorld({ rpc, notify, openView }: any) {
  const [name, setName] = useState('')
  const [count, setCount] = useState(0)
  const [excited, setExcited] = useState(false)
  const [message, setMessage] = useState('')
  const [serverTime, setServerTime] = useState('')
  const [loading, setLoading] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [level, setLevel] = useState('low')
  const [note, setNote] = useState('')
  const [progress, setProgress] = useState(30)
  const [showSkeleton, setShowSkeleton] = useState(true)

  const greet = async () => {
    setLoading(true)
    try {
      const result = await rpc('greet', { name })
      setMessage(result.message)
      setServerTime(result.serverTime)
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

  const heading = excited ? 'HELLO WORLD!!!' : 'Hello World'

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-foreground">{heading}</h1>
        <p className="text-sm text-muted-foreground">
          插件前端半能力展示：Toast、弹窗、RPC、组件、标签页
        </p>
      </div>

      <Tabs defaultValue="toast">
        <TabsList>
          <TabsTrigger value="toast">Toast</TabsTrigger>
          <TabsTrigger value="rpc">RPC</TabsTrigger>
          <TabsTrigger value="ui">组件</TabsTrigger>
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
                </div>
              ) : null}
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
                  <TableRow>
                    <TableCell>Toast 通知</TableCell>
                    <TableCell>ctx.notify</TableCell>
                    <TableCell>
                      <Badge variant="secondary">可用</Badge>
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>RPC 调用</TableCell>
                    <TableCell>ctx.rpc</TableCell>
                    <TableCell>
                      <Badge variant="secondary">可用</Badge>
                    </TableCell>
                  </TableRow>
                  <TableRow>
                    <TableCell>新标签页</TableCell>
                    <TableCell>ctx.openView</TableCell>
                    <TableCell>
                      <Badge variant="secondary">可用</Badge>
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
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
        </TabsContent>
      </Tabs>
    </div>
  )
}

function Detail({ params, notify, openView }: any) {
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
  return null
}
