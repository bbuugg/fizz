/** 单个会话最多两张额外实时页面。隔离上下文不继承主标签登录态，停止刷新或切页即释放。 */
import type { Browser, BrowserContext, Page } from 'playwright'

export class DevicePreview {
  private context?: BrowserContext
  private previews: Page[] = []
  private url = ''
  private timer?: ReturnType<typeof setTimeout>
  private epoch = 0
  private chain: Promise<unknown> = Promise.resolve()

  async close() {
    this.epoch++
    await this.resetContext()
  }

  private async resetContext() {
    clearTimeout(this.timer)
    const context = this.context
    this.context = undefined
    this.previews = []
    this.url = ''
    await context?.close().catch(() => {})
  }

  sample(browser: Browser, url: string) {
    if (!/^https?:\/\//i.test(url)) return Promise.resolve([])
    const epoch = this.epoch
    const run = this.chain.then(
      () => (epoch === this.epoch ? this.sampleNow(browser, url) : []),
      () => (epoch === this.epoch ? this.sampleNow(browser, url) : [])
    )
    this.chain = run.catch(() => {})
    return run
  }

  private async sampleNow(browser: Browser, url: string) {
    let epoch = this.epoch
    try {
      if (!this.context || url !== this.url) {
        const before = this.epoch
        await this.resetContext()
        if (before !== this.epoch) return []
        epoch = this.epoch
        const context = await browser.newContext({ acceptDownloads: false, ignoreHTTPSErrors: true })
        if (epoch !== this.epoch) {
          await context.close()
          return []
        }
        this.context = context
        this.url = url
        for (const [width, height] of [
          [390, 844],
          [1280, 800]
        ]) {
          const page = await context.newPage()
          if (epoch !== this.epoch) {
            await context.close()
            return []
          }
          this.previews.push(page)
          await page.setViewportSize({ width, height })
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 9000 })
        }
      }
      const images: string[] = []
      for (const page of this.previews) {
        const buffer = await page.screenshot({ type: 'jpeg', quality: 65, scale: 'css', timeout: 3500 })
        images.push('data:image/jpeg;base64,' + buffer.toString('base64'))
      }
      clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.close(), 12000)
      this.timer.unref()
      return images
    } catch (error) {
      const aborted =
        error instanceof Error && /ERR_ABORTED|frame was detached/i.test(error.message)
      if (epoch !== this.epoch || aborted) {
        if (epoch === this.epoch) await this.close()
        return []
      }
      await this.close()
      throw error
    }
  }
}
