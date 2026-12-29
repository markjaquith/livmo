import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  for (const [width, height, offset] of [[375, 667, -24], [390, 664, 32], [440, 760, 0], [1440, 940, 0]]) {
    const mobile = width < 500
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile })
    await page.goto(process.argv[2])
    await prepare450(page, false)
    await page.evaluate(() => document.fonts.ready)
    const result = await page.evaluate(async offset => {
      const canvas = document.querySelector('#printer canvas')
      const ctx = canvas.getContext('2d')
      const form = document.querySelector('[data-livmo-phone]')
      const input = form.querySelector('input')
      document.querySelector('#mute').click()
      document.querySelector('.devices').scrollIntoView({ block: 'center' })
      scrollBy(0, offset)
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      await frame()
      await frame()
      // The housing is composited separately. Opaque edges ignore changes in
      // shadows cast by moving paper, but reveal camera translation and zoom.
      function edges() {
        const { width, height } = canvas
        const rgba = ctx.getImageData(0, 0, width, height).data
        const points = []
        for (let y = .3; y < .8; y += .1) {
          const solid = x => rgba[4 * (Math.floor(y * height) * width + x) + 3] > 240
          let left = 0, right = width - 1
          while (left < width && !solid(left)) left++
          while (right >= 0 && !solid(right)) right--
          points.push(left, right)
        }
        return points
      }
      const start = edges()
      const top = canvas.getBoundingClientRect().top
      const initial = scrollY
      let frames = 0, scroll = 0, stage = 0, housing = 0
      for (let i = 0; i < 4; i++) {
        if (i === 1 && navigator.maxTouchPoints) {
          input.focus({ preventScroll: true })
          // Simulate the reduced visual viewport still reported during blur.
          Object.defineProperty(visualViewport, 'height', { configurable: true, value: innerHeight - 280 })
        }
        form.requestSubmit()
        delete visualViewport.height
        if (!form.querySelector('button').disabled || input === document.activeElement) throw Error('submit failed')
        const until = performance.now() + 6000
        let settled
        do {
          await frame()
          frames++
          scroll = Math.max(scroll, Math.abs(scrollY - initial))
          stage = Math.max(stage, Math.abs(canvas.getBoundingClientRect().top - top))
          housing = Math.max(housing, ...edges().map((x, j) => Math.abs(x - start[j])))
          if (performance.now() > until) throw Error('feed timeout')
          if (!form.querySelector('button').disabled) settled ??= performance.now() + (i === 3 ? 950 : 100)
        } while (!settled || performance.now() < settled)
      }
      return { frames, scroll, stage, housing, visible: start[1] > start[0] }
    }, offset)
    console.log({ width, height, offset, ...result })
    assert.ok(result.visible && result.frames > 8)
    assert.equal(result.scroll, 0)
    assert.equal(result.stage, 0)
    assert.equal(result.housing, 0)
    await page.close()
  }
} finally {
  await browser.close()
}
