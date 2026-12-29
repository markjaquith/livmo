import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 940 },
      isMobile: mobile, hasTouch: mobile,
    })
    await page.goto(process.argv[2])
    await prepare450(page)
    await page.waitForSelector('.attached-label')
    await page.evaluate(() => document.fonts.ready)
    const error = await page.evaluate(() => {
      const stage = document.querySelector('#printer')
      const paper = document.querySelector('.attached-label')
      let max = 0
      // Measure in the same task, before scroll handlers or rAF can catch up.
      for (const y of [180, 410, 90, 0]) {
        scrollTo(0, y)
        if (scrollY !== y) throw Error('scroll did not move')
        const a = stage.getBoundingClientRect(), b = paper.getBoundingClientRect()
        // Stock spans the viewport horizontally and tracks the stage vertically.
        max = Math.max(max, Math.abs(b.left), Math.abs(b.right - document.documentElement.clientWidth),
          Math.abs(a.top - b.top), Math.abs(a.height - b.height))
      }
      return max
    })
    assert.ok(error < .1)
    await page.click('#tear')
    const loose = page.locator('.torn-label')
    await loose.waitFor()
    await page.waitForTimeout(3200)
    const drift = await loose.evaluate(el => {
      const top = el.getBoundingClientRect().top
      scrollBy(0, 220)
      return Math.abs(el.getBoundingClientRect().top - top)
    })
    assert.equal(drift, 0)
    console.log(mobile ? 'mobile' : 'desktop', { error, drift })
    await page.close()
  }
} finally {
  await browser.close()
}
