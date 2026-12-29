import { prepare450 } from './demo.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH, args: ['--enable-unsafe-swiftshader'],
})
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce',
  })
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (type, options) {
      return get.call(this, type, type === 'webgl2' ? { ...options, preserveDrawingBuffer: true } : options)
    }
    // The first column of the model-view matrix gives the physical
    // paper scale independent of yaw, perspective and pixel ratio.
    const draw = WebGL2RenderingContext.prototype.drawElements
    WebGL2RenderingContext.prototype.drawElements = function (...args) {
      if (args[1] === 72 * 6 && this.canvas.classList.contains('attached-label')) {
        const program = this.getParameter(this.CURRENT_PROGRAM)
        const location = this.getUniformLocation(program, 'modelViewMatrix')
        if (location) window.stockScale = Math.hypot(...this.getUniform(program, location).slice(0, 3))
      }
      return draw.apply(this, args)
    }
  })
  await page.goto(process.argv[2])
  await prepare450(page)
  const stage = page.locator('#printer canvas[tabindex]')
  await stage.waitFor()
  await page.click('#mute')
  for (let i = 1; i < 4; i++) {
    await page.evaluate(() => document.querySelector('[data-livmo-phone]').requestSubmit())
    await page.waitForSelector('[data-livmo-phone] button:enabled')
  }
  await stage.evaluate(canvas => canvas.scrollIntoView({ block: 'center' }))
  const box = await stage.boundingBox()
  const read = () => page.locator('.attached-label').evaluate(async canvas => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const gl = canvas.getContext('webgl2')
    const { width, height } = canvas
    const pixels = new Uint8Array(width * height * 4)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    const rect = canvas.getBoundingClientRect()
    let left = Infinity, right = -Infinity
    const edge = []
    for (let i = 0; i < width * height; i++) {
      if (pixels[4*i + 3] < 128) continue
      const x = rect.left + (i % width) * rect.width / width
      left = Math.min(left, x)
      right = Math.max(right, x)
      if (i % width === width - 3) edge.push(rect.bottom - Math.floor(i / width) * rect.height / height)
    }
    return { scale: window.stockScale, left, right, scroll: document.documentElement.scrollWidth - innerWidth,
      grip: { x: rect.right - 3 * rect.width / width, y: edge[Math.floor(edge.length / 2)] } }
  })
  const home = await read()
  await stage.evaluate(canvas => {
    for (let i = 0; i < 5; i++) canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
  })
  const side = await read()
  console.log({ home, side, stageRight: box.x + box.width })
  for (const frame of [home, side]) {
    assert.ok(Math.abs(frame.scale - 1) < 1e-5, 'rotation must not shrink the paper')
    assert.ok(frame.scroll <= 0, 'no horizontal page scroll')
  }
  assert.ok(side.right > box.x + box.width, 'paper extends past the stage')
  assert.ok(side.right >= 389, 'only the viewport clips the paper')
  assert.ok(side.grip.x > box.x + box.width)
  const underGrip = () => page.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y)
    if (target.matches('.attached-label')) throw Error('paper intercepted input')
    return getComputedStyle(target).cursor
  }, side.grip)
  const original = await underGrip()
  await page.mouse.move(side.grip.x, side.grip.y)
  assert.equal(await underGrip(), 'grab')
  await page.mouse.move(box.x + box.width * .3, box.y + box.height * .5)
  assert.equal(await underGrip(), original)
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', side.grip)
  assert.ok(await page.isDisabled('#tear'), 'stock outside the stage is pickable')
  await touch('touchMove', { x: side.grip.x - 30, y: side.grip.y + 10 })
  const held = await read()
  assert.ok(Math.abs(held.scale - 1) < 1e-5 && held.scroll <= 0)
  await touch('touchEnd')
  assert.equal(await page.locator('.torn-label').count(), 0)
} finally {
  await browser.close()
}
