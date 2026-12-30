import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const base = process.argv[2] ?? 'http://127.0.0.1:4321'
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'] })
try {
  for (const route of ['/', '/print']) {
    const page = await browser.newPage()
    await page.goto(new URL(route, base).href)
    if (route === '/') await page.waitForSelector('.demo:not([data-intro])')
    else {
      await page.click('.tryPrinter')
      await page.waitForSelector('#printer canvas')
    }
    await page.evaluate(() => {
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (when, offset) {
        window.sources.push([this.buffer.duration, when, offset])
        return start.apply(this, arguments)
      }
      window.addEventListener('livmo:printed', () => window.finished.push(performance.now()))
      new MutationObserver(() => window.feeds.push(performance.now())).observe(
        document.querySelector('#printer canvas'), { attributeFilter: ['aria-label'] })
    })
    let quantity = 1
    for (const count of route === '/' ? [6] : [1, 2, 3, 6]) {
      await page.evaluate(() => { window.feeds = []; window.finished = []; window.sources = [] })
      if (route === '/') {
        await page.click('#physics-panel summary')
        await page.click('#physics-panel .batch')
      } else {
        while (quantity < count) {
          await page.click('[aria-label="Increase print quantity"]')
          quantity++
        }
        await page.click('.printButton')
        if (count === 6) {
          await page.waitForFunction(() => window.feeds.length === 2)
          await page.getByText('Stop after this label').click()
        }
        quantity = 1
      }
      await page.waitForFunction(() => window.finished.length, null, { timeout: 11000 })
      const { feeds, finished, sources } = await page.evaluate(() => ({
        feeds: window.feeds, finished: window.finished, sources: window.sources
      }))
      assert.equal(finished.length, 1)
      assert.equal(feeds.length, route === '/print' && count === 6 ? 2 : count)
      assert.ok(sources.length && sources.every(([duration]) => Math.abs(duration - (count === 1 ? 2.112 : 4.416)) < .05))
      const pitch = (finished[0] - feeds[0]) / feeds.length
      assert.ok(Math.abs(pitch - 1213) < 220, `unexpected feed interval ${pitch}`)
      console.log(route, count, 'requested,', feeds.length, 'fed,', Math.round(pitch), 'ms/label, audio:', sources)
    }
    await page.close()
  }
} finally {
  await browser.close()
}
