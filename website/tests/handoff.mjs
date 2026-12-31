import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const mobile of [false, true]) for (const manual of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 940 },
      isMobile: mobile, hasTouch: mobile,
    })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.addInitScript(() => {
      // Inspect the previous GPU frame between draws. Readback costs time,
      // so these frame intervals are diagnostic, not a benchmark.
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, opts) {
        return get.call(this, type, type === 'webgl2' ? { ...opts, preserveDrawingBuffer: true } : opts)
      }
      const scratch = document.createElement('canvas')
      const ctx = scratch.getContext('2d', { willReadFrequently: true })
      function bounds(canvas) {
        if (!canvas || !canvas.checkVisibility()) return null
        const r = canvas.getBoundingClientRect()
        const w = scratch.width = Math.ceil(r.width / 2)
        const h = scratch.height = Math.ceil(r.height / 2)
        ctx.drawImage(canvas, 0, 0, w, h)
        const data = ctx.getImageData(0, 0, w, h).data
        let l = w, t = h, b = -1, right = -1
        for (let i = 0; i < w*h; i++) {
          if (data[4*i+3] < 100) continue
          l = Math.min(l, i % w)
          t = Math.min(t, Math.floor(i / w))
          right = Math.max(right, i % w)
          b = Math.max(b, Math.floor(i / w))
        }
        if (right < 0) return null
        return [r.x + l*2, r.y + t*2, r.x + right*2, r.y + b*2].map(Math.round)
      }
      window.trace = []
      function record(tear = false) {
        const time = Math.round(performance.now())
        const attached = bounds(document.querySelector('.attached-label'))
        const loose = bounds(document.querySelector('.pile-surface, canvas.torn-label'))
        window.trace.push({ time, attached, loose, tear })
      }
      window.addEventListener('livmo:tear', () => record(true))
      window.watch = () => {
        record()
        if (window.trace.filter(f => f.loose).length < 5) requestAnimationFrame(window.watch)
      }
    })
    await page.goto(process.argv[2])
    await prepare450(page)
    await page.evaluate(() => { window.trace = [] })
    const stage = page.locator('#printer canvas')
    await stage.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await stage.evaluate(c => c.scrollIntoView({ block: 'center' }))
    await page.waitForTimeout(350)
    await page.evaluate(() => window.watch())
    if (manual) {
      const r = await stage.boundingBox()
      const cdp = await page.context().newCDPSession(page)
      for (let i = 0; i <= 14; i++) {
        const x = r.x + r.width * .56, y = r.y + r.height * (.32 + i * .04)
        if (mobile) await cdp.send('Input.dispatchTouchEvent', {
          type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }],
        })
        else {
          await page.mouse.move(x, y)
          if (!i) await page.mouse.down()
        }
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())))
        if (await page.locator('.torn-label').count()) break
      }
    } else await page.click('#tear')
    await page.waitForFunction(() => window.trace.filter(f => f.loose).length >= 5, null, { timeout: 6000 })
    const trace = await page.evaluate(() => window.trace)
    const i = trace.findIndex(f => f.tear)
    const first = trace[i].loose
    const last = trace[i-1].attached
    const jump = Math.max(...first.map((v, j) => Math.abs(v - last[j])))
    console.log(mobile ? 'mobile' : 'desktop', manual ? 'manual' : 'button', 'max edge jump', jump,
      JSON.stringify(trace.slice(i-2).map(f => [f.time - trace[i].time, f.attached, f.loose])))
    assert.ok(jump <= 10, 'last attached and first loose bounds line up')
    assert.ok(trace.every(f => !!f.attached !== !!f.loose), 'exactly one strip per frame')
    assert.ok(trace.slice(i).every(f => f.loose), 'no stale attached frames')
    assert.deepEqual(errors, [])
    await page.close()
  }
} finally {
  await browser.close()
}
