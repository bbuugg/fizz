/**
 * 模型配置弹窗 / 详情页里的 OAuth 登录控件：登录状态 + 发起按钮 + 交互式流程面板。
 *
 * 桌面端与手机端设置页共用（文案走 `useT`，控件走 `@fizz/ui`，两端会各自映射到本端实现）。
 */
import { useState } from 'react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { openExternal } from '@fizz/agent-client/web-host'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { ModelOAuthPrompt } from '@fizz/workspace/model-oauth'
import { handleModelOAuthPromptKeyDown, submitModelOAuthPrompt } from './model-oauth-prompt'
import type { ModelOAuthController } from './useModelOAuth'

function PromptForm({
  prompt,
  onSubmit
}: {
  prompt: ModelOAuthPrompt
  onSubmit: (value: string) => void
}) {
  const tr = useT()
  const [value, setValue] = useState('')
  if (prompt.type === 'select') {
    return (
      <div className="space-y-1.5">
        <p className="text-xs text-muted-foreground">{tr(prompt.message)}</p>
        <div className="flex flex-wrap gap-1.5">
          {(prompt.options ?? []).map((option) => (
            <Button
              key={option.id}
              type="button"
              size="sm"
              variant={option.id === prompt.default ? 'secondary' : 'outline'}
              title={option.description}
              onClick={() => onSubmit(option.id)}
            >
              {tr(option.label)}
            </Button>
          ))}
        </div>
      </div>
    )
  }
  const inputType = prompt.type === 'secret' ? 'password' : 'text'
  return (
    <div role="group" aria-label={tr(prompt.message)} className="flex min-w-0 items-center gap-1.5">
      <Input
        variant="muted"
        type={inputType}
        className="min-w-0 flex-1"
        placeholder={prompt.placeholder ? tr(prompt.placeholder) : undefined}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => handleModelOAuthPromptKeyDown(event, () => onSubmit(value))}
        aria-label={tr(prompt.message)}
      />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="shrink-0"
        onClick={(event) => submitModelOAuthPrompt(event, () => onSubmit(value))}
      >
        {tr('提交')}
      </Button>
    </div>
  )
}

export function ModelOAuthLoginPanel({
  oauth,
  providerId,
  signedIn
}: {
  oauth: ModelOAuthController
  providerId: string
  signedIn: boolean
}) {
  const tr = useT()
  const session =
    oauth.session && oauth.session.providerId === providerId ? oauth.session : null
  const pending = session?.status === 'pending'
  const signedInForThisProvider = oauth.providers.find((item) => item.id === providerId)?.signedIn
  const isSignedIn = signedInForThisProvider ?? signedIn

  return (
    <div className="min-w-0 space-y-2 rounded-md border border-border/60 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {isSignedIn ? tr('已登录') : tr('未登录')}
        </span>
        <div className="flex items-center gap-1.5">
          {isSignedIn ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-muted-foreground"
              onClick={() => void oauth.logout(providerId)}
            >
              {tr('退出登录')}
            </Button>
          ) : null}
          {!pending ? (
            <Button
              type="button"
              size="sm"
              variant={isSignedIn ? 'outline' : 'secondary'}
              disabled={oauth.starting}
              onClick={() => void oauth.login(providerId)}
            >
              {oauth.starting ? tr('正在连接…') : isSignedIn ? tr('重新登录') : tr('登录')}
            </Button>
          ) : null}
        </div>
      </div>

      {session && session.status === 'pending' ? (
        <div className="space-y-2">
          {session.authUrl ? (
            <div className="space-y-1">
              {session.instructions ? (
                <p className="text-[0.6875rem] leading-4 text-muted-foreground">
                  {tr(session.instructions)}
                </p>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void openExternal(session.authUrl!)}
              >
                {tr('在浏览器打开授权页面')}
              </Button>
            </div>
          ) : null}

          {session.deviceCode ? (
            <div className="space-y-1">
              <p className="text-[0.6875rem] leading-4 text-muted-foreground">
                {tr('在浏览器打开下面的地址，并输入设备码：')}
              </p>
              <p className="select-all text-xs font-medium text-foreground">
                {session.deviceCode.userCode}
              </p>
              {/* URL 没有断点，按钮默认 whitespace-nowrap + shrink-0 会把弹窗横向撑破 */}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-auto max-w-full whitespace-normal break-all px-2.5 py-1.5 text-left text-xs"
                onClick={() => void openExternal(session.deviceCode!.verificationUri)}
              >
                {session.deviceCode.verificationUri}
              </Button>
            </div>
          ) : null}

          {session.prompt ? (
            <PromptForm
              key={`${session.id}:${session.prompt.message}:${session.prompt.options?.length ?? 0}`}
              prompt={session.prompt}
              onSubmit={(value) => void oauth.respond(value)}
            />
          ) : null}

          {session.message ? (
            <p className="text-xs text-muted-foreground">{session.message}</p>
          ) : null}
          <p className="text-[0.6875rem] leading-4 text-muted-foreground">
            {tr('浏览器无法访问本机回调时，把地址栏完整 URL 粘贴到上方输入框提交。')}
          </p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 text-muted-foreground"
            onClick={oauth.cancel}
          >
            {tr('取消登录')}
          </Button>
        </div>
      ) : null}

      {session && session.status === 'error' ? (
        <p className="text-xs text-destructive">{session.error || tr('OAuth 登录失败')}</p>
      ) : null}
      {session && session.status === 'success' ? (
        <p className="text-xs text-muted-foreground">{tr('OAuth 登录成功')}</p>
      ) : null}
    </div>
  )
}
