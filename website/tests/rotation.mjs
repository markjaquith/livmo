import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { Vector3 } from 'three'
import { extend, recoveryHz, stockWidth } from '../src/paper.ts'
import { cycle } from '../src/sound.ts'

// Measure displacement in the printer frame, independent of camera motion.
for (const length of [1, 6]) {
  let strip
  for (let n = 1; n <= length; n++) {
    strip = extend(n, strip)
    const ticks = Math.ceil(cycle * recoveryHz)
    for (let i = 1; i <= ticks; i++) {
      strip.feed(1 - i / ticks)
      strip.tick()
    }
  }
  const { sample } = strip
  for (const direction of [1, -1]) {
    const start = sample(length, 0)
    strip.turn(direction * .35, 0)
    for (let i = 0; i < 5; i++) {
      strip.tick()
      for (const side of [0, 1]) assert.deepEqual(sample(0, side), new Vector3(side * stockWidth, 0, 0))
      assert.ok(Math.abs(sample(.8, 0).distanceTo(sample(.8, 1)) - stockWidth) < 1)
    }
    assert.ok((sample(length, 0).x - start.x) * direction > 2)
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, hasTouch: true })
  await page.addInitScript(() => {
    // Read the camera's horizontal direction from the rendered view matrix.
    const draw = WebGL2RenderingContext.prototype.drawElements
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      if (args[1] === 72 * 6 && this.canvas.classList.contains('attached-label')) {
        const program = this.getParameter(this.CURRENT_PROGRAM)
        const location = this.getUniformLocation(program, 'viewMatrix')
        if (location) {
          const view = this.getUniform(program, location)
          window.yaw = Math.atan2(-view[8], view[0])
        }
      }
      return draw.apply(this, args)
    }
  })
  await page.goto(process.argv[2])
  await prepare450(page)
  const stage = page.locator('#printer canvas[tabindex]')
  await stage.waitFor()
  await stage.scrollIntoViewIfNeeded()
  const box = await stage.boundingBox()
  const width = await stage.evaluate(canvas => canvas.clientWidth)
  async function check(label, expected) {
    const yaw = await page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.yaw)))))
    assert.ok(Math.abs(yaw - expected) < 1e-6, `${label}: ${yaw} expected ${expected}`)
    console.log(label, yaw * 180 / Math.PI)
  }
  await check('initial', -.48)
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const y = Math.round(box.y + box.height * .25)
  for (const sign of [1, -1]) {
    const limit = sign * Math.PI / 2
    const key = sign > 0 ? 'ArrowLeft' : 'ArrowRight'
    await stage.evaluate((canvas, key) => {
      for (let i = 0; i < 32; i++) canvas.dispatchEvent(new KeyboardEvent('keydown', { key }))
    }, key)
    await check(key, limit)
    for (const model of ['450', 'turbo', 'twin']) {
      await page.click(`#tab-${model}`)
      await check(`switch at stop: ${model}`, limit)
    }
    await stage.press(sign > 0 ? 'ArrowRight' : 'ArrowLeft')
    await check('key reversal', limit - sign * .13)
    for (const input of ['mouse', 'touch']) {
      await stage.press('Home')
      await check('Home', -.48)
      const start = Math.round(box.x + box.width * (.5 + sign * .35))
      const end = start - sign * Math.round(width * .7)
      const move = x => input === 'mouse' ? page.mouse.move(x, y) : touch('touchMove', { x, y })
      if (input === 'mouse') {
        await move(start)
        await page.mouse.down()
      } else await touch('touchStart', { x: start, y })
      await move(end)
      await check(input, limit)
      await move(end - sign * 30)
      await check(`${input} past stop`, limit)
      await move(end - sign * 29)
      await check(`${input} 1px reversal`, limit - sign * 4 / width)
      if (input === 'mouse') await page.mouse.up()
      else await touch('touchEnd')
    }
  }
} finally {
  await browser.close()
}
