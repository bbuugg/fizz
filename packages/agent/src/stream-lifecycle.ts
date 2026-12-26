import { getLanguage } from '@fizz/i18n'

/** 主、子模型流共用：底层 next() 即使不理会取消，也不能阻塞整轮收尾。 */
export async function* interruptibleStream<T>(source: AsyncIterable<T>, signal: AbortSignal): AsyncGenerator<T> {
  const iterator = source[Symbol.asyncIterator]()
  let ended = false
  let wake: (() => void) | undefined
  const abort = () => wake?.()
  signal.addEventListener('abort', abort)
  try {
    while (!signal.aborted) {
      // 不反复 race 同一个永不落定的 Promise，避免长流为每帧保留回调。
      const next = await new Promise<IteratorResult<T> | null>((resolve, reject) => {
        wake = () => resolve(null)
        iterator.next().then(resolve, reject)
      })
      wake = undefined
      if (!next || signal.aborted) return
      if (next.done) {
        ended = true
        return
      }
      yield next.value
    }
  } finally {
    signal.removeEventListener('abort', abort)
    // 生成器的 return 排在尚未完成的 next 后面。已发取消时只请求释放，不再等它。
    if (!ended) {
      const closing = Promise.resolve().then(() => iterator.return?.()).catch(() => undefined)
      if (!signal.aborted) await closing
    }
  }
}

/** 不把上游截断当作成功，也不自动重放被过滤或达到长度限制的请求。 */
export function streamFailure(reason: unknown): { message: string; retryable: boolean } | undefined {
  const en = getLanguage() === 'en'
  switch (reason) {
    case 'length': return {
      message: en ? 'The response reached the output limit. Ask the model to continue.' : '模型达到输出长度上限，回复已截断，可要求模型继续。',
      retryable: false
    }
    case 'content-filter': return {
      message: en ? 'The provider filtered the response before completion.' : '模型服务过滤了本次回复，未正常完成。',
      retryable: false
    }
    case 'error': return { message: en ? 'The model provider returned an error.' : '模型服务返回错误，未正常完成。', retryable: true }
    case 'aborted': return { message: en ? 'The model provider interrupted the request.' : '模型服务中断了本次请求。', retryable: true }
  }
}
